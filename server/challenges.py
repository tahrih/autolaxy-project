"""Challenges (the Challenges page of the platform), written in the admin site (admin.html#/challenges), and the badges
members earn with them.

A challenge: {id, icon, color, minutes, pass, gems, published, versions: {en|es|fr|de: {title, desc, questions}}, created, updated}
- versions: one per language the admin wrote, like the courses; nothing is translated automatically. Visitors get the one
  of their language, else English, else the first. questions: [{q, options, a (the right one), why}].
- pass: the share of right answers (in %) needed for the badge; icon (emoji) and color (COLORS) make the badge (js/badge.js).
- gems: the Diamonds a member gets once, for the first pass (given by diamonds.challenge; server.py calls it).
- id: made once from the title, then fixed: the members' best scores and badges are kept under it.

data/challenges.json {version: 1, items: [in the order of the page]}; until the first change, the four challenges of
server/challenges_seed.json. data/badges.json {e-mail: {challenge id: {t, score, icon, color, titles: {lang: title}}}}: given
here, once, when the server graded a passing attempt (grade). It keeps a copy of the name and look, so a member keeps the
badge when the challenge is hidden or deleted.

An attempt: the browser asks to start (start: the questions without their answers, the clock runs here), then sends the chosen
answers (grade). PER_DAY attempts a day for each challenge; one is used as soon as it starts. data/challenge_runs.json {e-mail:
{challenge id: {n (attempts until now), d, c (the last day and its attempts), run {id, t, end, l (language), u (the challenge's
`updated`), draft}, last {id, r} (the last answer, when it is asked again), res {tries, ms, t} (the first pass)}}}: `res` never changes
and makes the ranking (ranking).
Editors (server/roles.py, right "challenges") write drafts; an admin publishes them (server.py)."""
import json
import os
import re
import time

import datastore as ds

SEED = os.path.join(ds.ROOT, "server", "challenges_seed.json")
LANGS = ds.LANGS
COLORS = ("teal", "blue", "violet", "rose", "red", "amber", "green", "slate")   # also in js/badge.js
MAX_CHALLENGES, MAX_QUESTIONS = 100, 50
MAX_TITLE, MAX_DESC = 80, 240   # also in js/admin-challenges.js
GEMS, MAX_GEMS = 25, 10000   # Diamonds for passing: the usual number and the most; also in js/admin-challenges.js
PER_DAY = 3    # attempts at one challenge in one day (UTC); the texts of js/app.js say 3 too
GRACE = 20     # seconds after the end in which the answers of an attempt still arrive (a slow connection)


def _data():
    d = ds.read("challenges.json", None)
    if not isinstance(d, dict) or not isinstance(d.get("items"), list):
        with open(SEED, encoding="utf-8") as f:
            d = {"version": 1, "items": json.load(f)}
    return d


def _find(d, cid):
    c = next((x for x in d["items"] if x["id"] == cid), None)
    if not c:
        raise LookupError("This challenge no longer exists.")
    return c


def get(cid):
    return next((c for c in _data()["items"] if c["id"] == cid), None)


def title_of(c):
    v = c["versions"].get("en") or next(iter(c["versions"].values()), {})
    return v.get("title", c["id"])


def gems(c):
    """The Diamonds for passing it (chosen in its editor; older ones without a choice: GEMS)."""
    return c.get("gems") or GEMS


def public_list(drafts=False):
    """The challenges of the platform, in order (drafts too for those who write them). Never their questions, only how many:
    start() sends them, without the answers."""
    return [{**c, "gems": gems(c), "versions": {l: {"title": v["title"], "desc": v["desc"], "count": len(v["questions"])} for l, v in c["versions"].items()}}
            for c in _data()["items"] if drafts or c.get("published")]


def admin_all():
    earned = {}
    for mine in _badges().values():
        for cid in mine:
            earned[cid] = earned.get(cid, 0) + 1
    return {"challenges": [{**c, "gems": gems(c), "earned": earned.get(c["id"], 0)} for c in _data()["items"]]}


# ---------------------------------------------------------------- changes
def _num(v, lo, hi, default):
    try:
        return max(lo, min(hi, int(v)))
    except (TypeError, ValueError):
        return default


def _clean(b, publish):
    raw = b.get("versions") if isinstance(b.get("versions"), dict) else {}
    used = {l: v for l, v in raw.items() if l in LANGS and isinstance(v, dict) and (
        ds.clean_str(v.get("title")) or ds.clean_str(v.get("desc"))
        or any(isinstance(q, dict) and ds.clean_str(q.get("q")) for q in v.get("questions") or []))}
    versions = {}
    for l in LANGS:
        if l not in used:
            continue   # a language left empty is dropped
        v, where = used[l], f"{ds.LANG_NAMES[l]} version: " if len(used) > 1 else ""
        title = ds.clean_str(" ".join(str(v.get("title") or "").split()), MAX_TITLE)
        if len(title) < 3:
            raise ds._version_error(where, "give the challenge a title.")
        qs = ds._clean_questions([q for q in v.get("questions") or [] if isinstance(q, dict)], MAX_QUESTIONS, where, "the challenge")
        if publish and not qs:
            raise ds._version_error(where, "write at least one question before publishing.")
        versions[l] = {"title": title, "desc": ds.clean_str(" ".join(str(v.get("desc") or "").split()), MAX_DESC), "questions": qs}
    if not versions:
        raise ValueError("Give the challenge a title.")
    return {"icon": ds.clean_str(b.get("icon"), 16) or "🏆", "color": b.get("color") if b.get("color") in COLORS else COLORS[0],
            "minutes": _num(b.get("minutes"), 1, 120, 5), "pass": _num(b.get("pass"), 1, 100, 70), "gems": _num(b.get("gems"), 1, MAX_GEMS, GEMS),
            "published": bool(publish), "versions": versions}


def save(b, published=None):
    """Creates (no id) or changes a challenge. published: forced to this value (the editors' drafts). The challenge."""
    if not isinstance(b, dict):
        raise ValueError("Send a challenge.")
    c = _clean(b, b.get("published") if published is None else published)
    now = int(time.time())
    with ds.lock:
        d = _data()
        if b.get("id"):
            old = _find(d, str(b["id"]))
            c = {"id": old["id"], **c, "created": old.get("created", 0), "updated": now}
            d["items"][d["items"].index(old)] = c
        else:
            if len(d["items"]) >= MAX_CHALLENGES:
                raise ValueError(f"There can be at most {MAX_CHALLENGES} challenges.")
            slug = re.sub(r"[^a-z0-9]+", "-", title_of({"id": "", **c}).lower()).strip("-")[:30].strip("-")
            # never an id used before: scores and badges of a deleted challenge would come back with it
            c = {"id": f"{slug or 'challenge'}-{os.urandom(3).hex()}", **c, "created": now, "updated": now}
            d["items"].insert(0, c)
        ds.write("challenges.json", d)
    return c


def set_published(cid, published):
    with ds.lock:
        d = _data()
        c = _find(d, cid)
        c.update(_clean(c, bool(published)), updated=int(time.time()))
        ds.write("challenges.json", d)


def arrange(ids):
    """Puts the challenges in the given order (ids missing from the list keep their place at the end)."""
    if not isinstance(ids, list):
        raise ValueError("Send the list of challenges.")
    with ds.lock:
        d = _data()
        rank = {str(i): n for n, i in enumerate(ids)}
        d["items"].sort(key=lambda c: rank.get(c["id"], len(rank)))
        ds.write("challenges.json", d)


def delete(cid):
    """Removes the challenge; the badges members earned with it stay theirs."""
    with ds.lock:
        d = _data()
        d["items"].remove(_find(d, cid))
        ds.write("challenges.json", d)


# ---------------------------------------------------------------- attempts and badges
def _badges():
    d = ds.read("badges.json", {})
    return d if isinstance(d, dict) else {}


def _look(c):
    return {"icon": c["icon"], "color": c["color"], "titles": {l: v["title"] for l, v in c["versions"].items()}}


def _now():
    return time.time()


def _runs():
    d = ds.read("challenge_runs.json", {})
    return d if isinstance(d, dict) else {}


def _today(now):
    return time.strftime("%Y-%m-%d", time.gmtime(now))


def _status(r, now):
    """What the page shows of a member's attempts: {left (today), again (when new ones start), open, res}."""
    used = r.get("c", 0) if r.get("d") == _today(now) else 0
    return {"left": max(0, PER_DAY - used), "again": (int(now) // 86400 + 1) * 86400,
            "open": bool(r.get("run") and now < r["run"]["end"] and not r["run"].get("draft")), "res": r.get("res")}


def mine(email):
    """{challenge id: _status} of the challenges this member has started."""
    now = _now()
    return {cid: _status(r, now) for cid, r in _runs().get(email, {}).items()}


def _live(cid, drafts):
    c = get(str(cid or ""))
    if not c or not (c.get("published") or drafts):
        raise LookupError("This challenge no longer exists.")
    return c


def start(email, cid, lang, drafts=False):
    """Starts the clock and uses one of the day's attempts: {run, lang, seconds (left), questions (without the answers), mine}.
    An attempt that is still running goes on (a page loaded again): same clock, no new attempt."""
    with ds.lock:
        c, now, all_ = _live(cid, drafts), _now(), _runs()
        r = all_.setdefault(email, {}).setdefault(c["id"], {})
        run, draft = r.get("run"), not c.get("published")
        if not (run and now < run["end"] and run["u"] == c.get("updated", 0) and bool(run.get("draft")) == draft):
            v = lang if lang in c["versions"] else "en" if "en" in c["versions"] else next(iter(c["versions"]))
            if not c["versions"][v]["questions"]:
                raise ValueError("This challenge has no question yet.")
            if not draft:
                if not _status(r, now)["left"]:
                    raise ValueError("You used your 3 attempts at this challenge today. New ones start tomorrow.")
                r.update(c=(r["c"] if r.get("d") == _today(now) else 0) + 1, d=_today(now), n=r.get("n", 0) + 1)
            run = r["run"] = {"id": os.urandom(8).hex(), "t": now, "end": now + c["minutes"] * 60, "l": v, "u": c.get("updated", 0), "draft": draft}
            ds.write("challenge_runs.json", all_)
    return {"run": run["id"], "lang": run["l"], "seconds": max(1, round(run["end"] - now)), "mine": _status(r, now),
            "questions": [{"q": q["q"], "options": q["options"]} for q in c["versions"][run["l"]]["questions"]]}


def grade(email, cid, run_id, picks, drafts=False):
    """Grades the attempt that start() opened (picks: the chosen answer of each question, -1 = none) and gives the badge the
    first time it is passed. {correct, total, pass, need, new, late, ms, marks (right or wrong), answers (only when passed), mine,
    first (passed for the first time: the reward is due)}. A draft gives nothing. Sent twice: the same answer again."""
    with ds.lock:
        c, now, all_ = _live(cid, drafts), _now(), _runs()
        r = all_.get(email, {}).get(c["id"], {})
        run, last = r.get("run"), r.get("last")
        if last and last["id"] == run_id:
            return {**last["r"], "mine": _status(r, now)}
        if not run or run["id"] != run_id:
            raise ValueError("This attempt is over. Open the challenge again.")
        v = c["versions"].get(run["l"])
        qs = v["questions"] if v else []
        if run["u"] != c.get("updated", 0) or not isinstance(picks, list) or len(picks) != len(qs):
            if run["u"] != c.get("updated", 0) and not run["draft"]:   # not the member's fault: the attempt is given back
                r.update(c=max(0, r.get("c", 1) - 1), n=max(0, r.get("n", 1) - 1))
            r.pop("run")
            ds.write("challenge_runs.json", all_)
            raise ValueError("This challenge was changed meanwhile. Open it again.")
        late = now > run["end"] + GRACE
        marks = [type(p) is int and p == q["a"] for p, q in zip(picks, qs)]
        correct, ms = sum(marks), int(min(now, run["end"]) * 1000) - int(run["t"] * 1000)
        passed, new, first = not late and correct * 100 >= c["pass"] * len(qs), False, False
        if passed and c.get("published") and not run["draft"]:
            first = "res" not in r
            if first:   # the result of the ranking: fixed for good, later attempts are practice
                r["res"] = {"tries": r["n"], "ms": ms, "t": int(now)}
            badges = _badges()
            got = badges.setdefault(email, {})
            new = c["id"] not in got
            if new:
                got[c["id"]] = {"t": int(now), "score": round(correct / len(qs), 4), **_look(c)}
                ds.write("badges.json", badges)
                notes = ds._notes()
                ds._notify(notes, email, "badge", ("AUTOLAXY team", "team"), c["id"], v["title"], "", "")
                ds.write("notifications.json", notes)
        out = {"correct": correct, "total": len(qs), "pass": passed, "need": c["pass"], "new": new, "late": late, "ms": ms, "marks": marks}
        if passed:   # a failed attempt does not show the right answers: the next one would be worth nothing
            out["answers"] = [{"a": q["a"], "why": q.get("why", "")} for q in qs]
        r.pop("run")
        r["last"] = {"id": run_id, "r": out}
        ds.write("challenge_runs.json", all_)
        return {**out, "first": first, "mine": _status(r, now)}


def ranking(me, cid="", skip=()):
    """The ranking of one challenge, or of all of them (cid empty): {rows (the first 100), me}. First: the most challenges completed;
    then the fewest attempts; then the least time (each challenge counts with its first pass). skip: the hashed e-mails of those
    who are not listed (the team, and the members who hide themselves). Members without a username are not listed either."""
    live = {c["id"] for c in _data()["items"] if c.get("published") and cid in ("", c["id"])}
    badges, users, rows = _badges(), ds.read("users.json", {}), []
    for e, runs in _runs().items():
        u, h = users.get(e) or {}, ds._hash(e)
        res = [r["res"] for k, r in runs.items() if k in live and r.get("res") and k in badges.get(e, {})]   # no badge: started again from zero
        if res and u.get("username") and h not in skip:
            rows.append({"name": u["username"], "picture": u.get("picture", ""), "h": ds._hash(e, 16), "me": e == me, "done": len(res),
                         "tries": sum(x["tries"] for x in res), "ms": sum(x["ms"] for x in res), "_t": max(x["t"] for x in res)})
    rows.sort(key=lambda x: (-x["done"], x["tries"], x["ms"], x["_t"]))
    for n, x in enumerate(rows):
        x.pop("_t")
        x["rank"] = n + 1
    return {"rows": rows[:100], "me": next((x for x in rows if x["me"]), None), "total": len(rows), "of": len(live)}


def badges_for(email):
    """The member's badges, newest first: [{id, t, score, icon, color, titles}] (the challenge's name and look of today,
    or the copy kept with the badge when it was deleted)."""
    live = {c["id"]: c for c in _data()["items"]}
    out = [{"id": cid, **b, **(_look(live[cid]) if cid in live else {})} for cid, b in _badges().get(email, {}).items()]
    return sorted(out, key=lambda b: -b["t"])


def forget(email, reset=False):
    """The member deleted their account, or starts again from zero (reset): their badges go. After a reset the attempts and
    results stay: otherwise one could take a challenge again as if it were the first time."""
    with ds.lock:
        if not reset:
            runs = _runs()
            if runs.pop(email, None) is not None:
                ds.write("challenge_runs.json", runs)
        d = _badges()
        if d.pop(email, None) is not None:
            ds.write("badges.json", d)


def export(email):
    names = {c["id"]: title_of(c) for c in _data()["items"]}
    return {"badges": badges_for(email), "challengeAttempts": [{"challenge": names.get(k, k), "attempts": r.get("n", 0), "lastDay": r.get("d", ""), "passed": r.get("res")}
                                                               for k, r in _runs().get(email, {}).items()]}
