"""The platform online, without a disk (Vercel): what is in data/ and uploads/ on a computer is kept in Supabase.

On when AUTOLAXY_STORE=supabase, or by itself on Vercel. datastore.py then asks this module for its files:
  - the files of data/ are rows of a table (server/supabase.sql, to run once in Supabase's SQL Editor);
  - pictures and PDFs are in the public storage bucket BUCKET, served at /uploads/... (next.config.ts).
Several servers can run at the same time. `with ds.lock` (Lock) therefore takes a lock in the database too: what is read
inside it is the newest, and what is written is saved all together at its end. Outside it, a request sees the files as they
were at its start (one call brings what changed since the last one).
Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (server/supa.py), never sent to the browser.

From the command line:
  python server/cloud.py check              is everything ready in Supabase?
  python server/cloud.py push [--replace]   copies data/ and uploads/ of this computer to Supabase (--replace: also over what is there)
  python server/cloud.py pull <folder>      copies everything from Supabase to a new folder (a backup)
"""
import hashlib
import hmac
import http.client
import itertools
import json
import os
import random
import secrets
import sys
import threading
import time
import urllib.parse

import supa

ON = os.environ.get("AUTOLAXY_STORE") == "supabase" or bool(os.environ.get("VERCEL"))
BUCKET = "autolaxy-uploads"   # also in next.config.ts
MIME = {"png": "image/png", "jpg": "image/jpeg", "gif": "image/gif", "webp": "image/webp", "pdf": "application/pdf"}
MAX_FILE = 25 * 1024 * 1024
MAX_BODY = 4 * 1024 * 1024    # Vercel refuses requests and answers above 4.5 MB; also in js/admin-app.js
TTL, WAIT = 30, 20            # seconds: how long one may keep the lock, how long one waits for it
KEEP = 48 * 1024 * 1024       # characters of large files (simulators) kept in memory


class CloudError(Exception):
    """Supabase did not answer, or refused. Never taken for "this file does not exist"."""


# ---------------------------------------------------------------- calls
_pool, _pool_lock = [], threading.Lock()   # open connections (connection, host, last use): a new one costs three round trips


def _send(method, path, body=None, headers=None):
    c = supa.conf()
    if not c or not c["service_role_key"]:
        raise CloudError("SUPABASE_URL, SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY is missing")
    u, key = urllib.parse.urlsplit(c["url"]), c["service_role_key"]
    h = {"apikey": key, "User-Agent": "AUTOLAXY", "Accept": "application/json", **(headers or {})}
    if key.startswith("eyJ"):   # the older keys go in Authorization too
        h["Authorization"] = "Bearer " + key
    for last in (False, True):
        con = None
        with _pool_lock:
            while _pool and not con:
                old, host, t = _pool.pop()
                con = old if host == c["url"] and time.time() - t < 20 else old.close()
        if con is None:
            con = (http.client.HTTPSConnection if u.scheme == "https" else http.client.HTTPConnection)(u.netloc, timeout=25)
        try:
            con.request(method, path, body=body, headers=h)
            r = con.getresponse()
            data = r.read()
        except (OSError, http.client.HTTPException) as e:
            con.close()
            # a kept connection that was closed meanwhile: once more with a new one (every call can be repeated)
            if last or not isinstance(e, (ConnectionError, http.client.RemoteDisconnected)):
                raise CloudError(f"Supabase cannot be reached ({type(e).__name__})") from None
            continue
        with _pool_lock:
            _pool.append((con, c["url"], time.time()))
        return r, data


def rpc(name, **args):
    r, data = _send("POST", "/rest/v1/rpc/" + name, json.dumps(args).encode(), {"Content-Type": "application/json"})
    if r.status >= 400:
        hint = " (run server/supabase.sql in Supabase's SQL Editor)" if r.status == 404 else ""
        raise CloudError(f"{name}: HTTP {r.status} {data[:200].decode(errors='replace')}{hint}")
    return json.loads(data) if data else None


def tag(text):
    """A short code for a text (an IP address, an e-mail address) that only this project's secret key can make."""
    key = (supa.conf() or {}).get("service_role_key") or ""
    return hmac.new(key.encode(), text.encode(), hashlib.sha256).hexdigest()[:24]


# ---------------------------------------------------------------- the files of data/
_texts = {}                # name -> (version, text), shared by the requests of this server
_mem = threading.Lock()
_turn = threading.RLock()  # the threads of this server wait here, not in the database
_count = itertools.count(1)


class _Thread(threading.local):
    snap = None     # name -> version, as this request sees the files
    docs = None     # this request's learner files: name -> text or None
    asked = 0       # how many learner files it asked for one by one
    depth = 0       # with ds.lock inside with ds.lock
    writes = None   # inside the lock: name -> new text (None: deleted)


_me = _Thread()


def new_request():
    """server.py, at the start of each request: forget how the files were."""
    _me.snap, _me.docs, _me.asked = None, {}, 0
    if _new_members:
        _save_members()


def _have():
    with _mem:
        return {n: v for n, (v, _) in _texts.items() if "/" not in n}


def _keep(name, v, text):
    with _mem:
        if _texts.get(name, (-1,))[0] < v:   # versions only grow: never go back to an older text
            _texts[name] = (v, text)
        if "/" in name:
            big = [n for n in _texts if "/" in n]
            while len(big) > 1 and sum(len(_texts[n][1]) for n in big) > KEEP:
                del _texts[big.pop(0)]


def _apply(answer):
    for n, text in answer["docs"].items():
        _keep(n, answer["v"][n], text)
    _me.snap = answer["v"]


def _snap():
    if _me.snap is None:
        _apply(rpc("ax_sync", p_have=_have()))
    return _me.snap


def read_text(name):
    """The text of a file, or None when there is none."""
    if _me.writes is not None and name in _me.writes:
        return _me.writes[name]
    if name.startswith("learners/"):
        if _me.docs is None:
            _me.docs = {}
        if name not in _me.docs:
            _me.asked += 1
            if _me.asked == 8:   # a page about many members: all of them together, instead of one call for each
                _me.docs = {**dict(listing("learners/")), **_me.docs}
            if _me.asked < 8:
                got = rpc("ax_get", p_name=name)
                _me.docs[name] = got and got[1]
        return _me.docs.get(name)
    v = _snap().get(name)
    if v is None:
        return None
    with _mem:
        have = _texts.get(name)
    if have and have[0] >= v:
        return have[1]
    got = rpc("ax_get", p_name=name)   # a large file, read when needed
    if got:
        _keep(name, *got)
    return got and got[1]


def write_text(name, text):
    """text None: deletes the file."""
    with lock:
        _me.writes[name] = text if text is None else text.replace("\x00", "")


def stamp(name):
    """Changes whenever the file changes; 0 when there is none."""
    if _me.writes is not None and name in _me.writes:
        return -next(_count)
    return _snap().get(name, 0)


def exists(name):
    if _me.writes is not None and name in _me.writes:
        return _me.writes[name] is not None
    return name in _snap()


def listing(prefix):
    """[(name, text)] of the files whose name starts with prefix."""
    out, size = [], 300
    while True:
        part = rpc("ax_list", p_prefix=prefix, p_after=out[-1][0] if out else "", p_lim=size)
        out += [tuple(x) for x in part]
        if len(part) < size:
            return out


class Lock:
    """ds.lock online: one writer at a time, whatever the number of servers."""

    def __enter__(self):
        if _me.depth:
            _me.depth += 1
            return self
        _turn.acquire()
        try:
            owner, end, answer = secrets.token_hex(12), time.time() + WAIT, None
            while answer is None:
                answer = rpc("ax_take", p_owner=owner, p_have=_have(), p_ttl=TTL)
                if answer is None:
                    if time.time() > end:
                        raise CloudError("the lock was not free in time")
                    time.sleep(random.uniform(.03, .12))
            _apply(answer)
        except BaseException:
            _turn.release()
            raise
        _me.owner, _me.depth, _me.writes, _me.docs = owner, 1, {}, {}
        return self

    def __exit__(self, kind, err, tb):
        if _me.depth > 1:
            _me.depth -= 1
            return False
        failed = bool(kind and issubclass(kind, CloudError))   # something could not be read: save nothing
        writes, _me.writes, _me.depth = {} if failed else _me.writes, None, 0
        try:
            done = rpc("ax_commit", p_owner=_me.owner, p_writes=writes)
            if done is None and writes:
                raise CloudError("the lock was lost: nothing was saved")
            for n, text in writes.items():
                if n.startswith("learners/"):
                    _me.docs[n] = text
                elif text is None:
                    _me.snap.pop(n, None)
                else:
                    _me.snap[n] = done[n]
                    _keep(n, done[n], text)
        except CloudError:
            _me.snap = None
            if not failed:
                raise
        finally:
            _turn.release()
        return False


lock = Lock()


# ---------------------------------------------------------------- who is not an admin
# server/admins.py needs ~50 ms for each address it has not seen, and online the servers often start anew. The addresses
# that are not an admin's are therefore kept in checked.json, as codes (tag), for one list of admins (mark).
_members = {"stamp": None, "mark": "", "tags": frozenset()}
_new_members = set()


def is_member(mark, email):
    """True: this address was checked before and is not an admin of this list. False: not known."""
    s = stamp("checked.json")
    if _members["stamp"] != s:
        d = json.loads(read_text("checked.json") or "{}")
        _members.update(stamp=s, mark=d.get("mark", ""), tags=frozenset(d.get("tags", [])))
    return _members["mark"] == mark and tag(email) in _members["tags"]


def add_member(mark, email):
    _new_members.add((mark, tag(email)))   # saved by the next request (new_request)


def _save_members():
    new = [_new_members.pop() for _ in range(len(_new_members))]
    mark = new[-1][0]
    try:
        with lock:
            d = json.loads(read_text("checked.json") or "{}")
            tags = d.get("tags", []) if d.get("mark") == mark else []
            write_text("checked.json", json.dumps({"mark": mark, "tags": sorted({*tags, *(t for m, t in new if m == mark)})[-50000:]}))
    except CloudError:
        pass   # checked again later


# ---------------------------------------------------------------- analytics (data/events.jsonl)
_ev = {"gen": None, "floor": None, "last": 0, "list": []}
_ev_lock = threading.Lock()


def add_events(events):
    rpc("ax_events_add", p_events=json.loads(json.dumps(events).replace("\\u0000", "")))


def events(since):
    """The events since this time, oldest first. Kept in memory: later calls only bring the new ones."""
    gen, since = _snap().get("events.gen", 0), max(0, int(since))
    with _ev_lock:
        if gen != _ev["gen"] or _ev["floor"] is None or since < _ev["floor"]:
            _ev.update(gen=gen, floor=since, last=0, list=[])
        while True:
            part = rpc("ax_events_after", p_id=_ev["last"], p_since=_ev["floor"], p_lim=10000)
            if part:
                _ev["last"] = part[-1][0]
                _ev["list"] = _ev["list"] + [x[1] for x in part]
            if len(part) < 10000:
                break
        return [e for e in _ev["list"] if e.get("t", 0) >= since]


def forget_events(email):
    rpc("ax_events_forget", p_email=email)


def hit(bucket, who, window):
    """Counts a request of a rate limit: (how many, since when)."""
    return rpc("ax_hit", p_key=f"{bucket}:{tag(str(who))}", p_window=window)


# ---------------------------------------------------------------- pictures and PDFs
def _storage(method, path, body=None, headers=None):
    r, data = _send(method, "/storage/v1" + path, body, headers)
    if r.status >= 400:
        raise CloudError(f"storage {path.split('?')[0]}: HTTP {r.status} {data[:200].decode(errors='replace')}")
    return r, data


_JSON = {"Content-Type": "application/json"}


def put_file(name, data, replace=False):
    _storage("POST", f"/object/{BUCKET}/{name}", data, {"Content-Type": MIME[name.rsplit(".", 1)[1]],
                                                        "cache-control": "max-age=31536000", "x-upsert": "true" if replace else "false"})


def sign_upload(name):
    """An address where the browser can put this one file itself, within 2 hours (files too large for Vercel)."""
    _, data = _storage("POST", f"/object/upload/sign/{BUCKET}/{name}", b"{}", _JSON)
    return supa.conf()["url"] + "/storage/v1" + json.loads(data)["url"]


def file_start(name):
    """(the first bytes, the size) of a stored file, or None."""
    r, data = _send("GET", f"/storage/v1/object/public/{BUCKET}/{name}", headers={"Range": "bytes=0-63"})
    if r.status >= 400:
        return None
    total = (r.getheader("Content-Range") or "").rpartition("/")[2]
    return data[:64], int(total) if total.isdigit() else len(data)


def delete_file(name):
    _storage("DELETE", f"/object/{BUCKET}", json.dumps({"prefixes": [name]}).encode(), _JSON)


# ---------------------------------------------------------------- command line
def _bucket():
    """Makes the bucket when there is none yet."""
    r, _ = _send("GET", "/storage/v1/bucket/" + BUCKET)
    if r.status >= 400:
        _storage("POST", "/bucket", json.dumps({"id": BUCKET, "name": BUCKET, "public": True, "file_size_limit": MAX_FILE,
                                                "allowed_mime_types": sorted(MIME.values())}).encode(), _JSON)


def _read(path):
    with open(path, encoding="utf-8", errors="replace", newline="") as f:
        return f.read()


def push(data_dir, upload_dir, config_path, replace=False, say=print):
    new_request()
    if _snap() and not replace:
        raise CloudError("there is already data in Supabase. Use --replace to write this computer's over it")
    _bucket()
    docs = {}
    for folder, _, names in os.walk(data_dir):
        for n in names:
            p = os.path.join(folder, n)
            name = os.path.relpath(p, data_dir).replace(os.sep, "/")
            # sessions stay here: they are for this computer's address. config.json: below
            if name.endswith((".json", ".html")) and name not in ("sessions.json", "config.json"):
                docs[name] = _read(p)
    if os.path.exists(config_path):   # the admins only (their hashes)
        cfg = json.loads(_read(config_path))
        docs["config.json"] = json.dumps({"admins": cfg.get("admins", []), "admin_hashes": cfg.get("admin_hashes", {})})
    files = sorted(os.listdir(upload_dir)) if os.path.isdir(upload_dir) else []
    pictures = [n for n in files if n.rsplit(".", 1)[-1] in MIME]
    for n in pictures:
        with open(os.path.join(upload_dir, n), "rb") as f:
            put_file(n, f.read(), True)
    docs.update({"uploads/" + n: _read(os.path.join(upload_dir, n)) for n in files if n.endswith(".html")})
    parts, size = [{}], 0
    for n, text in docs.items():   # a few MB at a time
        if parts[-1] and size + len(text) > 4_000_000:
            parts.append({})
            size = 0
        parts[-1][n] = text
        size += len(text)
    for part in parts:
        with lock:
            for n, text in part.items():
                write_text(n, text)
    events = []
    if os.path.exists(os.path.join(data_dir, "events.jsonl")):
        for line in _read(os.path.join(data_dir, "events.jsonl")).splitlines():
            try:
                events.append(json.loads(line))
            except ValueError:
                pass
    if rpc("ax_events_after", p_id=0, p_since=0, p_lim=1):
        say("  events: some are there already, not copied again")
        events = []
    for i in range(0, len(events), 1000):
        add_events(events[i:i + 1000])
    say(f"  copied: {len(docs)} files, {len(events)} events, {len(pictures)} pictures and PDFs")


def pull(folder, say=print):
    if os.path.exists(folder) and os.listdir(folder):
        raise CloudError("choose a new or empty folder")

    def save(name, text):
        p = os.path.join(folder, *name.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(text if isinstance(text, bytes) else text.encode("utf-8", "replace"))
    new_request()
    n = 0
    for name, text in [(x, read_text(x)) for x in sorted(_snap())] + listing("learners/"):
        save(name if name.startswith("uploads/") else "data/" + name, text)
        n += 1
    save("data/events.jsonl", "".join(json.dumps(e, ensure_ascii=False) + "\n" for e in events(0)))
    files = 0
    while True:
        _, data = _storage("POST", f"/object/list/{BUCKET}", json.dumps({"prefix": "", "limit": 100, "offset": files,
                                                                        "sortBy": {"column": "name", "order": "asc"}}).encode(), _JSON)
        part = json.loads(data)
        for x in part:
            save("uploads/" + os.path.basename(x["name"]), _storage("GET", f"/object/public/{BUCKET}/{urllib.parse.quote(x['name'])}")[1])
        files += len(part)
        if len(part) < 100:
            break
    say(f"  saved in {folder}: {n} files, the events, {files} pictures and PDFs")


def _cli(argv):
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    try:
        if argv == ["check"]:
            new_request()
            n = len(_snap())
            r, _ = _send("GET", "/storage/v1/bucket/" + BUCKET)
            print(f"The tables are ready ({n} files in them, learners not counted). Bucket for pictures and PDFs: "
                  f"{'ready' if r.status < 400 else 'not made yet (push makes it)'}.")
        elif argv[:1] == ["push"] and set(argv[1:]) <= {"--replace"}:
            push(os.path.join(root, "data"), os.path.join(root, "uploads"), os.path.join(root, "server", "config.json"), "--replace" in argv)
        elif argv[:1] == ["pull"] and len(argv) == 2:
            pull(argv[1])
        else:
            print(__doc__.split("From the command line:")[1].strip("\n"))
            return 2
    except CloudError as e:
        print("Stopped:", e)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(_cli(sys.argv[1:]))
