"""Challenges (the Challenges page of the platform), written in the admin site (admin.html#/challenges), and the badges
members earn with them.

A challenge: {id, icon, color, minutes, pass, published, versions: {en|es|fr|de: {title, desc, questions}}, created, updated}
- versions: one per language the admin wrote, like the courses; nothing is translated automatically. Visitors get the one
  of their language, else English, else the first. questions: [{q, options, a (the right one), why}].
- pass: the share of right answers (in %) needed for the badge; icon (emoji) and color (COLORS) make the badge (js/badge.js).
- id: made once from the title, then fixed: the members' best scores and badges are kept under it.

data/challenges.json {version: 1, items: [in the order of the page]}; until the first change, the four challenges of
server/challenges_seed.json. data/badges.json {e-mail: {challenge id: {t, score, icon, color, titles: {lang: title}}}}: given
here, once, when the server graded a passing attempt (grade). It keeps a copy of the name and look, so a member keeps the
badge when the challenge is hidden or deleted.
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


def public_list(drafts=False):
    """The challenges of the platform, in order (drafts too for those who write them)."""
    return [c for c in _data()["items"] if drafts or c.get("published")]


def admin_all():
    earned = {}
    for mine in _badges().values():
        for cid in mine:
            earned[cid] = earned.get(cid, 0) + 1
    return {"challenges": [{**c, "earned": earned.get(c["id"], 0)} for c in _data()["items"]]}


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
            "minutes": _num(b.get("minutes"), 1, 120, 5), "pass": _num(b.get("pass"), 1, 100, 70),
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


def grade(email, cid, lang, picks, drafts=False):
    """Grades an attempt (picks: the chosen answer of each question, -1 = none) and gives the badge the first time it is
    passed. {correct, total, pass, need, new}. A draft (tried by those who write it) gives no badge."""
    c = get(str(cid or ""))
    if not c or not (c.get("published") or drafts):
        raise LookupError("This challenge no longer exists.")
    v = c["versions"].get(lang) or c["versions"].get("en") or next(iter(c["versions"].values()))
    qs = v["questions"]
    if not qs or not isinstance(picks, list) or len(picks) != len(qs):
        raise ValueError("This challenge was changed meanwhile. Open it again.")
    correct = sum(type(p) is int and p == q["a"] for p, q in zip(picks, qs))
    passed, new = correct * 100 >= c["pass"] * len(qs), False
    if passed and c.get("published"):
        with ds.lock:
            all_ = _badges()
            mine = all_.setdefault(email, {})
            new = c["id"] not in mine
            if new:
                mine[c["id"]] = {"t": int(time.time()), "score": round(correct / len(qs), 4), **_look(c)}
                ds.write("badges.json", all_)
                notes = ds._notes()
                ds._notify(notes, email, "badge", ("AUTOLAXY team", "team"), c["id"], v["title"], "", "")
                ds.write("notifications.json", notes)
    return {"correct": correct, "total": len(qs), "pass": passed, "need": c["pass"], "new": new}


def badges_for(email):
    """The member's badges, newest first: [{id, t, score, icon, color, titles}] (the challenge's name and look of today,
    or the copy kept with the badge when it was deleted)."""
    live = {c["id"]: c for c in _data()["items"]}
    out = [{"id": cid, **b, **(_look(live[cid]) if cid in live else {})} for cid, b in _badges().get(email, {}).items()]
    return sorted(out, key=lambda b: -b["t"])


def forget(email):
    """The member deleted their account, or starts again from zero: their badges go."""
    with ds.lock:
        d = _badges()
        if d.pop(email, None) is not None:
            ds.write("badges.json", d)


def export(email):
    return {"badges": badges_for(email)}
