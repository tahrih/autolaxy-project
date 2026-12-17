"""AUTOLAXY server: static files + sign-in with Google, GitHub or an e-mailed link + full-access e-mail list.

Standard library only. Run from the project folder:
    python server/server.py
Settings live in server/config.json (created from config.example.json on first run).
"""
import http.cookies
import json
import os
import re
import secrets
import shutil
import sys
import threading
import time
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import datastore as ds  # noqa: E402
import pages  # noqa: E402
import news  # noqa: E402
import sims  # noqa: E402
import community  # noqa: E402
import supa  # noqa: E402
import social  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER_DIR = os.path.join(ROOT, "server")
CONFIG_PATH = os.path.join(SERVER_DIR, "config.json")
TRACK_LIMIT = 120  # events per visitor-IP per minute
# When the Python files this server runs were last changed: scripts/dev.mjs compares it with the files on disk and
# says so when a server that is already running is older than them (Python changes need a restart).
CODE_TIME = int(max(os.path.getmtime(os.path.join(SERVER_DIR, f)) for f in os.listdir(SERVER_DIR) if f.endswith(".py")))

# The only static files that are served. Everything else in the project folder (server, data, the Next.js
# files, node_modules...) stays private, also when a new file or folder is added.
PUBLIC_DIRS = ("/css/", "/js/", "/assets/", "/uploads/")
PUBLIC_PAGE_RE = re.compile(r"/([a-z0-9-]+\.html)?")  # home, admin.html and the information pages
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
SESSION_TTL = 30 * 24 * 3600  # members stay logged in for 30 days
lock = threading.Lock()
sessions = {}   # sha256(sid) -> {"user": {...}, "exp": ts}; also saved in data/sessions.json
hits = {}       # (bucket, client ip or account) -> [window_start, count]  (memory only, never written to disk)

# Rate limits: (requests, seconds). Stops guessing coupon codes, sign-in floods and spam.
LIMITS = {
    "track": (TRACK_LIMIT, 60), "redeem": (8, 600), "auth": (30, 600), "login": (10, 600), "state": (240, 60),
    "post": (12, 600), "comment": (10, 600), "vote": (120, 600), "review": (10, 600), "exam": (30, 600), "verify": (60, 60),
    "account": (10, 600), "contact": (5, 3600), "report": (20, 3600), "apikey": (300, 600), "apibad": (20, 600),
}


# Uploaded simulators (/sims/<id>.html) run in a sandbox: an origin of their own, so they cannot use the visitor's
# session, storage or the platform's API, also when the file is opened directly. Same rights as the <iframe sandbox>
# of js/app.js simPage.
SIM_SANDBOX = ("sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox "
               "allow-downloads allow-pointer-lock")
SIM_SIGN_IN = ('<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Members only</title>'
               '<body style="font-family:system-ui,sans-serif;padding:2rem;text-align:center;color:#555">'
               '<p>Simulators are for members. Log in or create a free account to open them.</p></body></html>')
SIM_LOCKED = ('<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Premium simulator</title>'
              '<body style="font-family:system-ui,sans-serif;padding:2rem;text-align:center;color:#555">'
              '<p>This simulator is part of Premium. Log in with a Premium account to open it.</p></body></html>')


# ---------------------------------------------------------------- config & data
def load_config():
    if not os.path.exists(CONFIG_PATH):
        shutil.copy(os.path.join(SERVER_DIR, "config.example.json"), CONFIG_PATH)
        print("Created server/config.json from config.example.json")
    with open(CONFIG_PATH, encoding="utf-8") as f:
        cfg = json.load(f)
    cfg["admins"] = [e.strip().lower() for e in cfg.get("admins", []) if e.strip()]
    return cfg


# ---------------------------------------------------------------- request handler
class Handler(SimpleHTTPRequestHandler):
    server_version = "Autolaxy/1.0"
    # Windows takes file types from the registry, where another program may have changed the one for PDFs.
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".pdf": "application/pdf"}

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    # ---- helpers
    def cfg(self):
        # Re-read config.json when it changes, so new admins work without a restart.
        try:
            m = os.path.getmtime(CONFIG_PATH)
            if m != getattr(self.server, "cfg_mtime", None):
                self.server.cfg, self.server.cfg_mtime = load_config(), m
        except (OSError, ValueError) as e:
            self.log_message("config.json not reloaded: %s", e)
        return self.server.cfg

    def blocked(self, path):
        p = urllib.parse.unquote(path).replace("\\", "/").lower()
        if "/." in p:
            return True
        if PUBLIC_PAGE_RE.fullmatch(p):
            return False
        return not p.startswith(PUBLIC_DIRS) or p.endswith("/")  # no folder listings

    def base_url(self):
        return self.cfg().get("base_url", "http://localhost:8000").rstrip("/")

    def https(self):
        return self.base_url().startswith("https://")

    def client_ip(self):
        # Behind a reverse proxy (HTTPS hosting) every request comes from the proxy; it passes the visitor's address on.
        fwd = self.headers.get("X-Forwarded-For")
        if self.cfg().get("behind_proxy") and fwd:
            return fwd.split(",")[-1].strip()
        return self.client_address[0]

    def limited(self, bucket, who=None):
        """True (and a 429 answer sent) when this visitor or account made too many requests of this kind."""
        n, window = LIMITS[bucket]
        now = time.time()
        key = (bucket, who or self.client_ip())
        with lock:
            if len(hits) > 20000:
                for k in [k for k, w in hits.items() if now - w[0] > 3600]:
                    del hits[k]
            w = hits.get(key)
            if not w or now - w[0] > window:
                w = hits[key] = [now, 0]
            w[1] += 1
            over = w[1] > n
        if over:
            self.send_json({"error": "Too many attempts. Please wait a few minutes and try again."}, 429,
                           [("Retry-After", str(int(window - (now - w[0])) + 1))])
        return over

    def cookie(self, name, value, max_age, path="/"):
        # Secure: only sent over HTTPS, set automatically when base_url starts with https://
        return ("Set-Cookie", f"{name}={value}; Path={path}; HttpOnly; SameSite=Lax; Max-Age={max_age}"
                              + ("; Secure" if self.https() else ""))

    def cookies(self):
        c = http.cookies.SimpleCookie()
        try:
            c.load(self.headers.get("Cookie", ""))
        except http.cookies.CookieError:
            pass
        return c

    def session(self):
        sid = self.cookies().get("ax_sid")
        if not sid:
            return None, None
        key = ds._sid_hash(sid.value)
        with lock:
            s = sessions.get(key)
            if s and s["exp"] > time.time():
                return sid.value, s
            if sessions.pop(key, None):
                ds.save_sessions(sessions)
        return None, None

    def send_json(self, obj, status=200, extra_headers=None):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra_headers or []):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def send_page(self, path):
        """The home page and the information pages (/about.html…), written by pages.py. False when path is neither."""
        m = re.fullmatch(r"/([a-z0-9-]{2,40})\.html", path)
        if path in ("/", "/index.html"):
            text = pages.render_home()
        elif m and m.group(1) not in pages.RESERVED:
            text = pages.render(m.group(1), drafts=self.me_email() in self.cfg()["admins"])
        else:
            return False
        if text is None:
            self.send_error(404)
            return True
        body = text.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        return True

    def send_seo(self, path):
        """News articles as their own pages (/news/<id>), the sitemap, robots.txt and the RSS feed of the news.
        False when path is none of them."""
        base = self.base_url()
        m = re.fullmatch(r"/news/([a-z0-9-]{1,80})", path)
        if path in ("/news", "/news/"):
            self.redirect("/#/news")
            return True
        if path == "/robots.txt":
            body, ctype = news.robots(base), "text/plain; charset=utf-8"
        elif path == "/sitemap.xml":
            body, ctype = news.sitemap(base), "application/xml; charset=utf-8"
        elif path == "/news/feed.xml":
            body, ctype = news.rss(base), "application/rss+xml; charset=utf-8"
        elif m:
            body, ctype = news.render_article(m.group(1), base, self.me_email() in self.cfg()["admins"]), "text/html; charset=utf-8"
            if body is None:
                self.send_error(404)
                return True
        else:
            return False
        data = body.encode()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)
        return True

    def send_sim(self, sid):
        """A simulator's HTML file in the visitor's language (?lang=; ?file= one language's file, for the admin's
        preview), for the frame of the simulator page (server/sims.py). Hidden ones only for admins; Premium ones only
        for members with full access or a Premium/Pro plan."""
        s = sims.get(sid)
        email = self.registered()
        admin = email in self.cfg()["admins"]
        if not s or not (s.get("published") or admin):
            return self.send_error(404)
        if not email:   # members only
            return self.send_html(SIM_SIGN_IN, 401)
        if not s.get("free") and not admin and not self.premium(email):
            return self.send_html(SIM_LOCKED, 403)
        q = self.query()
        text = sims.page(s, q.get("lang", "en"), q.get("theme", "dark"), q.get("file"))
        if text is None:
            return self.send_error(404)
        return self.send_html(text, 200, [("Content-Security-Policy", SIM_SANDBOX)])

    def premium(self, email):
        """Full access (admin, access list, coupon) or a Premium/Pro plan chosen on the Pricing page."""
        if not email:
            return False
        if ds.access_info(email, self.cfg()["admins"])["fullAccess"]:
            return True
        return (ds.learner_state(email) or {}).get("plan") in ("premium", "pro")

    def send_html(self, text, status=200, extra_headers=None):
        body = text.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for k, v in (extra_headers or []):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, url, extra_headers=None):
        self.send_response(302)
        self.send_header("Location", url)
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra_headers or []):
            self.send_header(k, v)
        self.end_headers()

    def read_json(self, limit=10000):
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            return None
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return None

    def is_api_call(self):
        # Browsers only send this custom header from our own scripts (blocks cross-site form posts).
        return self.headers.get("X-Requested-With") == "autolaxy"

    def me(self, s):
        if not s:
            return {"user": None}
        u = s["user"]
        ds.touch_user(u)
        admins = self.cfg()["admins"]
        prof = ds.profile(u["email"])
        return {"user": u, "admin": u["email"] in admins, "registered": prof is not None, "profile": prof,
                **ds.access_info(u["email"], admins)}

    def start_session(self, user):
        ds.touch_user(user, force=True)
        sid = secrets.token_urlsafe(32)
        with lock:
            now = time.time()
            for k in [k for k, v in sessions.items() if v["exp"] <= now]:
                del sessions[k]
            sessions[ds._sid_hash(sid)] = {"user": user, "exp": now + SESSION_TTL}
            ds.save_sessions(sessions)
        return self.cookie("ax_sid", sid, SESSION_TTL)

    def drop_sessions(self, email):
        with lock:
            for k in [k for k, v in sessions.items() if v["user"]["email"] == email]:
                del sessions[k]
            ds.save_sessions(sessions)

    def me_email(self):
        _, s = self.session()
        return s["user"]["email"] if s else None

    def registered(self):
        """The e-mail of a signed-in visitor who finished creating their account (or an admin), else None. Visitors who
        are not members see the home page, the news and the pricing only (js/app.js GUEST_PAGES)."""
        email = self.me_email()
        return email if email and (email in self.cfg()["admins"] or ds.profile(email)) else None

    def member(self):
        """(email, is_admin) of the signed-in member, or sends 401 and returns (None, False)."""
        _, s = self.session()
        if not s:
            self.send_json({"error": "Please sign in first."}, 401)
            return None, False
        email = s["user"]["email"]
        return email, email in self.cfg()["admins"]

    def guarded(self, fn, *a):
        """Runs a data-layer call and turns its errors into JSON answers."""
        try:
            return fn(*a)
        except PermissionError as e:
            self.send_json({"error": str(e)}, 403)
        except LookupError as e:
            self.send_json({"error": str(e)}, 404)
        except (ValueError, TypeError) as e:
            self.send_json({"error": str(e)}, 400)
        return Ellipsis  # marks "answer already sent"

    # ---- routing
    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/me":
            return self.send_json(self.me(self.session()[1]))
        if path == "/api/username":   # ?u= : is this username valid and free? &first= &last= &hint= : free ones to suggest
            if self.limited("verify"):
                return
            q, email = self.query(), self.me_email()
            names = [str(q.get(k) or "")[:60] for k in ("first", "last", "hint")]
            if not q.get("u"):
                return self.send_json({"ok": False, "suggestions": ds.suggest_usernames(*names, email=email)})
            try:
                return self.send_json({"ok": True, "username": ds.check_username(q.get("u"), email)})
            except ValueError as e:
                return self.send_json({"ok": False, "error": str(e), "suggestions": ds.suggest_usernames(*names, email=email)})
        if path == "/api/config":
            c = self.cfg()
            sb = supa.conf(c)
            return self.send_json({**supa.settings(c), "supabase": sb and {"url": sb["url"], "anonKey": sb["anon_key"]}, "code": CODE_TIME})
        if path == "/api/courses":
            cs = ds.courses()   # visitors who are not members get the cards only: no lesson text, no questions
            return self.send_json({"courses": cs if self.registered() else ds.course_outlines(cs), "home": ds.home_courses(),
                                   "homeCount": ds.home_count()})
        if path == "/api/news":
            return self.send_json({"articles": news.public_list(), "homeCount": news.home_count()})
        if path == "/api/sims":  # the Simulators page (admins also get the hidden ones)
            return self.send_json({"sims": sims.public_list(self.me_email() in self.cfg()["admins"])})
        m = re.fullmatch(r"/api/news/([\w-]{1,80})/comments", path)
        if m:  # comments of a published article (anyone can read them)
            if self.guarded(news.public_get, m.group(1)) is Ellipsis:
                return
            me = self.me_email()
            return self.send_json(ds.comments_for(m.group(1), me, me in self.cfg()["admins"]))
        m = re.fullmatch(r"/api/news/([\w-]{1,80})", path)
        if m:  # admins can open drafts and scheduled articles (preview)
            a = self.guarded(news.public_get, m.group(1), self.me_email() in self.cfg()["admins"])
            return None if a is Ellipsis else self.send_json({"article": a})
        if path.startswith("/api/v1/"):
            return self.automation(path)
        if path.startswith("/api/community"):
            if not self.registered():
                return self.send_json({"error": "Log in to see the community."}, 401)
            return self.community_get(path)
        if path == "/api/reviews":
            return self.send_json({"reviews": ds.reviews_for(self.query().get("course", ""), self.me_email())})
        m = re.fullmatch(r"/api/verify/([\w-]{1,20})", path)
        if m:
            if self.limited("verify"):
                return
            c = ds.verify_certificate(m.group(1))
            return self.send_json({"certificate": c}, 200 if c else 404)
        if path in ("/api/state", "/api/account/export", "/api/notifications"):
            email, _ = self.member()
            if not email:
                return
            if path == "/api/state":
                return self.send_json({"state": ds.state_for(email)})
            if path == "/api/notifications":   # replies to and likes of the member's comments (js/notify.js)
                return self.send_json(ds.notifications(email))
            if self.limited("account", email):
                return
            return self.send_json({**ds.export_account(email), **community.export(email)}, extra_headers=[
                ("Content-Disposition", 'attachment; filename="autolaxy-my-data.json"')])
        if path.startswith("/api/admin/"):
            return self.admin_get(path)
        if self.send_seo(path):
            return None
        m = re.fullmatch(r"/sims/([a-z0-9-]{2,40})\.html", path)
        if m:
            return self.send_sim(m.group(1))
        if self.blocked(path):
            return self.send_error(404)
        return None if self.send_page(path) else super().do_GET()

    def do_HEAD(self):
        path = urllib.parse.urlsplit(self.path).path
        if self.send_seo(path):
            return None
        if self.blocked(path) or path.startswith(("/api", "/auth")):
            return self.send_error(404)
        return None if self.send_page(path) else super().do_HEAD()

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        if path.startswith("/api/v1/"):  # automation tools: an API key instead of the session cookie
            return self.automation(path)
        if not self.is_api_call():
            return self.send_json({"error": "Forbidden"}, 403)
        if path == "/auth/logout":
            sid, _ = self.session()
            if sid:
                with lock:
                    sessions.pop(ds._sid_hash(sid), None)
                    ds.save_sessions(sessions)
            return self.send_json({"ok": True}, extra_headers=[self.cookie("ax_sid", "", 0)])
        if path == "/auth/supabase":   # {token, method}: signed in with Supabase (js/sb.js) → the platform's own session
            if self.limited("auth"):
                return
            body = self.read_json() or {}
            user = supa.user_from_token(self.cfg(), body.get("token"), str(body.get("method") or ""))
            if not user:
                return self.send_json({"error": "The sign-in could not be confirmed. Please try again."}, 401)
            return self.send_json(self.me({"user": user}), extra_headers=[self.start_session(user)])
        if path == "/auth/login":   # {username, password}: log in by username (js/sb.js signInName); Supabase needs the
            body = self.read_json() or {}   # e-mail address, which stays here (never sent to the browser)
            name = str(body.get("username") or "").strip().lstrip("@").lower()[:40]
            if self.limited("login") or self.limited("login", "u:" + name):   # per visitor and per username
                return
            pw = body.get("password")
            email = ds.email_for_username(name) if isinstance(pw, str) and 0 < len(pw) <= 200 else None
            token, err = supa.password_login(self.cfg(), email, pw) if email else (None, "invalid_credentials")
            user = supa.user_from_token(self.cfg(), token, "email") if token else None
            if token:
                supa.end_session(self.cfg(), token)
            if user:
                return self.send_json(self.me({"user": user}), extra_headers=[self.start_session(user)])
            msg, status = {
                "invalid_credentials": ("Wrong username or password.", 401),
                "email_not_confirmed": ("Confirm your e-mail address first: open the link we sent you.", 403),
                "over_request_rate_limit": ("Too many tries. Please wait a few minutes and try again.", 429),
            }.get(err, ("Sign-in is not available at the moment. Please try again.", 503))
            return self.send_json({"error": msg, "code": err or "unavailable"}, status)
        if path == "/api/track":
            return self.track()
        if path == "/api/contact":
            if self.limited("contact"):
                return
            body = self.read_json(20000)
            if not isinstance(body, dict):
                return self.send_json({"error": "Request too large or not valid JSON."}, 400)
            return None if self.guarded(ds.add_message, body) is Ellipsis else self.send_json({"ok": True})
        if path.startswith("/api/admin/"):
            return self.admin_post(path)
        if path.startswith(("/api/state", "/api/certificate", "/api/community/", "/api/reviews", "/api/account", "/api/news/", "/api/notifications")):
            return self.member_post(path)
        if path in ("/api/profile", "/api/redeem"):
            _, s = self.session()
            if not s:
                return self.send_json({"error": "Please sign in first."}, 401)
            body = self.read_json() or {}
            if path == "/api/profile":
                if self.guarded(ds.set_profile, s["user"]["email"], body) is Ellipsis:
                    return
                return self.send_json({"ok": True})
            if self.limited("redeem") or self.limited("redeem", s["user"]["email"]):
                return
            try:
                days = ds.redeem(s["user"]["email"], body.get("code"))
            except ValueError as e:
                return self.send_json({"error": str(e)}, 400)
            return self.send_json({"days": days, **self.me(s)})
        return self.send_json({"error": "Not found"}, 404)

    def member_post(self, path):
        """Signed-in members: progress sync, exams, forum, reviews, their own data."""
        email, admin = self.member()
        if not email:
            return
        body = self.read_json(800000 if path == "/api/state" else 60000 if path.startswith("/api/community/") else 20000)
        if body is None:
            return self.send_json({"error": "Request too large or not valid JSON."}, 400)
        g = self.guarded
        if path == "/api/state":
            if self.limited("state", email):
                return
            # A page left open from another account must not save its progress into this one.
            owner = body.get("account")
            if owner and str(owner).lower() != email.lower():
                return self.send_json({"error": "Signed in with another account."}, 409)
            return self.send_json({"state": ds.save_state(email, body)})
        if path == "/api/certificate":
            if self.limited("exam", email):
                return
            if not ds.name_confirmed(email):   # checked before grading: no attempt is used
                return self.send_json({"error": "Confirm your name first: it is printed on your certificates.", "confirm": True}, 403)
            cid, lang = str(body.get("course", "")), str(body.get("lang", "en"))
            try:
                r = g(ds.grade_exam, email, cid, lang, body.get("answers"), admin)
            except ds.TooSoon as e:  # every try used: the member waits (tries: the times, for the browser's countdown)
                return self.send_json({"error": str(e), "tries": e.tries, "wait": max(0, int((e.until - time.time() * 1000) / 1000))}, 429)
            if r is Ellipsis:
                return
            score, cert = r
            tries = ds.exam_tries(email, cid, lang)
            return self.send_json({"score": score, "pass": cert is not None, "tries": tries,
                                   "left": ds.attempts(tries, ds.EXAM_WAIT)[0] if cert is None else ds.TRIES,
                                   "certificate": cert and {"id": cert["id"], "date": cert["date"], "score": cert.get("score")}})
        if path.startswith("/api/community/"):
            return self.community_post(path, email, admin, body)
        m = re.fullmatch(r"/api/news/([\w-]{1,80})/comments(?:/(\w{1,20})/like)?", path)
        if m:  # a comment or a reply (body: {body, parent}), or a like (given or taken back)
            aid, cid = m.groups()
            if self.limited("vote" if cid else "comment", email):
                return
            a = g(news.public_get, aid)   # published articles only
            if a is Ellipsis:
                return
            done = g(ds.like_comment, email, aid, cid, a["title"]) if cid else g(ds.add_comment, email, aid, body, a["title"])
            if done is Ellipsis:
                return
            return self.send_json(ds.comments_for(aid, email, admin))
        if path == "/api/notifications":   # {read: [ids] | "all"}
            if self.limited("vote", email):
                return
            return self.send_json(ds.read_notifications(email, body.get("read")))
        if path == "/api/reviews":
            if self.limited("review", email):
                return
            if g(ds.save_review, email, body) is Ellipsis:
                return
            return self.send_json({"reviews": ds.reviews_for(str(body.get("course", "")), email)})
        if path == "/api/account/confirm-name":   # {name}: the member checked their name on the site and confirms it
            if self.limited("account", email):
                return
            if g(ds.confirm_name, email, body.get("name")) is Ellipsis:
                return
            return self.send_json({"ok": True, "confirmed": int(time.time())})
        if path == "/api/account/delete":
            if self.limited("account", email):
                return
            if str(body.get("confirm", "")).strip().lower() != email:
                return self.send_json({"error": "Type your e-mail address to confirm."}, 400)
            supa.delete_user(self.cfg(), ds.user_record(email).get("sbid"))
            ds.delete_account(email)
            community.forget(email)
            self.drop_sessions(email)
            return self.send_json({"ok": True}, extra_headers=[self.cookie("ax_sid", "", 0)])
        return self.send_json({"error": "Not found"}, 404)

    def do_DELETE(self):
        path = urllib.parse.urlsplit(self.path).path
        if path.startswith("/api/v1/"):
            return self.automation(path)
        if not self.is_api_call():
            return self.send_json({"error": "Forbidden"}, 403)
        if path.startswith("/api/admin/"):
            return self.admin_delete(path)
        m = re.fullmatch(r"/api/news/([\w-]{1,80})/comments/(\w{1,20})", path)
        if m:  # the author of a comment, or an admin
            email, admin = self.member()
            if not email:
                return
            if self.guarded(ds.delete_comment, email, admin, *m.groups()) is Ellipsis:
                return
            return self.send_json(ds.comments_for(m.group(1), email, admin))
        m = re.fullmatch(r"/api/community/thread/(\w{1,20})", path)
        if m or path == "/api/reviews":
            email, admin = self.member()
            if not email:
                return
            q = self.query()
            if m:
                if self.guarded(community.delete, email, admin, m.group(1), q.get("reply") or None) is Ellipsis:
                    return
                return self.send_json({"ok": True})
            if self.guarded(ds.delete_review, email, admin, q.get("course", ""), q.get("id", "")) is Ellipsis:
                return
            return self.send_json({"reviews": ds.reviews_for(q.get("course", ""), email)})
        return self.send_json({"error": "Not found"}, 404)

    def query(self):
        return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.path).query))

    # ---- community (server/community.py)
    def own_host(self):
        return urllib.parse.urlsplit(self.base_url()).hostname or ""

    def community_get(self, path):
        """GET /api/community (communities, my standing, top members, rules), /api/community/feed?space=&kind=&sort=&q=
        &joined=1&author=&page=&per=, /api/community/thread/<id>, /api/community/member/<h>. Members only."""
        me = self.me_email()
        admins = self.cfg()["admins"]
        admin = me in admins
        if path == "/api/community":
            return self.send_json(community.overview(me, admin, admins))
        if path == "/api/community/feed":
            return self.send_json(community.feed(me, admin, admins, self.query()))
        m = re.fullmatch(r"/api/community/(thread|member)/(\w{1,20})", path)
        if not m:
            return self.send_json({"error": "Not found"}, 404)
        if m.group(1) == "thread":
            r = self.guarded(community.thread_out, m.group(2), me, admin, admins)
        else:
            r = self.guarded(community.member, m.group(2), me, admin, admins)
        return None if r is Ellipsis else self.send_json(r)

    def community_post(self, path, email, admin, body):
        """POST /api/community/<action>: post, edit, reply, vote, accept, follow, join, propose, report."""
        action = path[len("/api/community/"):]
        bucket = {"post": "post", "edit": "post", "reply": "post", "propose": "post", "report": "report"}.get(action, "vote")
        if action not in ("post", "edit", "reply", "vote", "accept", "follow", "join", "propose", "report"):
            return self.send_json({"error": "Not found"}, 404)
        if self.limited(bucket, email):
            return
        admins, g, host = self.cfg()["admins"], self.guarded, self.own_host()
        if action == "post":
            r = g(community.create, email, admin, body, host)
            return None if r is Ellipsis else self.send_json(r)
        if action == "propose":
            r = g(community.propose, email, body)
            return None if r is Ellipsis else self.send_json({"id": r})
        if action == "report":
            return None if g(community.report, email, body, admins) is Ellipsis else self.send_json({"ok": True})
        if action == "join":
            if g(community.join, email, body) is Ellipsis:
                return
            return self.send_json(community.overview(email, admin, admins))
        fn = {"edit": lambda: community.edit(email, admin, body, host), "reply": lambda: community.reply(email, admin, body, host),
              "vote": lambda: community.vote(email, body), "accept": lambda: community.accept(email, admin, body),
              "follow": lambda: community.follow(email, body)}[action]
        r = g(fn)
        if r is Ellipsis:
            return
        t = g(community.thread_out, str(body.get("thread") or ""), email, admin, admins)
        if t is Ellipsis:
            return
        return self.send_json({**t, "result": r if isinstance(r, dict) else None})

    def track(self):
        if self.limited("track"):
            return
        body = self.read_json(4000) or {}
        _, s = self.session()
        ok = ds.log_event(body.get("v"), s["user"]["email"] if s else None, body.get("e"), body.get("p"))
        return self.send_json({"ok": ok}, 200 if ok else 400)

    # ---- automation API (n8n, Make, Zapier, scripts): news articles, with an API key made in admin.html#/news
    def automation(self, path):
        auth = self.headers.get("Authorization", "")
        raw = auth[7:].strip() if auth[:7].lower() == "bearer " else self.headers.get("X-API-Key", "")
        key = news.check_key(raw) if raw else None
        if not key:
            if self.limited("apibad"):
                return
            return self.send_json({"error": "Missing or wrong API key. Send it as the header Authorization: Bearer <key>."}, 401)
        if self.limited("apikey", "key:" + key["id"]):
            return
        g, method = self.guarded, self.command
        if path == "/api/v1/upload" and method == "POST":  # a picture (or PDF) sent as raw bytes; answers its address
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n <= ds.MAX_PDF:
                self.close_connection = True
                return self.send_json({"error": "Images can be at most 8 MB, PDF files at most 25 MB."}, 400)
            url = g(ds.save_upload, self.rfile.read(n))
            return None if url is Ellipsis else self.send_json({"url": url, "absolute": self.base_url() + url}, 201)
        m = re.fullmatch(r"/api/v1/news(?:/([\w-]{1,80}))?", path)
        if not m:
            return self.send_json({"error": "Not found. Use /api/v1/news or /api/v1/upload."}, 404)
        aid, q = m.group(1), self.query()
        if method == "GET":
            r = g(news.public_get, aid, True) if aid else {"articles": news.api_list(min(200, int(q.get("limit", 50)) if q.get("limit", "").isdigit() else 50))}
            return None if r is Ellipsis else self.send_json(r if not aid else {"article": r})
        if method == "DELETE":
            r = g(news.api_delete, aid or "", q.get("external_id", ""))
            return None if r is Ellipsis else self.send_json({"ok": True, "id": r})
        if aid:
            return self.send_json({"error": "Send new and changed articles to /api/v1/news (with the same external_id or id to change one)."}, 405)
        body = self.read_json(3000000)
        if body is None:
            return self.send_json({"error": "Request too large (3 MB at most) or not valid JSON."}, 400)
        many = isinstance(body, list)
        if many and len(body) > 50:
            return self.send_json({"error": "At most 50 articles in one request."}, 400)
        out = []
        for one in (body if many else [body]):
            try:
                a, created = news.api_save(key, one)
                out.append({"ok": True, "id": a["id"], "status": a["status"], "created": created, "date": a["date"],
                            "url": f"{self.base_url()}/#/article/{a['id']}"})
            except (ValueError, TypeError, PermissionError, LookupError) as e:
                if not many:
                    return self.send_json({"error": str(e)}, 403 if isinstance(e, PermissionError) else 400)
                out.append({"ok": False, "error": str(e)})
        if many:
            return self.send_json({"results": out}, 200)
        return self.send_json(out[0], 201 if out[0]["created"] else 200)

    def end_headers(self):
        # Always revalidate static files so updates show up on reload.
        if not self.path.startswith(("/api", "/auth")):
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        # The site cannot be shown inside another site (clickjacking); lesson PDFs and uploaded simulators can be shown
        # inside our own pages.
        own = re.fullmatch(r"/uploads/[\w.-]+\.pdf|/sims/[a-z0-9-]+\.html", self.path.split("?")[0])
        self.send_header("X-Frame-Options", "SAMEORIGIN" if own else "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        if self.https():
            self.send_header("Strict-Transport-Security", "max-age=31536000")
        super().end_headers()

    # ---- admin API
    def require_admin(self):
        _, s = self.session()
        if not s or s["user"]["email"] not in self.cfg()["admins"]:
            self.send_json({"error": "Admins only"}, 403)
            return False
        return True

    def access_payload(self):
        admins = self.cfg()["admins"]
        return {"emails": ds.access_list(), "admins": admins, "users": ds.users_for_admin(admins)}

    def admin_get(self, path):
        if not self.require_admin():
            return
        q = self.query()
        if path in ("/api/admin/access", "/api/admin/users"):
            return self.send_json(self.access_payload())
        if path == "/api/admin/stats":
            return self.send_json(ds.stats(q.get("days", 30)))
        if path == "/api/admin/courses":
            return self.send_json({"courses": ds.courses(include_drafts=True), "home": ds.home_courses(), "homeCount": ds.home_count()})
        if path == "/api/admin/coupons":
            return self.send_json({"coupons": ds.coupons()})
        if path == "/api/admin/messages":
            return self.send_json({"messages": ds.messages()})
        if path == "/api/admin/social":   # the footer's social media links (server/social.py)
            return self.send_json({"links": social.links(), "networks": social.networks()})
        if path == "/api/admin/pages":
            return self.send_json({"pages": pages.all_pages(), "missing": pages.missing(), "columns": pages.columns(), "menu": pages.menu_order()})
        if path == "/api/admin/learning":
            return self.send_json(ds.learning_stats())
        if path == "/api/admin/community":   # ?counts=1: only the numbers of the sidebar
            return self.send_json(community.counts() if q.get("counts") else community.admin_all(self.cfg()["admins"]))
        if path == "/api/admin/sims":
            if q.get("raw"):  # the HTML file of one language as it was uploaded, to download it
                lang = q.get("lang", "en")
                data = sims.raw_file(q["raw"], lang)
                if data is None:
                    return self.send_json({"error": "This simulator has no HTML file in this language."}, 404)
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Security-Policy", SIM_SANDBOX)
                self.send_header("Content-Disposition", f'attachment; filename="{q["raw"]}.{lang}.html"')
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                return self.wfile.write(data)
            return self.send_json(sims.admin_all())
        if path == "/api/admin/news":
            if q.get("id"):
                a = self.guarded(news.admin_get, q["id"])
                return None if a is Ellipsis else self.send_json({"article": a})
            return self.send_json(news.admin_all())
        return self.send_json({"error": "Not found"}, 404)

    def admin_post(self, path):
        if not self.require_admin():
            return
        if path == "/api/admin/upload":
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n <= ds.MAX_PDF:
                self.close_connection = True  # the body is not read
                return self.send_json({"error": "Images can be at most 8 MB, PDF files at most 25 MB."}, 400)
            try:
                return self.send_json({"url": ds.save_upload(self.rfile.read(n))})
            except ValueError as e:
                return self.send_json({"error": str(e)}, 400)
        big = 6000000 if path in ("/api/admin/courses", "/api/admin/pages", "/api/admin/news") else 40000 if path == "/api/admin/social" else 10000
        body = self.read_json(3 * sims.MAX_HTML if path == "/api/admin/sims" else big)  # one HTML file of a simulator
        if body is None:
            return self.send_json({"error": "Request too large or not valid JSON."}, 400)
        if path == "/api/admin/news":
            r = self.guarded(self.admin_news, body)
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/sims":
            r = self.guarded(self.admin_sims, body)
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/social":   # {links: [{net, url, name}]}, in the footer's order
            if self.guarded(social.save, body.get("links")) is Ellipsis:
                return
            return self.send_json({"links": social.links()})
        if path == "/api/admin/community":   # {action, ...}: see community.moderate
            r = self.guarded(community.moderate, body, self.cfg()["admins"])
            return None if r is Ellipsis else self.send_json(r)
        try:
            if path == "/api/admin/access":
                email = (body.get("email") or "").strip().lower()
                if not EMAIL_RE.match(email):
                    raise ValueError("Enter a valid e-mail address.")
                ds.set_access(email, True)
                return self.send_json(self.access_payload())
            if path == "/api/admin/courses":
                return self.send_json(self.admin_courses(body))
            if path == "/api/admin/pages":
                if "arrange" in body:
                    return self.send_json({"pages": pages.arrange(body["arrange"]), "missing": pages.missing(), "columns": pages.columns(), "menu": pages.menu_order()})
                if "columns" in body:
                    return self.send_json({"columns": pages.save_columns(body["columns"]), "pages": pages.all_pages(), "missing": pages.missing(), "menu": pages.menu_order()})
                if "menu" in body:
                    return self.send_json({"menu": pages.save_menu(body["menu"])})
                return self.send_json({"page": pages.restore(body["restore"]) if body.get("restore") else pages.save(body)})
            if path == "/api/admin/messages":
                ds.set_message_read(body.get("id"), body.get("read"))
                return self.send_json({"messages": ds.messages()})
            if path == "/api/admin/coupons":
                if "toggle" in body:
                    ds.set_coupon_active(body.get("code"), body.get("toggle"))
                else:
                    ds.save_coupon(body)
                return self.send_json({"coupons": ds.coupons()})
        except (ValueError, TypeError, AttributeError) as e:
            return self.send_json({"error": str(e)}, 400)
        return self.send_json({"error": "Not found"}, 404)

    # ---- the team's posts in News & Announcements (community.announce) when a course or simulator is published or changed
    def course_news(self, before, body, c):
        """(event, items, who) of saving course c: see community.course_changes. before: {id: course} read before."""
        old = before.get(body.get("originalId") or c["id"])
        if old and old.get("published"):
            try:   # the old copy in today's shape (an older course may lack fields that saving adds)
                old = ds._clean_course(json.loads(json.dumps(old)))
            except (ValueError, TypeError, AttributeError):
                pass
        event, items = community.course_changes(old, c)
        cid, langs = c["id"], {it["l"] for it in items if it["k"] == "lang"}
        users = ds.read("users.json", {})

        def who(email):   # a changed course concerns its learners, those who keep it as a favourite, and the members whose language it now has
            if (users.get(email) or {}).get("lang") in langs:
                return True
            s = ds._fold_langs(ds.learner_state(email) or ds._blank_state())
            return cid in s["progress"] or bool((s["bookmarks"].get(cid) or {}).get("on"))
        return event, items, who

    def admin_courses(self, body):
        """POST /api/admin/courses: {homeCount: n}, {home: [ids]}, or a course ({…, originalId}). {…, preview: true} saves nothing and
        answers what announcing the save would say ({preview: null | {event, items, told}}); {…, announce: true} saves
        and posts it in News & Announcements (the admin agreed to it in the admin site)."""
        if "homeCount" in body:  # how many courses the home page shows (the list is cut to it)
            ds.save_home_count(body["homeCount"])
            return {"home": ds.home_courses(), "homeCount": ds.home_count()}
        if "home" in body:  # the courses of the home page, in order
            return {"home": ds.save_home(body["home"]), "homeCount": ds.home_count()}
        before = {x["id"]: x for x in ds.courses(include_drafts=True)}
        me = self.me_email() or ""
        if body.get("preview"):
            c = ds._clean_course(body)
            event, items, who = self.course_news(before, body, c)
            return {"preview": event and {"event": event, "items": items, "told": community.told(event, me, who)}}
        c = ds.save_course(body, body.get("originalId") or None)
        out = {"course": c, "courses": ds.courses(include_drafts=True)}
        if body.get("announce"):
            event, items, who = self.course_news(before, body, c)
            if event:
                out["announced"] = community.announce("course", c["id"], event, {l: v["title"] for l, v in c["versions"].items()},
                                                      {l: v.get("bio", "") for l, v in c["versions"].items()}, me, who, items)
        return out

    def admin_sims(self, body):
        """POST /api/admin/sims: a simulator ({sim, originalId}), the HTML file of one language ({file: {id, lang, html}},
        html null = remove it), {order: [ids]}, {publish: {id, published}}, {restore: id} (an original simulator),
        {announce: {id, event new|update}} (the admin agreed to announce it in News & Announcements)."""
        if not isinstance(body, dict):
            raise ValueError("Send a JSON object.")
        if "announce" in body:
            a = body["announce"] if isinstance(body["announce"], dict) else {}
            s = sims.get(str(a.get("id", "")))
            if not (s and s.get("published") and any(sims._file(s, l) for l in sims.LANGS)):
                raise ValueError("Publish the simulator before announcing it.")
            names = {"en": s["title"], **{l: t["title"] for l, t in (s.get("texts") or {}).items() if t.get("title")}}
            descs = {"en": s.get("desc", ""), **{l: t["desc"] for l, t in (s.get("texts") or {}).items() if t.get("desc")}}
            return {"announced": community.announce("sim", s["id"], "update" if a.get("event") == "update" else "new", names, descs,
                                                    self.me_email() or "")}
        return self.admin_sims_change(body)

    def admin_sims_change(self, body):
        if "order" in body:
            return sims.arrange(body["order"])
        if "publish" in body:
            p = body["publish"] if isinstance(body["publish"], dict) else {}
            return sims.set_published(str(p.get("id", "")), p.get("published"))
        if "restore" in body:
            return sims.restore(str(body["restore"]))
        if "file" in body:
            f = body["file"] if isinstance(body["file"], dict) else {}
            return sims.save_file(str(f.get("id", "")), str(f.get("lang", "")), f.get("html"))
        if "sim" in body:
            return sims.save(body["sim"], body.get("originalId") or None)
        raise ValueError("Nothing to do.")

    def admin_news(self, body):
        """POST /api/admin/news: an article ({article, originalId}), an API key ({key:{name, publish}} answers the key
        once; {keyPublish:{id, publish}}), a source ({feed}, {fetch: id} reads it now, {preview: feed} reads without saving)."""
        if not isinstance(body, dict):
            raise ValueError("Send a JSON object.")
        if "article" in body:
            return {"article": news.save_article(body["article"], body.get("originalId") or None)}
        if "homeCount" in body:  # how many articles the home page shows
            news.save_home_count(body["homeCount"])
            return news.admin_all()
        if "key" in body:
            k = body["key"] if isinstance(body["key"], dict) else {}
            secret, key = news.new_key(k.get("name"), k.get("publish"))
            return {"secret": secret, "key": key, **news.admin_all()}
        if "keyPublish" in body:
            k = body["keyPublish"] if isinstance(body["keyPublish"], dict) else {}
            news.set_key(k.get("id"), k.get("publish"))
            return news.admin_all()
        if "feed" in body:
            f = news.save_feed(body["feed"])
            return {"feed": f, **news.admin_all()}
        if "fetch" in body:
            return {"result": news.fetch_feed(str(body["fetch"])), **news.admin_all()}
        if "preview" in body:
            return news.preview_feed(body["preview"] if isinstance(body["preview"], dict) else {})
        raise ValueError("Nothing to do.")

    def admin_delete(self, path):
        if not self.require_admin():
            return
        q = self.query()
        if path == "/api/admin/access":
            email = q.get("email", "").strip().lower()
            if not EMAIL_RE.match(email):
                return self.send_json({"error": "Enter a valid e-mail address."}, 400)
            ds.set_access(email, False)
            return self.send_json(self.access_payload())
        if path == "/api/admin/courses":
            ds.delete_course(q.get("id", ""))
            return self.send_json({"courses": ds.courses(include_drafts=True), "home": ds.home_courses(), "homeCount": ds.home_count()})
        if path == "/api/admin/pages":
            if self.guarded(pages.delete, q.get("id", "")) is Ellipsis:
                return
            return self.send_json({"pages": pages.all_pages(), "missing": pages.missing(), "columns": pages.columns(), "menu": pages.menu_order()})
        if path == "/api/admin/news":
            if q.get("key"):
                news.delete_key(q["key"])
            elif q.get("feed"):
                news.delete_feed(q["feed"], q.get("articles") == "1")
            elif q.get("samples"):
                news.delete_samples()
            elif self.guarded(news.delete_article, q.get("id", "")) is Ellipsis:
                return
            return self.send_json(news.admin_all())
        if path == "/api/admin/sims":
            r = self.guarded(sims.delete, q.get("id", ""))
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/messages":
            ds.delete_message(q.get("id", ""))
            return self.send_json({"messages": ds.messages()})
        if path == "/api/admin/coupons":
            ds.delete_coupon(q.get("code", ""))
            return self.send_json({"coupons": ds.coupons()})
        return self.send_json({"error": "Not found"}, 404)


def read_feeds():
    """Reads the news sources (RSS, Atom, JSON) whose time has come, every minute, while the server runs."""
    time.sleep(15)
    while True:
        try:
            news.run_due()
        except Exception as e:  # never stops: the next round tries again
            sys.stderr.write(f"news feeds: {type(e).__name__}: {e}\n")
        time.sleep(60)


def main():
    cfg = load_config()
    host = cfg.get("host", "127.0.0.1")
    port = int(os.environ.get("AUTOLAXY_PORT") or cfg.get("port", 8000))  # AUTOLAXY_PORT: run a second copy, e.g. for testing
    # On Windows, address reuse would let two servers share one port silently; refuse instead.
    ThreadingHTTPServer.allow_reuse_address = os.name != "nt"
    try:
        srv = ThreadingHTTPServer((host, port), Handler)
    except OSError:
        sys.exit(f"Port {port} is already in use. Is AUTOLAXY already running in another window?")
    srv.cfg, srv.cfg_mtime = cfg, os.path.getmtime(CONFIG_PATH)
    sessions.update(ds.load_sessions())  # members stay logged in across restarts
    threading.Thread(target=read_feeds, daemon=True, name="news-feeds").start()
    print(f"AUTOLAXY running at {cfg.get('base_url', f'http://localhost:{port}')}")
    print("  Sign-in:          " + ("Supabase " + supa.conf(cfg)["url"] if supa.conf(cfg) else
                                    "not configured: add the supabase block to server/config.json (server/README.md)"))
    print("  Admins:           " + (", ".join(cfg["admins"]) or "none — add your e-mail to server/config.json"))
    print("  HTTPS:            " + ("yes (secure cookies)" if cfg.get("base_url", "").startswith("https://") else
                                    "no — fine on this computer; use an https:// base_url when the site goes online"))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
