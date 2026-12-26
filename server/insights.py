"""The admin dashboard's statistics (admin.html#/dashboard): how the platform grows, which of its parts people use and
which they leave aside, who the members are, where visitors come from and when they come.

Read from data/events.jsonl (datastore.log_event) and the members' data each time the dashboard opens. People are counted,
not clicks: a visitor (random browser ID) who logs in counts as the same person as before. The team's own visits (admins
and editors) are left out unless team=True: they would hide what the members do."""
import re
import threading
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone

import challenges
import community
import datastore as ds
import news
import plans
import roles
import sims

PERIODS = (1, 7, 30, 90, 365)   # days up to now; 1 = the last 24 hours
MAX_DAYS = 1096   # the longest period an admin can choose
QUIET = 30   # days without a visit: "quiet" members

# The parts of the platform: id, its pages, what counts as really using it (an event or a page), and whether visitors
# without an account can use it. The names are in js/admin-dashboard.js FEATURES.
FEATURES = [
    ("courses", r"/(academy|course|lesson|quiz|exam|certificate)(/|$)", {"lesson_done", "quiz", "exam_pass"}, None, False),
    ("sims", r"/(simulators|sim)(/|$)", {"sim_open"}, None, False),
    ("challenges", r"/(challenges|challenge|badge)(/|$)", {"challenge"}, None, False),
    ("community", r"/(community|space|thread|member)(/|$)", {"post"}, r"/thread/", False),
    ("news", r"/(news|article)(/|$)", {"news_share"}, r"/news/.", True),
    ("ai", r"/ai$", {"ai_question"}, None, False),
    ("cv", r"/ai/cv$", {"cv_analyse"}, None, False),
    ("road", r"/ai/road(/|$)", set(), r"/ai/road/.", False),
    ("jobs", r"/jobs(/|$)", {"job_search", "job_open"}, None, True),
    ("diamonds", r"/diamonds(/|$)", {"gem_unlock"}, None, False),
    ("pricing", r"/pricing(/|$)", {"plan_choose", "coupon"}, None, True),
]
if not plans.SELLING:
    FEATURES = [f for f in FEATURES if f[0] != "pricing"]
FEATURES = [(i, re.compile(p), ev, re.compile(a) if a else None, pub) for i, p, ev, a, pub in FEATURES]
BY_EVENT = {e: f[0] for f in FEATURES for e in f[2]}
# Counted only since js/visit.js exists (reading an article, the tabs of the AI page, choosing a plan): what happened before
# that says nothing about how much they are used. "dev" in a page view marks the start of that time.
LATE = {"news", "cv", "road", "pricing", "diamonds"}
COURSE_PATH = re.compile(r"^/(?:course|lesson|quiz|exam)/([\w-]+)")
DIMS = ("role", "level", "country", "lang", "method")


def feature_of(e, p):
    """(feature, really used) of an event; feature None: the home page, the account pages, the information pages…"""
    if e != "page_view":
        return BY_EVENT.get(e), True
    path = p.get("path") or "/"
    for fid, pages, _, act, _ in FEATURES:
        if pages.match(path):
            return fid, bool(act and act.match(path))
    return None, False


_popular = {}   # data folder -> (until when, ids)


def popular(admins):
    """The three published courses most members studied in the last 30 days, the first one first; a course needs at least
    3 members, the team left out. Only their order goes to the platform (the recommended courses). Kept 10 minutes."""
    hit = _popular.get(ds.DATA_DIR)
    if not hit or time.time() > hit[0]:
        editors, who = {e for e, r in roles.all_roles().items() if r.get("role") == "editor"}, defaultdict(set)
        for e in ds._events(time.time() - 30 * 86400):
            if e.get("u") and e.get("e") in ("course_open", "lesson_done", "quiz", "exam_pass"):
                who[(e.get("p") or {}).get("course")].add(e["u"])
        team = {u for u in set().union(*who.values()) if u in editors or u in admins}
        top = sorted(((len(who[c["id"]] - team), c["id"]) for c in ds.courses()), key=lambda x: -x[0])
        hit = _popular[ds.DATA_DIR] = (time.time() + 600, [c for n, c in top if n >= 3][:3])
    return hit[1]


_kept = {}   # the last answers: with many events they take a moment to count; kept 20 times as long as that (at most 5 min)
_busy = threading.Lock()


def period(days, first, last, tz):
    """The period to count: {start, end, cap (now, or the end if it is over), days, sec (one point of the charts: an hour, a
    day or a week), shift (a point covers 24 hours up to now: it is named after the day it ends)}. first, last: the days
    (YYYY-MM-DD, the admin's clock) of a period the admin chose, both included; else the last `days` days."""
    now = time.time()
    if first or last:
        try:
            a, b = date.fromisoformat(first), date.fromisoformat(last)
        except ValueError:
            raise ValueError("Choose the first and the last day.")
        today = datetime.fromtimestamp(now + tz * 60, timezone.utc).date()
        b = min(b, today)
        if a > b:
            raise ValueError("The first day must be before the last day, and not in the future.")
        days = (b - a).days + 1
        if days > MAX_DAYS:
            raise ValueError("A period can be at most 3 years long.")
        midnight = lambda d: datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp() - tz * 60
        start, end, shift = midnight(a), midnight(b + timedelta(days=1)), 0
    elif days == 1:   # 24 points on full hours, the last one is the current hour
        end = (int(now + tz * 60) // 3600 + 1) * 3600 - tz * 60
        start, shift = end - 86400, 0
    else:
        start, end, shift = now - days * 86400, now, 86400
    return {"start": start, "end": end, "cap": min(now, end), "days": days, "shift": shift, "sec": 3600 if days == 1 else 7 * 86400 if days > 120 else 86400}


_first = {}   # data folder -> when js/visit.js began to count (it does not change any more once it is found)


def _counted_since(now):
    if ds.DATA_DIR not in _first:
        t = next((e["t"] for e in ds._events(0) if (e.get("p") or {}).get("dev")), None)
        if t is None:
            return now
        _first[ds.DATA_DIR] = t
    return _first[ds.DATA_DIR]


def dashboard(days, team, tz, admins, first="", last=""):
    span = period(days, first, last, tz)   # also refuses wrong dates
    key = (days, team, tz, first, last)
    with _busy:
        hit = _kept.get(key)
        if hit and time.time() < hit[0]:
            return hit[1]
        t = time.perf_counter()
        out = {**_count(span, team, tz, admins), "from": first, "to": last}
        took = time.perf_counter() - t
        _kept.clear()
        if took > .5:
            _kept[key] = (time.time() + min(300, took * 20), out)
        return out


def _count(span, team, tz, admins):
    now = time.time()
    start, end, cap, days, sec = (span[k] for k in ("start", "end", "cap", "days", "sec"))
    before, before_end = start - (end - start), cap - (end - start)   # the period just before; today so far is compared with yesterday until the same hour
    users = ds.read("users.json", {})
    editors = {e for e, r in roles.all_roles().items() if r.get("role") == "editor"}
    staff = {e for e in users if e in admins} | editors
    events = [e for e in ds._events(before) if e["t"] < end]
    owner, crew = {}, set()   # browser -> the member who used it last; browsers of the team
    for e in events:
        if e.get("u"):
            owner[e["v"]] = e["u"]
            if e["u"] in staff:
                crew.add(e["v"])
    fresh = _counted_since(now)
    local = lambda t: t + tz * 60   # the admin's clock, for days and hours
    day_of = lambda t: datetime.fromtimestamp(local(t), timezone.utc).strftime("%Y-%m-%d")
    members = {e: u for e, u in users.items() if u.get("role") and (team or e not in staff) and (u.get("first_seen") or 0) < end}   # those who had joined by then

    people, prev_people, active, prev_active = set(), set(), set(), set()
    views = prev_views = left_out = 0
    n, pn = Counter(), Counter()
    days_of = defaultdict(set)                  # person -> days seen
    last_slot = int((end - start - 1) // sec)   # the points of the charts, counted back from the end
    slot = lambda t: max(0, min(last_slot, int((end - t) // sec)))
    s_people, s_members, s_learn = defaultdict(set), defaultdict(set), Counter()
    f_people, f_able, f_prev, f_acted, f_days, f_views = defaultdict(set), defaultdict(set), defaultdict(set), defaultdict(set), defaultdict(lambda: defaultdict(set)), Counter()
    item = defaultdict(lambda: {"people": set(), "prev": set(), "acted": set(), "done": set()})   # (kind, id)
    hours = defaultdict(set)                    # (weekday, hour) -> {(day, person)}
    entry, devices, campaigns, joined_by = {}, defaultdict(set), defaultdict(set), set()
    shares, nets, titles, specs, spec_countries, words, missing, cv_top, chosen = Counter(), Counter(), {}, Counter(), Counter(), Counter(), Counter(), Counter(), defaultdict(set)

    for e in events:
        t, kind, p = e["t"], e["e"], e.get("p") or {}
        if kind == "search":   # kept without its author
            if t >= start and p.get("q"):
                words[p["q"]] += 1
                if not p.get("n"):
                    missing[p["q"]] += 1
            continue
        who = e.get("u") or owner.get(e["v"]) or e["v"]
        if not team and (who in staff or e["v"] in crew and not e.get("u")):
            left_out += t >= start and kind == "page_view"
            continue
        cur = t >= start
        if before_end <= t < start:
            continue
        fid, acted = feature_of(kind, p)
        path = p.get("path") or ""
        what = None
        if kind == "page_view":
            m = COURSE_PATH.match(path)
            what = ("course", m.group(1)) if m else next(((k, path[len(x):]) for k, x in (("sim", "/sim/"), ("news", "/news/"), ("challenge", "/challenge/"), ("space", "/space/"), ("thread", "/thread/")) if path.startswith(x)), None)
        elif kind in ("course_open", "lesson_done", "quiz", "exam_pass"):
            what = ("course", p.get("course"))
        elif kind == "sim_open":
            what = ("sim", p.get("sim"))
        elif kind == "challenge":
            what = ("challenge", p.get("id"))
        if not cur:
            prev_people.add(who)
            pn[kind] += 1
            prev_views += kind == "page_view"
            if e.get("u"):
                prev_active.add(who)
            if fid:
                f_prev[fid].add(who)
            if what:
                item[what]["prev"].add(who)
            continue
        people.add(who)
        n[kind] += 1
        d, k = day_of(t), slot(t)
        days_of[who].add(d)
        s_people[k].add(who)
        if e.get("u"):
            active.add(who)
            s_members[k].add(who)
        if fid:
            f_people[fid].add(who)
            if fid not in LATE or t >= fresh:
                f_able[fid].add(who)
            f_days[fid][who].add(d)
            f_views[fid] += 1
            if acted:
                f_acted[fid].add(who)
        if what:
            item[what]["people"].add(who)
            if kind in ("lesson_done", "quiz", "sim_open", "challenge"):
                item[what]["acted"].add(who)
            if kind == "exam_pass":
                item[what]["done"].add(who)
        if kind == "page_view":
            views += 1
            at = datetime.fromtimestamp(local(t), timezone.utc)
            hours[(at.weekday(), at.hour)].add((d, who))
            if p.get("dev"):   # the first page of a visit: where it came from, and on what
                devices[p["dev"]].add(who)
                entry.setdefault(who, p.get("from") or "")
                if p.get("camp"):
                    campaigns[p["camp"]].add(who)
        elif kind in ("lesson_done", "quiz"):
            s_learn[k] += 1
        elif kind == "signup":
            joined_by.add(who)
        elif kind == "news_share":
            shares[p.get("id")] += 1
            nets[p.get("net")] += 1
            titles[p.get("id")] = p.get("title") or titles.get(p.get("id"), "")
        elif kind == "job_search":
            if p.get("spec"):
                specs[p["spec"]] += 1
            if p.get("country"):
                spec_countries[p["country"]] += 1
        elif kind == "cv_analyse" and p.get("top"):
            cv_top[p["top"]] += 1
        elif kind == "plan_choose":
            chosen[p.get("plan")].add(who)

    states = {s["_who"]: s for s in ds._all_states()}
    certs = [c for c in ds.certificates().values() if team or c["email"] not in staff]
    cert_from = day_of(start)
    joined = {e for e, u in members.items() if (u.get("first_seen") or 0) >= start}
    plan_rows = {r["email"]: r for r in plans.payload(admins)["rows"] if r["state"] == "active"}

    def learned(email):
        s = states.get(ds._hash(email)) or {}
        return any(p.get("lessons") or p.get("quizzes") for p in (s.get("progress") or {}).values())

    learners = {e for e in members if learned(e)}
    certified = {c["email"] for c in certs} & set(members)
    f_of = defaultdict(set)   # member -> the parts they used
    for fid, who in f_people.items():
        for w in who:
            if w in members:
                f_of[w].add(fid)

    series = []
    s_joined = Counter(slot(members[e]["first_seen"]) for e in joined)
    for k in range(last_slot, -1, -1):
        at = max(start, end - (k + 1) * sec) + span["shift"]
        series.append({"date": datetime.fromtimestamp(local(at), timezone.utc).strftime("%Y-%m-%dT%H:00") if sec == 3600 else day_of(at), "people": len(s_people[k]), "members": len(s_members[k] & set(members)),
                       "joined": s_joined[k], "lessons": s_learn[k]})

    features = []
    for fid, _, _, act, public in FEATURES:
        seen = f_people[fid]
        able = f_able[fid] if public else f_able[fid] & set(members)   # visitors without an account only see the log-in page there
        features.append({"id": fid, "people": len(seen), "prev": len(f_prev[fid]), "views": f_views[fid], "able": len(able),
                         "used": len(f_acted[fid] & able) if able else 0, "back": sum(1 for x in f_days[fid].values() if len(x) > 1),
                         "guests": len(seen - set(members)), "public": public, "late": fid in LATE})

    top = lambda c, m=8: [{"key": k, "count": v} for k, v in c.most_common(m) if k]
    came = defaultdict(set)
    for who, src in entry.items():
        came[src].add(who)
    return {
        "days": days, "unit": {3600: "hour", 86400: "day"}.get(sec, "week"), "span": [day_of(start + span["shift"]), day_of(cap - 1)], "team": team, "leftOut": left_out,
        "since": int(fresh) if fresh > start + min(86400, (end - start) / 24) else 0,   # LATE parts: counted only from then on in this period
        "totals": {"people": len(people), "prevPeople": len(prev_people), "views": views, "prevViews": prev_views,
                   "members": len(members), "joined": len(joined), "prevJoined": sum(1 for u in members.values() if before <= (u.get("first_seen") or 0) < before_end),
                   "active": len(active & set(members)), "prevActive": len(prev_active & set(members)),
                   "back": sum(1 for x in days_of.values() if len(x) > 1), "lessons": n["lesson_done"] + n["quiz"], "prevLessons": pn["lesson_done"] + pn["quiz"],
                   "certs": sum(1 for c in certs if cert_from <= c["date"] <= day_of(cap - 1)), "quiet": sum(1 for u in members.values() if (u.get("last_seen") or 0) < now - QUIET * 86400)},
        "series": series, "features": features, "items": _items(item, shares),
        "topics": _topics(item), "journey": _journey(joined, f_of, learners, certified, plan_rows),
        "segments": _segments(members, joined, active, learners, certified, plan_rows, f_of),
        "goals": top(Counter(s.get("roadmap") for w, s in states.items() if s.get("roadmap") and w in {ds._hash(e) for e in members})),
        "cv": top(cv_top), "specs": top(specs), "jobCountries": top(spec_countries),
        "shares": [{**r, "title": titles.get(r["key"], "")} for r in top(shares)], "nets": top(nets),
        "words": [{**r, "none": missing[r["key"]]} for r in top(words, 15)], "missing": top(missing, 10),
        "chosen": {k: len(v) for k, v in chosen.items() if k in plans.OFFERS},
        "sources": sorted(({"key": k, "count": len(v), "joined": len(v & (joined | joined_by))} for k, v in came.items()), key=lambda x: -x["count"])[:10],
        "devices": [{"key": k, "count": len(v)} for k, v in sorted(devices.items(), key=lambda x: -len(x[1]))],
        "campaigns": sorted(({"key": k, "count": len(v), "joined": len(v & (joined | joined_by))} for k, v in campaigns.items()), key=lambda x: -x["count"])[:10],
        "hours": [[len(hours[(d, h)]) for h in range(24)] for d in range(7)],
    }


def _name(versions):
    return (versions.get("en") or next(iter(versions.values()), {})).get("title", "")


def _items(item, shares):
    """Every published course, simulator, challenge, article and community with how many people opened it, the most popular
    first; those at 0 were opened by nobody. Discussions: only the most read ones."""
    ratings = ds.review_summary()
    saved = Counter(k for s in ds._all_states() for k in (s.get("bookmarks") or {}))
    row = lambda kind, i, name, icon="", **x: {"id": i, "name": name, "icon": icon, "people": len(item[(kind, i)]["people"]),
                                               "prev": len(item[(kind, i)]["prev"]), "acted": len(item[(kind, i)]["acted"]), **x}
    c = community._data()
    out = {
        "course": [row("course", x["id"], _name(x["versions"]), x.get("icon", ""), done=len(item[("course", x["id"])]["done"]), saved=saved[x["id"]],
                       rating=ratings.get(x["id"]), premium=bool(x.get("premium"))) for x in ds.courses()],
        "sim": [row("sim", x["id"], x["title"], x.get("icon", ""), premium=not x.get("free")) for x in sims.public_list()],
        "challenge": [row("challenge", x["id"], _name(x["versions"]), x.get("icon", "")) for x in challenges.public_list()],
        "news": [row("news", x["id"], x["title"], shares=shares[x["id"]], date=x.get("date", "")) for x in news.public_list()],
        "space": [row("space", s["id"], s["name"], s.get("icon", ""), members=None if s["id"] == community.ANN else len(s.get("members", []))) for s in c["spaces"] if s["status"] == "active"],
        "thread": [row("thread", t["id"], t["title"]) for t in c["threads"] if t["status"] == "published" and item[("thread", t["id"])]["people"]],
    }
    for k in out:
        out[k].sort(key=lambda x: (-x["people"], -x["acted"], x["name"].lower()))
    out["thread"] = out["thread"][:8]
    return out


def _topics(item):
    """The subjects of the published courses: people who opened one of their courses."""
    people, count = defaultdict(set), Counter()
    for c in ds.courses():
        people[c["category"]] |= item[("course", c["id"])]["people"]
        count[c["category"]] += 1
    return sorted(({"key": k, "count": len(people[k]), "courses": count[k]} for k in count), key=lambda x: -x["count"])


def _journey(joined, f_of, learners, certified, plan_rows):
    """How far the members who joined in the period went; each step also counts the members of the next ones."""
    planned = {e for e in joined if e in plan_rows}
    done = joined & certified
    learn = joined & learners | done
    opened = {e for e in joined if f_of.get(e)} | learn
    return {"joined": len(joined), "opened": len(opened), "learned": len(learn), "certified": len(done), "plan": len(planned)}


def _segments(members, joined, active, learners, certified, plan_rows, f_of):
    """The members in groups (role, level, country, language, sign-up method): how many, new, active, learning, certified,
    with a plan, and which parts of the platform each group used in the period."""
    out = {}
    for dim in DIMS:
        groups = defaultdict(list)
        for e, u in members.items():
            if dim == "method":   # how they signed up: the first method they used
                m = u.get("methods") or {}
                k = min(m, key=m.get) if m else u.get("provider")
            elif dim == "country":
                k = (u.get("country") or "").strip()
                k = k if k != k.lower() else k.title()   # typed by hand in older accounts
            else:
                k = u.get(dim) or ("en" if dim == "lang" else "")
            groups[k or ""].append(e)
        rows = []
        for k, es in groups.items():
            s = set(es)
            rows.append({"key": k, "count": len(s), "new": len(s & joined), "active": len(s & active), "learning": len(s & learners), "certified": len(s & certified),
                         "plan": sum(1 for e in s if e in plan_rows), "uses": {f[0]: sum(1 for e in s if f[0] in f_of.get(e, ())) for f in FEATURES}})
        out[dim] = sorted(rows, key=lambda r: (-r["count"], r["key"]))
    return out
