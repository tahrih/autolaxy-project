"""Supabase Auth: who signed in (server side). Standard library only.

Sign-in itself happens in the browser (js/sb.js: Google, GitHub or e-mail address + password, all handled by Supabase;
only the log-in by username comes here first, password_login, because Supabase needs the e-mail address). The
browser then sends the Supabase access token once to POST /auth/supabase; server.py asks Supabase here whose token it
is and opens its own session (ax_sid), so the rest of the platform does not depend on Supabase.

config.json: "supabase": {"url": "https://xxxx.supabase.co", "anon_key": "…", "service_role_key": "…" (optional: only
used to delete the Supabase user when a member deletes their account; never sent to the browser)}.
"""
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

PROVIDERS = ("google", "github", "email")   # the sign-in ways the platform offers
_cache = {"t": 0, "key": None, "v": None}
_lock = threading.Lock()


def conf(cfg):
    """{url, anon_key, service_role_key} when Supabase is set up, else None."""
    s = cfg.get("supabase") or {}
    url = str(s.get("url") or "").strip().rstrip("/")
    if not url.startswith("https://") or not s.get("anon_key"):
        return None
    return {"url": url, "anon_key": s["anon_key"], "service_role_key": s.get("service_role_key") or ""}


def _call(url, key, method="GET", bearer=None, timeout=10):
    req = urllib.request.Request(url, method=method, headers={"apikey": key, "Accept": "application/json",
                                                              "User-Agent": "AUTOLAXY"})
    if bearer:
        req.add_header("Authorization", "Bearer " + bearer)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
    return json.loads(raw.decode()) if raw else {}


def user_from_token(cfg, token, method=""):
    """The member behind a Supabase access token: {email, name, picture, provider, sbid}, or None when the token is not
    valid, the e-mail address is not confirmed, or Supabase cannot be reached. method = the way the browser says it
    signed in (google|github|email), accepted only when it is one of this Supabase user's providers."""
    c = conf(cfg)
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


def password_login(cfg, email, password):
    """Checks an e-mail address and password with Supabase (the log-in by username, server.py /auth/login; a log-in
    by e-mail address goes from the browser to Supabase directly). Returns (access_token, None) or (None, error code:
    invalid_credentials, email_not_confirmed, over_request_rate_limit, unavailable). The password is only passed on."""
    c = conf(cfg)
    if not c:
        return None, "unavailable"
    req = urllib.request.Request(c["url"] + "/auth/v1/token?grant_type=password", method="POST",
                                 data=json.dumps({"email": email, "password": password}).encode(),
                                 headers={"apikey": c["anon_key"], "Content-Type": "application/json",
                                          "Accept": "application/json", "User-Agent": "AUTOLAXY"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            tok = json.loads(r.read().decode() or "{}").get("access_token")
        return (tok, None) if tok else (None, "unavailable")
    except urllib.error.HTTPError as e:
        try:
            j = json.loads(e.read().decode() or "{}")
        except ValueError:
            j = {}
        code = j.get("error_code") or j.get("code") or ""
        if code in ("email_not_confirmed", "over_request_rate_limit") or e.code == 429:
            return None, code or "over_request_rate_limit"
        return None, "invalid_credentials" if e.code in (400, 401, 422) else "unavailable"
    except (urllib.error.URLError, ValueError, OSError):
        return None, "unavailable"


def end_session(cfg, token):
    """Ends the Supabase session made by password_login (the platform keeps its own). Best effort."""
    c = conf(cfg)
    if c and token:
        try:
            _call(c["url"] + "/auth/v1/logout?scope=local", c["anon_key"], "POST", bearer=token, timeout=5)
        except (urllib.error.URLError, ValueError, OSError):
            pass


def settings(cfg):
    """Which sign-in ways are switched on in Supabase: {google, github, email} (all False when Supabase is not set up or
    cannot be reached). Asked at most every 5 minutes."""
    c = conf(cfg)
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


def delete_user(cfg, sbid):
    """Deletes the Supabase user (account deletion). Needs service_role_key; True when done."""
    c = conf(cfg)
    if not c or not c["service_role_key"] or not sbid:
        return False
    k = c["service_role_key"]
    try:
        _call(f"{c['url']}/auth/v1/admin/users/{urllib.parse.quote(sbid, safe='')}", k, "DELETE",
              bearer=k if k.startswith("eyJ") else None)   # the older JWT keys go in Authorization too
        return True
    except (urllib.error.URLError, ValueError, OSError):
        return False
