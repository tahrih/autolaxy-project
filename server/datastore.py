"""AUTOLAXY data layer: JSON files in /data (users, access list, grants, courses, coupons)
and an append-only event log (data/events.jsonl) for the admin dashboard.
No IP addresses are stored. Visitors are identified by a random ID kept in their browser."""
import hashlib
import json
import os
import re
import secrets
import threading
import time
import unicodedata
import zlib
from datetime import datetime, timezone

import cloud

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
lock = cloud.lock if cloud.ON else threading.RLock()   # around every "read, change, write"; online it is in the database

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
CODE_RE = re.compile(r"^[A-Z0-9-]{3,24}$")
SLUG_RE = re.compile(r"^[a-z0-9-]{2,40}$")
LEVELS = ("Beginner", "Intermediate", "Advanced")
EVENTS = {"page_view", "course_open", "lesson_done", "quiz", "exam_pass", "sim_open", "ai_question",
          "cv_analyse", "job_search", "job_open", "challenge", "signup", "coupon", "post", "news_share", "plan_choose", "search", "gem_unlock"}


def _path(name):
    return os.path.join(DATA_DIR, name)


_files = threading.Lock()   # held only while a data file is open or being replaced


def _free(action):
    """Runs a file action. Windows refuses to replace a file that is open, and to open one that is being replaced: our
    own threads take turns (_files); another program (antivirus, backup) lets go of the file after a moment."""
    for wait in (.01, .02, .05, .1, .2, .4, 0):
        try:
            with _files:
                return action()
        except PermissionError:
            if not wait:
                raise
        time.sleep(wait)


def read_text(name):
    """The text of a data file, or None when there is none."""
    if cloud.ON:
        return cloud.read_text(name)

    def load():
        with open(_path(name), encoding="utf-8", newline="") as f:
            return f.read()
    try:
        return _free(load)
    except OSError:
        return None


def write_text(name, text):
    """Replaces a data file as a whole (text None: deletes it)."""
    if cloud.ON:
        return cloud.write_text(name, text)

    def save():
        if text is None:
            if os.path.exists(_path(name)):
                os.remove(_path(name))
            return
        os.makedirs(os.path.dirname(_path(name)), exist_ok=True)
        tmp = _path(name) + ".tmp"
        with open(tmp, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        os.replace(tmp, _path(name))
    _free(save)
    _changes[name] = _changes.get(name, 0) + 1


_changes = {}   # name -> how often this server wrote it: two changes in the same instant have the same file time


def stamp(name):
    """Changes whenever the file changes."""
    if cloud.ON:
        return cloud.stamp(name)
    n = _changes.get(name, 0)
    try:
        return os.stat(_path(name)).st_mtime_ns, n
    except OSError:
        return 0, n


def exists(name):
    return cloud.exists(name) if cloud.ON else os.path.exists(_path(name))


def new_request():
    """server.py, at the start of each request."""
    if cloud.ON:
        cloud.new_request()


def read(name, default):
    try:
        text = read_text(name)
        return default if text is None else json.loads(text)
    except ValueError:
        return default


def write(name, obj):
    write_text(name, json.dumps(obj, indent=1, ensure_ascii=False))


def clean_str(v, n=200):
    return str(v if v is not None else "").replace("\x00", "").strip()[:n]


# ---------------------------------------------------------------- users
def touch_user(user, force=False):
    """Record a signed-in user; refresh last_seen at most every 10 minutes."""
    now = int(time.time())
    seen = None if force else read("users.json", {}).get(user["email"])
    if seen and now - seen.get("last_seen", 0) < 600:
        return   # most requests: nothing to write
    with lock:
        users = read("users.json", {})
        u = users.get(user["email"])
        if u and not force and now - u.get("last_seen", 0) < 600:
            return
        if not u:
            u = users[user["email"]] = {"first_seen": now, "visits": 0}
        if not u.get("role") or not u.get("name"):  # once signed up, the member's own display name is kept
            u["name"] = user["name"]
        u.update({"provider": user["provider"], "last_seen": now})
        if user.get("sbid"):   # the Supabase user id (server/supa.py): needed to delete it with the account
            u["sbid"] = user["sbid"]
        if user.get("picture") or not u.get("picture"):   # an e-mail sign-in has no picture: keep the Google/GitHub one
            u["picture"] = user.get("picture", "")
        u.setdefault("methods", {}).setdefault(user["provider"], now)   # every way this member signed in, and since when
        u["visits"] = u.get("visits", 0) + 1
        write("users.json", users)


LANGS = ("en", "es", "fr", "de")


USERNAME_RE = re.compile(r"[a-z0-9](?:[a-z0-9_.]{1,18})[a-z0-9]")   # 3–20: letters, numbers, . and _ (not at the ends)


def check_username(name, email=None, users=None):
    """The username in lower case (an @ in front is dropped). ValueError when it is not valid, or when another member
    (not email) has it."""
    n = str(name or "").strip().lstrip("@").lower()
    if not USERNAME_RE.fullmatch(n) or ".." in n:
        raise ValueError("Usernames have 3 to 20 characters: letters, numbers, dots and underscores.")
    users = read("users.json", {}) if users is None else users
    if any(e != email and u.get("username") == n for e, u in users.items()):
        raise ValueError("This username is already taken.")
    return n


def email_for_username(name):
    """The e-mail address of the member with this username (an @ in front is dropped), or None. For the log-in by
    username only (server.py /auth/login): never sent to the browser."""
    n = str(name or "").strip().lstrip("@").lower()
    if not USERNAME_RE.fullmatch(n):
        return None
    return next((e for e, u in read("users.json", {}).items() if u.get("username") == n), None)


def _name_part(s):
    """A name as username letters: accents removed (é → e), lower case, only a-z and 0-9."""
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", s)[:20]


def suggest_usernames(first="", last="", hint="", email=None, n=4):
    """Up to n free usernames made from the first and last name (else from hint, e.g. the start of the e-mail
    address), like big social networks do: anna.smith, annasmith, anna_smith, a.smith, smith.anna, then the same with
    a number. Names written in other scripts (no a-z letters left) fall back to hint, then to "member"."""
    fw = [w for w in map(_name_part, str(first or "").split()) if w]   # "José María" → jose, maria; "Jean-Pierre" → jeanpierre
    lw = [w for w in map(_name_part, str(last or "").split()) if w]
    if not lw and len(fw) > 1:   # both names typed in the first field
        lw = fw[1:]
    f, l = (fw[0] if fw else ""), (lw[0] if lw else "")
    h = _name_part(hint)
    bases = []
    if f and l:
        bases = [f"{f}.{l}", f"{f}{l}", f"{f}_{l}", f"{f[0]}.{l}", f"{f}.{l[0]}", f"{l}.{f}", f"{f[0]}{l}"]
    elif f or h:
        bases = [f or h]
    if h and h not in bases:
        bases.append(h)
    if not bases:
        bases.append("member")
    users = read("users.json", {})
    taken = {u.get("username") for e, u in users.items() if e != email}
    out = []

    def add(c):
        c = c.strip("._")[:20].strip("._")
        if len(out) < n and c not in out and c not in taken and USERNAME_RE.fullmatch(c) and ".." not in c:
            out.append(c)
    for b in bases:
        if len(out) < n - 1:   # keep one place for the favourite with a number (anna.smith24)
            add(b)
    tries = 0
    while len(out) < n and tries < 60:   # then with numbers: a year-like one, then random ones
        b = bases[tries % len(bases)]
        num = str(secrets.randbelow(90) + 10) if tries < len(bases) else str(secrets.randbelow(9000) + 100)
        add(b[:20 - len(num)] + num)
        tries += 1
    return out


ROLES = ("Student", "Graduate", "Professional", "Automotive enthusiast")   # "I am a…" (js/app.js sign-up step)
PROFILE_FIELDS = ("first", "last", "username", "role", "level", "country")   # all required


def set_profile(email, body):
    """Save the sign-up details (and later changes). The account is created (role set) only by the sign-up form, and
    only with every field of PROFILE_FIELDS filled in; later, only the fields sent are changed and none can be emptied.
    ValueError names the first field missing; nothing is saved then."""
    with lock:
        users = read("users.json", {})
        old = users.get(email) or {}
        creating = not old.get("role") and "role" in body   # the sign-up form: every field is needed
        sent = lambda k: creating or k in body
        v = {}
        for k, n, msg in (("first", 40, "Enter your first name."), ("last", 40, "Enter your last name.")):
            if sent(k):
                v[k] = clean_str(body.get(k), 40)
                if not v[k]:
                    raise ValueError(msg)
        if sent("username"):   # checked before anything is saved
            if not str(body.get("username") or "").strip().lstrip("@"):
                raise ValueError("Choose a username.")
            v["username"] = check_username(body.get("username"), email, users)
        if sent("role"):
            v["role"] = clean_str(body.get("role"), 40)
            if v["role"] not in ROLES and v["role"] != old.get("role"):   # an older account keeps its own
                raise ValueError("Choose what describes you (I am a…).")
        if sent("level"):
            if body.get("level") not in LEVELS:
                raise ValueError("Choose your level.")
            v["level"] = body["level"]
        if sent("country"):
            v["country"] = clean_str(body.get("country"), 60)
            if not v["country"]:
                raise ValueError("Choose your country.")
        name = clean_str(body.get("name"), 60) if "name" in body else ""
        if creating and not name:
            name = f"{v['first']} {v['last']}"
        if name and old.get("confirmed") and name != old.get("name"):   # the confirmed name is the one of the certificates
            raise PermissionError("Your name is confirmed and can no longer be changed.")
        u = users.setdefault(email, {"first_seen": int(time.time()), "visits": 1, "last_seen": int(time.time())})
        if name:
            u["name"] = name
        if "first" in v and "last" in v and (not u.get("confirmed") or f"{v['first']} {v['last']}" == u.get("name")):
            u["first"], u["last"] = v.pop("first"), v.pop("last")   # the two parts of the name, as the member typed them
        v.pop("first", None), v.pop("last", None)
        u.update(v)
        if body.get("lang") in LANGS:
            u["lang"] = body["lang"]
        write("users.json", users)


def profile(email):
    """The member's saved profile, or None if they never finished signing up."""
    u = read("users.json", {}).get(email)
    if not u or not u.get("role"):
        return None
    return {"name": u.get("name", ""), "first": u.get("first", ""), "last": u.get("last", ""), "username": u.get("username", ""), "role": u["role"], "level": u.get("level", ""), "country": u.get("country", ""),
            "lang": u.get("lang", ""), "joined": time.strftime("%Y-%m-%d", time.gmtime(u.get("first_seen") or time.time())),
            "confirmed": u.get("confirmed", 0), "confirmedVia": u.get("confirmed_via", ""),
            "methods": sorted(u.get("methods", {}), key=lambda m: u["methods"][m])}


# ---------------------------------------------------------------- name confirmation
# Supabase confirms the e-mail address at sign-up. Before their first certificate, a member confirms their name on the
# site (js/app.js confirmPage: certificate preview, three checks, the name typed again). The confirmed name is printed
# on their certificates and can no longer be changed; members who have not confirmed get no certificate
# (server.py /api/certificate).
def confirm_name(email, name):
    """Confirms the member's name. name: what they typed again, which must be the saved name (same spelling, capitals and
    accents), so that the name they checked is the one fixed."""
    with lock:
        users = read("users.json", {})
        u = users.get(email)
        if not u or not u.get("role"):
            raise LookupError("Finish creating your account first.")
        if u.get("confirmed"):
            raise ValueError("Your name is already confirmed.")
        if " ".join(str(name or "").split()) != " ".join(str(u.get("name") or "").split()):
            raise ValueError("The name you typed is not exactly the one in your profile.")
        u.update(confirmed=int(time.time()), confirmed_via="site")
        write("users.json", users)


def name_confirmed(email):
    return bool((read("users.json", {}).get(email) or {}).get("confirmed"))


def user_record(email):
    return read("users.json", {}).get(email) or {}


# ---------------------------------------------------------------- sessions (kept on disk so a restart does not sign people out)
def _sid_hash(sid):
    return hashlib.sha256(sid.encode()).hexdigest()  # only a hash of the cookie value is stored


def _sessions(d):
    return d


def session(key):
    """The open session with this key (_sid_hash): {"user", "exp"}, or None."""
    s = cached("sessions.json", _sessions).get(key)
    return s if s and s.get("exp", 0) > time.time() else None


def set_session(key, value=None):
    """Opens a session, or ends it (value None)."""
    with lock:
        now = time.time()
        d = {k: v for k, v in read("sessions.json", {}).items() if v.get("exp", 0) > now and k != key}
        if value:
            d[key] = value
        write("sessions.json", d)


def drop_sessions(email):
    with lock:
        write("sessions.json", {k: v for k, v in read("sessions.json", {}).items() if v["user"]["email"] != email})


# ---------------------------------------------------------------- access (list + coupon grants)
def access_list():
    return read("access.json", {}).get("emails", [])


def set_access(email, on):
    with lock:
        emails = set(access_list())
        (emails.add if on else emails.discard)(email)
        write("access.json", {"emails": sorted(emails)})


def grant_until(email):
    g = read("grants.json", {}).get(email)
    return g.get("until") if g else None   # 0 = forever


PLANS_FILE = "plans.json"   # the plans the admins entered (server/plans.py)


def plan_active(rec, now=None):
    return bool(rec) and (rec["until"] == 0 or rec["until"] > (now or time.time()))


def access_info(email, admins):
    if email in admins:
        return {"fullAccess": True, "source": "admin", "until": None}
    rec = read(PLANS_FILE, {}).get("plans", {}).get(email)
    if plan_active(rec):   # first: the member and the admins see the plan and its end, also with a coupon or full access
        return {"fullAccess": True, "source": "plan", "plan": rec["plan"], "until": rec["until"] or None}
    if email in access_list():
        return {"fullAccess": True, "source": "list", "until": None}
    until = grant_until(email)
    if until is not None and (until == 0 or until > time.time()):
        return {"fullAccess": True, "source": "coupon", "until": until or None}
    return {"fullAccess": False, "source": None, "until": None}


def users_for_admin(admins):
    users = read("users.json", {})
    out = []
    for email, u in users.items():
        out.append({"email": email, **u, **access_info(email, admins)})
    # people on the access list who never signed in yet
    for email in access_list():
        if email not in users:
            out.append({"email": email, "name": "", "provider": "", "first_seen": None, "last_seen": None, **access_info(email, admins)})
    out.sort(key=lambda x: -(x.get("last_seen") or 0))
    return out


# ---------------------------------------------------------------- coupons
def coupons():
    return read("coupons.json", {"coupons": []})["coupons"]


def save_coupon(body):
    code = clean_str(body.get("code"), 24).upper()
    if not CODE_RE.match(code):
        raise ValueError("Code: 3–24 characters, letters A–Z, digits and dashes.")
    forever = bool(body.get("forever"))
    days = int(body.get("days") or 0)
    if not forever and not 1 <= days <= 3650:
        raise ValueError("Days must be between 1 and 3650, or choose 'forever'.")
    max_uses = int(body.get("max_uses") or 0)
    if not 0 <= max_uses <= 100000:
        raise ValueError("Max uses must be between 0 (unlimited) and 100000.")
    expires = clean_str(body.get("expires"), 10)
    if expires and not re.match(r"^\d{4}-\d{2}-\d{2}$", expires):
        raise ValueError("Expiry must be a date (YYYY-MM-DD) or empty.")
    with lock:
        data = read("coupons.json", {"coupons": []})
        if any(c["code"] == code for c in data["coupons"]):
            raise ValueError(f"A coupon {code} already exists.")
        data["coupons"].insert(0, {"code": code, "days": 0 if forever else days, "max_uses": max_uses, "expires": expires,
                                   "note": clean_str(body.get("note"), 120), "created": int(time.time()), "active": True, "uses": []})
        write("coupons.json", data)


def set_coupon_active(code, active):
    with lock:
        data = read("coupons.json", {"coupons": []})
        for c in data["coupons"]:
            if c["code"] == code:
                c["active"] = bool(active)
        write("coupons.json", data)


def delete_coupon(code):
    with lock:
        data = read("coupons.json", {"coupons": []})
        data["coupons"] = [c for c in data["coupons"] if c["code"] != code]
        write("coupons.json", data)


def redeem(email, code):
    code = clean_str(code, 24).upper()
    now = time.time()
    with lock:
        data = read("coupons.json", {"coupons": []})
        c = next((c for c in data["coupons"] if c["code"] == code), None)
        if not c or not c.get("active", True):
            raise ValueError("This code is not valid.")
        if c["expires"] and datetime.now(timezone.utc).strftime("%Y-%m-%d") > c["expires"]:
            raise ValueError("This code has expired.")
        if any(u["email"] in (email, _deleted_tag(email)) for u in c["uses"]):
            raise ValueError("You have already used this code.")
        if c["max_uses"] and len(c["uses"]) >= c["max_uses"]:
            raise ValueError("This code has reached its maximum number of uses.")
        grants = read("grants.json", {})
        cur = grants.get(email, {}).get("until")
        if c["days"] == 0 or cur == 0:
            until = 0
        else:
            until = int(max(cur or 0, now) + c["days"] * 86400)
        grants[email] = {"until": until, "code": code}
        c["uses"].append({"email": email, "at": int(now)})
        write("grants.json", grants)
        write("coupons.json", data)
        return c["days"]


# ---------------------------------------------------------------- custom courses
def _has_content(html):
    """True if editor HTML has text, an image, a table, a chart, a video or a PDF."""
    if re.search(r"<(img|table|figure|hr)\b", html, re.I):
        return True
    return bool(re.sub(r"<[^>]*>|&nbsp;|\s", "", html))


UPLOAD_DIR = os.path.join(ROOT, "uploads")
IMAGE_TYPES = ((b"\x89PNG\r\n\x1a\n", "png"), (b"\xff\xd8\xff", "jpg"), (b"GIF87a", "gif"), (b"GIF89a", "gif"))


MAX_SKILLS = 6  # per course; also in js/admin.js
MAX_BIO, MAX_DESC = 160, 3000  # card text and course-page description, per language; also in js/admin.js
IMAGE_URL_RE = re.compile(r"/uploads/[A-Za-z0-9-]+\.(png|jpg|gif|webp)")
MAX_IMAGE, MAX_PDF, MAX_LESSON_HTML = 8 * 1024 * 1024, 25 * 1024 * 1024, 10 * 1024 * 1024   # HTML: also in js/richtext.js
UPLOAD_HTML_RE = re.compile(r"/uploads/([\w.-]+\.html)", re.A)


def _html_bytes(data):
    """An interactive HTML file of a lesson (js/richtext.js), stored as UTF-8. It has no signature like the other types:
    it must be text with tags in it."""
    if len(data) > MAX_LESSON_HTML:
        raise ValueError(f"The HTML file can be at most {MAX_LESSON_HTML // (1024 * 1024)} MB.")
    if b"\x00" in data:
        raise ValueError("This is not an HTML file.")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252", errors="replace")   # saved by an older editor in the Windows encoding
    if not re.search(r"<(!doctype\b|[a-z][a-z0-9-]*[\s>/])", text, re.I):
        raise ValueError("This is not an HTML file.")
    return text.encode("utf-8")


def _type(data):
    """png, jpg, gif, webp or pdf, from the first bytes of a file, or None."""
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return next((e for sig, e in IMAGE_TYPES if data.startswith(sig)), "pdf" if data.startswith(b"%PDF-") else None)


def _new_name(ext):
    return f"{int(time.time())}-{os.urandom(6).hex()}.{ext}"


def check_online_size(data):
    """Vercel refuses answers above 4.5 MB: an HTML file is sent compressed, and must fit then."""
    if cloud.ON and len(data) > cloud.MAX_BODY and len(zlib.compress(data, 5)) > cloud.MAX_BODY - 200000:
        raise ValueError("This HTML file is too large for the online site. Make the pictures in it smaller, or upload them on their own.")


def save_upload(data, html=False):
    """Store an uploaded image or PDF; the type is taken from the file's bytes, never from its name.
    html=True (admins' lesson editor only): an HTML file, served in a sandbox (server.py send_upload_html)."""
    if html:
        data, ext = _html_bytes(data), "html"
        check_online_size(data)
    else:
        ext = _type(data)
    if not ext:
        if re.match(rb"\s*(\xef\xbb\xbf)?\s*<(!doctype|html|head|body)\b", data[:2000], re.I):
            raise ValueError("HTML files can be added to a lesson with the editor's HTML button.")
        raise ValueError("Only PNG, JPEG, GIF or WebP images, PDF files and (in lessons) HTML files can be uploaded.")
    if ext not in ("pdf", "html") and len(data) > MAX_IMAGE:
        raise ValueError("Images can be at most 8 MB.")
    name = _new_name(ext)
    if cloud.ON:
        if html:
            cloud.write_text("uploads/" + name, data.decode("utf-8"))
        else:
            cloud.put_file(name, data)
        return "/uploads/" + name
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    with open(os.path.join(UPLOAD_DIR, name), "wb") as f:
        f.write(data)
    return "/uploads/" + name


def sign_upload(size, mime):
    """Online, a picture or PDF too large to go through the server: where the browser can put it ({put, name}), to be
    checked by finish_upload. {} on a computer: the usual way."""
    if not cloud.ON:
        return {}
    ext = next((e for e, m in cloud.MIME.items() if m == mime), None)
    if not ext:
        raise ValueError("Only PNG, JPEG, GIF or WebP images, PDF files and (in lessons) HTML files can be uploaded.")
    if not isinstance(size, int) or not 0 < size <= (MAX_PDF if ext == "pdf" else MAX_IMAGE):
        raise ValueError("Images can be at most 8 MB, HTML files 10 MB, PDF files 25 MB.")
    name = _new_name(ext)
    return {"name": name, "put": cloud.sign_upload(name)}


def finish_upload(name):
    """The browser put the file there: it stays only when its bytes and size are right."""
    if not cloud.ON or not re.fullmatch(r"\d+-[0-9a-f]{12}\.(png|jpg|gif|webp|pdf)", name or ""):
        raise ValueError("The file did not arrive. Please try again.")
    got, ext = cloud.file_start(name), name.rsplit(".", 1)[1]
    if not got:
        raise ValueError("The file did not arrive. Please try again.")
    if _type(got[0]) != ext or got[1] > (MAX_PDF if ext == "pdf" else MAX_IMAGE):
        cloud.delete_file(name)
        raise ValueError("Only PNG, JPEG, GIF or WebP images, PDF files and (in lessons) HTML files can be uploaded.")
    return "/uploads/" + name


def upload_html(name):
    """The text of an uploaded HTML file (name as in UPLOAD_HTML_RE), or None."""
    if cloud.ON:
        return cloud.read_text("uploads/" + name)
    try:
        with open(os.path.join(UPLOAD_DIR, name), "rb") as f:
            return f.read().decode("utf-8", errors="replace")
    except OSError:
        return None


def _chapter_quizzes(ch):
    """A chapter's quizzes. Older courses stored one optional quiz as a list of questions in "quiz"."""
    if isinstance(ch.get("quizzes"), list):
        return [q for q in ch["quizzes"] if isinstance(q, dict)]
    old = ch.get("quiz") or []
    return [{"title": "Chapter quiz", "questions": old}] if old else []


LANG_NAMES = {"en": "English", "es": "Spanish", "fr": "French", "de": "German"}


def _versions(c):
    """A course's language versions {lang: {title, desc, chapters}}. Older courses had one (English) version inline."""
    if isinstance(c.get("versions"), dict):
        return c["versions"]
    return {"en": {"title": c.get("title", ""), "desc": c.get("desc", ""), "chapters": c.get("chapters", [])}}


def courses(include_drafts=False):
    cs = read("courses.json", {"courses": []})["courses"]
    for c in cs:  # serve every course in the current shape
        if "versions" not in c:
            c["versions"] = _versions(c)
            for k in ("title", "desc", "chapters"):
                c.pop(k, None)
        for v in c["versions"].values():
            for ch in v.get("chapters", []):
                if "quizzes" not in ch:
                    ch["quizzes"] = _chapter_quizzes(ch)
                    ch.pop("quiz", None)
    ratings = review_summary()
    for c in cs:
        c["rating"] = ratings.get(c["id"])
    return cs if include_drafts else [c for c in cs if c.get("published")]


def gem_price(b):
    """The price in Diamonds typed in the editor of a Premium course or simulator; empty = 0 = the standard price."""
    try:
        n = int(b.get("gems") or 0)
    except (TypeError, ValueError):
        n = -1
    if not 0 <= n <= 100000:
        raise ValueError("Price in Diamonds: enter a whole number from 1 to 100000, or leave it empty for the standard price.")
    return n


def course_outlines(cs):
    """The courses as visitors who are not members get them (the cards of the home page): the same structure, without
    the lessons' text and with every quiz and exam question left empty (their number stays)."""
    out = []
    for orig in cs:
        c = {**orig, "versions": {}}
        for lang, v in orig["versions"].items():
            c["versions"][lang] = {**v, "exam": [{} for _ in v.get("exam") or []],
                                   "chapters": [{**ch, "lessons": [{"title": l.get("title", ""), "html": ""} for l in ch.get("lessons", [])],
                                                 "quizzes": [{"title": q.get("title", ""), "questions": [{} for _ in q.get("questions", [])]}
                                                             for q in ch.get("quizzes", [])]}
                                                for ch in v.get("chapters", [])]}
        out.append(c)
    return out


def locked_courses(cs, has):
    """The courses as a member gets them: a Premium course they do not have (has(course) false) comes without the text of its
    lessons, quizzes and exam after the first chapter, which is free to try. Their number stays."""
    out = []
    for orig in cs:
        if not orig.get("premium") or has(orig):
            out.append(orig)
            continue
        thin = course_outlines([orig])[0]
        for lang, v in thin["versions"].items():
            v["chapters"] = orig["versions"][lang].get("chapters", [])[:1] + v["chapters"][1:]
        out.append({**thin, "locked": True})
    return out


def _version_error(where, s):
    """"Spanish version: chapter 2 …", or "Chapter 2 …" when the course has one language."""
    return ValueError(where + s if where else s[0].upper() + s[1:])


def _clean_questions(raw, limit, where, place):
    """The questions of a quiz or of the final exam. Empty slots are dropped, half-written ones refused."""
    questions = []
    for k, q in enumerate((raw or [])[:limit], 1):
        text = clean_str(q.get("q"), 300)
        slots = [clean_str(o, 200) for o in (q.get("options") or [])[:6]]
        opts = [o for o in slots if o]
        if not text and not opts:
            continue  # an empty question slot
        try:
            a = int(q.get("a") or 0)
        except (TypeError, ValueError):
            a = -1
        # empty answer fields are dropped: the right answer keeps its text, whatever its new place
        a = sum(1 for o in slots[:a] if o) if 0 <= a < len(slots) and slots[a] else -1
        if not text or len(opts) < 2 or not 0 <= a < len(opts):
            raise _version_error(where, f"{place}, question {k} is incomplete: it needs the question, "
                                        "at least two answers and the correct one selected.")
        questions.append({"q": text, "options": opts, "a": a, "why": clean_str(q.get("why"), 300)})
    return questions


def _clean_chapters(raw, where, publish):
    err = lambda s: _version_error(where, s)
    # Every chapter the admin created is kept, in order. Quizzes are optional.
    chapters = []
    for n, ch in enumerate((raw or [])[:60], 1):
        lessons = []
        for k, l in enumerate((ch.get("lessons") or [])[:60], 1):
            html = str(l.get("html") or "")[:500000]  # rich text from the editor; cleaned again in the browser before display
            body = clean_str(l.get("body"), 20000)  # older plain-text lessons
            t = clean_str(l.get("title"), 120)
            if not (t or _has_content(html) or body):
                continue  # a completely empty lesson slot
            lesson = {"title": t or f"Lesson {k}", "html": html}
            if body and not html:
                lesson = {"title": lesson["title"], "body": body}
            lessons.append(lesson)
        # A chapter has any number of quizzes (none is fine), each with a title and its questions.
        quizzes = []
        for m, qz in enumerate(_chapter_quizzes(ch)[:20], 1):
            questions = _clean_questions(qz.get("questions"), 50, where, f"chapter {n}, quiz {m}")
            if questions:  # a quiz without questions is dropped
                quizzes.append({"title": clean_str(qz.get("title"), 120) or f"Quiz {len(quizzes) + 1}", "questions": questions})
        chapters.append({"title": clean_str(ch.get("title"), 120) or f"Chapter {n}", "lessons": lessons, "quizzes": quizzes})
    if publish:
        if not chapters:
            raise err("add at least one chapter before publishing.")
        for i, ch in enumerate(chapters, 1):
            if not ch["lessons"] and not ch["quizzes"]:
                raise err(f"chapter {i} ({ch['title']}) is empty: add a lesson or a quiz, or remove the chapter.")
    return chapters


def _has_text(v):
    """False for a version the admin added but never wrote anything in."""
    def lesson(l):
        return clean_str(l.get("title")) or _has_content(str(l.get("html") or "")) or clean_str(l.get("body"))
    def asked(questions):
        return any(clean_str(q.get("q")) or any(clean_str(o) for o in q.get("options") or []) for q in questions or [])
    def quiz(qz):
        return clean_str(qz.get("title")) or asked(qz.get("questions"))
    return bool(clean_str(v.get("title")) or clean_str(v.get("bio")) or clean_str(v.get("desc")) or asked(v.get("exam")) or any(
        clean_str(ch.get("title")) or any(lesson(l) for l in ch.get("lessons") or []) or any(quiz(q) for q in _chapter_quizzes(ch))
        for ch in (v.get("chapters") or [])))


def _clean_skills(raw):
    """The skills of a course: up to 6, none twice ("CAN" and "can" are the same). They link it to other courses and to jobs."""
    out = []
    for s in raw if isinstance(raw, list) else []:
        s = clean_str(" ".join(str(s).split()), 40)
        if s and s.lower() not in (x.lower() for x in out):
            out.append(s)
    if len(out) > MAX_SKILLS:
        raise ValueError(f"A course can have up to {MAX_SKILLS} skills. Remove {len(out) - MAX_SKILLS}.")
    return out


def _clean_course(b):
    """One course = shared settings + one version per language the admin wrote. Languages without a version are
    simply not offered to learners of that language: nothing is translated automatically."""
    raw = b.get("versions") if isinstance(b.get("versions"), dict) else _versions(b)
    publish = bool(b.get("published"))
    versions = {}
    several = sum(1 for l in LANGS if isinstance(raw.get(l), dict) and _has_text(raw[l])) > 1
    for lang in LANGS:  # fixed order; unknown languages are ignored
        v = raw.get(lang)
        if not isinstance(v, dict) or not _has_text(v):
            continue  # a version left completely empty is dropped
        name = LANG_NAMES[lang]
        where = f"{name} version: " if several else ""
        title = clean_str(v.get("title"), 120)
        if len(title) < 3:
            raise ValueError(f"Give the {name} version of the course a title." if several else "Give the course a title.")
        chapters = _clean_chapters(v.get("chapters"), where, publish)
        # bio: the short text of the course card; desc: the full description on the course page
        versions[lang] = {"title": title, "bio": clean_str(" ".join(str(v.get("bio") or "").split()), MAX_BIO),
                          "desc": clean_str(str(v.get("desc") or "").replace("\r\n", "\n"), MAX_DESC), "chapters": chapters,
                          "exam": _clean_questions(v.get("exam"), 100, where, "final exam")}  # empty: made from the quizzes
    if not versions:
        raise ValueError("Give the course a title.")
    first = versions[next(iter(versions))]
    slug = clean_str(b.get("id"), 44).lower()
    if slug.startswith("c-"):
        slug = slug[2:]
    if not slug:
        slug = re.sub(r"[^a-z0-9]+", "-", first["title"].lower()).strip("-")[:40]
    if not SLUG_RE.match(slug):
        raise ValueError("Course ID: 2–40 lowercase letters, digits or dashes.")
    image = clean_str(b.get("image"), 120)  # the thumbnail: an uploaded picture, or none
    if image and not IMAGE_URL_RE.fullmatch(image):
        raise ValueError("The thumbnail must be an uploaded PNG, JPEG, GIF or WebP image.")
    return {
        "id": "c-" + slug, "image": image, "category": clean_str(b.get("category"), 60) or "Automotive Fundamentals",
        "level": b.get("level") if b.get("level") in LEVELS else "Beginner", "premium": bool(b.get("premium")),
        "gems": gem_price(b) if b.get("premium") else 0,   # its price in Diamonds, set by the admin (0: the standard price, server/diamonds.py)
        "hours": max(0.5, min(200.0, float(b.get("hours") or 1))), "icon": clean_str(b.get("icon"), 16) or "📘",
        "skills": _clean_skills(b.get("skills")),
        "published": publish, "versions": versions, "custom": True,
    }

def save_course(body, original_id=None):
    c = _clean_course(body)
    with lock:
        data = read("courses.json", {"courses": []})
        others = [x for x in data["courses"] if x["id"] != (original_id or c["id"])]
        if any(x["id"] == c["id"] for x in others):
            raise ValueError("Another course already uses this ID.")
        old = next((x for x in data["courses"] if x["id"] == (original_id or c["id"])), None)
        c["created"] = old["created"] if old else int(time.time())
        c["updated"] = int(time.time())
        if old:
            data["courses"][data["courses"].index(old)] = c
        else:
            data["courses"].insert(0, c)
        write("courses.json", data)
        return c


def delete_course(cid):
    with lock:
        data = read("courses.json", {"courses": []})
        data["courses"] = [x for x in data["courses"] if x["id"] != cid]
        if isinstance(data.get("home"), list):
            data["home"] = [x for x in data["home"] if x != cid]
        write("courses.json", data)


# The home page shows home_count() courses (1 to MAX_HOME, chosen by the admin): first the ones the admin picked
# (home_courses(), in order, at most that many; None = never picked), then the newest published ones.
MAX_HOME = 8
HOME_DEFAULT = 6


def _count(v):
    """A number of cards for the home page (1 to MAX_HOME), or None."""
    return v if isinstance(v, int) and not isinstance(v, bool) and 1 <= v <= MAX_HOME else None


def home_count():
    data = read("courses.json", {"courses": []})
    n = _count(data.get("homeCount"))
    if n:
        return n
    home = data.get("home")   # chosen before the number existed: as many as were picked (the page stays as it was)
    return min(MAX_HOME, len(home)) if isinstance(home, list) and home else HOME_DEFAULT


def save_home_count(raw):
    """The number of courses on the home page. Fewer than the courses picked: the last ones are taken off the list."""
    n = _count(raw)
    if not n:
        raise ValueError(f"Choose a number from 1 to {MAX_HOME}.")
    with lock:
        data = read("courses.json", {"courses": []})
        data["homeCount"] = n
        if isinstance(data.get("home"), list):
            data["home"] = data["home"][:n]
        write("courses.json", data)
    return n


def home_courses():
    data = read("courses.json", {"courses": []})
    home = data.get("home")
    if not isinstance(home, list):
        return None
    ids = {c["id"] for c in data["courses"]}
    return [x for x in home if x in ids]


def save_home(raw):
    if not isinstance(raw, list):
        raise ValueError("Send the list of course IDs.")
    with lock:
        data = read("courses.json", {"courses": []})
        ids = {c["id"] for c in data["courses"]}
        out = []
        for x in raw:
            x = str(x)
            if x not in ids:
                raise ValueError("Unknown course: " + x[:60])
            if x not in out:
                out.append(x)
        most = home_count()
        if len(out) > most:
            raise ValueError(f"The home page shows {most} courses. Remove {len(out) - most}, or show more courses.")
        data["home"] = out
        write("courses.json", data)
        return out


# ---------------------------------------------------------------- contact messages
MAX_MESSAGES = 1000


def messages():
    return read("messages.json", {"messages": []})["messages"]


def add_message(b):
    name, email, text = clean_str(b.get("name"), 80), clean_str(b.get("email"), 120), clean_str(b.get("message"), 3000)
    if not name or not EMAIL_RE.match(email):
        raise ValueError("Enter your name and a valid e-mail address.")
    if len(text) < 10:
        raise ValueError("Write a message of at least 10 characters.")
    if clean_str(b.get("website")):
        return  # only robots fill in this hidden field: the message is dropped without telling them
    with lock:
        m = {"id": os.urandom(6).hex(), "t": int(time.time()), "name": name, "email": email, "topic": clean_str(b.get("topic"), 60) or "General question",
             "lang": b.get("lang") if b.get("lang") in LANGS else "en", "text": text, "read": False}
        write("messages.json", {"messages": ([m] + messages())[:MAX_MESSAGES]})


def set_message_read(mid, value):
    with lock:
        ms = messages()
        for m in ms:
            if m["id"] == mid:
                m["read"] = bool(value)
        write("messages.json", {"messages": ms})


def delete_message(mid):
    with lock:
        write("messages.json", {"messages": [m for m in messages() if m["id"] != mid]})


# ---------------------------------------------------------------- analytics
def log_event(visitor, email, etype, props):
    if etype not in EVENTS or not re.match(r"^[A-Za-z0-9-]{8,64}$", visitor or ""):
        return False
    if etype == "search":   # what people look for, never who looked for it
        visitor, email = "search", None
    p = {}
    for k, v in list((props or {}).items())[:6]:
        k = clean_str(k, 20)
        p[k] = v if isinstance(v, (int, float)) and not isinstance(v, bool) else clean_str(v, 80)
    event = {"t": int(time.time()), "v": visitor, "u": email, "e": etype, "p": p}
    if cloud.ON:
        cloud.add_events([event])
        return True
    line = json.dumps(event, ensure_ascii=False)
    with lock:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(_path("events.jsonl"), "a", encoding="utf-8") as f:
            f.write(line + "\n")
    return True


def _events(since):
    if cloud.ON:
        yield from cloud.events(since)
        return
    try:
        with open(_path("events.jsonl"), encoding="utf-8") as f:
            for line in f:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if e.get("t", 0) >= since:
                    yield e
    except OSError:
        return


# ---------------------------------------------------------------- learner state (progress, points, notes…), one file per member
# The browser keeps a copy and sends it here; the server merges it with what other devices sent, so a member
# finds the same progress on every device. Files: data/learners/<hash of e-mail>.json
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
KEY_RE = re.compile(r"^[\w@.:|-]{1,120}$")


def _hash(email, n=32):
    return hashlib.sha256(email.encode()).hexdigest()[:n]


def _learner_file(email):
    return "learners/" + _hash(email) + ".json"


def _deleted_tag(email):
    return "deleted:" + _hash(email, 16)


def _num(v, lo, hi):
    return max(lo, min(hi, float(v))) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


TRIES, EXAM_WAIT, TRIES_KEEP = 3, 5 * 60, 60  # also in js/store.js (quizzes: 3 tries, then 2 minutes, checked in the browser)


def attempts(times, wait, now=None):
    """(tries left, end of the wait in ms or 0) from the times (ms) of the failed tries: every TRIES-th failure starts a
    wait of `wait` seconds, and failures during a wait do not count. The same rule as Store.attempts in js/store.js."""
    now = time.time() * 1000 if now is None else now
    n, until = 0, 0
    for t in sorted(times):
        if t < until:
            continue
        n += 1
        if n >= TRIES:
            until, n = t + wait * 1000, 0
    return (0, until) if now < until else (TRIES - n, 0)


def exam_tries(email, cid, lang):
    """The times of the member's failed tries at this exam."""
    s = _fold_langs(learner_state(email) or {})
    return ((s.get("progress") or {}).get(_pkey(cid, lang)) or {}).get("tries", {}).get("exam", [])


def _exam_failed(email, cid, lang):
    with lock:
        s = _fold_langs(learner_state(email) or _blank_state())
        p = s["progress"].setdefault(_pkey(cid, lang), {"lessons": {}, "quizzes": {}, "exam": None, "certifiedAt": None})
        p.setdefault("tries", {})["exam"] = (p.get("tries", {}).get("exam", []) + [int(time.time() * 1000)])[-TRIES_KEEP:]
        write(_learner_file(email), s)
        return p["tries"]["exam"]


class TooSoon(Exception):
    """Every try of the exam is used: the member waits. until: end of the wait (ms). Not a ValueError: the server
    answers it with 429 and the times of the tries, not with a plain 400."""
    def __init__(self, until, tries):
        secs = max(1, int((until - time.time() * 1000) / 1000 + .999))
        super().__init__(f"You used your {TRIES} attempts. Try again in {secs // 60}:{secs % 60:02d}.")
        self.until, self.tries = until, tries


def _blank_state():
    return {"points": 0, "progress": {}, "challenges": {}, "flags": {}, "notes": {}, "bookmarks": {},
            "roadmap": None, "skills": [], "updated": 0}


def _clean_state(s):
    """Only known fields, with checked types and sizes."""
    s = s if isinstance(s, dict) else {}
    out = _blank_state()
    for k, p in list((s.get("progress") or {}).items())[:500]:
        if not KEY_RE.match(str(k)) or not isinstance(p, dict):
            continue
        lessons = {str(x): True for x, v in list((p.get("lessons") or {}).items())[:3600]
                   if v and re.match(r"^\d{1,3}-\d{1,3}$", str(x))}
        quizzes = {str(x): _num(v, 0, 1) for x, v in list((p.get("quizzes") or {}).items())[:1200]
                   if re.match(r"^\d{1,3}(-\d{1,3})?$", str(x)) and _num(v, 0, 1) is not None}
        chapters = {str(x): True for x, v in list((p.get("chapters") or {}).items())[:60] if v and re.match(r"^\d{1,3}$", str(x))}
        cert_at = p.get("certifiedAt") if isinstance(p.get("certifiedAt"), str) and DATE_RE.match(p["certifiedAt"]) else None
        tries = {}  # failed tries of a quiz or of the exam: their times in ms (see attempts)
        for x, v in list((p.get("tries") or {}).items())[:1200] if isinstance(p.get("tries"), dict) else []:
            if re.match(r"^(exam|\d{1,3}(-\d{1,3})?)$", str(x)) and isinstance(v, list):
                tries[str(x)] = sorted({int(t) for t in v[-TRIES_KEEP:] if _num(t, 0, 1e13) is not None})[-TRIES_KEEP:]
        answers = {}  # the last submitted answers of each quiz: {t, score, picks: chosen option per question (-1: none), log: [{t, s}]}
        for x, v in list((p.get("answers") or {}).items())[:1200] if isinstance(p.get("answers"), dict) else []:
            if not (re.match(r"^\d{1,3}(-\d{1,3})?$", str(x)) and isinstance(v, dict) and _num(v.get("t"), 0, 1e13) is not None
                    and _num(v.get("score"), 0, 1) is not None and isinstance(v.get("picks"), list)):
                continue
            log = [{"t": int(e["t"]), "s": _num(e.get("s"), 0, 1)} for e in (v.get("log") or [])[-20:]
                   if isinstance(e, dict) and _num(e.get("t"), 0, 1e13) is not None and _num(e.get("s"), 0, 1) is not None]
            answers[str(x)] = {"t": int(v["t"]), "score": _num(v["score"], 0, 1), "log": log,
                               "since": int(_num(v.get("since"), 0, 1e13) or 0),  # attempts count from here (retaken after a pass)
                               "picks": [int(a) if isinstance(a, int) and not isinstance(a, bool) and -1 <= a < 6 else -1 for a in v["picks"][:50]]}
        out["progress"][k] = {"lessons": lessons, "quizzes": quizzes, "exam": _num(p.get("exam"), 0, 1), "certifiedAt": cert_at,
                              "chapters": chapters, "tries": tries, "answers": answers}  # chapters: those whose points were given
        if p.get("lang") in LANGS:
            out["progress"][k]["lang"] = p["lang"]  # the language version the learner used last
    for k, v in list((s.get("challenges") or {}).items())[:200]:
        if KEY_RE.match(str(k)) and _num(v, 0, 100000) is not None:
            out["challenges"][k] = _num(v, 0, 100000)
    for k, v in list((s.get("flags") or {}).items())[:100]:
        if KEY_RE.match(str(k)) and (v is True or _num(v, 0, 1e6)):
            out["flags"][k] = True if v is True else _num(v, 0, 1e6)
    for field, size in (("notes", 1000), ("bookmarks", 1000)):
        for k, v in list((s.get(field) or {}).items())[:size]:
            if not KEY_RE.match(str(k)) or not isinstance(v, dict) or _num(v.get("t"), 0, 1e13) is None:
                continue
            out[field][k] = ({"t": int(v["t"]), "text": str(v.get("text") or "")[:5000]} if field == "notes"
                             else {"t": int(v["t"]), "on": bool(v.get("on"))})
    if isinstance(s.get("roadmap"), str) and KEY_RE.match(s["roadmap"]):
        out["roadmap"] = s["roadmap"]
    out["skills"] = [clean_str(x, 60) for x in (s.get("skills") or [])[:80] if clean_str(x, 60)]
    out["points"] = int(_num(s.get("points"), 0, 1e7) or 0)
    return out


def _merge_progress(o, p):
    """Adds the progress record p to o: a lesson done stays done, the best quiz score is kept."""
    o.setdefault("lessons", {}).update(p.get("lessons", {}))
    o.setdefault("chapters", {}).update(p.get("chapters", {}))
    o.setdefault("quizzes", {})
    for q, v in p.get("quizzes", {}).items():
        o["quizzes"][q] = max(v, o["quizzes"].get(q, 0))
    for q, v in p.get("tries", {}).items():  # failed tries from every device
        mine = o.setdefault("tries", {})   # first: a course new to the server has none yet
        mine[q] = sorted(set(mine.get(q, [])) | set(v))[-TRIES_KEEP:]
    for q, v in p.get("answers", {}).items():  # the newest submitted answers of each quiz
        if v["t"] >= o.setdefault("answers", {}).get(q, {}).get("t", 0):
            o["answers"][q] = v
    if p.get("exam") is not None:
        o["exam"] = max(p["exam"], o.get("exam") or 0)
    dates = [d for d in (o.get("certifiedAt"), p.get("certifiedAt")) if d]
    o["certifiedAt"] = min(dates) if dates else None
    if p.get("lang"):
        o["lang"] = p["lang"]
    return o


def _fold_langs(s):
    """A course has one progress record for all its language versions (key: the course id). Until December 2026 each
    version had its own ("c-x@fr"): those records, and their notes and bookmarks ("c-x@fr|0-1"), are added to the
    course's. A note written in two versions keeps both texts. The same rule as foldLangs in js/store.js."""
    for k in [k for k in s.get("progress", {}) if "@" in k]:
        cid, lang = k.split("@", 1)
        p = s["progress"].pop(k)
        o = s["progress"].get(cid)
        if o is None:
            s["progress"][cid] = dict(p, lang=p.get("lang") or lang)
            continue
        mine = len(p.get("lessons", {})) > len(o.get("lessons", {}))  # the version where the learner did more
        _merge_progress(o, p)
        if mine or not o.get("lang"):
            o["lang"] = p.get("lang") or lang
    for field in ("notes", "bookmarks"):
        items = s.get(field, {})
        for k in [k for k in items if "@" in k.split("|")[0]]:
            pk, _, pos = k.partition("|")
            nk = pk.split("@")[0] + ("|" + pos if pos else "")
            v, o = items.pop(k), items.get(nk)
            if o is None:
                items[nk] = v
            elif field == "notes":
                new, old = (v, o) if v["t"] >= o["t"] else (o, v)
                text = new["text"] if not old["text"].strip() or old["text"].strip() in new["text"] else (new["text"].rstrip() + "\n\n" + old["text"].strip()).strip()
                items[nk] = {"t": max(v["t"], o["t"]), "text": text[:5000]}
            elif v["t"] > o["t"]:
                items[nk] = v
    return s


def _merge_state(old, new):
    """Combine two copies: a lesson done on any device stays done, the best quiz score is kept, the newest note wins."""
    m = json.loads(json.dumps(old))
    for k, p in new["progress"].items():
        _merge_progress(m["progress"].setdefault(k, {"lessons": {}, "quizzes": {}, "exam": None, "certifiedAt": None}), p)
    for k, v in new["challenges"].items():
        m["challenges"][k] = max(v, m["challenges"].get(k, 0))
    for k, v in new["flags"].items():
        m["flags"][k] = True if v is True else max(v, m["flags"].get(k) or 0)
    for field in ("notes", "bookmarks"):
        for k, v in new[field].items():
            if v["t"] >= m[field].get(k, {}).get("t", 0):
                m[field][k] = v
    for k in ("roadmap", "skills"):
        m[k] = new[k]
    return m


def learner_state(email):
    s = read(_learner_file(email), None)
    return s if isinstance(s, dict) else None


def state_for(email):
    """The member's saved state, with the certificates issued by the server marked on their progress."""
    s = _fold_langs(learner_state(email) or _blank_state())
    for c in certificates().values():
        if c["email"] == email:
            p = s["progress"].setdefault(_pkey(c["course"], c["lang"]), {"lessons": {}, "quizzes": {}, "exam": None, "certifiedAt": None})
            p.setdefault("lang", c["lang"])
            if not p.get("cert") or c["lang"] == p["lang"]:  # one certificate per language version: the one of the version in use
                p["cert"] = c["id"]
            p["certifiedAt"] = p.get("certifiedAt") or c["date"]
            if c.get("score") is not None:
                p["exam"] = max(c["score"], p.get("exam") or 0)
    return s


def save_state(email, body, premium=lambda: False):
    """body: {state, pointsDelta, reset}. Points are added as a delta so two devices never overwrite each other.
    premium(): may the member take Premium courses to the end (asked only when one was just finished)."""
    incoming = _fold_langs(_clean_state(body.get("state")))
    delta = int(_num(body.get("pointsDelta"), 0, 2000) or 0)
    with lock:
        cur = learner_state(email)
        if body.get("reset"):
            merged = _blank_state()
        elif cur is None:
            merged = incoming            # first time this member syncs: the browser's copy is the starting point
        else:
            merged = _merge_state(_fold_langs(cur), incoming)
            merged["points"] = cur.get("points", 0) + delta
        merged["updated"] = int(time.time())
        write(_learner_file(email), merged)
        if not body.get("reset"):
            _tell_finished(email, cur, merged, premium)
    return state_for(email)


def _tell_finished(email, before, after, premium):
    """The last lesson of a course without exam was just done: its certificate only has to be taken (kind "cert", no
    certificate ID yet). A course with an exam or quizzes ends with the exam: issue_certificate tells."""
    old = _fold_langs(before).get("progress", {}) if before else {}
    for cid, p in after["progress"].items():
        was = (old.get(cid) or {}).get("lessons", {})
        if p.get("certifiedAt") or not p.get("lessons") or len(was) == len(p["lessons"]):
            continue
        c = next((x for x in courses() if x["id"] == cid), None)
        v = c and (c["versions"].get(p.get("lang")) or next(iter(c["versions"].values())))
        if not v or v.get("exam") or any(ch["quizzes"] for ch in v["chapters"]):
            continue
        need = {f"{ci}-{li}" for ci, ch in enumerate(v["chapters"]) for li in range(len(ch["lessons"]))}
        if need and need <= set(p["lessons"]) and not need <= set(was) and (not c["premium"] or premium()):
            _tell_certificate(email, cid, v["title"], "")


def _tell_certificate(email, cid, title, cert_id):
    """The bell: the course is completed. aid = the course, cid = the certificate ID, "" = not taken yet."""
    with lock:
        notes = _notes()
        mine = notes.get(_hash(email, 32), [])
        mine[:] = [n for n in mine if not (n["kind"] == "cert" and n["aid"] == cid and not n["cid"])]   # replaced
        _notify(notes, email, "cert", ("AUTOLAXY team", "team"), cid, title, cert_id, "")
        write("notifications.json", notes)


def _pkey(cid, lang):
    """The key of a course's progress: the course id, the same for all its language versions (see _fold_langs)."""
    return cid


# ---------------------------------------------------------------- certificates (issued and checked by the server)
CERT_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def certificates():
    return read("certificates.json", {})


def _course_version(cid, lang, include_drafts=False):
    c = next((x for x in courses(include_drafts) if x["id"] == cid), None)
    if not c or lang not in c["versions"]:
        raise ValueError("Course not found.")
    return c, c["versions"][lang]


def _display_name(email):
    u = read("users.json", {}).get(email) or {}
    return u.get("name") or email.split("@")[0]


# What other members see (reviews, news comments, community, notifications) is signed with the username only, never with
# the full name: it is looked up when shown, so that older texts and a changed username follow. The full name is for the
# member, the certificates and the admins.
NO_NAME = "Member"   # an older account that has not chosen a username yet
_cache = {}


def cached(name, fn):
    """What fn (a named function) makes of a data file, worked out once per change of the file."""
    m, k = stamp(name), (DATA_DIR, name, fn.__qualname__)
    hit = _cache.get(k)
    if not hit or hit[0] != m:
        hit = _cache[k] = (m, fn(read(name, {})))
    return hit[1]


def _by_email(users):
    return {e: u.get("username") or "" for e, u in users.items() if isinstance(u, dict)}


def _by_hash(users):
    return {_hash(e, 16): n for e, n in _by_email(users).items()}


def public_name(email):
    return cached("users.json", _by_email).get(email) or NO_NAME


def issue_certificate(email, cid, lang, score, include_drafts=False):
    c, v = _course_version(cid, lang, include_drafts)
    with lock:
        certs = certificates()
        old = next((x for x in certs.values() if x["email"] == email and x["course"] == cid and x["lang"] == lang), None)
        if old:
            if score is not None and score > (old.get("score") or 0):
                old["score"] = score
                write("certificates.json", certs)
            return old
        while True:
            r = "".join(CERT_ALPHABET[b % 32] for b in os.urandom(8))
            cert_id = f"AX-{r[:4]}-{r[4:]}"
            if cert_id not in certs:
                break
        certs[cert_id] = {"id": cert_id, "email": email, "name": _display_name(email), "course": cid, "lang": lang,
                          "title": v["title"], "level": c["level"], "hours": c["hours"], "score": score,
                          "date": datetime.now(timezone.utc).strftime("%Y-%m-%d")}
        write("certificates.json", certs)
        _tell_certificate(email, cid, v["title"], cert_id)
        return certs[cert_id]


def verify_certificate(cert_id):
    """What anyone who has the ID sees: never the exam score."""
    c = certificates().get(clean_str(cert_id, 20).upper())
    if not c:
        return None
    return {k: c.get(k) for k in ("id", "name", "title", "level", "hours", "date", "lang")}


def grade_exam(email, cid, lang, answers, include_drafts=False):
    """The final exam is graded here, so a certificate can only come from a real pass.
    It has the admin's own questions, or else those of all quizzes. A course with neither gives its certificate once every
    lesson is marked done."""
    c, v = _course_version(cid, lang, include_drafts)
    key = {(-1, 0, k): q["a"] for k, q in enumerate(v.get("exam") or [])} or {
           (ci, qi, k): q["a"] for ci, ch in enumerate(v["chapters"]) for qi, qz in enumerate(ch["quizzes"])
           for k, q in enumerate(qz["questions"])}
    if not key:
        done = (state_for(email)["progress"].get(_pkey(cid, lang)) or {}).get("lessons", {})
        if not all(f"{ci}-{li}" in done for ci, ch in enumerate(v["chapters"]) for li in range(len(ch["lessons"]))):
            raise ValueError("Complete every lesson first.")
        return None, issue_certificate(email, cid, lang, None, include_drafts)
    # 3 tries, then 5 minutes: checked here, so the limit holds whatever the browser does (not once the course is certified)
    certified = any(x["email"] == email and x["course"] == cid and x["lang"] == lang for x in certificates().values())
    if not certified:
        tries = exam_tries(email, cid, lang)
        left, until = attempts(tries, EXAM_WAIT)
        if not left:
            raise TooSoon(until, tries)
    got = {}
    for a in (answers or [])[:3000]:
        try:
            got[(int(a["c"]), int(a["q"]), int(a["k"]))] = int(a["a"])
        except (KeyError, TypeError, ValueError):
            continue
    if set(got) != set(key):
        raise ValueError("Answer every question of the exam.")
    score = round(sum(got[k] == key[k] for k in key) / len(key), 4)
    if score < 0.7 and not certified:
        _exam_failed(email, cid, lang)
    return score, issue_certificate(email, cid, lang, score, include_drafts) if score >= 0.7 else None


# ---------------------------------------------------------------- shared by the community (server/community.py) and the comments
def _new_id(prefix):
    return prefix + os.urandom(5).hex()


def _member(email):
    if not profile(email):
        raise ValueError("Finish creating your account before posting.")


def _author(email):
    """Checks that the member can sign what they publish, and returns their username."""
    _member(email)
    if not (read("users.json", {}).get(email) or {}).get("username"):
        raise ValueError("Choose a username in your profile first: it signs what you publish.")
    return public_name(email)


# ---------------------------------------------------------------- comments on the news articles
# data/comments.json: {article id: [comment]}. A comment: {id, parent ("" or the id of the comment it is under: one
# level of replies), to/toe (username and e-mail of the member answered), body, author (username), email, t (seconds), voters (hashed e-mails: likes),
# deleted}. A comment with replies that is deleted keeps its place ("deleted": its text and author are removed).
# server.py checks that the article is published before a comment is added.
MAX_COMMENT, MAX_COMMENTS = 2000, 2000


def _comments():
    d = read("comments.json", {})
    return d if isinstance(d, dict) else {}


def _comment_out(c, me, is_admin):
    h = _hash(me, 16) if me else None
    gone = bool(c.get("deleted"))
    return {"id": c["id"], "parent": c.get("parent", ""), "to": "" if gone else public_name(c["toe"]) if c.get("toe") else c.get("to", ""),
            "author": "" if gone else public_name(c["email"]) if c.get("email") else c["author"], "body": "" if gone else c["body"], "t": c["t"], "deleted": gone,
            "likes": len(c.get("voters", [])), "liked": bool(h and h in c.get("voters", [])),
            "mine": bool(me and not gone and c.get("email") == me), "canDelete": not gone and bool(is_admin or (me and c.get("email") == me))}


# Notifications (data/notifications.json, {hashed e-mail: [newest first]}): a member hears when someone replies to
# their comment or reply, or likes it. An item: {id, kind "reply"|"like", aid, title (of the article), cid (the comment
# to open), names + who (names and hashed e-mails of the people; several likes of one comment are one item until it
# is read), excerpt, t, read}. Nobody is told about their own actions.
MAX_NOTES = 100


def _notes():
    d = read("notifications.json", {})
    return d if isinstance(d, dict) else {}


def _notify(notes, email, kind, actor, aid, title, cid, excerpt):
    """Adds a notification for email (call under lock, then write notes). actor: (name, hashed e-mail)."""
    if not email:
        return
    mine = notes.setdefault(_hash(email, 32), [])
    if kind == "like":
        same = next((n for n in mine if n["kind"] == "like" and n["cid"] == cid and not n["read"]), None)
        if same:
            if actor[1] not in same["who"]:
                same["names"].insert(0, actor[0])
                same["who"].insert(0, actor[1])
            same["t"] = int(time.time())
            mine.remove(same)
            mine.insert(0, same)
            return
    mine.insert(0, {"id": _new_id("n"), "kind": kind, "aid": aid, "title": clean_str(title, 140), "cid": cid,
                    "names": [actor[0]], "who": [actor[1]], "excerpt": clean_str(excerpt.replace("\n", " "), 140),
                    "t": int(time.time()), "read": False})
    del mine[MAX_NOTES:]


def notifications(email):
    mine = _notes().get(_hash(email, 32), [])
    names = cached("users.json", _by_hash)

    def by(n):   # the username of today; the team, anonymous and deleted members, and the notes between admins and editors stay as written
        if n["kind"] in ("reply", "like", "freply", "fvote", "faccept", "fpost") and n["names"][0] not in ("AUTOLAXY team", "Anonymous member") and n["who"][0] in names:
            return names[n["who"][0]] or NO_NAME
        return n["names"][0]
    out = [{"id": n["id"], "kind": n["kind"], "aid": n["aid"], "title": n["title"], "cid": n["cid"], "by": by(n),
            "others": len(n["names"]) - 1, "excerpt": n["excerpt"], "t": n["t"], "read": n["read"]} for n in mine]
    return {"items": out, "unread": sum(1 for n in mine if not n["read"])}


def read_notifications(email, ids):
    """Marks notifications as read: a list of ids, or "all"."""
    with lock:
        notes = _notes()
        for n in notes.get(_hash(email, 32), []):
            if ids == "all" or (isinstance(ids, list) and n["id"] in ids):
                n["read"] = True
        write("notifications.json", notes)
    return notifications(email)


def comments_for(aid, me=None, is_admin=False):
    """The comments of an article: threads newest first, the replies of each in the order they were written."""
    items = _comments().get(aid, [])
    tops = sorted((c for c in items if not c.get("parent")), key=lambda c: -c["t"])
    out = []
    for c in tops:
        replies = sorted((r for r in items if r.get("parent") == c["id"]), key=lambda r: r["t"])
        if c.get("deleted") and not replies:
            continue
        out.append({**_comment_out(c, me, is_admin), "replies": [_comment_out(r, me, is_admin) for r in replies]})
    return {"comments": out, "count": sum(1 for c in items if not c.get("deleted"))}


def add_comment(email, aid, body, title=""):
    """title: of the article, for the notifications of the people answered."""
    text = re.sub(r"\n{3,}", "\n\n", str(body.get("body") or "").replace("\r", "")).strip()[:MAX_COMMENT]
    if len(text) < 2:
        raise ValueError("Write your comment first.")
    with lock:
        data = _comments()
        items = data.setdefault(aid, [])
        if len(items) >= MAX_COMMENTS:
            raise ValueError("This article cannot take more comments.")
        parent, to, toe, told = str(body.get("parent") or ""), "", None, []
        if parent:
            p = next((c for c in items if c["id"] == parent), None)
            if not p:
                raise LookupError("The comment you answer was deleted in the meantime.")
            told.append(p.get("email"))   # the author of what is answered…
            if p.get("parent"):   # an answer to a reply goes into the same thread, addressed to its author
                to, toe = ("", None) if p.get("deleted") else (public_name(p["email"]) if p.get("email") else p["author"], p.get("email"))
                parent = p["parent"]
                top = next((c for c in items if c["id"] == parent), {})
                told.append(top.get("email"))   # …and of the comment that started the thread
        c = {"id": _new_id("c"), "parent": parent, "to": to, "toe": toe, "body": text, "author": _author(email), "email": email,
             "t": int(time.time()), "voters": []}
        items.append(c)
        write("comments.json", data)
        if told:
            notes = _notes()
            for who in dict.fromkeys(e for e in told if e and e != email):
                _notify(notes, who, "reply", (c["author"], _hash(email, 16)), aid, title, c["id"], text)
            write("notifications.json", notes)


def _comment(data, aid, cid):
    c = next((x for x in data.get(aid, []) if x["id"] == cid and not x.get("deleted")), None)
    if not c:
        raise LookupError("This comment does not exist (any more).")
    return c


def like_comment(email, aid, cid, title=""):
    """Like, or take the like back. One like per member and comment. The author hears of a like (a like taken
    back before they read it is taken out of the notification)."""
    with lock:
        data = _comments()
        c = _comment(data, aid, cid)
        h = _hash(email, 16)
        voters = c.setdefault("voters", [])
        voters.remove(h) if h in voters else voters.append(h)
        write("comments.json", data)
        owner = c.get("email")
        if not owner or owner == email:
            return
        notes = _notes()
        if h in voters:
            _notify(notes, owner, "like", (public_name(email), h), aid, title, cid, c["body"])
        else:
            mine = notes.get(_hash(owner, 32), [])
            n = next((n for n in mine if n["kind"] == "like" and n["cid"] == cid and not n["read"] and h in n["who"]), None)
            if n:
                i = n["who"].index(h)
                del n["who"][i], n["names"][i]
                if not n["who"]:
                    mine.remove(n)
        write("notifications.json", notes)


def delete_comment(email, is_admin, aid, cid):
    with lock:
        data = _comments()
        c = _comment(data, aid, cid)
        if not is_admin and c.get("email") != email:
            raise PermissionError("You can only delete your own comments.")
        items = data[aid]
        if not c.get("parent") and any(r.get("parent") == cid for r in items):
            c.update(deleted=True, body="", author="", email=None, to="", toe=None, voters=[])   # its replies stay
        else:
            items.remove(c)
            p = next((x for x in items if x["id"] == c.get("parent")), None)
            if p and p.get("deleted") and not any(r.get("parent") == p["id"] for r in items):
                items.remove(p)   # the last reply of a deleted comment: the thread goes
        if not items:
            data.pop(aid)
        write("comments.json", data)
        _forget_notes(lambda n: n["cid"] == cid)


def _forget_notes(gone):
    """Removes the notifications about comments that no longer exist."""
    with lock:
        notes = _notes()
        changed = False
        for k, mine in notes.items():
            keep = [n for n in mine if not gone(n)]
            changed |= len(keep) != len(mine)
            notes[k] = keep
        if changed:
            write("notifications.json", notes)


def move_comments(old, new):
    """An article got a new address (id): its comments follow it."""
    if old == new:
        return
    with lock:
        data = _comments()
        if old in data:
            data[new] = data.get(new, []) + data.pop(old)
            write("comments.json", data)
            notes = _notes()
            for mine in notes.values():
                for n in mine:
                    if n["aid"] == old:
                        n["aid"] = new
            write("notifications.json", notes)


def drop_comments(aid):
    with lock:
        data = _comments()
        if data.pop(aid, None) is not None:
            write("comments.json", data)
            _forget_notes(lambda n: n["aid"] == aid)


# ---------------------------------------------------------------- course ratings & reviews
# data/reviews.json: {course id: [review]}. A review: {id, email, name (username; the one shown is looked up), stars, text, lang, date, votes {hashed e-mail: 1
# helpful | -1 not helpful}, reports [{by (hashed e-mail), name, reason, note, t, open}]}. Who voted and who reported is
# never sent to the other members, nor to the author of the review.
def _reviews():
    return read("reviews.json", {})


def review_summary():
    out = {}
    for cid, rs in _reviews().items():
        if rs:
            out[cid] = {"avg": round(sum(r["stars"] for r in rs) / len(rs), 1), "count": len(rs)}
    return out


def reviews_for(cid, me):
    rs = sorted(_reviews().get(cid, []), key=lambda r: r["date"], reverse=True)
    h = _hash(me, 16) if me else None
    return [{"id": r["id"], "name": public_name(r["email"]), "stars": r["stars"], "text": r["text"], "date": r["date"],
             "lang": r.get("lang", "en"), "mine": bool(me and r["email"] == me),
             "up": sum(1 for v in r.get("votes", {}).values() if v > 0), "vote": r.get("votes", {}).get(h, 0),
             "reported": any(x["by"] == h for x in r.get("reports", []))} for r in rs]


def _review(data, cid, rid):
    r = next((x for x in data.get(str(cid or ""), []) if x["id"] == rid), None)
    if not r:
        raise LookupError("Review not found.")
    return r


def vote_review(email, body):
    """Was this review helpful? vote: 1 yes, -1 no, 0 takes the answer back."""
    v = body.get("vote")
    if type(v) is not int or v not in (1, 0, -1):
        raise ValueError("Choose helpful or not helpful.")
    with lock:
        data = _reviews()
        _member(email)
        r = _review(data, body.get("course"), body.get("id"))
        if r["email"] == email:
            raise ValueError("You cannot vote on your own review.")
        votes = r.setdefault("votes", {})
        votes.pop(_hash(email, 16), None)
        if v:
            votes[_hash(email, 16)] = v
        write("reviews.json", data)


def report_review(email, body, reasons):
    """A member tells the admins that a review breaks the rules (once); they decide in the admin site, Community > Reports."""
    if body.get("reason") not in reasons:
        raise ValueError("Choose why you report this review.")
    with lock:
        data = _reviews()
        _member(email)
        r = _review(data, body.get("course"), body.get("id"))
        if r["email"] == email:
            raise ValueError("You cannot report your own review.")
        reports, h = r.setdefault("reports", []), _hash(email, 16)
        if any(x["by"] == h for x in reports):
            raise ValueError("You already reported this review.")
        reports.append({"by": h, "name": _display_name(email), "reason": body["reason"], "note": clean_str(body.get("note"), 500),
                        "t": int(time.time()), "open": True})
        write("reviews.json", data)


def reported_reviews():
    """The reviews with open reports, for the admins, the most reported first."""
    names = {c["id"]: next((v.get("title") for l, v in sorted((c.get("versions") or {}).items(), key=lambda x: x[0] != "en")), c["id"])
             for c in courses()}
    out = [{"course": cid, "title": names.get(cid, cid), "id": r["id"], "name": _display_name(r["email"]), "email": r["email"], "stars": r["stars"],
            "text": r["text"], "date": r["date"],
            "reports": [{k: x[k] for k in ("name", "reason", "note", "t")} for x in r["reports"] if x["open"]]}
           for cid, rs in _reviews().items() for r in rs if any(x["open"] for x in r.get("reports", []))]
    return sorted(out, key=lambda x: -len(x["reports"]))


def all_reviews(admin):
    """Every review, newest first, for the admin site's Reviews page. Sub-admins get what the site shows everyone;
    admins also who wrote it (name, e-mail) and the open reports."""
    names = {c["id"]: next((v.get("title") for l, v in sorted((c.get("versions") or {}).items(), key=lambda x: x[0] != "en")), c["id"])
             for c in courses(include_drafts=True)}
    out = []
    for cid, rs in _reviews().items():
        for r in reversed(rs):   # the last written first, also within a day
            votes = r.get("votes", {}).values()
            x = {"course": cid, "title": names.get(cid, ""), "id": r["id"], "name": public_name(r["email"]), "stars": r["stars"], "text": r["text"],
                 "date": r["date"], "lang": r.get("lang", "en"), "up": sum(v > 0 for v in votes), "down": sum(v < 0 for v in votes)}
            if admin:
                x.update(fullName=_display_name(r["email"]), email=r["email"],
                         reports=[{k: y[k] for k in ("name", "reason", "note", "t")} for y in r.get("reports", []) if y["open"]])
            out.append(x)
    return sorted(out, key=lambda x: x["date"], reverse=True)


def keep_review(cid, rid):
    """An admin keeps a reported review: its reports are closed."""
    with lock:
        data = _reviews()
        for x in _review(data, cid, rid).get("reports", []):
            x["open"] = False
        write("reviews.json", data)


def finished_course(email, cid):
    """True once the member has a certificate (any language version) of the course."""
    if any(c["email"] == email and c["course"] == cid for c in certificates().values()):
        return True
    progress = (learner_state(email) or {}).get("progress", {})
    return any(p.get("certifiedAt") for k, p in progress.items() if k == cid or k.startswith(cid + "@"))


def save_review(email, body):
    """One review per member and course. It cannot be changed: the member deletes it, then may write another one."""
    cid = clean_str(body.get("course"), 50)
    try:
        stars = int(body.get("stars"))
    except (TypeError, ValueError):
        stars = 0
    if not 1 <= stars <= 5:
        raise ValueError("Choose 1 to 5 stars.")
    if not any(c["id"] == cid for c in courses()):
        raise ValueError("Course not found.")
    if not finished_course(email, cid):
        raise PermissionError("Finish the course to review it.")
    with lock:
        data = _reviews()
        rs = data.get(cid, [])
        if any(r["email"] == email for r in rs):
            raise ValueError("You already reviewed this course. Delete your review to write another one.")
        rs.append({"id": _new_id("v"), "email": email, "name": _author(email), "stars": stars,
                   "text": str(body.get("text") or "").strip()[:1000], "lang": body.get("lang") if body.get("lang") in LANGS else "en",
                   "date": datetime.now(timezone.utc).strftime("%Y-%m-%d")})
        data[cid] = rs
        write("reviews.json", data)


def delete_review(email, is_admin, cid, rid):
    with lock:
        data = _reviews()
        rs = data.get(cid, [])
        r = next((x for x in rs if x["id"] == rid), None)
        if not r:
            raise LookupError("Review not found.")
        if not is_admin and r["email"] != email:
            raise PermissionError("You can only delete your own review.")
        rs.remove(r)
        write("reviews.json", data)


# ---------------------------------------------------------------- learner progress for the admin
def _all_states():
    if cloud.ON:
        files = [f for f in cloud.listing("learners/") if f[0].count("/") == 1]   # not learners/w/: the wallets (server/diamonds.py)
    else:
        try:
            files = [("learners/" + n, None) for n in os.listdir(os.path.join(DATA_DIR, "learners")) if n.endswith(".json")]
        except OSError:
            return []
    out = []
    for n, text in files:
        s = json.loads(text) if text is not None else read(n, None)
        if isinstance(s, dict):
            s["_who"] = n[len("learners/"):-5]  # the file name is the hash of the member's e-mail
            out.append(s)
    return out


def learning_stats():
    """Per course and language version: how many learners started and finished, how many completed each lesson
    and quiz, and where the learners who have not finished stopped (the last item they completed)."""
    states, certs, ratings = [_fold_langs(s) for s in _all_states()], list(certificates().values()), review_summary()
    month_ago = time.time() - 30 * 86400
    out = []
    for c in courses(include_drafts=True):
        for lang, v in c["versions"].items():
            items = []
            for ci, ch in enumerate(v["chapters"]):
                items += [{"kind": "lesson", "key": f"{ci}-{li}", "chapter": ci + 1, "title": l["title"]} for li, l in enumerate(ch["lessons"])]
                items += [{"kind": "quiz", "key": str(ci) if not qi else f"{ci}-{qi}", "chapter": ci + 1, "title": qz["title"]}
                          for qi, qz in enumerate(ch["quizzes"])]
            for it in items:
                it.update(done=0, attempted=0, stopped=0)
            certified = {_hash(x["email"]) for x in certs if x["course"] == c["id"] and x["lang"] == lang}
            started = finished = active = 0
            for s in states:
                p = s.get("progress", {}).get(_pkey(c["id"], lang))
                if not p or not (p.get("lessons") or p.get("quizzes")):
                    continue
                # progress is shared by the versions: the learner counts in the version they used last
                if (p.get("lang") if p.get("lang") in c["versions"] else next(iter(c["versions"]))) != lang:
                    continue
                started += 1
                active += s.get("updated", 0) >= month_ago
                furthest = -1
                for i, it in enumerate(items):
                    if it["kind"] == "lesson":
                        ok = bool(p["lessons"].get(it["key"]))
                    else:
                        score = p["quizzes"].get(it["key"])
                        it["attempted"] += score is not None
                        ok = score is not None and score >= 0.7
                        if score is not None:
                            furthest = max(furthest, i)
                    if ok:
                        it["done"] += 1
                        furthest = max(furthest, i)
                if p.get("certifiedAt") or s["_who"] in certified:
                    finished += 1
                elif furthest >= 0:
                    items[furthest]["stopped"] += 1
            scores = [x["score"] for x in certs if x["course"] == c["id"] and x["lang"] == lang and x.get("score") is not None]
            out.append({"id": c["id"], "lang": lang, "title": v["title"], "icon": c["icon"], "published": c.get("published"),
                        "started": started, "finished": finished, "active": active, "items": items,
                        "certificates": sum(1 for x in certs if x["course"] == c["id"] and x["lang"] == lang),
                        "examAvg": round(sum(scores) / len(scores), 3) if scores else None, "rating": ratings.get(c["id"])})
    return {"courses": out, "learners": len(states)}


# ---------------------------------------------------------------- the member's own data: export and deletion
def export_account(email):
    users = read("users.json", {})
    return {   # server.py adds the community posts (community.export)
        "exported": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "email": email,
        "account": {k: v for k, v in (users.get(email) or {}).items()},
        "fullAccessGrant": read("grants.json", {}).get(email),
        "learning": learner_state(email),
        "certificates": [c for c in certificates().values() if c["email"] == email],
        "reviews": [{"course": cid, **{k: v for k, v in r.items() if k not in ("email", "votes", "reports")}} for cid, rs in _reviews().items() for r in rs if r["email"] == email],
        "newsComments": [{"article": aid, **{k: v for k, v in c.items() if k not in ("email", "toe", "voters")}}
                         for aid, cs in _comments().items() for c in cs if c.get("email") == email],
        "notifications": notifications(email)["items"],
    }


def delete_account(email):
    """Removes the member's account and personal data. News comments stay (others replied to them) but lose the name;
    server.py also calls community.forget (community posts).
    The admin's full-access list is not changed: it is the admin's own list."""
    tag, h = _deleted_tag(email), _hash(email, 16)
    with lock:
        users = read("users.json", {})
        users.pop(email, None)
        write("users.json", users)
        write_text(_learner_file(email), None)
        grants = read("grants.json", {})
        if grants.pop(email, None) is not None:
            write("grants.json", grants)
        write("certificates.json", {k: c for k, c in certificates().items() if c["email"] != email})
        reviews = _reviews()
        for r in (r for rs in reviews.values() for r in rs):   # their votes and reports go too
            r.get("votes", {}).pop(h, None)
            if r.get("reports"):
                r["reports"] = [x for x in r["reports"] if x["by"] != h]
        write("reviews.json", {cid: [r for r in rs if r["email"] != email] for cid, rs in reviews.items()})
        comments = _comments()
        for cs in comments.values():
            for c in cs:
                if c.get("email") == email:
                    c.update(email=None, author="Deleted member")
                if c.get("toe") == email:
                    c.update(toe=None, to="Deleted member")
                if h in c.get("voters", []):
                    c["voters"].remove(h)
        if comments:
            write("comments.json", comments)
        notes = _notes()
        notes.pop(_hash(email, 32), None)
        for mine in notes.values():   # the notifications of others keep the action, not the name
            for n in mine:
                for i, w in enumerate(n["who"]):
                    if w == h:
                        n["names"][i] = "Deleted member"
        write("notifications.json", notes)
        data = read("coupons.json", {"coupons": []})
        for c in data["coupons"]:
            for u in c["uses"]:
                if u["email"] == email:
                    u["email"] = tag  # keeps "one use per member" without keeping the address
        write("coupons.json", data)
        path = _path("events.jsonl")
        if cloud.ON:
            cloud.forget_events(email)
        elif os.path.exists(path):
            tmp = path + ".tmp"
            with open(path, encoding="utf-8") as f, open(tmp, "w", encoding="utf-8") as g:
                for line in f:
                    try:
                        e = json.loads(line)
                    except ValueError:
                        continue
                    if e.get("u") == email:
                        e["u"] = None
                    g.write(json.dumps(e, ensure_ascii=False) + "\n")
            os.replace(tmp, path)
