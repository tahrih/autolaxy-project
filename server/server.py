"""AUTOLAXY server: static files + sign-in with Google, GitHub or an e-mailed link + full-access e-mail list.

Standard library only. Run from the project folder:
    python server/server.py
Settings live in server/config.json (created from config.example.json on first run).
"""
import gzip
import hmac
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
import zlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cloud  # noqa: E402
import datastore as ds  # noqa: E402
import pages  # noqa: E402
import news  # noqa: E402
import sims  # noqa: E402
import challenges  # noqa: E402
import community  # noqa: E402
import supa  # noqa: E402
import social  # noqa: E402
import admins as admins_mod  # noqa: E402
import roles  # noqa: E402
import plans  # noqa: E402
import insights  # noqa: E402
import diamonds  # noqa: E402
import jobs  # noqa: E402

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
hits = {}       # (bucket, client ip or account) -> [window_start, count]  (memory only, never written to disk; online: cloud.hit)

# Rate limits: (requests, seconds). Stops guessing coupon codes, sign-in floods and spam.
LIMITS = {
    "track": (TRACK_LIMIT, 60), "redeem": (8, 600), "auth": (30, 600), "login": (10, 600), "state": (240, 60),
    "post": (12, 600), "comment": (10, 600), "vote": (120, 600), "review": (10, 600), "exam": (30, 600), "challenge": (60, 600), "verify": (60, 60),
    "gem": (240, 600), "gembuy": (30, 600), "order": (20, 3600), "account": (10, 600), "contact": (5, 3600), "report": (20, 3600), "apikey": (300, 600), "apibad": (20, 600),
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
def online_url():
    """The address of the site online, from the host's settings: known also when Supabase does not answer."""
    site = os.environ.get("VERCEL_PROJECT_PRODUCTION_URL")
    return os.environ.get("AUTOLAXY_BASE_URL") or (f"https://{site}" if site else "http://localhost:8000")


def load_config():
    if cloud.ON:   # no file there: the admins are kept with the data
        cfg = ds.read("config.json", {})
        cfg["base_url"] = online_url()
        with ds.lock if cfg.get("admins") else threading.Lock():   # addresses typed in clear: replaced by their hashes
            cfg["admins"] = admins_mod.load(None, cfg)
        cfg.pop("admin_hashes", None)
        return cfg
    if not os.path.exists(CONFIG_PATH):
        shutil.copy(os.path.join(SERVER_DIR, "config.example.json"), CONFIG_PATH)
        print("Created server/config.json from config.example.json")
    with open(CONFIG_PATH, encoding="utf-8") as f:
        cfg = json.load(f)
    # admins are kept as hashes (server/admins.py): cfg["admins"] answers `email in admins` and holds no address
    cfg["admins"] = admins_mod.load(CONFIG_PATH, cfg)
    cfg.pop("admin_hashes", None)
    return cfg


# ---------------------------------------------------------------- request handler
class Handler(SimpleHTTPRequestHandler):
    server_version = "Autolaxy/1.0"
    # Windows takes file types from the registry, where another program may have changed the one for PDFs.
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".pdf": "application/pdf", ".svg": "image/svg+xml"}

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    def parse_request(self):
        ds.new_request()
        return super().parse_request()

    # ---- helpers
    def cfg(self):
        # Re-read config.json when it changes, so new admins work without a restart.
        try:
            m = ds.stamp("config.json") if cloud.ON else os.path.getmtime(CONFIG_PATH)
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
        return (online_url() if cloud.ON else self.cfg().get("base_url", "http://localhost:8000")).rstrip("/")

    def https(self):
        return self.base_url().startswith("https://")

    def client_ip(self):
        # Behind a reverse proxy (HTTPS hosting) every request comes from the proxy; it passes the visitor's address on.
        if os.environ.get("VERCEL"):   # written by Vercel itself, whatever the visitor sends
            return self.headers.get("X-Real-Ip") or "unknown"
        fwd = self.headers.get("X-Forwarded-For")
        if self.cfg().get("behind_proxy") and fwd:
            return fwd.split(",")[-1].strip()
        return self.client_address[0]

    def limited(self, bucket, who=None):
        """True (and a 429 answer sent) when this visitor or account made too many requests of this kind."""
        n, window = LIMITS[bucket]
        now = time.time()
        key = (bucket, who or self.client_ip())
        if cloud.ON and bucket not in ("track", "state"):   # several servers count together (these two: not worth a call)
            count, start = cloud.hit(bucket, key[1], window)
            w, over = [start, count], count > n
        else:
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
        s = ds.session(ds._sid_hash(sid.value))
        return (sid.value, s) if s else (None, None)

    def pack(self, body):
        """A large answer, compressed when the visitor's browser can read it (Vercel refuses more than 4.5 MB)."""
        if cloud.ON and len(body) > 1000000 and "gzip" in self.headers.get("Accept-Encoding", ""):
            return gzip.compress(body, 5), [("Content-Encoding", "gzip"), ("Vary", "Accept-Encoding")]
        return body, []

    def read_body(self, limit):
        """The body of a request (our own pages compress large ones), or None when it is larger than limit."""
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            return None
        data = self.rfile.read(n)
        if self.headers.get("Content-Encoding", "").lower() == "gzip":
            try:
                data = zlib.decompressobj(31).decompress(data, limit + 1)
            except zlib.error:
                return None
            if len(data) > limit:
                return None
        return data

    def send_json(self, obj, status=200, extra_headers=None):
        body, packed = self.pack(json.dumps(obj).encode())
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        for k, v in [*packed, *(extra_headers or [])]:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def send_page(self, path):
        """The home page and the information pages (/about.html…), written by pages.py. False when path is neither."""
        m = re.fullmatch(r"/([a-z0-9-]{2,40})\.html", path)
        if path in ("/", "/index.html"):
            text = pages.render_home()
        elif m and m.group(1) not in pages.RESERVED:
            text = pages.render(m.group(1), drafts=self.me_email() in self.cfg()["admins"])   # information pages: admins only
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
        elif path == "/ads.txt" and diamonds.ads_txt():
            body, ctype = diamonds.ads_txt(), "text/plain; charset=utf-8"
        elif m:
            body, ctype = news.render_article(m.group(1), base, self.can_edit("news"), diamonds.standard_ads()), "text/html; charset=utf-8"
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
        admin = email in self.cfg()["admins"] or self.can_edit("sims")   # editors of simulators preview hidden ones too
        if not s or not (s.get("published") or admin):
            return self.send_error(404)
        if not email:   # members only
            return self.send_html(SIM_SIGN_IN, 401)
        if not s.get("free") and not admin and not self.premium(email) and not diamonds.unlocked(email)["sim"](s):   # (admin here: anyone who may edit it)
            return self.send_html(SIM_LOCKED, 403)
        q = self.query()
        text = sims.page(s, q.get("lang", "en"), q.get("theme", "dark"), q.get("file"))
        if text is None:
            return self.send_error(404)
        return self.send_html(text, 200, [("Content-Security-Policy", SIM_SANDBOX)])

    def premium(self, email):
        """Full access: an admin, a plan an admin confirmed, the access list, or a coupon."""
        return bool(email) and ds.access_info(email, self.cfg()["admins"])["fullAccess"]

    def has_course(self, email):
        """has(course): may this member take all of a Premium course (their access, or a Diamonds unlock)?"""
        if self.can_edit("courses") or self.premium(email):
            return lambda c: True
        return diamonds.unlocked(email)["course"]

    def gems(self, fn, *a):
        """Rewards that follow something else (a post, a certificate): a problem there never undoes or hides what was done."""
        try:
            return fn(*a)
        except Exception as e:
            self.log_message("diamonds: %s: %s", type(e).__name__, e)
            return None

    def community_gems(self, tid, me, before=None):
        """After something happened in a discussion: gives its authors what they earned, tells them, and answers {balance, got}
        of the person who did it."""
        got = self.gems(diamonds.community_check, tid, self.cfg()["admins"], before) or {}
        self.gems(diamonds.tell, got, me)
        return {"balance": self.gems(diamonds.balance, me), "got": got.get(me, [])} if me and got.get(me) else None

    def send_html(self, text, status=200, extra_headers=None):
        body, packed = self.pack(text.encode())
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        for k, v in [*packed, *(extra_headers or [])]:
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
        data = self.read_body(limit)
        if data is None:
            return None
        try:
            return json.loads(data or b"{}")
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
        admin = u["email"] in admins
        r = roles.role_of(u["email"])   # given by the admins (server/roles.py); an admin has every right anyway
        return {"user": u, "admin": admin, "registered": prof is not None, "profile": prof, "readOnly": not admin and r["role"] == "reader", "editor": [] if admin else r["rights"],
                **ds.access_info(u["email"], admins), **diamonds.summary(u["email"] if prof else None)}

    def start_session(self, user):
        ds.touch_user(user, force=True)
        sid = secrets.token_urlsafe(32)
        ds.set_session(ds._sid_hash(sid), {"user": user, "exp": time.time() + SESSION_TTL})
        return self.cookie("ax_sid", sid, SESSION_TTL)

    def delete_member(self, email):
        """Deletes an account and its personal data (the member themselves, or an admin: Users & access). True when the
        Supabase sign-in was removed too (it needs SUPABASE_SERVICE_ROLE_KEY)."""
        gone = supa.delete_user(ds.user_record(email).get("sbid"))
        ds.delete_account(email)
        challenges.forget(email)
        community.forget(email)
        roles.forget(email)
        plans.forget(email)
        diamonds.forget(email)
        ds.drop_sessions(email)
        return gone

    @staticmethod
    def state(email):
        """The member's learner state, with the badges of the challenges they passed (server/challenges.py)."""
        return {**ds.state_for(email), "earned": challenges.badges_for(email)}

    def me_email(self):
        _, s = self.session()
        return s["user"]["email"] if s else None

    def can_edit(self, right):
        """The signed-in person may see the drafts of this part (courses, sims, challenges, news): an admin, or an editor with that
        right (server/roles.py)."""
        email = self.me_email()
        return bool(email and (email in self.cfg()["admins"] or right in roles.editor_rights(email)))

    def read_only(self, email, admin=False):
        """A member the admins made read-only: sends 403 and returns True (they learn, but post nothing)."""
        if email and not admin and roles.is_reader(email):
            self.send_json({"error": roles.READ_ONLY, "readOnly": True}, 403)
            return True
        return False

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
        if path == "/api/cron" and cloud.ON:   # Vercel calls it once a day (vercel.json): no thread reads the feeds there
            secret = os.environ.get("CRON_SECRET", "")
            if len(secret) < 16 or not hmac.compare_digest(self.headers.get("Authorization", "").encode(), f"Bearer {secret}".encode()):
                return self.send_json({"error": "Forbidden"}, 403)
            return self.send_json({"feeds": news.run_due(), "jobs": jobs.run()})
        if path == "/api/config":
            return self.send_json({**supa.settings(), "supabase": bool(supa.conf()), "code": CODE_TIME, "ads": diamonds.standard_ads(), "offers": plans.offers(), "jobs": jobs.any_live(), "gemPrices": diamonds.config()["prices"]})   # never its keys
        if path == "/api/courses":
            cfg = diamonds.config()
            cs = [{**c, "gems": diamonds.price("course", c, cfg) if cfg["on"] else 0} for c in ds.courses()]   # visitors who are not members get the cards only: no lesson text, no questions
            member = self.registered()
            return self.send_json({"courses": ds.locked_courses(cs, self.has_course(member)) if member else ds.course_outlines(cs), "home": ds.home_courses(), "homeCount": ds.home_count(),
                                   "popular": insights.popular(self.cfg()["admins"]) if member else []})
        if path == "/api/news":
            return self.send_json({"articles": news.public_list(), "homeCount": news.home_count()})
        if path == "/api/jobs":   # everyone: Adzuna's free use asks for it (server/jobs.py)
            return self.send_json(jobs.public())
        if path == "/api/sims":  # the Simulators page (admins also get the hidden ones)
            cfg = diamonds.config()
            return self.send_json({"sims": [{**x, "gems": diamonds.price("sim", x, cfg) if cfg["on"] else 0} for x in sims.public_list(self.can_edit("sims"))]})
        if path == "/api/challenges":   # members only, like the Challenges page (those who write them also get the drafts)
            email = self.registered()
            return self.send_json({"challenges": challenges.public_list(self.can_edit("challenges")) if email else [], "mine": challenges.mine(email) if email else {},
                                   "team": bool(email and self.can_edit("challenges"))})
        if path == "/api/challenges/board":   # ?id= : the ranking of one challenge, else of all of them
            email = self.registered()
            if not email:
                return self.send_json({"error": "Sign in first."}, 401)
            team = {ds._hash(e) for e, r in roles.all_roles().items() if r.get("role") == "editor"} | {ds._hash(e) for e in self.admin_emails()}
            return self.send_json(challenges.ranking(email, self.query().get("id", "")[:80], team | diamonds.not_listed()))
        m = re.fullmatch(r"/api/news/([\w-]{1,80})/comments", path)
        if m:  # comments of a published article (anyone can read them)
            if self.guarded(news.public_get, m.group(1)) is Ellipsis:
                return
            me = self.me_email()
            return self.send_json(ds.comments_for(m.group(1), me, me in self.cfg()["admins"]))
        m = re.fullmatch(r"/api/news/([\w-]{1,80})", path)
        if m:  # admins (and editors of the news) can open drafts and scheduled articles (preview)
            a = self.guarded(news.public_get, m.group(1), self.can_edit("news"))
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
                return self.send_json({"state": self.state(email)})
            if path == "/api/notifications":   # replies to and likes of the member's comments (js/notify.js)
                return self.send_json({**ds.notifications(email), "diamonds": diamonds.balance(email)})
            if self.limited("account", email):
                return
            return self.send_json({**ds.export_account(email), **challenges.export(email), **community.export(email), **roles.export(email), "plan": plans.export(email), **diamonds.export(email)}, extra_headers=[
                ("Content-Disposition", 'attachment; filename="autolaxy-my-data.json"')])
        if path == "/api/order":   # the member's PayPal order that waits (server/plans.py)
            email = self.registered()
            return self.send_json({"order": plans.my_order(email)} if email else {"error": "Please sign in first."}, 200 if email else 401)
        if path in ("/api/diamonds", "/api/diamonds/board", "/api/diamonds/history"):   # server/diamonds.py
            email = self.registered()
            if not email:
                return self.send_json({"error": "Please sign in first."}, 401)
            q, admins = self.query(), self.cfg()["admins"]
            if path == "/api/diamonds/board":
                editors = {e for e, r in roles.all_roles().items() if r.get("role") == "editor"}
                return self.send_json(diamonds.leaderboard(email, q.get("p"), admins, editors))
            r = self.guarded(*((diamonds.history, email, q.get("after", "")) if path.endswith("history") else (diamonds.overview, email, self.premium(email))))
            return None if r is Ellipsis else self.send_json(r)
        if path.startswith("/api/admin/"):
            return self.admin_get(path)
        if self.send_seo(path):
            return None
        m = re.fullmatch(r"/sims/([a-z0-9-]{2,40})\.html", path)
        if m:
            return self.send_sim(m.group(1))
        if self.blocked(path):
            return self.send_error(404)
        m = ds.UPLOAD_HTML_RE.fullmatch(urllib.parse.unquote(path).lower())
        if m:
            return self.send_upload_html(m.group(1))
        if cloud.ON and re.fullmatch(r"/uploads/[\w.-]+", path, re.A):   # on Vercel next.config.ts answers these before
            return self.redirect(f"{supa.conf()['url']}/storage/v1/object/public/{cloud.BUCKET}/{path[9:]}")
        return None if self.send_page(path) else super().do_GET()

    def send_upload_html(self, name):
        """An HTML file of a lesson (js/richtext.js), with js/sim-frame.js added (height, language, theme, storage).
        end_headers sends it with the sandbox of the simulators: it runs in an origin of its own."""
        text = ds.upload_html(name)
        if text is None:
            return self.send_error(404)
        return self.send_html(sims.with_frame(text))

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
                ds.set_session(ds._sid_hash(sid))
            return self.send_json({"ok": True}, extra_headers=[self.cookie("ax_sid", "", 0)])
        if path.startswith("/auth/"):
            return self.auth_post(path)
        if path == "/api/track":
            return self.track()
        if path == "/api/jobs/refresh":   # the Jobs page saw that it is time for an update; does nothing before (jobs.EVERY)
            return None if self.limited("verify") else self.send_json({"ran": jobs.run()})
        if path == "/api/contact":
            if self.limited("contact"):
                return
            body = self.read_json(20000)
            if not isinstance(body, dict):
                return self.send_json({"error": "Request too large or not valid JSON."}, 400)
            return None if self.guarded(ds.add_message, body) is Ellipsis else self.send_json({"ok": True})
        if path.startswith("/api/admin/"):
            return self.admin_post(path)
        if path.startswith(("/api/state", "/api/certificate", "/api/community/", "/api/reviews", "/api/account", "/api/news/", "/api/notifications", "/api/challenge", "/api/diamonds/", "/api/order/")):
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

    def auth_post(self, path):
        """Signing in (js/sb.js). The browser only talks to this server, which asks Supabase (server/supa.py, the only
        place with the keys) and opens the platform's own session. Passwords are passed on, never kept."""
        body = self.read_json()
        if not isinstance(body, dict):
            return self.send_json({"error": "Request too large or not valid JSON."}, 400)
        text = lambda k, n=200: body[k].strip()[:n] if isinstance(body.get(k), str) else ""
        password = body.get("password") if isinstance(body.get("password"), str) and len(body["password"]) <= 200 else ""
        # where Supabase sends the person back to: the address the site is open at (Supabase accepts its Redirect URLs only)
        back = (text("origin") if re.fullmatch(r"https?://[\w.-]+(:\d+)?", text("origin")) else self.base_url()) + "/"
        if path != "/auth/oauth" and self.limited("auth"):
            return
        try:
            if path == "/auth/login":   # {login: e-mail address or username, password}
                login = text("login").lower()
                named = "@" not in login.lstrip("@")
                login = login.lstrip("@") if named else login
                if self.limited("login", "u:" + login):   # per account, whoever tries
                    return
                # the address of a username stays here: never sent to the browser
                email = ds.email_for_username(login[:40]) if named else login
                try:
                    if not email or not password:
                        raise supa.SupaError("invalid_credentials")
                    token = supa.password_login(email, password)
                except supa.SupaError as e:
                    if e.code != "invalid_credentials":
                        raise
                    raise supa.SupaError("invalid_login" if named else e.code,
                                         "Wrong username or password." if named else "Wrong e-mail address or password.", 401)
                return self.sign_in(token, "email")
            if path in ("/auth/signup", "/auth/resend", "/auth/forgot"):
                email = text("email").lower()
                if not EMAIL_RE.fullmatch(email):
                    return self.send_json({"error": "Enter a valid e-mail address."}, 400)
                if path == "/auth/signup":   # {email, password, lang, first_name, last_name, username}
                    data = {k: text(k, 60) for k in ("lang", "first_name", "last_name", "username") if text(k)}
                    token = supa.sign_up(email, password, data, back)
                    return self.sign_in(token, "email") if token else self.send_json({"sent": True})
                (supa.resend if path == "/auth/resend" else supa.forgot)(email, back)
                return self.send_json({"sent": True})
            if path == "/auth/verify":   # {token, type}: the link of the confirmation e-mail
                kind = text("type") if text("type") in ("email", "signup", "magiclink") else "email"
                return self.sign_in(supa.verify_link(text("token"), kind), "email")
            if path == "/auth/reset":   # {token, password}: the link of the Reset Password e-mail, with the new password
                token = supa.verify_link(text("token"), "recovery")
                try:
                    supa.set_password(token, password)
                except supa.SupaError:
                    supa.end_session(token)
                    raise
                return self.sign_in(token, "email", new_password=True)
            if path == "/auth/oauth":   # {provider}: where to go; the secret of this sign-in waits in a cookie scripts cannot read
                if text("provider") not in ("google", "github"):
                    return self.send_json({"error": "Not found"}, 404)
                url, verifier = supa.oauth_start(text("provider"), back)
                return self.send_json({"url": url}, extra_headers=[
                    self.cookie("ax_pkce", text("provider") + "." + verifier, 1800, "/auth")])
            if path == "/auth/exchange":   # {code}: back from Google or GitHub
                kept = self.cookies().get("ax_pkce")
                provider, _, verifier = (kept.value if kept else "").partition(".")
                if not verifier or not text("code"):
                    return self.send_json({"error": "The sign-in could not be confirmed. Please try again."}, 401)
                return self.sign_in(supa.oauth_finish(text("code"), verifier), provider, [self.cookie("ax_pkce", "", 0, "/auth")])
        except supa.SupaError as e:
            return self.send_json({"error": e.message, "code": e.code}, e.status)
        return self.send_json({"error": "Not found"}, 404)

    def sign_in(self, token, method, headers=(), new_password=False):
        """Opens the platform's session for the person behind a Supabase access token, whose Supabase session ends here."""
        user = supa.user_from_token(token, method)
        supa.end_session(token)
        if not user:
            return self.send_json({"error": "The sign-in could not be confirmed. Please try again."}, 401)
        if new_password:   # the other devices sign out
            ds.drop_sessions(user["email"])
        return self.send_json(self.me({"user": user}), extra_headers=[self.start_session(user), *headers])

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
            ds.save_state(email, body, lambda: self.premium(email))
            if body.get("reset"):   # starts again from zero: the challenge badges too (certificates stay)
                challenges.forget(email, reset=True)
            return self.send_json({"state": self.state(email)})
        if path in ("/api/challenge", "/api/challenge/start"):   # start {id, lang}, then {id, run, picks}: the clock and the answers stay here
            if not self.registered():
                return self.send_json({"error": "Finish creating your account first."}, 403)
            if self.limited("challenge", email):
                return
            team = self.can_edit("challenges")
            if path.endswith("start"):
                r = g(challenges.start, email, body.get("id"), str(body.get("lang", "en")), team)
                return None if r is Ellipsis else self.send_json(r)
            r = g(challenges.grade, email, body.get("id"), str(body.get("run") or ""), body.get("picks"), team)
            if r is Ellipsis:
                return
            if r["pass"] and not team:   # those who write challenges know the answers: no Diamonds. Paid once (its key), also when this is sent again
                c = challenges.get(str(body.get("id")))
                r.update(diamonds.challenge(email, c["id"], challenges.title_of(c), challenges.gems(c)))
            return self.send_json({**r, "team": team, "earned": challenges.badges_for(email)})
        if path.startswith("/api/diamonds/"):
            return self.diamonds_post(path[len("/api/diamonds/"):], email, body)
        if path.startswith("/api/order/"):
            return self.order_post(path[len("/api/order/"):], email, body)
        if path == "/api/certificate":
            if self.limited("exam", email):
                return
            if not ds.name_confirmed(email):   # checked before grading: no attempt is used
                return self.send_json({"error": "Confirm your name first: it is printed on your certificates.", "confirm": True}, 403)
            cid, lang = str(body.get("course", "")), str(body.get("lang", "en"))
            c = next((c for c in ds.courses() if c["id"] == cid), None)
            if c and c.get("premium") and not self.has_course(email)(c):
                return self.send_json({"error": "This course is part of Premium."}, 403)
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
                                   "certificate": cert and {"id": cert["id"], "date": cert["date"], "score": cert.get("score")},
                                   "gems": self.gems(diamonds.course_done, email, cid) if cert else None})
        if path.startswith("/api/community/"):
            return self.community_post(path, email, admin, body)
        m = re.fullmatch(r"/api/news/([\w-]{1,80})/comments(?:/(\w{1,20})/like)?", path)
        if m:  # a comment or a reply (body: {body, parent}), or a like (given or taken back)
            if self.read_only(email, admin):
                return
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
        if path in ("/api/reviews", "/api/reviews/vote", "/api/reviews/report"):   # vote: {course, id, vote}; report: {course, id, reason, note}
            what = path.rpartition("/")[2]
            if self.read_only(email, admin) or self.limited("vote" if what == "vote" else "review", email):
                return
            done = (g(ds.vote_review, email, body) if what == "vote" else g(ds.report_review, email, body, community.REASONS) if what == "report"
                    else g(ds.save_review, email, body))
            if done is Ellipsis:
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
            self.delete_member(email)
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
                before = self.thread_now(m.group(1))
                if self.guarded(community.delete, email, admin, m.group(1), q.get("reply") or None) is Ellipsis:
                    return
                self.community_gems(m.group(1), None, before)
                return self.send_json({"ok": True})
            if self.guarded(ds.delete_review, email, admin, q.get("course", ""), q.get("id", "")) is Ellipsis:
                return
            return self.send_json({"reviews": ds.reviews_for(q.get("course", ""), email)})
        return self.send_json({"error": "Not found"}, 404)

    def order_post(self, what, email, body):
        """POST /api/order/new {offer month|life}, paid {id, tx}, cancel {id}: Premium paid with PayPal (server/plans.py). An admin
        confirms the payment; nothing here opens Premium."""
        if not self.registered():
            return self.send_json({"error": "Finish creating your account first."}, 403)
        if self.limited("order", email):
            return
        if not isinstance(body, dict):
            return self.send_json({"error": "Request too large or not valid JSON."}, 400)
        oid = str(body.get("id") or "")
        calls = {"new": lambda: plans.order(email, body.get("offer"), self.cfg()["admins"]), "paid": lambda: plans.paid(email, oid, body.get("tx")), "cancel": lambda: plans.cancel(email, oid)}
        if what not in calls:
            return self.send_json({"error": "Not found"}, 404)
        r = self.guarded(calls[what])
        if r is Ellipsis:
            return
        if what == "paid":
            plans.tell_admins(self.admin_emails(), email, r)
        return self.send_json({"order": r})

    def diamonds_post(self, what, email, body):
        """POST /api/diamonds/<what>: checkin; open, claim {kind lesson|quiz, course, lang, key, picks} or {kind news, id, picks};
        unlock {item}; hide {on}; cv; cv/pay {id}; ad/start; ad/done {id, result}. Never an amount: server/diamonds.py decides everything."""
        if not self.registered():
            return self.send_json({"error": "Finish creating your account first."}, 403)
        if self.limited("gembuy" if what in ("unlock", "ad/start", "ad/done") else "gem", email):
            return
        if not isinstance(body, dict):
            return self.send_json({"error": "Request too large or not valid JSON."}, 400)
        calls = {"checkin": lambda: diamonds.checkin(email), "open": lambda: diamonds.opened(email, body, self.has_course(email)),
                 "claim": lambda: diamonds.claim(email, body, self.has_course(email)), "unlock": lambda: diamonds.unlock(email, str(body.get("item") or ""), self.premium(email)),
                 "hide": lambda: diamonds.set_hidden(email, body.get("on") is True), "cv/pay": lambda: diamonds.cv_pay(email, body.get("id"), self.premium(email)), "cv": lambda: {"prompt": diamonds.cv_prompt(email, self.premium(email))},
                 "ad/start": lambda: diamonds.ad_start(email), "ad/done": lambda: diamonds.ad_done(email, str(body.get("id") or ""), body.get("result"))}
        if what not in calls:
            return self.send_json({"error": "Not found"}, 404)
        r = self.guarded(calls[what])
        if r is Ellipsis:
            return
        if what == "unlock":
            r = {**r, **diamonds.summary(email)}
        return self.send_json(r)

    @staticmethod
    def thread_now(tid):
        return next((t for t in community._data()["threads"] if t["id"] == tid), None)

    def with_reviews(self, r):
        """The admin's community page also answers the reports of course reviews."""
        rs = ds.reported_reviews()
        return {**r, "reviews": rs, "counts": {**r["counts"], "reported": r["counts"]["reported"] + len(rs)}}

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
            return self.send_json(self.reader_view(community.overview(me, admin, admins), me, admin))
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

    @staticmethod
    def reader_view(overview, me, admin):
        """The community overview of a read-only member: they cannot post (js/app.js shows it like a restriction)."""
        if me and not admin and roles.is_reader(me) and overview.get("me") is not None:
            overview["me"]["muted"] = {"until": 0, "reason": "", "readOnly": True}
        return overview

    def community_post(self, path, email, admin, body):
        """POST /api/community/<action>: post, edit, reply, vote, accept, follow, join, quiet, propose, report."""
        action = path[len("/api/community/"):]
        bucket = {"post": "post", "edit": "post", "reply": "post", "propose": "post", "report": "report"}.get(action, "vote")
        if action not in ("post", "edit", "reply", "vote", "accept", "follow", "join", "quiet", "propose", "report"):
            return self.send_json({"error": "Not found"}, 404)
        if action not in ("follow", "join", "quiet") and self.read_only(email, admin):   # following, joining, muting are private
            return
        if self.limited(bucket, email):
            return
        admins, g, host = self.cfg()["admins"], self.guarded, self.own_host()
        if action == "post":
            r = g(community.create, email, admin, body, host)
            return None if r is Ellipsis else self.send_json({**r, "gems": self.community_gems(r["id"], email)})
        if action == "propose":
            r = g(community.propose, email, body)
            return None if r is Ellipsis else self.send_json({"id": r})
        if action == "report":
            return None if g(community.report, email, body, admins) is Ellipsis else self.send_json({"ok": True})
        if action == "quiet":   # {space, quiet}: no notifications of that community's new posts
            r = g(community.quiet, email, body)
            return None if r is Ellipsis else self.send_json({"quiet": r})
        if action == "join":
            if g(community.join, email, body) is Ellipsis:
                return
            return self.send_json(self.reader_view(community.overview(email, admin, admins), email, admin))
        fn = {"edit": lambda: community.edit(email, admin, body, host), "reply": lambda: community.reply(email, admin, body, host),
              "vote": lambda: community.vote(email, body, admin), "accept": lambda: community.accept(email, admin, body),
              "follow": lambda: community.follow(email, body, admin)}[action]
        r = g(fn)
        if r is Ellipsis:
            return
        gems = self.community_gems(str(body.get("thread") or ""), email) if action != "follow" else None
        t = g(community.thread_out, str(body.get("thread") or ""), email, admin, admins)
        if t is Ellipsis:
            return
        return self.send_json({**t, "result": r if isinstance(r, dict) else None, "gems": gems})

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
        # The site cannot be shown inside another site (clickjacking); lesson PDFs and HTML files and uploaded simulators
        # can be shown inside our own pages.
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path).replace("\\", "/").lower()
        own = re.fullmatch(r"/uploads/[\w.-]+\.(pdf|html)|/sims/[a-z0-9-]+\.html", path)
        self.send_header("X-Frame-Options", "SAMEORIGIN" if own else "DENY")
        # Uploaded files never run in the site's origin, whatever their address (X.HTML, %2E…): the HTML files of
        # lessons get the sandbox of the simulators, also when opened directly. Not PDFs: browsers do not show a
        # sandboxed PDF.
        if path.startswith("/uploads/") and not path.endswith(".pdf"):
            self.send_header("Content-Security-Policy", SIM_SANDBOX)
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

    # The admin site's calls an editor may use (server/roles.py), with the right each needs (None: any editor).
    EDITOR_PATHS = {"/api/admin/courses": "courses", "/api/admin/sims": "sims", "/api/admin/challenges": "challenges", "/api/admin/news": "news",
                    "/api/admin/upload": None, "/api/admin/approvals": None, "/api/admin/reviews": None}

    def gate(self, path):
        """Who calls the admin site: "admin", "editor" (a call their rights allow), or None after a 403."""
        email = self.me_email()
        if email and email in self.cfg()["admins"]:
            return "admin"
        rights = roles.editor_rights(email) if email else []
        need = self.EDITOR_PATHS.get(path, False)
        if rights and need is not False and (need is None or need in rights):
            return "editor"
        self.send_json({"error": "Admins only"}, 403)
        return None

    def access_payload(self):
        admins = self.cfg()["admins"]
        users = ds.users_for_admin(admins)
        given = roles.all_roles()
        for u in users:   # what the admins allowed each member (read only, editor of…); admins: every right
            u["access"] = {"role": "admin", "rights": list(roles.RIGHTS)} if u.get("source") == "admin" else given.get(u["email"], roles.role_of(None))
        # the admins who have signed in (config.json has only their hashes)
        return {"emails": ds.access_list(), "admins": [u["email"] for u in users if u.get("source") == "admin"], "users": users,
                "rights": list(roles.RIGHTS)}

    def plans_payload(self):
        return plans.payload(self.cfg()["admins"])

    def dashboard(self, q):
        """The dashboard (server/insights.py): ?days=1|7|30|90|365 or ?from=&to= (days, both
        included), &tz=<minutes ahead of UTC>&team=1 (count the team's visits too), with what waits for an admin right now."""
        number = lambda k, d: int(q[k]) if re.fullmatch(r"-?\d{1,4}", q.get(k, "")) else d
        days, tz = number("days", 30), max(-840, min(840, number("tz", 0)))
        admins = self.cfg()["admins"]
        soon, totals = plans.ending(admins)
        c = community.counts()
        return {**insights.dashboard(days if days in insights.PERIODS else 30, q.get("team") == "1", tz, admins, q.get("from", "")[:10], q.get("to", "")[:10]),
                "plans": {**totals, "ending": soon[:5]},
                "waiting": {"approvals": roles.pending_count(), "reports": c["reports"] + len(ds.reported_reviews()), "queue": c["queue"],
                            "proposals": c["proposals"], "messages": sum(1 for m in ds.messages() if not m.get("read"))}}

    def item_info(self, kind, iid):
        """(item or None, title, icon) of a course, simulator, challenge or article."""
        if kind == "course":
            item = next((c for c in ds.courses(include_drafts=True) if c["id"] == iid), None)
            v = item and (item["versions"].get("en") or next(iter(item["versions"].values()), {}))
            return item, (v or {}).get("title", iid), (item or {}).get("icon", "📘")
        if kind == "challenge":
            item = challenges.get(iid)
            return item, challenges.title_of(item) if item else iid, (item or {}).get("icon", "🏆")
        item = next((x for x in (sims.admin_all()["sims"] if kind == "sim" else news.admin_all()["articles"]) if x["id"] == iid), None)
        return item, (item or {}).get("title", iid), (item or {}).get("icon", "🧪" if kind == "sim" else "📰")

    def admin_emails(self):
        """The admins' addresses, among the members who have signed in (config.json keeps only their hashes)."""
        return self.cfg()["admins"].among(list(ds.read("users.json", {})))

    def answered(self, kind, iid, published):
        """An admin saved an item: if it is published now, the editor's request (if one waits) is approved and they are told."""
        if published:
            _, title, _ = self.item_info(kind, iid)
            x = roles.approve(kind, iid, self.me_email(), title)
            if x and x.get("by"):
                roles.tell([x["by"]], "aok", self.me_email(), x)

    def deleted(self, kind, iid):
        """An admin deleted an item: a waiting request ends, and its editor is told."""
        x = roles.clear(kind, iid, self.me_email())
        if x and x.get("by"):
            roles.tell([x["by"]], "adel", self.me_email(), x)

    def approvals_payload(self, rights=None):
        """The editors' requests: [{kind, id, title, icon, by, name, mine, at, state, note, nat, nname, gone, published, log}],
        the waiting ones first, then the answered ones (history), newest first. An editor: the parts of their rights, and no
        admin's address (names only)."""
        users = ds.read("users.json", {})
        me = self.me_email()
        admin = rights is None
        name = lambda e: (users.get(e) or {}).get("name", "") if e else ""
        cs = {c["id"]: c for c in ds.courses(include_drafts=True)}
        ss = {x["id"]: x for x in sims.admin_all()["sims"]}
        ns = {a["id"]: a for a in news.admin_all()["articles"]}
        hs = {c["id"]: c for c in challenges.public_list(True)}
        out = []
        for x in roles.approvals():
            if not admin and roles.KINDS.get(x["kind"]) not in rights:
                continue
            item = {"course": cs, "sim": ss, "challenge": hs, "news": ns}.get(x["kind"], {}).get(x["id"])
            if not item and x.get("state") in roles.ACTIVE:   # gone without an answer (an older data version)
                continue
            if item and x["kind"] in ("course", "challenge"):
                v = item["versions"].get("en") or next(iter(item["versions"].values()))
                title, icon = v["title"], item.get("icon") or ("📘" if x["kind"] == "course" else "🏆")
            elif item:
                title, icon = item.get("title", x["id"]), item.get("icon", "🧪" if x["kind"] == "sim" else "📰")
            else:
                title, icon = x.get("title") or x["id"], x.get("icon") or {"course": "📘", "sim": "🧪", "challenge": "🏆"}.get(x["kind"], "📰")
            log = [{"t": l.get("t"), "what": l.get("what"), "name": name(l.get("by")) or ("—" if l.get("by") else ""),
                    **({"by": l.get("by", "")} if admin else {}), **({"note": l["note"]} if l.get("note") else {})}
                   for l in x.get("log", [])]
            out.append({**{k: x.get(k) for k in ("kind", "id", "at", "state", "note", "nat", "reply", "rat")}, "title": title, "icon": icon,
                        "by": x.get("by", ""), "name": name(x.get("by")), "mine": bool(me and x.get("by") == me),
                        "nname": name(x.get("nby")), **({"nby": x.get("nby", "")} if admin else {}), "gone": not item,
                        "published": bool(item and (item.get("published") or item.get("status") == "published")), "log": log})
        out.sort(key=lambda x: (x["state"] not in roles.ACTIVE, x["state"] != "pending",
                                -((x.get("nat") or 0) if x["state"] not in roles.ACTIVE else (x.get("at") or 0))))
        return {"approvals": out, "pending": sum(1 for x in out if x["state"] == "pending"),
                "back": sum(1 for x in out if x["state"] == "changes" and x["mine"])}

    def admin_get(self, path):
        who = self.gate(path)
        if not who:
            return
        q = self.query()
        if path == "/api/admin/approvals":
            return self.send_json(self.approvals_payload(None if who == "admin" else roles.editor_rights(self.me_email())))
        if path == "/api/admin/reviews":   # all the course reviews; a sub-admin reads them, without names, e-mails or reports
            return self.send_json({"reviews": ds.all_reviews(who == "admin")})
        if who == "editor" and path == "/api/admin/news" and not q.get("id"):   # articles only: no API keys, no feeds
            return self.send_json({**news.admin_all(), "keys": [], "feeds": []})
        if path in ("/api/admin/access", "/api/admin/users"):
            return self.send_json(self.access_payload())
        if path == "/api/admin/stats":
            r = self.guarded(self.dashboard, q)
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/plans":   # ?counts=1: only the number of the sidebar
            if q.get("counts"):
                return self.send_json({"soon": plans.payload(self.cfg()["admins"])["totals"]["soon"], "orders": plans.waiting()})
            return self.send_json(self.plans_payload())
        if path == "/api/admin/courses":
            return self.send_json({"courses": ds.courses(include_drafts=True), "home": ds.home_courses(), "homeCount": ds.home_count(), "popular": insights.popular(self.cfg()["admins"])})
        if path == "/api/admin/coupons":
            return self.send_json({"coupons": ds.coupons()})
        if path == "/api/admin/messages":
            return self.send_json({"messages": ds.messages()})
        if path == "/api/admin/social":   # the footer's social media links (server/social.py)
            return self.send_json({"links": social.links(), "networks": social.networks()})
        if path == "/api/admin/jobs":
            return self.send_json(jobs.admin())
        if path == "/api/admin/pages":
            return self.send_json({"pages": pages.all_pages(), "missing": pages.missing(), "columns": pages.columns(), "menu": pages.menu_order()})
        if path == "/api/admin/learning":
            return self.send_json(ds.learning_stats())
        if path == "/api/admin/community":   # ?counts=1: only the numbers of the sidebar
            if q.get("counts"):
                c = community.counts()
                return self.send_json({**c, "reports": c["reports"] + len(ds.reported_reviews())})
            return self.send_json(self.with_reviews(community.admin_all(self.cfg()["admins"])))
        if path == "/api/admin/sims":
            if q.get("raw"):  # the HTML file of one language as it was uploaded, to download it
                lang = q.get("lang", "en")
                data = sims.raw_file(q["raw"], lang)
                if data is None:
                    return self.send_json({"error": "This simulator has no HTML file in this language."}, 404)
                data, packed = self.pack(data)
                self.send_response(200)
                for k, v in packed:
                    self.send_header(k, v)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Security-Policy", SIM_SANDBOX)
                self.send_header("Content-Disposition", f'attachment; filename="{q["raw"]}.{lang}.html"')
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                return self.wfile.write(data)
            return self.send_json(sims.admin_all())
        if path == "/api/admin/challenges":
            return self.send_json(challenges.admin_all())
        if path == "/api/admin/diamonds":   # ?view=, server/diamonds.py; ?counts=1: the number of the sidebar
            if q.get("counts"):
                return self.send_json({"suspicious": sum(1 for r in ds.read(diamonds.BOARD, {}).values() if r["fl"] and not r["fz"])})
            admins, view = self.cfg()["admins"], q.get("view", "config")
            views = {"config": diamonds.admin_config, "stats": diamonds.stats, "wallets": lambda: {"wallets": diamonds.wallets(admins)},
                     "suspicious": lambda: {"wallets": diamonds.suspicious(admins)}, "member": lambda: diamonds.member(q.get("email", "")), "audit": lambda: {"log": diamonds.audit()},
                     "tx": lambda: diamonds.ledger(q.get("from", ""), q.get("to", ""), q.get("kind", ""), q.get("email", ""))}
            r = self.guarded(views.get(view, diamonds.admin_config))
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/news":
            if q.get("id"):
                a = self.guarded(news.admin_get, q["id"])
                return None if a is Ellipsis else self.send_json({"article": a})
            return self.send_json(news.admin_all())
        return self.send_json({"error": "Not found"}, 404)

    def admin_post(self, path):
        who = self.gate(path)
        if not who:
            return
        if path == "/api/admin/upload":
            q = self.query()
            if q.get("sign"):   # {size, type}: a file too large for the online server goes straight to the storage
                b = self.read_json() or {}
                r = self.guarded(ds.sign_upload, b.get("size"), b.get("type"))
                return None if r is Ellipsis else self.send_json(r)
            if q.get("done"):
                r = self.guarded(ds.finish_upload, q["done"])
                return None if r is Ellipsis else self.send_json({"url": r})
            data = self.read_body(ds.MAX_PDF)
            if not data:
                self.close_connection = True  # the body is not read
                return self.send_json({"error": "Images can be at most 8 MB, HTML files 10 MB, PDF files 25 MB."}, 400)
            html = (self.query().get("kind") == "html"   # a lesson's HTML file (js/admin-app.js upload)
                    or self.headers.get("Content-Type", "").split(";")[0].strip().lower() == "text/html")
            try:
                return self.send_json({"url": ds.save_upload(data, html)})
            except ValueError as e:
                return self.send_json({"error": str(e)}, 400)
        big = 6000000 if path in ("/api/admin/courses", "/api/admin/pages", "/api/admin/news", "/api/admin/challenges") else 40000 if path == "/api/admin/social" else 400000 if path == "/api/admin/diamonds" else 10000
        body = self.read_json(3 * sims.MAX_HTML if path == "/api/admin/sims" else big)  # one HTML file of a simulator
        if body is None or not isinstance(body, dict):
            return self.send_json({"error": "Request too large or not valid JSON."}, 400)
        if who == "editor":
            r = self.guarded(self.editor_post, path, body)
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/approvals":   # {kind, id, note}: not published yet, sent back to the editor with a note
            r = self.guarded(roles.send_back, str(body.get("kind", "")), str(body.get("id", "")), body.get("note"), self.me_email())
            if r is Ellipsis:
                return
            if r.get("by"):
                roles.tell([r["by"]], "aback", self.me_email(), r, r.get("note", ""))
            return self.send_json(self.approvals_payload())
        if path == "/api/admin/roles":   # {email, role member|reader|editor, rights}
            email = str(body.get("email") or "").strip().lower()
            if not EMAIL_RE.match(email):
                return self.send_json({"error": "Enter a valid e-mail address."}, 400)
            if email in self.cfg()["admins"]:
                return self.send_json({"error": "Admins already have every right."}, 400)
            if self.guarded(roles.set_role, email, body.get("role"), body.get("rights"), self.me_email()) is Ellipsis:
                return
            return self.send_json(self.access_payload())
        if path == "/api/admin/news":
            r = self.guarded(self.admin_news, body)
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/sims":
            r = self.guarded(self.admin_sims, body)
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/challenges":
            r = self.guarded(self.admin_challenges, body)
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/diamonds":   # {save: section, value} | {adjust: {email, amount, reason}} | {freeze: {email, on, reason}} | {reviewed: email}
            by, part = self.me_email(), lambda k: body[k] if isinstance(body.get(k), dict) else {}
            a, f = part("adjust"), part("freeze")
            r = (self.guarded(diamonds.save, str(body["save"]), body.get("value"), by) if body.get("save") else self.guarded(diamonds.adjust, a.get("email"), a.get("amount"), a.get("reason"), by) if a
                 else self.guarded(diamonds.freeze, f.get("email"), f.get("on") is True, f.get("reason"), by) if f else self.guarded(diamonds.reviewed, body.get("reviewed"), by))
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/social":   # {links: [{net, url, name}]}, in the footer's order
            if self.guarded(social.save, body.get("links")) is Ellipsis:
                return
            return self.send_json({"links": social.links()})
        if path == "/api/admin/jobs":   # {set: {…}} | {run: true} | {hide: id, on}
            r = self.guarded(jobs.save, body["set"]) if isinstance(body.get("set"), dict) else jobs.run(every=60) if body.get("run") is True else self.guarded(jobs.hide, str(body.get("hide", "")), body.get("on") is True)
            return None if r is Ellipsis else self.send_json({**jobs.admin(), "ran": r is True})
        if path == "/api/admin/community":   # {action, ...}: see community.moderate
            admins = self.cfg()["admins"]
            if body.get("action") in ("review-keep", "review-delete"):   # a reported course review: {course, id}
                fn, who = (ds.keep_review, ()) if body["action"] == "review-keep" else (ds.delete_review, (None, True))
                r = self.guarded(fn, *who, str(body.get("course") or ""), body.get("id"))
                return None if r is Ellipsis else self.send_json(self.with_reviews(community.admin_all(admins)))
            tid = str(body.get("thread") or "")
            before = self.thread_now(tid) if tid else None
            r = self.guarded(community.moderate, body, admins)
            if r is Ellipsis:
                return
            if before and body.get("action") in ("approve", "restore", "dismiss", "reject", "remove", "delete"):   # what its author earned
                self.community_gems(tid, None, before)
            return self.send_json(self.with_reviews(r))
        try:
            if path == "/api/admin/access":
                email = (body.get("email") or "").strip().lower()
                if not EMAIL_RE.match(email):
                    raise ValueError("Enter a valid e-mail address.")
                ds.set_access(email, True)
                return self.send_json(self.access_payload())
            if path == "/api/admin/plans":   # a member's plan: given, renewed or changed (server/plans.py)
                if "offers" in body:    # {offers: {month, life, paypal}}
                    plans.save_offers(body["offers"] if isinstance(body["offers"], dict) else {})
                elif "order" in body:   # {order: id, ok, note}: a payment a member announced, found in PayPal or not
                    plans.decide(str(body["order"]), body.get("ok") is True, body.get("note"), self.me_email())
                else:
                    plans.save(body, self.me_email())
                return self.send_json(self.plans_payload())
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
        roles.rename("course", body.get("originalId"), c["id"])
        diamonds.rename("course", body.get("originalId"), c["id"])
        self.answered("course", c["id"], c["published"])   # published by an admin: an editor's request is answered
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
            r = sims.set_published(str(p.get("id", "")), p.get("published"))
            self.answered("sim", str(p.get("id", "")), p.get("published"))
            return r
        if "restore" in body:
            return sims.restore(str(body["restore"]))
        if "file" in body:
            f = body["file"] if isinstance(body["file"], dict) else {}
            return sims.save_file(str(f.get("id", "")), str(f.get("lang", "")), f.get("html"))
        if "sim" in body:
            r = sims.save(body["sim"], body.get("originalId") or None)
            sid = ds.clean_str((body["sim"] or {}).get("id"), 40).lower() if isinstance(body["sim"], dict) else ""
            roles.rename("sim", body.get("originalId"), sid)
            diamonds.rename("sim", body.get("originalId"), sid)
            self.answered("sim", sid, isinstance(body["sim"], dict) and body["sim"].get("published"))
            return r
        raise ValueError("Nothing to do.")

    def admin_challenges(self, body):
        """POST /api/admin/challenges: a challenge ({challenge}: no id = a new one), {order: [ids]}, {publish: {id, published}}."""
        if "order" in body:
            challenges.arrange(body["order"])
            return challenges.admin_all()
        if "publish" in body:
            p = body["publish"] if isinstance(body["publish"], dict) else {}
            cid = str(p.get("id", ""))
            challenges.set_published(cid, p.get("published"))
            self.answered("challenge", cid, p.get("published"))
            return challenges.admin_all()
        if "challenge" in body:
            c = challenges.save(body["challenge"])
            self.answered("challenge", c["id"], c["published"])
            return {"challenge": c, **challenges.admin_all()}
        raise ValueError("Nothing to do.")

    def admin_news(self, body):
        """POST /api/admin/news: an article ({article, originalId}), an API key ({key:{name, publish}} answers the key
        once; {keyPublish:{id, publish}}), a source ({feed}, {fetch: id} reads it now, {preview: feed} reads without saving)."""
        if not isinstance(body, dict):
            raise ValueError("Send a JSON object.")
        if "article" in body:
            a = news.save_article(body["article"], body.get("originalId") or None)
            roles.rename("news", body.get("originalId"), a["id"])
            self.answered("news", a["id"], a.get("status") == "published")
            return {"article": a}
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

    # ---- editors (server/roles.py): drafts only, and "ask to publish"; what is published stays as the admins left it
    def ask_admins(self, kind, iid, email, reply=""):
        """{submit: id, reply}: the request goes to every admin; after a send-back with the editor's answer (areply)."""
        _, title, icon = self.item_info(kind, iid)
        x = roles.submit(kind, iid, email, title, icon, reply)
        roles.tell(self.admin_emails(), "areply" if x.get("reply") and x.get("rat") == x.get("at") else "aask", email, x, x.get("reply", ""))

    def editor_post(self, path, body):
        email = self.me_email()
        if path == "/api/admin/approvals":
            raise PermissionError("Only an admin can answer a request to publish.")
        if path == "/api/admin/courses":
            if "submit" in body:   # {submit: course id}
                c = next((x for x in ds.courses(include_drafts=True) if x["id"] == str(body["submit"])), None)
                if not c:
                    raise LookupError("This course does not exist.")
                if c.get("published"):
                    raise ValueError("This course is already published.")
                self.ask_admins("course", c["id"], email, body.get("reply"))
                return {"approvals": self.approvals_payload(roles.editor_rights(email))["approvals"]}
            if "home" in body or "homeCount" in body:
                raise PermissionError("Only an admin can choose the courses of the home page.")
            if body.get("preview"):
                return {"preview": None}
            target = ds._clean_course({**body, "published": False})["id"]
            old = next((x for x in ds.courses(include_drafts=True) if x["id"] == (body.get("originalId") or target)), None)
            if old and old.get("published"):
                raise PermissionError("This course is published: only an admin can change it.")
            c = ds.save_course({**body, "published": False}, body.get("originalId") or None)
            roles.rename("course", body.get("originalId"), c["id"])
            diamonds.rename("course", body.get("originalId"), c["id"])
            return {"course": c, "courses": ds.courses(include_drafts=True)}
        if path == "/api/admin/sims":
            if "submit" in body:
                s = sims.get(str(body["submit"]))
                if not s:
                    raise LookupError("This simulator does not exist.")
                if s.get("published"):
                    raise ValueError("This simulator is already published.")
                if not any(sims._file(s, l) for l in sims.LANGS):
                    raise ValueError("Upload an HTML file of the simulator first.")
                self.ask_admins("sim", s["id"], email, body.get("reply"))
                return {**sims.admin_all(), "approvals": self.approvals_payload(roles.editor_rights(email))["approvals"]}
            if "file" in body:
                f = body["file"] if isinstance(body["file"], dict) else {}
                s = sims.get(str(f.get("id", "")))
                if s and s.get("published"):
                    raise PermissionError("This simulator is published: only an admin can change it.")
                return sims.save_file(str(f.get("id", "")), str(f.get("lang", "")), f.get("html"))
            if "sim" in body and isinstance(body["sim"], dict):
                old = sims.get(str(body.get("originalId") or body["sim"].get("id") or ""))
                if old and old.get("published"):
                    raise PermissionError("This simulator is published: only an admin can change it.")
                r = sims.save({**body["sim"], "published": False}, body.get("originalId") or None)
                roles.rename("sim", body.get("originalId"), ds.clean_str(body["sim"].get("id"), 40).lower())
                diamonds.rename("sim", body.get("originalId"), ds.clean_str(body["sim"].get("id"), 40).lower())
                return r
            raise PermissionError("Only an admin can publish, order or announce simulators.")
        if path == "/api/admin/challenges":
            if "submit" in body:
                c = challenges.get(str(body["submit"]))
                if not c:
                    raise LookupError("This challenge no longer exists.")
                if c.get("published"):
                    raise ValueError("This challenge is already published.")
                challenges._clean(c, True)   # complete enough to be published? (else it says what is missing)
                self.ask_admins("challenge", c["id"], email, body.get("reply"))
                return {**challenges.admin_all(), "approvals": self.approvals_payload(roles.editor_rights(email))["approvals"]}
            if isinstance(body.get("challenge"), dict):
                old = challenges.get(str(body["challenge"].get("id") or ""))
                if old and old.get("published"):
                    raise PermissionError("This challenge is published: only an admin can change it.")
                c = challenges.save(body["challenge"], published=False)
                return {"challenge": c, **challenges.admin_all()}
            raise PermissionError("Only an admin can publish or order challenges.")
        if path == "/api/admin/news":
            if "submit" in body:
                a = next((x for x in news.admin_all()["articles"] if x["id"] == str(body["submit"])), None)
                if not a:
                    raise LookupError("This article does not exist.")
                if a.get("status") == "published":
                    raise ValueError("This article is already published.")
                self.ask_admins("news", a["id"], email, body.get("reply"))
                return {**news.admin_all(), "keys": [], "feeds": [], "approvals": self.approvals_payload(roles.editor_rights(email))["approvals"]}
            if "article" in body and isinstance(body["article"], dict):
                oid = body.get("originalId") or None
                old = next((x for x in news.admin_all()["articles"] if x["id"] == oid), None) if oid else None
                if old and old.get("status") == "published":
                    raise PermissionError("This article is published: only an admin can change it.")
                a = news.save_article({**body["article"], "status": "draft"}, oid)
                roles.rename("news", oid, a["id"])
                return {"article": a}
            raise PermissionError("Only an admin can change the API keys, the news feeds and the home page.")
        raise PermissionError("Admins only")

    def editor_delete(self, path, q):
        """An editor deletes a draft (never something published, never keys or feeds)."""
        iid = q.get("id", "")
        if path == "/api/admin/courses":
            c = next((x for x in ds.courses(include_drafts=True) if x["id"] == iid), None)
            if not c or c.get("published"):
                raise PermissionError("Only drafts can be deleted by an editor.")
            ds.delete_course(iid)
            roles.clear("course", iid)
            return {"courses": ds.courses(include_drafts=True), "home": ds.home_courses(), "homeCount": ds.home_count()}
        if path == "/api/admin/sims":
            s = sims.get(iid)
            if not s or s.get("published"):
                raise PermissionError("Only drafts can be deleted by an editor.")
            r = sims.delete(iid)
            roles.clear("sim", iid)
            return r
        if path == "/api/admin/challenges":
            c = challenges.get(iid)
            if not c or c.get("published"):
                raise PermissionError("Only drafts can be deleted by an editor.")
            challenges.delete(iid)
            roles.clear("challenge", iid)
            return challenges.admin_all()
        if path == "/api/admin/news" and iid and not (q.get("key") or q.get("feed") or q.get("samples")):
            a = next((x for x in news.admin_all()["articles"] if x["id"] == iid), None)
            if not a or a.get("status") == "published":
                raise PermissionError("Only drafts can be deleted by an editor.")
            news.delete_article(iid)
            roles.clear("news", iid)
            return {**news.admin_all(), "keys": [], "feeds": []}
        raise PermissionError("Admins only")

    def admin_delete(self, path):
        who = self.gate(path)
        if not who:
            return
        q = self.query()
        if who == "editor":
            r = self.guarded(self.editor_delete, path, q)
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/access":
            email = q.get("email", "").strip().lower()
            if not EMAIL_RE.match(email):
                return self.send_json({"error": "Enter a valid e-mail address."}, 400)
            ds.set_access(email, False)
            return self.send_json(self.access_payload())
        if path == "/api/admin/plans":   # ?email=: stops the member's plan now
            try:
                plans.end(q.get("email", "").strip().lower(), self.me_email())
            except LookupError as e:
                return self.send_json({"error": str(e)}, 404)
            return self.send_json(self.plans_payload())
        if path == "/api/admin/users":   # ?email=: an admin deletes a member's account (never an admin's)
            email = q.get("email", "").strip().lower()
            if email in self.cfg()["admins"]:
                return self.send_json({"error": "An admin's account cannot be deleted here."}, 400)
            if email not in ds.read("users.json", {}):
                return self.send_json({"error": "This account does not exist (any more)."}, 404)
            gone = self.delete_member(email)
            ds.set_access(email, False)   # the person is gone: their full access goes with them
            return self.send_json({**self.access_payload(), "supabase": gone})
        if path == "/api/admin/courses":
            self.deleted("course", q.get("id", ""))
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
            else:
                self.deleted("news", q.get("id", ""))
            return self.send_json(news.admin_all())
        if path == "/api/admin/sims":
            r = self.guarded(sims.delete, q.get("id", ""))
            if r is not Ellipsis:
                self.deleted("sim", q.get("id", ""))
            return None if r is Ellipsis else self.send_json(r)
        if path == "/api/admin/challenges":
            if self.guarded(challenges.delete, q.get("id", "")) is Ellipsis:
                return
            self.deleted("challenge", q.get("id", ""))
            return self.send_json(challenges.admin_all())
        if path == "/api/admin/messages":
            ds.delete_message(q.get("id", ""))
            return self.send_json({"messages": ds.messages()})
        if path == "/api/admin/coupons":
            ds.delete_coupon(q.get("code", ""))
            return self.send_json({"coupons": ds.coupons()})
        return self.send_json({"error": "Not found"}, 404)


PLAIN = ('<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>AUTOLAXY</title>'
         '<body style="font-family:system-ui,sans-serif;padding:3rem 1rem;text-align:center;color:#555"><p>{}</p></body></html>')


class CloudHandler(Handler):
    """With the data in Supabase: 503 when it does not answer, never a page made from missing data."""
    def answer(self, action):
        missing = supa.missing()
        try:
            if not missing:
                return action()
        except cloud.CloudError as e:
            print("cloud:", e, file=sys.stderr, flush=True)
        if missing:   # names only: the owner sees what is left to do
            text = ("AUTOLAXY is not set up yet. Missing in the environment variables of the host: " + ", ".join(missing)
                    + ". Add them, then deploy again.")
        else:
            text = "AUTOLAXY is not available at the moment. Please try again in a minute."
        if self.path.startswith(("/api", "/auth")):
            return self.send_json({"error": text if missing else "The server is busy. Please try again in a moment."}, 503, [("Retry-After", "5")])
        return self.send_html(PLAIN.format(text), 503, [("Retry-After", "5")])

    def do_GET(self):
        return self.answer(super().do_GET)

    def do_HEAD(self):
        return self.answer(super().do_HEAD)

    def do_POST(self):
        return self.answer(super().do_POST)

    def do_DELETE(self):
        return self.answer(super().do_DELETE)


def read_feeds():
    """Reads the news sources (RSS, Atom, JSON) whose time has come, every minute, while the server runs."""
    time.sleep(15)
    while True:
        try:
            news.run_due()
            jobs.run()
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
        srv = ThreadingHTTPServer((host, port), CloudHandler if cloud.ON else Handler)
    except OSError:
        sys.exit(f"Port {port} is already in use. Is AUTOLAXY already running in another window?")
    srv.cfg, srv.cfg_mtime = cfg, ds.stamp("config.json") if cloud.ON else os.path.getmtime(CONFIG_PATH)
    threading.Thread(target=read_feeds, daemon=True, name="news-feeds").start()
    print(f"AUTOLAXY running at {cfg.get('base_url', f'http://localhost:{port}')}")
    print("  Sign-in:          " + ("Supabase " + supa.conf()["url"] if supa.conf() else
                                    "not configured: add the SUPABASE_… keys to .env.local (server/README.md)"))
    print("  Admins:           " + (f"{len(cfg['admins'])} (kept as hashes; python server/admins.py list)" if cfg["admins"]
                                    else "none — add your e-mail to \"admins\" in server/config.json"))
    # hash the known members' addresses now, so that the admin check never makes a page wait (server/admins.py)
    threading.Thread(target=lambda: cfg["admins"].warm(list(ds.read("users.json", {})) + ds.access_list()),
                     daemon=True, name="admins-warm").start()
    print("  HTTPS:            " + ("yes (secure cookies)" if cfg.get("base_url", "").startswith("https://") else
                                    "no — fine on this computer; use an https:// base_url when the site goes online"))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
