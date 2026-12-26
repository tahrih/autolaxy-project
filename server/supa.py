"""Supabase Auth: who signed in (server side). Standard library only.

Every call to Supabase is made here: the browser (js/sb.js) only talks to this server (POST /auth/..., server.py
auth_post) and never gets the project's keys. Supabase checks who the person is (Google, GitHub, or e-mail address +
password), then server.py opens its own session (ax_sid), so the rest of the platform does not depend on Supabase.

The keys are in .env.local in the project folder (git-ignored, never served; a change of the file needs no restart). A host
that has no such file (Vercel) gives them as environment variables; the file wins:
    SUPABASE_URL               https://xxxx.supabase.co
    SUPABASE_ANON_KEY          the anon or publishable key
    SUPABASE_SERVICE_ROLE_KEY  optional: only used to delete the Supabase user when a member deletes their account
"""
import base64
import hashlib
import json
import os
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

ENV_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env.local")
ENV_NAMES = {"url": "SUPABASE_URL", "anon_key": "SUPABASE_ANON_KEY", "service_role_key": "SUPABASE_SERVICE_ROLE_KEY"}
PROVIDERS = ("google", "github", "email")   # the sign-in ways the platform offers
_cache = {"t": 0, "key": None, "v": None}
_lock = threading.Lock()
_file = {"m": None, "v": {}}   # .env.local as read last


class SupaError(Exception):
    """Supabase said no: its error code (js/sb.js has the texts), its message and the HTTP status to answer with."""
    def __init__(self, code, message="", status=400):
        super().__init__(message or code)
        self.code, self.message, self.status = code, message or "Sign-in is not available at the moment. Please try again.", status


def _env_file():
    """The SUPABASE_… lines of .env.local (the file's other secrets are left alone), read again when it changes."""
    try:
        m = (ENV_PATH, os.path.getmtime(ENV_PATH))
        if m != _file["m"]:
            found = {}
            with open(ENV_PATH, encoding="utf-8-sig") as f:
                for line in f:
                    name, eq, value = line.strip().removeprefix("export ").partition("=")
                    if eq and name.strip() in ENV_NAMES.values():
                        value = value.strip()
                        quoted = len(value) > 1 and value[0] == value[-1] and value[0] in "\"'"
                        found[name.strip()] = value[1:-1] if quoted else value.split(" #")[0].strip()
            _file.update(m=m, v=found)
        return _file["v"]
    except OSError:
        return {}


def conf():
    """{url, anon_key, service_role_key} when Supabase is set up, else None."""
    saved = _env_file()
    c = {k: (saved.get(name) or os.environ.get(name) or "").strip() for k, name in ENV_NAMES.items()}
    c["url"] = c["url"].rstrip("/")
    return c if c["url"].startswith("https://") and c["anon_key"] else None


def missing():
    """The names of the keys that are not set (all three are needed when the data is in Supabase)."""
    saved = _env_file()
    return [n for n in ENV_NAMES.values() if not (saved.get(n) or os.environ.get(n) or "").strip()]


def _call(url, key, method="GET", bearer=None, timeout=10):
    req = urllib.request.Request(url, method=method, headers={"apikey": key, "Accept": "application/json",
                                                              "User-Agent": "AUTOLAXY"})
    if bearer:
        req.add_header("Authorization", "Bearer " + bearer)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
    return json.loads(raw.decode()) if raw else {}


def user_from_token(token, method=""):
    """The member behind a Supabase access token: {email, name, picture, provider, sbid}, or None when the token is not
    valid, the e-mail address is not confirmed, or Supabase cannot be reached. method = the way they
    signed in (google|github|email), accepted only when it is one of this Supabase user's providers."""
    c = conf()
    if not c or not isinstance(token, str) or not 20 < len(token) < 8000:
        return None
    try:
        u = _call(c["url"] + "/auth/v1/user", c["anon_key"], bearer=token)
    except (urllib.error.URLError, ValueError, OSError):
        return None
    email = str(u.get("email") or "").strip().lower()
    if not email or not u.get("id") or not (u.get("email_confirmed_at") or u.get("confirmed_at")):
        return None
    app, meta = u.get("app_metadata") or {}, u.get("user_metadata") or {}
    known = [p for p in (app.get("providers") or [app.get("provider")]) if p]
    provider = method if method in known else (app.get("provider") or "email")
    if provider not in PROVIDERS:
        provider = "email"
    s = lambda k, n=60: str(meta.get(k) or "").strip()[:n]
    first, last = s("first_name"), s("last_name")   # from the Get started form (js/app.js signInPage)
    return {"email": email, "name": (f"{first} {last}".strip() or s("full_name", 120) or s("name", 120) or s("user_name")
                                     or email.split("@")[0]),
            "first": first, "last": last, "username": s("username", 20) or (s("user_name", 20) if provider == "github" else ""),
            "picture": str(meta.get("avatar_url") or meta.get("picture") or "")[:500] if provider != "email" else "",
            "provider": provider, "sbid": str(u["id"])}


def _ask(path, body, bearer=None, method="POST", back=""):
    """A sign-in call to Supabase: its JSON answer. Raises SupaError. back = the site's address, for the e-mails' links."""
    c = conf()
    if not c:
        raise SupaError("unavailable", status=503)
    url = c["url"] + "/auth/v1/" + path
    if back:
        url += ("&" if "?" in url else "?") + urllib.parse.urlencode({"redirect_to": back})
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode(), headers={
        "apikey": c["anon_key"], "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "AUTOLAXY"})
    if bearer:
        req.add_header("Authorization", "Bearer " + bearer)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            j = json.loads(e.read().decode() or "{}")
        except (ValueError, OSError):
            j = {}
        if e.code == 429:
            code = str(j.get("error_code") or "")
            raise SupaError(code if code.startswith("over_") else "over_request_rate_limit", str(j.get("msg") or ""), 429)
        if e.code >= 500:
            raise SupaError("unavailable", status=503)
        raise SupaError(str(j.get("error_code") or j.get("error") or "refused"),
                        str(j.get("msg") or j.get("error_description") or ""), 400)
    except (urllib.error.URLError, ValueError, OSError):
        raise SupaError("unavailable", status=503)


def _token(answer):
    if not answer.get("access_token"):
        raise SupaError("unavailable", status=503)
    return answer["access_token"]


def password_login(email, password):
    """Checks an e-mail address and password with Supabase: an access token. The password is only passed on."""
    try:
        return _token(_ask("token?grant_type=password", {"email": email, "password": password}))
    except SupaError as e:
        if e.code == "invalid_grant":   # the name older versions of Supabase Auth use
            raise SupaError("invalid_credentials", e.message, 400)
        raise


def sign_up(email, password, data, back):
    """Creates the account; data (name, username, language) is kept by Supabase with it. With "Confirm email" on, Supabase
    sends the confirmation e-mail: None; else an access token."""
    r = _ask("signup", {"email": email, "password": password, "data": data}, back=back)
    if r.get("access_token"):
        return r["access_token"]
    user = r.get("user") or r
    if user.get("identities") == []:   # an address that already has an account: answered like a success, no e-mail sent
        raise SupaError("user_already_exists", "An account with this e-mail address already exists. Log in instead.")
    return None


def resend(email, back):
    """Sends the confirmation e-mail of a new account again."""
    _ask("resend", {"type": "signup", "email": email}, back=back)


def forgot(email, back):
    """Sends the e-mail to choose a new password."""
    _ask("recover", {"email": email}, back=back)


def verify_link(token_hash, kind):
    """The link of one of Supabase's e-mails (kind email|signup|magiclink|recovery), usable once: an access token."""
    try:
        return _token(_ask("verify", {"token_hash": token_hash, "type": kind}))
    except SupaError as e:
        if e.status == 400:
            raise SupaError("otp_expired", "This link is not valid any more. Ask for a new one.")
        raise


def set_password(token, password):
    _ask("user", {"password": password}, bearer=token, method="PUT")


def oauth_start(provider, back):
    """Google or GitHub: (the address to send the browser to, the PKCE secret to keep until it comes back)."""
    c = conf()
    if not c:
        raise SupaError("unavailable", status=503)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return c["url"] + "/auth/v1/authorize?" + urllib.parse.urlencode({
        "provider": provider, "redirect_to": back, "code_challenge": challenge, "code_challenge_method": "s256"}), verifier


def oauth_finish(code, verifier):
    """The return from Google or GitHub (?code=): an access token."""
    return _token(_ask("token?grant_type=pkce", {"auth_code": code, "code_verifier": verifier}))


def end_session(token):
    """Ends the Supabase session of a sign-in (the platform keeps its own). Best effort."""
    c = conf()
    if c and token:
        try:
            _call(c["url"] + "/auth/v1/logout?scope=local", c["anon_key"], "POST", bearer=token, timeout=5)
        except (urllib.error.URLError, ValueError, OSError):
            pass


def settings():
    """Which sign-in ways are switched on in Supabase: {google, github, email} (all False when Supabase is not set up or
    cannot be reached). Asked at most every 5 minutes."""
    c = conf()
    off = {p: False for p in PROVIDERS}
    if not c:
        return off
    key = (c["url"], c["anon_key"])
    with _lock:
        if _cache["key"] == key and time.time() - _cache["t"] < 300:
            return _cache["v"]
    try:
        ext = _call(c["url"] + "/auth/v1/settings", c["anon_key"]).get("external") or {}
        v = {p: bool(ext.get(p)) for p in PROVIDERS}
    except (urllib.error.URLError, ValueError, OSError):
        v = off   # try again sooner
        with _lock:
            _cache.update(t=time.time() - 240, key=key, v=v)
        return v
    with _lock:
        _cache.update(t=time.time(), key=key, v=v)
    return v


def delete_user(sbid):
    """Deletes the Supabase user (account deletion). Needs SUPABASE_SERVICE_ROLE_KEY; True when done."""
    c = conf()
    if not c or not c["service_role_key"] or not sbid:
        return False
    k = c["service_role_key"]
    try:
        _call(f"{c['url']}/auth/v1/admin/users/{urllib.parse.quote(sbid, safe='')}", k, "DELETE",
              bearer=k if k.startswith("eyJ") else None)   # the older JWT keys go in Authorization too
        return True
    except (urllib.error.URLError, ValueError, OSError):
        return False
