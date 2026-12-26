"""Admins, kept as one-way hashes: server/config.json never holds an admin's e-mail address in clear.

config.json:
  "admins": []                                          new admins: type the address here; the server replaces it
                                                        with its hash as soon as it reads the file (within seconds)
  "admin_hashes": {"salt": "<hex>", "hashes": [...]}    scrypt(lower-case address, salt): cannot be turned back
                                                        into the address; the server only checks "is this one of them?"

Each address seen is hashed once (scrypt costs ~50 ms, on purpose: guessing addresses against the list is slow)
and the result is kept in memory; known members are hashed in the background when the server starts (warm).

From the command line (python server/admins.py …):
  list              how many admins there are, and which known members (data/users.json) they are
  add <email>       make an address an admin
  remove <email>    remove an admin
  check <email>     is this address an admin?
With AUTOLAXY_STORE=supabase these commands change the admins of the online site (server/cloud.py).
"""
import hashlib
import json
import os
import secrets
import sys
import tempfile
import threading

import cloud   # online, config.json is kept with the data (path None below)

N, R, P = 2 ** 14, 8, 1        # scrypt cost: ~16 MB and ~50 ms for each address
_digests = {}                  # (salt, address) -> hash, for the life of the process
_lock = threading.Lock()


def norm(email):
    return str(email or "").strip().lower()


def digest(email, salt):
    key = (salt, email)
    d = _digests.get(key)
    if d is None:
        d = hashlib.scrypt(email.encode("utf-8"), salt=bytes.fromhex(salt), n=N, r=R, p=P, maxmem=64 * 1024 * 1024, dklen=32).hex()
        with _lock:
            if len(_digests) > 50000:
                _digests.clear()
            _digests[key] = d
    return d


class Admins:
    """What the server uses as cfg["admins"]: `email in admins`, len(admins). It holds no address."""

    def __init__(self, salt, hashes):
        self.salt, self.hashes = salt, frozenset(hashes)
        self.mark = hashlib.sha256((salt + "".join(sorted(hashes))).encode()).hexdigest()[:12]   # this list of admins

    def __contains__(self, email):
        e = norm(email)
        if not e or not self.hashes:
            return False
        if cloud.ON and (self.salt, e) not in _digests:
            if cloud.is_member(self.mark, e):
                return False
            if digest(e, self.salt) not in self.hashes:
                cloud.add_member(self.mark, e)
        return digest(e, self.salt) in self.hashes

    def __len__(self):
        return len(self.hashes)

    def __bool__(self):
        return bool(self.hashes)

    def among(self, emails):
        """The addresses of the list that are admins (to show the admin site who the admins are)."""
        return [e for e in emails if e in self]

    def warm(self, emails):
        """Hash these addresses now (a background thread at start-up), so pages need not wait for it later."""
        for e in emails:
            e = norm(e)
            if e:
                digest(e, self.salt)


def _write(path, data, newline):
    if path is None:
        return cloud.write_text("config.json", json.dumps(data))
    text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    if newline != "\n":
        text = text.replace("\n", newline)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".config-", suffix=".json")
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    os.replace(tmp, path)


def _read(path):
    if path is None:
        return json.loads(cloud.read_text("config.json") or "{}"), "\n"
    with open(path, encoding="utf-8", newline="") as f:
        text = f.read()
    return json.loads(text), ("\r\n" if "\r\n" in text else "\n")


_load_lock = threading.Lock()


def load(path, raw):
    """The admins of a config (raw = config.json as read). Addresses typed in clear in "admins" are hashed and
    config.json is written again without them."""
    with _load_lock:
        return _load(path, raw)


def _load(path, raw):
    block = raw.get("admin_hashes") if isinstance(raw.get("admin_hashes"), dict) else {}
    salt = block.get("salt") if isinstance(block.get("salt"), str) and len(block.get("salt")) >= 32 else ""
    hashes = [h for h in block.get("hashes", []) if isinstance(h, str)]
    plain = [norm(e) for e in raw.get("admins", []) if isinstance(e, str) and norm(e)]
    if path is None and not plain and not salt:
        return Admins("00" * 16, [])   # online, before the first copy of the data: no admin, nothing to write
    if plain or not salt:
        if not salt:
            salt, hashes = secrets.token_hex(16), []   # a new salt: hashes made with another one cannot be kept
        for e in plain:
            h = digest(e, salt)
            if h not in hashes:
                hashes.append(h)
        data, newline = _read(path)
        data["admins"] = []
        data["admin_hashes"] = {"salt": salt, "hashes": hashes}
        _write(path, data, newline)
        if plain:
            print(f"  {len(plain)} admin address(es) in server/config.json replaced by their hash.", flush=True)
    return Admins(salt, hashes)


def _cli(argv):
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = None if cloud.ON else os.path.join(root, "server", "config.json")
    if len(argv) < 1 or argv[0] not in ("list", "add", "remove", "check") or (argv[0] != "list" and len(argv) < 2):
        print(__doc__.split("From the command line")[1].strip())
        return 2
    data, newline = _read(path)
    admins = load(path, data)
    data, newline = _read(path)
    cmd, email = argv[0], norm(argv[1]) if len(argv) > 1 else ""
    if cmd == "list":
        try:
            if cloud.ON:
                users = list(json.loads(cloud.read_text("users.json") or "{}"))
            else:
                with open(os.path.join(root, "data", "users.json"), encoding="utf-8") as f:
                    users = list(json.load(f))
        except (OSError, ValueError):
            users = []
        known = admins.among(users)
        print(f"{len(admins)} admin(s). Known members among them: {', '.join(known) if known else 'none yet'}")
        if len(known) < len(admins):
            print(f"{len(admins) - len(known)} admin(s) have not signed in on this server yet.")
        return 0
    if cmd == "check":
        print("admin" if email in admins else "not an admin")
        return 0
    h = digest(email, admins.salt)
    hashes = list(admins.hashes)
    if cmd == "add":
        if h in hashes:
            print(f"{email} is already an admin.")
            return 0
        hashes.append(h)
    else:
        if h not in hashes:
            print(f"{email} is not an admin.")
            return 1
        hashes.remove(h)
    data["admins"] = []
    data["admin_hashes"] = {"salt": admins.salt, "hashes": hashes}
    _write(path, data, newline)
    print(f"{email} {'is now an admin' if cmd == 'add' else 'is no longer an admin'}. {len(hashes)} admin(s).")
    return 0


if __name__ == "__main__":
    sys.exit(_cli(sys.argv[1:]))
