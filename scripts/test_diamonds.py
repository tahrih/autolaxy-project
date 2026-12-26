"""Checks the Diamonds economy (server/diamonds.py) through the real server: earning, spending, duplicates, two requests at once,
rights, unlocks, community rewards, ads. It works on a temporary folder: never on data/, never on Supabase.

    python scripts/test_diamonds.py"""
import json
import os
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "server"))
for k in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "AUTOLAXY_STORE", "VERCEL"):
    os.environ.pop(k, None)
tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
import datastore as ds  # noqa: E402
ds.DATA_DIR = tmp.name
import supa  # noqa: E402
supa.ENV_PATH = os.path.join(tmp.name, "none.env")
import server  # noqa: E402
import diamonds as dm  # noqa: E402

cfg = os.path.join(tmp.name, "config.json")
with open(cfg, "w") as f:
    json.dump({"base_url": "http://127.0.0.1", "admins": ["boss@example.com"]}, f)
server.CONFIG_PATH = cfg
server.Handler.log_message = lambda self, fmt, *a: print("   ", fmt % a) if fmt.startswith("diamonds") else None
server.Handler.session = lambda self: ("t", {"user": {"email": self.headers["X-User"] + "@example.com", "name": self.headers["X-User"].title() + " T", "provider": "email", "picture": ""},
                                              "exp": time.time() + 9e6}) if self.headers.get("X-User") else (None, None)
server.Handler.limited = lambda self, bucket, who=None: False
clock = [0]   # seconds the economy's clock is ahead
dm._now = lambda: int(time.time()) + clock[0]
srv = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
srv.cfg, srv.cfg_mtime = server.load_config(), os.path.getmtime(cfg)
threading.Thread(target=srv.serve_forever, daemon=True).start()
fails, done = [], 0


def call(user, method, path, body=None, headers=None):
    h = {"X-Requested-With": "autolaxy", "Content-Type": "application/json", **({"X-User": user} if user else {}), **(headers or {})}
    req = urllib.request.Request(f"http://127.0.0.1:{srv.server_address[1]}{path}", json.dumps(body).encode() if body is not None else None,
                                 {k: v for k, v in h.items() if v is not None}, method=method)
    try:
        with urllib.request.urlopen(req) as r:
            text, status = r.read().decode(), r.status
    except urllib.error.HTTPError as e:
        text, status = e.read().decode(), e.code
    try:
        return status, json.loads(text)
    except ValueError:
        return status, text


def check(name, ok, seen=""):
    global done
    done += 1
    if not ok:
        fails.append(name)
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f"   {seen}"))


post = lambda u, p, b=None: call(u, "POST", p, b or {})
gem = lambda u, what, b=None: post(u, "/api/diamonds/" + what, b)
bal = lambda u: call(u, "GET", "/api/diamonds")[1]["balance"]
admin = lambda b: post("boss", "/api/admin/diamonds", b)
wait = lambda s: clock.__setitem__(0, clock[0] + s)
later_day = lambda: wait(86400)

# ---- content: a free course without exam, a Premium Advanced course with quizzes, an article with a knowledge check
Q = [{"q": f"Q{i}", "options": ["a", "b", "c"], "a": 1, "why": "because"} for i in range(4)]
chapter = lambda n, quiz: {"title": f"Ch {n}", "lessons": [{"title": f"L{n}{i}", "html": "<p>" + "word " * 100 + "</p>"} for i in range(2)], "quizzes": [{"title": "Quiz", "questions": Q}] if quiz else []}
course = lambda cid, title, prem, quiz: {"id": cid, "category": "Autonomous Driving", "level": "Advanced" if prem else "Beginner", "premium": prem, "published": True, "hours": 1, "icon": "📘",
                                         "skills": ["ADAS"], "jobs": [], "versions": {"en": {"title": title, "bio": "b", "desc": "d", "chapters": [chapter(1, quiz), chapter(2, quiz)], "exam": []}}}
ds.write("courses.json", {"courses": [course("free-c", "Free", False, False), course("prem-c", "Prem", True, True)]})
for i, u in enumerate(("ann", "bob", "cat", "dan", "eve", "boss")):
    s, r = post(u, "/api/profile", {"first": u.title(), "last": "Test", "username": u + "_x", "role": "Student", "level": "Beginner", "country": "France"})
    assert s == 200, r
s, r = post("boss", "/api/admin/news", {"article": {"title": "Radar news", "html": "<p>" + "text " * 50 + "</p>", "status": "published", "cat": "ADAS", "quiz": Q[:2]}})
assert s == 200, r
AID = r["article"]["id"]

start = dm._seed()["rewards"]
admin({"save": "rewards", "value": {**start, "start": {**start["start"], "on": False}}})   # tested on its own below

print("\n-- access")
check("a visitor gets no wallet", call(None, "GET", "/api/diamonds")[0] == 401)
check("a visitor cannot claim", gem(None, "checkin")[0] == 401)
check("without the page's own header: refused (CSRF)", call("ann", "POST", "/api/diamonds/checkin", {}, {"X-Requested-With": None})[0] == 403)
check("a member is no admin", call("ann", "GET", "/api/admin/diamonds")[0] == 403 and post("ann", "/api/admin/diamonds", {"adjust": {"email": "ann@example.com", "amount": 500, "reason": "me"}})[0] == 403)
post("boss", "/api/admin/roles", {"email": "eve@example.com", "role": "editor", "rights": ["courses", "news", "sims", "challenges"]})
check("an editor is no admin of the economy", call("eve", "GET", "/api/admin/diamonds")[0] == 403 and post("eve", "/api/admin/diamonds", {"adjust": {"email": "eve@example.com", "amount": 5, "reason": "aaa"}})[0] == 403)
post("boss", "/api/admin/roles", {"email": "eve@example.com", "role": "member"})

print("\n-- daily visit and streak")
check("first visit +2", gem("ann", "checkin")[1]["got"][0]["amount"] == 2)
check("second visit the same day: nothing", gem("ann", "checkin")[1]["got"] == [] and bal("ann") == 2)
for _ in range(2):
    later_day()
    r = gem("ann", "checkin")[1]
check("third day in a row: bonus of 5", [g["amount"] for g in r["got"]] == [2, 5] and r["streak"] == 3, r)
later_day(), later_day()
check("a missed day starts again", gem("ann", "checkin")[1]["streak"] == 1)

print("\n-- lessons")
L = lambda n, c="free-c": {"kind": "lesson", "course": c, "lang": "en", "key": n}
b0 = bal("ann")
check("claim without opening: must wait", gem("ann", "claim", L("0-0"))[1].get("wait", 0) > 0 and bal("ann") == b0)
check("claim too early: must wait", gem("ann", "claim", L("0-0"))[1].get("wait", 0) > 0 and bal("ann") == b0)
wait(20)
r = gem("ann", "claim", {**L("0-0"), "amount": 9999, "balance": 9999})[1]
check("after the reading time +20, whatever the browser says", r["got"][0]["amount"] == 20 and r["balance"] == b0 + 20, r)
check("the same lesson again: nothing", gem("ann", "claim", L("0-0"))[1]["got"] == [] and bal("ann") == b0 + 20)
gem("ann", "open", L("0-1")), gem("ann", "open", L("1-0"))
wait(20)
a, b = gem("ann", "claim", L("0-1"))[1], gem("ann", "claim", L("1-0"))[1]
check("two lessons opened at once do not share their time", a["got"] and b.get("wait", 0) > 0, (a, b))
check("a lesson that does not exist", gem("ann", "open", L("9-9"))[0] == 404 and gem("ann", "claim", L("x"))[0] == 404)
check("a Premium lesson without access", gem("ann", "open", L("1-0", "prem-c"))[0] == 403)
wait(20)
gem("ann", "claim", L("1-0")), gem("ann", "open", L("1-1"))
wait(20)
gem("ann", "claim", L("1-1"))
post("bob", "/api/state", {"state": {"progress": {"free-c": {"lessons": {"0-0": True}}}}})
check("a lesson finished before: nothing to earn", gem("bob", "open", L("0-0"))[1].get("done") is True)
with ThreadPoolExecutor(8) as ex:
    gem("cat", "open", L("0-0"))
    wait(20)
    rs = list(ex.map(lambda _: gem("cat", "claim", L("0-0"))[1], range(16)))
check("16 claims at the same time: paid once", sum(g["amount"] for r in rs for g in r["got"] if g["kind"] == "lesson") == 20 and bal("cat") == 20, bal("cat"))

print("\n-- course and certificate")
state = {"progress": {"free-c": {"lessons": {k: True for k in ("0-0", "0-1", "1-0", "1-1")}, "quizzes": {}}}}
for u in ("ann", "dan"):
    post(u, "/api/state", {"state": state})
    post(u, "/api/account/confirm-name", {"name": u.title() + " Test"})
r = post("ann", "/api/certificate", {"course": "free-c", "lang": "en", "answers": []})[1]
check("course studied: +100, and the weekly challenges", {(g["kind"], g["amount"]) for g in r["gems"]["got"]} >= {("course", 100), ("weekly", 50)}, r)
b0 = bal("ann")
check("the certificate again: nothing", post("ann", "/api/certificate", {"course": "free-c", "lang": "en", "answers": []})[1]["gems"]["got"] == [] and bal("ann") == b0)
r = post("dan", "/api/certificate", {"course": "free-c", "lang": "en", "answers": []})[1]
check("a course only ticked off in the browser: certificate, no Diamonds", r.get("certificate") and r["gems"]["got"] == [], r)
post("ann", "/api/state", {"reset": True, "state": {}})
gem("ann", "open", L("0-0"))
wait(30)
check("starting again from zero pays nothing twice", gem("ann", "claim", L("0-0"))[1]["got"] == [] and bal("ann") == b0)

print("\n-- news")
N = {"kind": "news", "id": AID}
art = call("ann", "GET", "/api/news/" + AID)[1]["article"]
check("the answers never reach the browser", art["quiz"] and all(set(q) == {"q", "options"} for q in art["quiz"]) and "because" not in json.dumps(art))
gem("ann", "open", N)
wait(30)
check("wrong answers", gem("ann", "claim", {**N, "picks": [0, 1]})[1].get("pass") is False)
check("right answers +5", gem("ann", "claim", {**N, "picks": [1, 1]})[1]["got"][0]["amount"] == 5)
check("reading it again: nothing", gem("ann", "claim", {**N, "picks": [1, 1]})[1]["got"] == [])
for _ in range(3):
    gem("bob", "open", N), wait(30)
    r = gem("bob", "claim", {**N, "picks": [0, 0]})[1]
check("three wrong tries: a wait", r["left"] == 0 or gem("bob", "claim", {**N, "picks": [1, 1]})[1].get("tries"), r)

print("\n-- quizzes and Premium content")
K = lambda key: {"kind": "quiz", "course": "prem-c", "lang": "en", "key": key}
gem("ann", "open", K("0")), wait(15)
check("a failed quiz: nothing", gem("ann", "claim", {**K("0"), "picks": [0, 0, 1, 1]})[1]["pass"] is False)
check("a passed quiz +10", gem("ann", "claim", {**K("0"), "picks": [1, 1, 1, 0]})[1]["got"][0]["amount"] == 10)
cs = {c["id"]: c for c in call("ann", "GET", "/api/courses")[1]["courses"]}
v = cs["prem-c"]["versions"]["en"]["chapters"]
check("Premium lessons after chapter 1 stay on the server", v[0]["lessons"][0]["html"] and not v[1]["lessons"][0]["html"] and v[1]["quizzes"][0]["questions"] == [{}] * 4 and cs["free-c"]["versions"]["en"]["chapters"][1]["lessons"][0]["html"])
check("no certificate of a Premium course without access", post("ann", "/api/certificate", {"course": "prem-c", "lang": "en", "answers": []})[0] == 403)

print("\n-- the store")
shop = {i["id"]: i for i in call("dan", "GET", "/api/diamonds")[1]["store"]}
check("Premium courses and simulators are in the store by themselves, at the standard price", shop["course:prem-c"]["price"] == 300 and any(k.startswith("sim:") and i["price"] == 100 for k, i in shop.items()) and "course:free-c" not in shop, {k: i["price"] for k, i in shop.items()})
sid = next(k for k in shop if k.startswith("sim:"))
check("the admin gives a course and a simulator their own price", admin({"save": "itemPrices", "value": {"course:prem-c": 250, sid: 40}})[0] == 200 and {i["id"]: i["price"] for i in call("dan", "GET", "/api/diamonds")[1]["store"]}[sid] == 40
      and next(c for c in call("dan", "GET", "/api/courses")[1]["courses"] if c["id"] == "prem-c")["gems"] == 250)
check("only an admin sets prices", post("ann", "/api/admin/diamonds", {"save": "itemPrices", "value": {"course:prem-c": 1}})[0] == 403)
check("a new standard price does not change an own price", admin({"save": "prices", "value": {"course": 500, "sim": 70}})[0] == 200 and dm.price("course", ds.course_by_id("prem-c") if hasattr(ds, "course_by_id") else next(c for c in ds.courses() if c["id"] == "prem-c")) == 250)
admin({"save": "itemPrices", "value": {"course:prem-c": 300}})
s, r = gem("dan", "unlock", {"item": "course:prem-c"})
check("too few Diamonds", s == 400 and bal("dan") == 0, r)
check("an admin gives Diamonds, with a reason", admin({"adjust": {"email": "dan@example.com", "amount": 700, "reason": "Test"}})[0] == 200 and bal("dan") == 700)
check("no gift without a reason", admin({"adjust": {"email": "dan@example.com", "amount": 1, "reason": ""}})[0] == 400)
check("an admin cannot take more than there is", admin({"adjust": {"email": "dan@example.com", "amount": -701, "reason": "Test"}})[0] == 400 and bal("dan") == 700)
with ThreadPoolExecutor(8) as ex:
    rs = [x[0] for x in ex.map(lambda _: gem("dan", "unlock", {"item": "course:prem-c", "price": 1}), range(12))]
check("12 purchases at the same time: paid once", rs.count(200) == 1 and bal("dan") == 400, (rs, bal("dan")))
with ThreadPoolExecutor(8) as ex:
    rs = [x[0] for x in ex.map(lambda i: gem("dan", "unlock", {"item": i}), ["gold-cert", "cv"] * 5)]
check("different purchases at once never go below zero", bal("dan") == 200 and rs.count(200) == 1, (rs, bal("dan")))
check("nothing to sell in an empty item", gem("dan", "unlock", {"item": "resources"})[0] == 400 and bal("dan") == 200)
cs = {c["id"]: c for c in call("dan", "GET", "/api/courses")[1]["courses"]}
check("the unlock opens the course", cs["prem-c"]["versions"]["en"]["chapters"][1]["lessons"][0]["html"] and gem("dan", "open", L("1-0", "prem-c"))[0] == 200)
s1, s2 = gem("dan", "cv")[0], gem("bob", "cv")[0]
check("the CV evaluation only for its owner", (s1, s2) == (200, 403), (s1, s2))
check("/api/me tells what is unlocked", call("dan", "GET", "/api/me")[1]["diamonds"]["courses"] == ["prem-c"])
had = bal("dan")
s, r = gem("dan", "cv/pay", {"id": "try-00001"})
check("a CV analysis costs 5, each time", s == 200 and r["paid"] == 5 and gem("dan", "cv/pay", {"id": "try-00002"})[1]["paid"] == 5 and bal("dan") == had - 10, r)
with ThreadPoolExecutor(6) as ex:
    list(ex.map(lambda _: gem("dan", "cv/pay", {"id": "try-00003"}), range(6)))
check("the same try sent again is paid once", bal("dan") == had - 15)
s, r = gem("eve", "cv/pay", {"id": "try-00001"})
check("too few Diamonds: no analysis, nothing taken", (s == 400 and "enough" in r["error"]) if bal("eve") < 5 else r["paid"] == 5, r)
check("nothing with full access, wrong ids refused, visitors not", gem("boss", "cv/pay", {"id": "try-00001"})[1]["paid"] == 0 and gem("dan", "cv/pay", {"id": "x"})[0] == 400 and gem(None, "cv/pay", {"id": "try-00009"})[0] == 401)
check("only an admin sets its price; 0 = free", admin({"save": "prices", "value": {"course": 500, "sim": 70, "cv": 0}})[0] == 200 and gem("dan", "cv/pay", {"id": "try-00004"})[1]["paid"] == 0)
admin({"save": "prices", "value": {"course": 500, "sim": 70, "cv": 5}})
admin({"adjust": {"email": "dan@example.com", "amount": 15, "reason": "Test"}})
course = next(c for c in ds.courses() if c["id"] == "prem-c")
dm.rename("course", "prem-c", "prem-new")
check("a course with a new address stays unlocked", dm.unlocked("dan@example.com")["course"]({**course, "id": "prem-new"}) and not dm.unlocked("dan@example.com")["course"](course))
dm.rename("course", "prem-new", "prem-c")
check("and back again", dm.unlocked("dan@example.com")["course"](course))

print("\n-- starting a course")
admin({"save": "rewards", "value": start})
b0, S = bal("eve"), lambda c: gem("eve", "open", {"kind": "lesson", "course": c, "lang": "en", "key": "0-0"})[1]
with ThreadPoolExecutor(6) as ex:
    rs = [sum(g["amount"] for g in r["got"]) for r in ex.map(lambda _: S("free-c"), range(6))]
check("starting a course gives 5 Diamonds, once, even 6 times at once", sum(rs) == 5 and bal("eve") == b0 + 5, rs)
check("another course before the first is finished: nothing", S("prem-c")["got"] == [] and bal("eve") == b0 + 5)
post("eve", "/api/state", {"state": {"progress": {"free-c": {"lessons": {f"{c}-{l}": True for c in (0, 1) for l in (0, 1)}}}}})
post("eve", "/api/account/confirm-name", {"name": call("eve", "GET", "/api/me")[1]["profile"]["name"]})
s, r = post("eve", "/api/certificate", {"course": "free-c", "lang": "en", "answers": []})
check("the first course is finished", s == 200, r)
b0 = bal("eve")
check("now the next course gives 5, and the first one nothing more", S("free-c")["got"] == [] and sum(g["amount"] for g in S("prem-c")["got"]) == 5 and S("prem-c")["got"] == [] and bal("eve") == b0 + 5)
admin({"save": "rewards", "value": {**start, "start": {**start["start"], "on": False}}})

print("\n-- Premium paid with PayPal")
import plans
check("nothing is sold for now: no prices, no orders", call(None, "GET", "/api/config")[1]["offers"] is None and post("bob", "/api/order/new", {"offer": "month"})[0] == 400)
plans.SELLING = True   # the rest checks what comes back later
order = lambda who, what, b: post(who, "/api/order/" + what, b)
full = lambda who: call(who, "GET", "/api/me")[1]["fullAccess"]
check("no PayPal address yet: no order", order("bob", "new", {"offer": "month"})[0] == 400)
check("only an admin sets the offers", post("bob", "/api/admin/plans", {"offers": {"month": 1, "life": 1, "paypal": "bob@example.com"}})[0] == 403)
check("a wrong PayPal address is refused", post("boss", "/api/admin/plans", {"offers": {"month": 9.99, "life": 299, "paypal": "javascript:alert(1)"}})[0] == 400)
r = post("boss", "/api/admin/plans", {"offers": {"month": 9.99, "life": 299, "paypal": "https://paypal.me/autolaxy"}})
r = post("boss", "/api/admin/plans", {"offers": r[1]["offers"]})
check("the admin enters the PayPal.me link; it can be saved again", r[0] == 200 and r[1]["offers"]["paypal"] == "paypal.me/autolaxy", r)
check("everybody sees the prices, not the address", call(None, "GET", "/api/config")[1]["offers"] == {"month": 9.99, "life": 299, "paypal": True})
check("a visitor cannot order", order(None, "new", {"offer": "month"})[0] in (401, 403))
check("an unknown offer", order("bob", "new", {"offer": "free"})[0] == 400)
o = order("bob", "new", {"offer": "month", "amount": 0.01, "state": "ok"})[1]["order"]
check("the price comes from the server", o["amount"] == 9.99 and o["state"] == "open" and "/autolaxy/9.99USD" in o["url"], o)
TX = "5TY05013RG002845M"
check("a transaction ID that cannot be one", order("bob", "paid", {"id": o["id"], "tx": "no"})[0] == 400)
check("another member cannot use the order", order("cat", "paid", {"id": o["id"], "tx": TX})[0] == 404)
post("bob", "/api/state", {"state": {"plan": "premium"}})
s, r = order("bob", "paid", {"id": o["id"], "tx": TX.lower()})
check("saying that it is paid opens nothing", s == 200 and r["order"]["state"] == "sent" and not full("bob"), r)
check("a member cannot confirm", post("bob", "/api/admin/plans", {"order": o["id"], "ok": True})[0] == 403 and not full("bob"))
check("the admin sees it waiting", call("boss", "GET", "/api/admin/plans?counts=1")[1]["orders"] == 1)
o2 = order("cat", "new", {"offer": "life"})[1]["order"]
check("the same transaction ID twice", order("cat", "paid", {"id": o2["id"], "tx": TX})[0] == 400)
with ThreadPoolExecutor(6) as ex:
    rs = [x[0] for x in ex.map(lambda _: post("boss", "/api/admin/plans", {"order": o["id"], "ok": True}), range(6))]
rec = ds.read(ds.PLANS_FILE, {})["plans"]["bob@example.com"]
check("confirmed, even 6 times at once: one month, once", rs.count(200) == 1 and full("bob") and len(rec["log"]) == 1 and 27 * 86400 < rec["until"] - time.time() < 33 * 86400, (rs, rec))
o3 = order("bob", "new", {"offer": "month"})[1]["order"]
order("bob", "paid", {"id": o3["id"], "tx": "AAAABBBBCCCC1"}), post("boss", "/api/admin/plans", {"order": o3["id"], "ok": True})
check("paid again: the second month follows the first", ds.read(ds.PLANS_FILE, {})["plans"]["bob@example.com"]["until"] - rec["until"] > 27 * 86400)
order("cat", "paid", {"id": o2["id"], "tx": "AAAABBBBCCCC2"})
check("no refusal without a reason", post("boss", "/api/admin/plans", {"order": o2["id"], "ok": False, "note": ""})[0] == 400)
post("boss", "/api/admin/plans", {"order": o2["id"], "ok": False, "note": "Not found in PayPal"})
r = call("cat", "GET", "/api/order")[1]["order"]
check("refused: no access, and the member reads why", r["state"] == "no" and r["note"] == "Not found in PayPal" and not full("cat"), r)
o4 = order("cat", "new", {"offer": "life"})[1]["order"]
order("cat", "paid", {"id": o4["id"], "tx": "AAAABBBBCCCC2"}), post("boss", "/api/admin/plans", {"order": o4["id"], "ok": True})
check("full access for good", full("cat") and ds.read(ds.PLANS_FILE, {})["plans"]["cat@example.com"]["until"] == 0 and order("cat", "new", {"offer": "month"})[0] == 400)
r = {n["kind"] for n in call("cat", "GET", "/api/notifications")[1]["items"]}
check("both are told", {"payok", "payno"} <= r and "paynew" in {n["kind"] for n in call("boss", "GET", "/api/notifications")[1]["items"]}, r)
for u in ("bob", "cat"):   # the rest of the tests need them without Premium
    call("boss", "DELETE", f"/api/admin/plans?email={u}@example.com")

print("\n-- community")
clock[0] += 4 * 86400   # the voters' accounts must be a few days old
sp = next(s["id"] for s in call("bob", "GET", "/api/community")[1]["spaces"] if s["id"] != "announcements" and not s.get("builtin"))
for u in ("bob", "cat", "dan"):
    post(u, "/api/community/join", {"space": sp})
text = "How do you calibrate the front radar after a windscreen change? " * 5
b0 = bal("bob")
tid = post("bob", "/api/community/post", {"space": sp, "kind": "question", "title": "Radar calibration", "body": text})[1]["id"]
check("a new post alone earns nothing", bal("bob") == b0)
post("cat", "/api/community/vote", {"thread": tid})
check("found useful by a member: +10 (and the weekly challenge)", bal("bob") - b0 == 60, bal("bob") - b0)
b1, c0 = bal("bob"), bal("cat")
r = post("cat", "/api/community/reply", {"thread": tid, "body": "ok thanks"})[1]
check("a short answer earns nothing", bal("cat") == c0 and not r.get("gems"))
r = post("cat", "/api/community/reply", {"thread": tid, "body": "Use a target board at 2 m, level the car first, then start the static calibration in the tester and check the aiming angle afterwards. " * 2})[1]
check("a thoughtful answer +2", r["gems"]["got"][0] == {"kind": "reply", "amount": 2, "text": "Radar calibration", "limit": False}, r.get("gems"))
rid = r["result"]["id"]
c1 = bal("cat")
post("bob", "/api/community/accept", {"thread": tid, "reply": rid})
check("an accepted answer +10", bal("cat") - c1 == 10, bal("cat") - c1)
post("bob", "/api/community/accept", {"thread": tid, "reply": rid}), post("bob", "/api/community/accept", {"thread": tid, "reply": rid})
check("accepted again: nothing", bal("cat") - c1 == 10)
notes = call("cat", "GET", "/api/notifications")[1]
check("the bell tells it", any(n["kind"] == "gem" for n in notes["items"]) and notes["diamonds"] == bal("cat"))
t2 = post("dan", "/api/community/post", {"space": sp, "kind": "question", "title": "Copied text here", "body": text})[1]["id"]
d0 = bal("dan")
post("cat", "/api/community/vote", {"thread": t2})
check("a copied text earns nothing", bal("dan") == d0)
call("bob", "DELETE", "/api/community/thread/" + tid)
check("a deleted discussion: its rewards go back", bal("bob") == b1 - 10 and bal("cat") == c1 - 2, (bal("bob") - b1, bal("cat") - c1))

print("\n-- limits, frozen wallets, rewarded ads")
sd = dm._seed()["rewards"]
sd["news"]["day"] = 0
admin({"save": "rewards", "value": sd})
gem("cat", "open", N), wait(30)
r = gem("cat", "claim", {**N, "picks": [1, 1]})[1]
check("above the limit: nothing, and it says so", r["got"][0]["amount"] == 0 and r["got"][0]["limit"], r)
admin({"freeze": {"email": "cat@example.com", "on": True, "reason": "Test"}})
later_day()
check("a frozen wallet earns and spends nothing", gem("cat", "checkin")[1]["got"] == [] and gem("cat", "unlock", {"item": "cv"})[0] == 403)
check("rewarded ads are off at first", gem("ann", "ad/start")[0] == 404 and call("ann", "GET", "/api/diamonds")[1]["ad"] is None)
AD = {"standard": {"on": True, "client": "ca-pub-1234567890123456", "list": "11111111", "article": "22222222"}, "rewarded": {"provider": "gam", "unit": "/1234/rewarded", "amount": 5, "day": 2, "week": 3}}
check("the ads' settings", admin({"save": "ads", "value": AD})[0] == 200, admin({"save": "ads", "value": AD}))
b0 = bal("ann")
x = gem("ann", "ad/start")[1]
check("an ad that ended at once is refused", gem("ann", "ad/done", {"id": x["id"], "result": "viewed"})[1].get("refused") and bal("ann") == b0)
x = gem("ann", "ad/start")[1]
wait(20)
check("an ad closed early: nothing", gem("ann", "ad/done", {"id": x["id"], "result": "dismissed"})[1]["got"] == [])
for _ in range(2):
    x = gem("ann", "ad/start")[1]
    wait(20)
    gem("ann", "ad/done", {"id": x["id"], "result": "viewed"})
check("two ads seen +10, and the same one never twice", bal("ann") == b0 + 10 and gem("ann", "ad/done", {"id": x["id"], "result": "viewed"})[0] == 404)
check("the daily limit of ads", gem("ann", "ad/start")[0] == 400)
check("an ad number of someone else", gem("bob", "ad/done", {"id": x["id"], "result": "viewed"})[0] == 404)
s, page = call("ann", "GET", "/news/" + AID)
check("no normal ad on an article that gives Diamonds", s == 200 and "adsbygoogle" not in page and 'id="checkBox"' in page)
plain = post("boss", "/api/admin/news", {"article": {"title": "Plain article", "html": "<p>" + "text " * 50 + "</p>", "status": "published", "cat": "EV"}})[1]["article"]["id"]
page = call(None, "GET", "/news/" + plain)[1]
check("a normal ad on another article, without any reward", "data-ad-slot=\"22222222\"" in page and "checkBox" not in page)
check("ads.txt", call(None, "GET", "/ads.txt")[1] == "google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n")

print("\n-- leaderboard, ledger, audit, deletion")
gem("bob", "open", L("0-1")), wait(30), gem("bob", "claim", L("0-1"))   # (the clock may have reached the next month)
rows = call("ann", "GET", "/api/diamonds/board?p=month")[1]["rows"]
names = [r["name"] for r in rows]
check("ranked, without the team, frozen wallets and gifts", rows == sorted(rows, key=lambda r: -r["n"]) and "bob_x" in names and "cat_x" not in names and "dan_x" not in names, rows)
gem("bob", "hide", {"on": True})
check("a member can leave it", "bob_x" not in [r["name"] for r in call("dan", "GET", "/api/diamonds/board?p=month")[1]["rows"]])
for u in ("ann", "bob", "cat", "dan"):
    m = call("boss", "GET", f"/api/admin/diamonds?view=member&email={u}@example.com")[1]
    check(f"the ledger adds up to the balance ({u})", m["ok"] and m["b"] == m["te"] - m["ts"] + sum(t["n"] for t in m["tx"] if t["k"] in ("take", "refund")), (m["b"], m["ledger"], m["te"], m["ts"]))
log = call("boss", "GET", "/api/admin/diamonds?view=audit")[1]["log"]
check("every admin action is in the audit list", {x["what"] for x in log} >= {"credit", "freeze", "settings"} and all(x["by"] == "boss@example.com" for x in log))
check("the settings that changed are listed", any("news.day: 3 → 0" in x["text"] for x in log), [x["text"] for x in log])
first = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 86400))
last = time.strftime("%Y-%m-%d", time.gmtime(dm._now()))
tx = call("boss", "GET", f"/api/admin/diamonds?view=tx&from={first}&to={last}")[1]
check("all transactions, each with its own number", tx["n"] > 20 and len({r["id"] for r in tx["rows"]}) == tx["n"])
check("the member's file", len(call("ann", "GET", "/api/account/export")[1]["diamonds"]["transactions"]) > 5)
post("ann", "/api/account/delete", {"confirm": "ann@example.com"})
tx = call("boss", "GET", f"/api/admin/diamonds?view=tx&from={first}&to={last}")[1]
check("a deleted account leaves no name", all("ann" not in r["who"] for r in tx["rows"]) and ds.read_text(dm._file("ann@example.com")) is None)
print("\n-- challenges: the clock, 3 attempts a day, the reward, the ranking")
import challenges as ch  # noqa: E402
now = [time.time() + clock[0]]
ch._now = lambda: now[0]
save = lambda title, **k: post("boss", "/api/admin/challenges", {"challenge": {"minutes": 5, "pass": 75, "published": True, "versions": {"en": {"title": title, "desc": "", "questions": Q}}, **k}})[1]["challenge"]
c1, c2 = save("First one", gems=40), save("Second one")
RIGHT, WRONG = [1] * 4, [0] * 4


def play(u, c, picks, seconds):
    s, r = post(u, "/api/challenge/start", {"id": c["id"], "lang": "en"})
    if s != 200:
        return s, r
    now[0] += seconds
    return post(u, "/api/challenge", {"id": c["id"], "run": r["run"], "picks": picks})


for u in ("gus", "hal", "ivy", "jan"):
    assert post(u, "/api/profile", {"first": u.title(), "last": "Test", "username": u + "_x", "role": "Student", "level": "Beginner", "country": "France"})[0] == 200
s, r = call("gus", "GET", "/api/challenges")
check("the list holds no question and no answer", s == 200 and "questions" not in json.dumps(r["challenges"]) and all(c["gems"] > 0 for c in r["challenges"]))
s, r = post("gus", "/api/challenge/start", {"id": c1["id"], "lang": "en"})
check("the questions come without the answers", s == 200 and set(r["questions"][0]) == {"q", "options"} and r["mine"]["left"] == 2)
again = post("gus", "/api/challenge/start", {"id": c1["id"], "lang": "en"})[1]
check("a page loaded again goes on with the same attempt", again["run"] == r["run"] and again["mine"]["left"] == 2)
check("answers without a started attempt: refused", post("hal", "/api/challenge", {"id": c1["id"], "run": "x", "picks": RIGHT})[0] == 400)
now[0] += 180
before = bal("gus")
s, r = post("gus", "/api/challenge", {"id": c1["id"], "run": r["run"], "picks": RIGHT})
check("passed: badge, time of the server's clock, the challenge's Diamonds", r["pass"] and r["new"] and 179000 <= r["ms"] <= 181000 and bal("gus") == before + 40, r)
with ThreadPoolExecutor(4) as pool:
    list(pool.map(lambda _: post("gus", "/api/challenge", {"id": c1["id"], "run": again["run"], "picks": RIGHT}), range(4)))
check("the same answers sent again pay nothing more", bal("gus") == before + 40)
play("gus", c1, RIGHT, 5)
check("passed again: no second reward", bal("gus") == before + 40)
s, r = play("hal", c1, WRONG, 20)
check("failed: no right answer is shown, no Diamonds", s == 200 and not r["pass"] and "answers" not in r and not bal("hal"), r)
play("hal", c1, RIGHT, 20)
play("ivy", c1, RIGHT, 120)
play("jan", c1, RIGHT, 400)   # after the end
board = lambda c="", u="gus": call(u, "GET", "/api/challenges/board?id=" + c)[1]
names = lambda b: [x["name"][:3] for x in b["rows"]]
check("one challenge: first attempt before a faster second one, then the time; too late is not passed", names(board(c1["id"])) == ["ivy", "gus", "hal"], board(c1["id"]))
check("practice does not change the result", board(c1["id"])["me"]["ms"] >= 179000 and board(c1["id"])["me"]["tries"] == 1)
play("hal", c2, RIGHT, 200)
check("all: the most challenges completed is first", names(board()) == ["hal", "ivy", "gus"], board())
for _ in range(2):
    s, r = play("jan", c1, WRONG, 10)
s4, r4 = play("jan", c1, RIGHT, 10)
check("3 attempts a day, not more", s == 200 and r["mine"]["left"] == 0 and s4 == 400 and "tomorrow" in r4["error"], r4)
check("another challenge has its own attempts", play("jan", c2, WRONG, 10)[0] == 200)
with ThreadPoolExecutor(6) as pool:
    runs = list(pool.map(lambda _: post("eve", "/api/challenge/start", {"id": c1["id"], "lang": "en"}), range(6)))
check("started 6 times at once: one attempt", len({r["run"] for _, r in runs}) == 1 and runs[0][1]["mine"]["left"] == 2)
now[0] += 86400
s, r = play("jan", c1, RIGHT, 10)
check("the next day: new attempts, all of them count in the ranking", r["pass"] and board(c1["id"], "jan")["me"]["tries"] == 4, r)
post("ivy", "/api/state", {"reset": True})
check("starting again from zero leaves the ranking…", "ivy" not in names(board()))
play("ivy", c1, RIGHT, 3)
check("…and does not improve the result", board(c1["id"], "ivy")["me"]["ms"] == 120000 and bal("ivy") > 0)
play("boss", c1, RIGHT, 3)
check("the team is not ranked and gets no Diamonds", "bos" not in names(board()) and not any(x["k"] == "challenge" for x in call("boss", "GET", "/api/diamonds")[1]["history"]))
check("a visitor sees no ranking and starts nothing", call(None, "GET", "/api/challenges/board")[0] == 401 and post(None, "/api/challenge/start", {"id": c1["id"]})[0] in (401, 403))
s, r = post("hal", "/api/challenge/start", {"id": c1["id"], "lang": "en"})
post("boss", "/api/admin/challenges", {"challenge": {**c1, "minutes": 6, "updated": 0}}), time.sleep(1.1)
post("boss", "/api/admin/challenges", {"challenge": {**c1, "minutes": 7}})
s2, r2 = post("hal", "/api/challenge", {"id": c1["id"], "run": r["run"], "picks": RIGHT})
check("changed meanwhile: the attempt is given back", s2 == 400 and call("hal", "GET", "/api/challenges")[1]["mine"][c1["id"]]["left"] == r["mine"]["left"] + 1, r2)
check("in the member's file", any(x["challenge"] == "First one" for x in call("gus", "GET", "/api/account/export")[1]["challengeAttempts"]))
post("gus", "/api/account/delete", {"confirm": "gus@example.com"})
check("a deleted account leaves the ranking", "gus" not in names(board(u="hal")) and "gus@example.com" not in ds.read("challenge_runs.json", {}))

off = {**dm._seed(), "on": False}
admin({"save": "general", "value": off})
check("switched off: nothing is given or sold, unlocks stay", gem("bob", "checkin")[1]["got"] == [] and gem("dan", "unlock", {"item": sid})[0] == 404 and gem("dan", "cv")[0] == 200)
srv.shutdown()
print(f"\n{done - len(fails)} of {done} checks passed" + ("" if not fails else ": " + "; ".join(fails)))
sys.exit(bool(fails))
