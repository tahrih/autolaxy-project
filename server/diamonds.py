"""Diamonds: the platform's virtual currency (earning, spending, streaks, achievements, weekly challenges, leaderboard, store,
rewarded ads). Page #/diamonds, admin page admin.html#/diamonds. Diamonds have no cash value, cannot be given to another member and
cannot be taken out.

Everything is decided here: the browser only says what the member opened or answered, never an amount or a balance.
  - Each reward has a key ("lesson:<course>:<chapter>-<lesson>", "news:<article>", "weekly:<week>:<challenge>", "challenge:<id>"…): once it is in the
    wallet's `done`, it is never paid again, also after the member resets their progress.
  - Every change happens inside `with ds.lock` (_Book): two requests at the same time cannot both spend the same Diamonds.
  - The balance never goes below zero (_move).
  - Google AdSense's normal ads have nothing to do with this module's rewards; only an ad the member asked for, of a kind made
    by Google for rewards, can pay (see "rewarded ads").

Files (rows of the database online):
  economy.json                    what the admins set: {on, board, prices {course, sim, cv}: the standard price of a Premium course and simulator, and of one CV analysis
                                  (its own price is its field `gems`, set in its editor), caps, rules, rewards, streaks, store, weekly, achievements,
                                  resources, ads, renamed {"course:<old id>": new id}}; until the first change: _seed()
  learners/w/<hash of e-mail>.json  one member's wallet: {id (random: the name of the member in the ledger), b balance, te earned, ts spent,
                                  tx [the newest TX_KEEP transactions, newest first], days [days with transactions], done {key: time},
                                  open {key: time}, last {kind: time}, qt {key: [ms of failed tries]}, unlocks {item: {t, until, price, kind, refs}},
                                  streak {day, n, best, start}, ach {id: time}, wb {weekly challenge: [times]}, lim {counts of the day and
                                  the week}, wk [week, earned], mo [month, earned], paid/back {key: amount} (community rewards, to take back and
                                  give again), pairs {hashed member: [times]}, ads [{id, t, state}], flags {kind: [times]}, fz (frozen: reason), hide}
  diamonds/board.json             {hash of e-mail: {id, b, te, ts, wk, mo, t, fl, fz, hide}}: every wallet's numbers, always written with the wallet
  diamonds/tx-<day>.json          the ledger: every transaction of a day {id, t, n (+ or -), b (balance after), k kind, r key, x text, w wallet id}
  diamonds/audit.json             what the admins did, newest first {t, by, what, who, text}
Days and weeks are UTC; a week starts on Monday."""
import json
import re
import secrets
import time
from datetime import datetime, timedelta, timezone

import community
import datastore as ds
import news
import sims

FILE, BOARD, AUDIT = "economy.json", "diamonds/board.json", "diamonds/audit.json"
TX_KEEP, AUDIT_KEEP, OPEN_KEEP = 300, 5000, 60
MAX_AMOUNT = 100000
KINDS = ("cv", "resource", "cert")   # the items of the store the admins edit; the Premium courses and simulators are added by _items
SELLS = ("course", "sim") + KINDS
SPENT = ("buy", "use")   # unlocked for good or for some days; used once (a CV analysis)
METRICS = {"lessons": ("lesson",), "quizzes": ("quiz",), "courses": ("course",), "news": ("news",),
           "community": ("post", "reply", "answer"), "days": ("daily",), "streak": (), "earned": ()}
COLORS = ("teal", "blue", "violet", "rose", "red", "amber", "green", "slate")   # js/badge.js
CAPPED = ("lesson", "quiz", "news", "post", "reply", "answer", "votes")   # count in the limits of all rewards together
NOT_RANKED = ("ad", "admin", "refund")   # not in the leaderboard: a gift of an admin or an ad is no merit
REWARDS = ("daily", "start", "lesson", "quiz", "course", "news", "post", "reply", "answer", "votes")
PASS, QUIZ_WAIT = 0.7, 120   # also in js/app.js and js/store.js
FLAG_AT = {"fast": 25, "cap": 5, "pair": 3, "copy": 5, "guess": 25}   # within FLAG_DAYS: the member is shown under "Suspicious"
FLAG_DAYS = 14
AD_MIN, AD_MAX = 5, 900   # seconds between asking for a rewarded ad and its end
FROZEN = "Your Diamonds are paused by an admin. Please contact us."


# ---------------------------------------------------------------- what the admins set
def _t(es, fr, de):
    return {l: {"title": x[0], "desc": x[1]} for l, x in (("es", es), ("fr", fr), ("de", de))}


def _seed():
    rw = lambda amount, day, week: {"on": True, "amount": amount, "day": day, "week": week}
    return {
        "on": True,
        "prices": {"course": 300, "sim": 100, "cv": 5},   # for the Premium ones without a price of their own; cv: each CV analysis (0 = free)
        "renamed": {},
        "board": True,
        "caps": {"day": 250, "week": 1000},   # the most a member earns with CAPPED rewards
        "rules": {"readMin": 15, "readMax": 180, "courseLessons": 50, "postChars": 200, "postVotes": 1, "replyChars": 120,
                  "votes": 3, "voterDays": 3, "pairWeek": 2},
        "rewards": {"daily": rw(2, 1, 7), "start": rw(5, 10, 40), "lesson": rw(20, 10, 40), "quiz": rw(10, 10, 40), "course": rw(100, 2, 4), "news": rw(5, 3, 15),
                    "post": rw(10, 2, 5), "reply": rw(2, 3, 10), "answer": rw(10, 3, 10), "votes": rw(5, 2, 5)},
        "streaks": [{"days": 3, "amount": 5}, {"days": 7, "amount": 15}, {"days": 14, "amount": 30}, {"days": 30, "amount": 75}],
        "store": [
            {"id": "cv", "kind": "cv", "refs": [], "level": "", "price": 200, "days": 0, "on": True, "icon": "📄",
             "title": "AI CV Evaluation", "desc": "A full evaluation of your CV by the AI: scores, strengths, gaps and rewritten sentences for the job you want.",
             "texts": _t(("Evaluación de CV con IA", "Una evaluación completa de tu CV con IA: puntuaciones, puntos fuertes, carencias y frases reescritas para el puesto que buscas."),
                         ("Évaluation de CV par l’IA", "Une évaluation complète de votre CV par l’IA : notes, points forts, lacunes et phrases réécrites pour le poste visé."),
                         ("KI-Lebenslauf-Bewertung", "Eine vollständige KI-Bewertung deines Lebenslaufs: Punkte, Stärken, Lücken und neu formulierte Sätze für deinen Wunschjob."))},
            {"id": "resources", "kind": "resource", "refs": [], "level": "", "price": 150, "days": 0, "on": True, "icon": "📚",
             "title": "Premium Learning Resources", "desc": "Checklists, reference sheets and guides to download as PDF.",
             "texts": _t(("Recursos de aprendizaje Premium", "Listas de control, fichas de referencia y guías para descargar en PDF."),
                         ("Ressources d’apprentissage Premium", "Listes de contrôle, fiches de référence et guides à télécharger en PDF."),
                         ("Premium-Lernmaterial", "Checklisten, Übersichten und Leitfäden zum Herunterladen als PDF."))},
            {"id": "gold-cert", "kind": "cert", "refs": [], "level": "", "price": 500, "days": 0, "on": True, "icon": "🏅",
             "title": "Premium Certificate", "desc": "A gold design for all your certificates. The certificate itself stays free and equally valid.",
             "texts": _t(("Certificado Premium", "Un diseño dorado para todos tus certificados. El certificado en sí sigue siendo gratis e igual de válido."),
                         ("Certificat Premium", "Un design doré pour tous vos certificats. Le certificat lui-même reste gratuit et tout aussi valable."),
                         ("Premium-Zertifikat", "Ein goldenes Design für alle deine Zertifikate. Das Zertifikat selbst bleibt kostenlos und genauso gültig."))},
        ],
        "weekly": [
            {"id": "adas-lessons", "on": True, "metric": "lessons", "match": "ADAS, Autonomous Driving, Sensor fusion, Perception", "target": 3, "reward": 50,
             "badge": True, "icon": "🚗", "color": "blue", "title": "ADAS week", "desc": "Complete three ADAS lessons.",
             "texts": _t(("Semana ADAS", "Completa tres lecciones de ADAS."), ("Semaine ADAS", "Terminez trois leçons sur l’ADAS."), ("ADAS-Woche", "Schließe drei ADAS-Lektionen ab."))},
            {"id": "quiz-sprint", "on": True, "metric": "quizzes", "match": "", "target": 5, "reward": 50, "badge": True, "icon": "🧠", "color": "violet",
             "title": "Quiz sprint", "desc": "Pass five automotive quizzes.",
             "texts": _t(("Sprint de cuestionarios", "Aprueba cinco cuestionarios de automoción."), ("Sprint de quiz", "Réussissez cinq quiz automobiles."), ("Quiz-Sprint", "Bestehe fünf Automotive-Quiz."))},
            {"id": "course-finisher", "on": True, "metric": "courses", "match": "", "target": 1, "reward": 50, "badge": True, "icon": "🏁", "color": "green",
             "title": "Finish line", "desc": "Complete one automotive course.",
             "texts": _t(("Línea de meta", "Completa un curso de automoción."), ("Ligne d’arrivée", "Terminez un cours automobile."), ("Ziellinie", "Schließe einen Automotive-Kurs ab."))},
            {"id": "tech-talk", "on": True, "metric": "community", "match": "", "target": 1, "reward": 50, "badge": True, "icon": "💬", "color": "teal",
             "title": "Tech talk", "desc": "Take part in a technical community discussion.",
             "texts": _t(("Charla técnica", "Participa en un debate técnico de la comunidad."), ("Discussion technique", "Participez à une discussion technique de la communauté."),
                         ("Fachgespräch", "Beteilige dich an einer technischen Diskussion der Community."))},
        ],
        "achievements": [
            {"id": "adas-explorer", "on": True, "metric": "lessons", "match": "ADAS, Autonomous Driving, Sensor fusion, Perception", "target": 4, "reward": 25,
             "icon": "🚘", "color": "blue", "title": "ADAS Explorer", "desc": "Complete 4 ADAS lessons.",
             "texts": _t(("Explorador ADAS", "Completa 4 lecciones de ADAS."), ("Explorateur ADAS", "Terminez 4 leçons sur l’ADAS."), ("ADAS-Entdecker", "Schließe 4 ADAS-Lektionen ab."))},
            {"id": "can-specialist", "on": True, "metric": "lessons", "match": "CAN, CAN FD, LIN, Communication Networks, Automotive Ethernet", "target": 8, "reward": 30,
             "icon": "🔌", "color": "teal", "title": "CAN Bus Specialist", "desc": "Complete 8 lessons about vehicle networks.",
             "texts": _t(("Especialista en bus CAN", "Completa 8 lecciones sobre redes del vehículo."), ("Spécialiste du bus CAN", "Terminez 8 leçons sur les réseaux embarqués."),
                         ("CAN-Bus-Spezialist", "Schließe 8 Lektionen über Fahrzeugnetzwerke ab."))},
            {"id": "ev-expert", "on": True, "metric": "lessons", "match": "EV, Electric Vehicles, Powertrain, Battery", "target": 4, "reward": 30, "icon": "⚡", "color": "green",
             "title": "Electric Vehicle Expert", "desc": "Complete 4 lessons about electric vehicles and powertrains.",
             "texts": _t(("Experto en vehículos eléctricos", "Completa 4 lecciones sobre vehículos eléctricos y sistemas de propulsión."),
                         ("Expert en véhicules électriques", "Terminez 4 leçons sur les véhicules électriques et la motorisation."),
                         ("Elektrofahrzeug-Experte", "Schließe 4 Lektionen über Elektrofahrzeuge und Antriebe ab."))},
            {"id": "software-engineer", "on": True, "metric": "courses", "match": "Automotive Software, Embedded Systems, AUTOSAR", "target": 2, "reward": 50, "icon": "💻", "color": "violet",
             "title": "Automotive Software Engineer", "desc": "Complete 2 courses about automotive software.",
             "texts": _t(("Ingeniero de software de automoción", "Completa 2 cursos sobre software de automoción."), ("Ingénieur logiciel automobile", "Terminez 2 cours sur le logiciel automobile."),
                         ("Automotive-Softwareingenieur", "Schließe 2 Kurse über Automotive-Software ab."))},
            {"id": "learning-champion", "on": True, "metric": "courses", "match": "", "target": 5, "reward": 100, "icon": "🏆", "color": "amber",
             "title": "Learning Champion", "desc": "Complete 5 courses.",
             "texts": _t(("Campeón del aprendizaje", "Completa 5 cursos."), ("Champion de l’apprentissage", "Terminez 5 cours."), ("Lern-Champion", "Schließe 5 Kurse ab."))},
            {"id": "steady-driver", "on": True, "metric": "streak", "match": "", "target": 30, "reward": 50, "icon": "🔥", "color": "red",
             "title": "Steady Driver", "desc": "Keep a 30-day streak.",
             "texts": _t(("Conductor constante", "Mantén una racha de 30 días."), ("Conducteur régulier", "Gardez une série de 30 jours."), ("Dauerläufer", "Halte eine 30-Tage-Serie."))},
        ],
        "resources": [],   # {id, on, icon, title, desc, texts, url (/uploads/….pdf)}
        "ads": {"standard": {"on": False, "client": "", "list": "", "article": ""},
                "rewarded": {"provider": "none", "unit": "", "amount": 5, "day": 3, "week": 10, "test": False}},
    }


def config():
    seed, d = _seed(), ds.read(FILE, None)
    if not isinstance(d, dict):
        return seed
    out = {**seed, **{k: v for k, v in d.items() if k in seed}}
    out["store"] = [i for i in out["store"] if i.get("kind") in KINDS]   # packs of courses or simulators of an earlier version: what members bought stays (_owned)
    for k in ("caps", "rules", "rewards", "prices"):   # a setting added later has its first value
        out[k] = {**seed[k], **(d.get(k) or {})}
    out["ads"] = {k: {**seed["ads"][k], **((d.get("ads") or {}).get(k) or {})} for k in seed["ads"]}
    return out


# ---------------------------------------------------------------- time
def _now():
    return int(time.time())


def _day(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%d")


def _week(t):
    y, w, _ = datetime.fromtimestamp(t, timezone.utc).isocalendar()
    return f"{y}-W{w:02d}"


def _week_start(t):
    d = datetime.fromtimestamp(t, timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    return int((d - timedelta(days=d.weekday())).timestamp())


def _month_end(t):
    d = datetime.fromtimestamp(t, timezone.utc)
    return int(datetime(d.year + d.month // 12, d.month % 12 + 1, 1, tzinfo=timezone.utc).timestamp())


# ---------------------------------------------------------------- wallets
def _file(email):
    return "learners/w/" + ds._hash(email) + ".json"


def _blank():
    return {"id": "w" + secrets.token_hex(8), "t": _now(), "b": 0, "te": 0, "ts": 0, "tx": [], "days": [], "done": {}, "open": {}, "last": {}, "qt": {},
            "unlocks": {}, "streak": {"day": "", "n": 0, "best": 0, "start": ""}, "ach": {}, "wb": {}, "lim": {}, "wk": ["", 0], "mo": ["", 0],
            "paid": {}, "back": {}, "pairs": {}, "ads": [], "flags": {}, "fz": None, "hide": False}


def _load(email, board=None):
    """The member's wallet (a new one the first time). A wallet that exists but cannot be read is an error, never an empty one."""
    text = ds.read_text(_file(email))
    if text is None:
        if ds._hash(email) in (ds.read(BOARD, {}) if board is None else board):
            raise PermissionError("Your Diamonds cannot be read at the moment. Please try again later.")
        return _blank()
    try:
        return {**_blank(), **json.loads(text)}
    except ValueError:
        raise PermissionError("Your Diamonds cannot be read at the moment. Please try again later.")


def _dump(name, obj):
    ds.write_text(name, json.dumps(obj, ensure_ascii=False, separators=(",", ":")))


class _Book:
    """One change of the economy: `with _Book() as b`. It holds ds.lock, and saves the wallets that were opened with b.wallet, their
    line of the board, the ledger of the day and the notifications at the end. An error saves nothing."""

    def __enter__(self):
        ds.lock.__enter__()
        try:
            self.cfg, self.board, self.wallets, self.notes, self.now = config(), ds.read(BOARD, {}), {}, [], _now()
        except BaseException:
            ds.lock.__exit__(None, None, None)
            raise
        return self

    def wallet(self, email):
        if email not in self.wallets:
            w = self.wallets[email] = _load(email, self.board)
            w["_was"] = json.dumps(w, sort_keys=True)
        return self.wallets[email]

    def __exit__(self, kind, err, tb):
        try:
            if kind is None:
                self._save()
        except BaseException as e:
            ds.lock.__exit__(type(e), e, e.__traceback__)
            raise
        return ds.lock.__exit__(kind, err, tb)

    def _save(self):
        ledger, day, changed = [], _day(self.now), False
        for email, w in self.wallets.items():
            was = w.pop("_was")
            if json.dumps(w, sort_keys=True) == was:
                continue
            week, month = _week(self.now), day[:7]
            for f, p in (("wk", week), ("mo", month)):
                if w[f][0] != p:
                    w[f] = [p, 0]
            fresh = [x for x in w["tx"] if _day(x["t"]) == day]
            if fresh and day not in w["days"]:
                w["days"].append(day)
            _dump(_file(email), w)   # first: the wallet is what counts; the board and the ledger follow it
            ledger += [{**x, "w": w["id"]} for x in fresh]   # all of today's: a line lost by a crash is written now
            self.board[ds._hash(email)] = {"id": w["id"], "b": w["b"], "te": w["te"], "ts": w["ts"], "wk": w["wk"], "mo": w["mo"], "t": self.now,
                                           "fl": _flags(w, self.now), "fz": bool(w["fz"]), "hide": bool(w["hide"])}
            changed = True
        if changed:
            _dump(BOARD, self.board)
        if ledger:
            name = f"diamonds/tx-{day}.json"
            rows = ds.read(name, [])
            have = {r["id"] for r in rows}
            new = [x for x in ledger if x["id"] not in have]
            if new:
                _dump(name, rows + sorted(new, key=lambda x: x["t"]))
        if self.notes:
            notes = ds._notes()
            for email, what, title, amount in self.notes:
                ds._notify(notes, email, "gem", ("AUTOLAXY team", "team"), what, title, "", str(amount))
            ds.write("notifications.json", notes)


def _flag(w, kind, now):
    w["flags"].setdefault(kind, []).append(now)
    w["flags"][kind] = [t for t in w["flags"][kind] if t > now - FLAG_DAYS * 86400][-100:]


def _flags(w, now):
    """{kind: how often} of what looks suspicious in this wallet."""
    n = {k: sum(1 for t in v if t > now - FLAG_DAYS * 86400) for k, v in w["flags"].items()}
    return {k: v for k, v in n.items() if v >= FLAG_AT.get(k, 1)}


def _move(b, w, n, kind, ref="", text=""):
    """The only place that changes a balance. n: Diamonds given (+) or taken (-)."""
    n = int(n)
    if not n:
        return None
    if w["b"] + n < 0:
        raise ValueError("You do not have enough Diamonds.")
    w["b"] += n
    if n > 0 and kind != "refund":
        w["te"] += n
    elif kind in SPENT:
        w["ts"] -= n
    elif kind == "back":   # a reward taken back was not earned
        w["te"] = max(0, w["te"] + n)
    if kind not in NOT_RANKED and kind not in SPENT:
        for f, p in (("wk", _week(b.now)), ("mo", _day(b.now)[:7])):
            w[f] = [p, max(0, (w[f][1] if w[f][0] == p else 0) + n)]
    x = {"id": "d" + secrets.token_hex(8), "t": b.now, "n": n, "b": w["b"], "k": kind, "r": ref, "x": ds.clean_str(text, 140)}
    w["tx"].insert(0, x)
    del w["tx"][TX_KEEP:]
    return x


def _limits(b, w):
    """Today's and this week's counts {d, w (the day and the week), D, W: {kind: how often}, dn, wn: Diamonds from CAPPED rewards}."""
    l, day, week = w["lim"], _day(b.now), _week(b.now)
    if l.get("w") != week:
        l.update(w=week, W={}, wn=0)
    if l.get("d") != day:
        l.update(d=day, D={}, dn=0)
    return l


def _grant(b, w, key, kind, text="", amount=None):
    """Gives a reward once: {kind, amount, text, limit (true: nothing or less, a limit is reached)}, or None when it was given
    before, is switched off, or the wallet is frozen. A reward above a limit is lost: it is not paid another day."""
    if key in w["done"] or w["fz"] or not b.cfg["on"]:
        return None
    rule = b.cfg["rewards"].get(kind)
    if rule and not rule["on"]:
        return None
    amount = rule["amount"] if amount is None else amount
    limited = False
    if rule:
        l = _limits(b, w)
        if l["D"].get(kind, 0) >= rule["day"] or l["W"].get(kind, 0) >= rule["week"]:
            amount, limited = 0, True
        elif kind in CAPPED:
            room = max(0, min(b.cfg["caps"]["day"] - l["dn"], b.cfg["caps"]["week"] - l["wn"]))
            if amount > room:
                amount, limited = room, True
        if limited and l.get("hit") != l["d"]:
            l["hit"] = l["d"]
            _flag(w, "cap", b.now)
        if amount:
            l["D"][kind], l["W"][kind] = l["D"].get(kind, 0) + 1, l["W"].get(kind, 0) + 1
            if kind in CAPPED:
                l["dn"], l["wn"] = l["dn"] + amount, l["wn"] + amount
    w["done"][key] = b.now
    if amount:
        _move(b, w, amount, kind, key, text)
    return {"kind": kind, "amount": amount, "text": text, "limit": limited}


# ---------------------------------------------------------------- achievements and weekly challenges
def _topic_map(d):
    return {c["id"]: " | ".join([c.get("category", ""), *c.get("skills", []), *(v.get("title", "") for v in ds._versions(c).values())]).lower()
            for c in (d or {}).get("courses", [])}


def _topics():
    return ds.cached("courses.json", _topic_map)


def _matches(match, cid, topics):
    words = [x.strip().lower() for x in match.split(",") if x.strip()]
    text = topics.get(cid, "")
    return not words or any(re.search(r"(?<!\w)" + re.escape(x) + r"(?!\w)", text) for x in words)


def _count(w, metric, match="", since=0, topics=None):
    """How far the member is: only what this server checked counts (w["done"])."""
    if metric == "streak":
        return w["streak"]["best"]
    if metric == "earned":
        return w["te"]
    kinds, n = METRICS[metric], 0
    for key, t in w["done"].items():
        kind, _, rest = key.partition(":")
        if kind in kinds and t >= since and key not in w["back"] and (not match or kind not in ("lesson", "quiz", "course") or _matches(match, rest.split(":")[0], topics)):
            n += 1
    return n


def _open_items():
    """Everything that can be completed: [(metric, key, course id)] of the published courses."""
    out = []
    for c in ds.courses():
        v, cid = c["versions"].get("en") or next(iter(c["versions"].values())), c["id"]
        out.append(("courses", "course:" + cid, cid))
        for ci, ch in enumerate(v["chapters"]):
            out += [("lessons", f"lesson:{cid}:{ci}-{li}", cid) for li in range(len(ch["lessons"]))]
            out += [("quizzes", f"quiz:{cid}:{ci}" + (f"-{qi}" if qi else ""), cid) for qi in range(len(ch["quizzes"]))]
    return out


def _possible(w, c, n, items, topics):
    """Is there enough content left to complete this goal? Lessons, quizzes and courses count once only."""
    if c["metric"] not in ("lessons", "quizzes", "courses"):
        return True
    return n + sum(1 for metric, key, cid in items if metric == c["metric"] and key not in w["done"] and _matches(c["match"], cid, topics)) >= c["target"]


def _progress(b, w):
    """Weekly challenges and achievements that are complete now: [rewards given]."""
    got, topics = [], _topics()
    if w["fz"] or not b.cfg["on"]:
        return got
    for c in b.cfg["weekly"]:
        key = f"weekly:{_week(b.now)}:{c['id']}"
        if c["on"] and key not in w["done"] and _count(w, c["metric"], c["match"], _week_start(b.now), topics) >= c["target"]:
            r = _grant(b, w, key, "weekly", c["title"], c["reward"])
            if c.get("badge"):
                w["wb"].setdefault(c["id"], []).append(b.now)
            got.append({**r, "id": c["id"]})
    for a in b.cfg["achievements"]:
        if a["on"] and a["id"] not in w["ach"] and _count(w, a["metric"], a["match"], 0, topics) >= a["target"]:
            w["ach"][a["id"]] = b.now
            got.append({**(_grant(b, w, "ach:" + a["id"], "achievement", a["title"], a["reward"]) or {"kind": "achievement", "amount": 0, "text": a["title"]}), "id": a["id"]})
    return got


def _answer(w, got, **more):
    return {"balance": w["b"], "got": [g for g in got if g], **more}


# ---------------------------------------------------------------- daily visit and streak
def checkin(email):
    """The first visit of the day (called by the page itself, once): the daily reward and the streak bonus."""
    if _day(_now()) == (_peek(email)["streak"]["day"]):   # most calls: nothing to write
        return _answer(_peek(email), [])
    with _Book() as b:
        w = b.wallet(email)
        s, day = w["streak"], _day(b.now)
        if s["day"] == day or w["fz"] or not b.cfg["on"]:
            return _answer(w, [])
        go_on = s["day"] == _day(b.now - 86400)
        s.update(n=s["n"] + 1 if go_on else 1, start=s["start"] if go_on and s["start"] else day, day=day)
        s["best"] = max(s["best"], s["n"])
        got = [_grant(b, w, "daily:" + day, "daily", "")]
        for x in b.cfg["streaks"]:
            if x["days"] == s["n"]:
                got.append(_grant(b, w, f"streak:{s['start']}:{x['days']}", "streak", str(x["days"]), x["amount"]))
        got += _progress(b, w)
        return _answer(w, got, streak=s["n"])


def challenge(email, cid, title, amount):
    """The reward of a challenge of server/challenges.py, once for good: {balance, got}. No daily limit: each one pays only once."""
    with _Book() as b:
        w = b.wallet(email)
        got = [_grant(b, w, "challenge:" + cid, "challenge", title, amount)]
        return _answer(w, got + _progress(b, w))


def not_listed():
    """The hashed e-mails of those who hide themselves in the leaderboard, or whose wallet is frozen."""
    return {h for h, r in ds.read(BOARD, {}).items() if r["hide"] or r["fz"]}


def _peek(email):
    """The wallet to read only."""
    return _load(email)


# ---------------------------------------------------------------- lessons, quizzes, news: what is opened, then done
def _words(html):
    return len(re.sub(r"<[^>]+>|&\w+;", " ", html or "").split())


def _target(b, kind, body, has_course):
    """What a lesson, quiz or article needs: (key, seconds it takes at least, name, questions, course id, place)."""
    if kind == "news":
        a = news.for_check(str(body.get("id") or ""))
        if not a.get("quiz"):
            raise ValueError("This article has no knowledge check.")
        return "news:" + a["id"], max(15, min(120, _words(a.get("html")) // 7)), a["title"], a["quiz"], None, None
    if kind not in ("lesson", "quiz"):
        raise ValueError("Unknown activity.")
    c = next((x for x in ds.courses() if x["id"] == body.get("course")), None)
    m = re.fullmatch(r"(\d{1,3})(?:-(\d{1,3}))?", str(body.get("key") or ""))
    if not c or not m:
        raise LookupError("This lesson does not exist (any more).")
    v = c["versions"].get(body.get("lang")) or next(iter(c["versions"].values()))
    ci, n = int(m.group(1)), int(m.group(2) or 0)
    try:
        ch = v["chapters"][ci]
        item = ch["lessons" if kind == "lesson" else "quizzes"][n]
    except IndexError:
        raise LookupError("This lesson does not exist (any more).")
    if c.get("premium") and ci > 0 and not has_course(c):
        raise PermissionError("This lesson is part of Premium.")
    if kind == "lesson":
        r = b.cfg["rules"]
        return f"lesson:{c['id']}:{ci}-{n}", max(r["readMin"], min(r["readMax"], _words(item.get("html") or item.get("body")) // 7)), item["title"], None, c["id"], f"{ci}-{n}"
    qs = item.get("questions") or []
    place = str(ci) if not n else f"{ci}-{n}"   # the key of a quiz in the learner state
    return f"quiz:{c['id']}:{place}", min(60, 3 * len(qs)), f"{v['title']} · {item.get('title') or 'Quiz'}", qs, c["id"], place


def _done_before(email, kind, cid, place):
    """Was this lesson or quiz finished before Diamonds knew of it? Then there is nothing to earn."""
    p = (ds._fold_langs(ds.learner_state(email) or ds._blank_state())["progress"].get(cid) or {}) if cid else {}
    return bool((p.get("lessons") or {}).get(place)) if kind == "lesson" else ((p.get("quizzes") or {}).get(place) or 0) >= PASS


def opened(email, body, has_course):
    """The member opened a lesson, a quiz or an article: the time it takes counts from now. {amount, wait} or {done}."""
    kind = body.get("kind")
    with _Book() as b:
        key, need, _, _, cid, place = _target(b, kind, body, has_course)
        w = b.wallet(email)
        got = {"got": [x for x in [_start(b, email, w, cid)] if x]} if kind == "lesson" else {}
        if key in w["done"] or w["fz"] or not b.cfg["on"] or not b.cfg["rewards"][kind]["on"]:
            return {"balance": w["b"], "done": True, **got}
        if key not in w["open"]:
            if cid and _done_before(email, kind, cid, place):
                return {"balance": w["b"], "done": True, **got}
            w["open"][key] = b.now
            for k in sorted(w["open"], key=w["open"].get)[:-OPEN_KEEP]:
                del w["open"][k]
        start = max(w["open"][key], w["last"].get(kind, 0))
        l, rule = _limits(b, w), b.cfg["rewards"][kind]
        full = l["D"].get(kind, 0) >= rule["day"] or l["W"].get(kind, 0) >= rule["week"] or l["dn"] >= b.cfg["caps"]["day"] or l["wn"] >= b.cfg["caps"]["week"]
        return {"balance": w["b"], "amount": rule["amount"], "wait": max(0, start + need - b.now), "full": full, **got}


def _start(b, email, w, cid):
    """The reward for starting a course: once per course, and one course at a time. The next one pays when the course that paid
    before is finished (it has a certificate); a course that is not published any more does not hold it up."""
    key = "start:" + cid
    if key in w["done"]:
        return None
    ended = {x["course"] for x in ds.certificates().values() if x["email"] == email}
    here = {c["id"]: c for c in ds.courses()}
    now_id = lambda x: b.cfg["renamed"].get("course:" + x, x)
    started = {now_id(k[6:]) for k in w["done"] if k.startswith("start:")}
    if cid in ended or cid in started or any(x in here and x not in ended for x in started):
        return None
    c = here[cid]
    return _grant(b, w, key, "start", (c["versions"].get("en") or next(iter(c["versions"].values())))["title"])


def claim(email, body, has_course):
    """The member finished a lesson, or answered a quiz or an article's knowledge check. Checked here: it was opened, it took
    the time it needs, the answers are right. {got, balance}, {wait: seconds} (too early) or {pass: false} (wrong answers)."""
    kind = body.get("kind")
    with _Book() as b:
        key, need, name, qs, cid, place = _target(b, kind, body, has_course)
        w = b.wallet(email)
        if key in w["done"] or w["fz"] or not b.cfg["on"] or not b.cfg["rewards"][kind]["on"]:
            return _answer(w, [], done=True, **({"pass": True} if key in w["done"] and qs else {}))
        if key not in w["open"]:
            if cid and _done_before(email, kind, cid, place):
                return _answer(w, [], done=True)
            w["open"][key] = b.now
            return _answer(w, [], wait=need)
        left = max(w["open"][key], w["last"].get(kind, 0)) + need - b.now
        if left > 0:
            _flag(w, "fast", b.now)
            return _answer(w, [], wait=left)
        if qs:
            tries = w["qt"].get(key, [])
            n, until = ds.attempts(tries, QUIZ_WAIT, b.now * 1000)
            if not n:
                return _answer(w, [], wait=max(1, int(until / 1000 - b.now) + 1), tries=True)
            picks = body.get("picks") if isinstance(body.get("picks"), list) else []
            if len(picks) != len(qs):
                raise ValueError("Answer every question.")
            right = sum(p == q["a"] and not isinstance(p, bool) for p, q in zip(picks, qs))
            if right < len(qs) if kind == "news" else right / len(qs) < PASS:
                w["qt"][key] = (tries + [b.now * 1000])[-20:]
                _flag(w, "guess", b.now)
                return {**_answer(w, []), "pass": False, "right": right, "of": len(qs), "left": ds.attempts(w["qt"][key], QUIZ_WAIT, b.now * 1000)[0]}
            w["qt"].pop(key, None)
        w["open"].pop(key, None)
        w["last"][kind] = b.now
        got = [_grant(b, w, key, kind, name)]
        if kind == "lesson":
            got.append(_course(b, email, w, cid))
        got += _progress(b, w)
        more = {"pass": True, "why": [q.get("why", "") for q in qs]} if kind == "news" else {"pass": True} if qs else {}
        return {**_answer(w, got), **more}


def _course(b, email, w, cid):
    """The reward of a completed course: it has a certificate (the server graded the exam), and this server saw the member
    study its lessons (rules.courseLessons percent; all of them for a course without an exam)."""
    cert = next((x for x in ds.certificates().values() if x["email"] == email and x["course"] == cid), None)
    c = next((x for x in ds.courses() if x["id"] == cid), None)
    if not cert or not c or f"course:{cid}" in w["done"]:
        return None
    v = c["versions"].get(cert["lang"]) or next(iter(c["versions"].values()))
    keys = [f"lesson:{cid}:{ci}-{li}" for ci, ch in enumerate(v["chapters"]) for li in range(len(ch["lessons"]))]
    need = 100 if cert.get("score") is None else b.cfg["rules"]["courseLessons"]
    if sum(k in w["done"] for k in keys) * 100 < need * len(keys):
        return None
    return _grant(b, w, "course:" + cid, "course", v["title"])


def course_done(email, cid):
    """A certificate was just issued."""
    with _Book() as b:
        w = b.wallet(email)
        got = [_course(b, email, w, cid)]
        return _answer(w, got + _progress(b, w))


# ---------------------------------------------------------------- community
def _same(text):
    return re.sub(r"\W+", " ", text.lower()).strip()


def community_check(tid, admins=(), before=None):
    """Looks at a discussion after something happened in it, and gives (or takes back) what its authors earned: a post that others
    found useful, a thoughtful answer, an accepted answer, upvotes. before: the discussion as it was, when something was deleted.
    Nothing is paid for posts of the team or older than 30 days. {email: [rewards]}."""
    with _Book() as b:
        d = community._data()
        t = next((x for x in d["threads"] if x["id"] == tid), None)
        shown = t or before
        if not shown or shown["space"] == community.ANN or not b.cfg["on"]:
            return {}
        r = b.cfg["rules"]
        now_ids = {p["id"]: p for p in ([t] + t["replies"] if t else [])}
        items = [shown] + (before or shown)["replies"] + ([x for x in t["replies"] if before and x["id"] not in {y["id"] for y in before["replies"]}] if t else [])
        state = lambda p: "gone" if p["id"] not in now_ids or now_ids[p["id"]]["status"] == "removed" or not t or t["status"] == "removed" else now_ids[p["id"]]["status"]
        since = {ds._hash(e, 16): u.get("first_seen", b.now) for e, u in ds.read("users.json", {}).items()}
        old_enough = lambda h: since.get(h, b.now) <= b.now - r["voterDays"] * 86400
        texts, seen = None, {}

        def look(email):   # to read only: a wallet is opened for writing when there is something to write
            if email in b.wallets:
                return b.wallets[email]
            if email not in seen:
                seen[email] = _load(email, b.board)
            return seen[email]
        wants = {}   # (email, key) -> (kind, deserved, still there, voters)
        for p in items:
            email = p.get("email")
            if not email or p.get("team") or email in admins or email not in ds.cached("users.json", ds._by_email):
                continue
            st, p = state(p), now_ids.get(p["id"], p)
            live = st == "published" and t["status"] == "published" and p["t"] > b.now - 30 * 86400
            voters = [h for h in p.get("voters", []) if old_enough(h)]
            is_post = p["id"] == tid
            long = len(_same(p["body"])) >= r["postChars" if is_post else "replyChars"]
            if live and long:   # the same text again (by anyone) earns nothing
                if texts is None:
                    texts = {}
                    for x in sorted((y for z in reversed(d["threads"]) for y in [z] + z["replies"]), key=lambda y: y["t"]):   # the oldest first
                        texts.setdefault(_same(x["body"]), x["id"])
                if texts.get(_same(p["body"])) != p["id"]:
                    long = False
                    if "copy:" + p["id"] not in look(email)["done"]:
                        b.wallet(email)["done"]["copy:" + p["id"]] = b.now
                        _flag(b.wallet(email), "copy", b.now)
            if is_post:
                wants[(email, "post:" + tid)] = ("post", live and long, st != "gone", voters)
            elif email != shown.get("email"):
                k = (email, "reply:" + tid)   # one reward per discussion, whatever the number of answers
                was = wants.get(k, ("reply", False, False, None))
                wants[k] = ("reply", was[1] or (live and long), was[2] or st != "gone", None)
                wants[(email, "answer:" + p["id"])] = ("answer", live and bool(p.get("accepted")) and shown.get("kind") == "question", st != "gone",
                                                       [ds._hash(shown["email"], 16)] if shown.get("email") else [])
            wants[(email, "votes:" + p["id"])] = ("votes", live and len(voters) >= r["votes"], st != "gone", None)
        out = {}
        for (email, key), (kind, deserved, there, by) in wants.items():
            if there and not deserved:
                continue
            known = look(email)
            if not (deserved and (key not in known["done"] or key in known["back"])) and not (not there and key in known["paid"]):
                continue
            w = b.wallet(email)
            if not there:   # deleted or removed: the reward goes back (never below zero)
                n = min(w["paid"].pop(key), w["b"])
                w["back"][key] = n
                _move(b, w, -n, "back", key, shown["title"])
                b.notes.append((email, "back", shown["title"], -n))
                continue
            if key in w["back"]:   # an admin put it back
                n = w["paid"][key] = w["back"].pop(key)
                _move(b, w, n, kind, key, shown["title"])
                continue
            if by is not None:   # the same member can only help so often a week (no two friends rewarding each other)
                fresh = {h: [x for x in w["pairs"].get(h, []) if x > b.now - 7 * 86400] for h in by}
                free = [h for h in by if len(fresh[h]) < r["pairWeek"]]
                if len(free) < (r["postVotes"] if kind == "post" else 1):
                    if by and len(free) < len(by):
                        _flag(w, "pair", b.now)
                        if kind == "answer":
                            w["done"][key] = b.now
                    continue
                used = free[:max(1, r["postVotes"])] if kind != "post" or r["postVotes"] else []
                for h in used:
                    w["pairs"][h] = fresh[h] + [b.now]
                w["pairs"] = {h: x for h, x in w["pairs"].items() if x and x[-1] > b.now - 7 * 86400}
            g = _grant(b, w, key, kind, shown["title"])
            if g and g["amount"]:
                w["paid"][key] = g["amount"]
            got = [g] + _progress(b, w)
            out[email] = out.get(email, []) + [x for x in got if x]
        return out


def tell(rewards, but=None):
    """The bell, for the members whose reward came from what someone else did (but: the one who sees it on the page)."""
    todo = [(e, g) for e, gs in rewards.items() if e != but for g in gs if g["amount"]]
    if todo:
        with _Book() as b:
            b.notes += [(e, g["kind"], g["text"], g["amount"]) for e, g in todo]


# ---------------------------------------------------------------- the store
def _left(u, now):
    return not u.get("until") or u["until"] > now


def _owned(w, cfg, now):
    """What the member unlocked: [(kind, refs, level)] (an item the admins deleted keeps working)."""
    now_id = lambda kind, x: cfg["renamed"].get(f"{kind}:{x}", x)   # its address was changed after the purchase
    return [(u["kind"], [now_id(u["kind"], x) for x in u.get("refs") or []], u.get("level", "")) for u in w["unlocks"].values() if _left(u, now)]


def rename(kind, old, new):
    """A course or simulator got another address: those who unlocked it keep it."""
    old, new = str(old or ""), str(new or "")
    if kind not in ("course", "sim") or not old or not new or old == new:
        return
    with ds.lock:
        cfg = config()
        names = {k: (new if k.startswith(kind + ":") and v == old else v) for k, v in cfg["renamed"].items()}
        names[f"{kind}:{old}"] = new
        names.pop(f"{kind}:{new}", None)
        ds.write(FILE, {**cfg, "renamed": names})


def price(kind, x, cfg=None):
    """What a Premium course or simulator costs in Diamonds (0: it is free)."""
    if not x.get("premium") if kind == "course" else x.get("free"):
        return 0
    return x.get("gems") or (cfg or config())["prices"][kind]


def _items(cfg):
    """Everything the store sells: each published Premium course and simulator, then the admins' items."""
    out = []
    for c in ds.courses():
        if c.get("premium"):
            v = c["versions"].get("en") or next(iter(c["versions"].values()))
            out.append({"id": "course:" + c["id"], "kind": "course", "refs": [c["id"]], "level": "", "price": price("course", c, cfg), "days": 0, "on": True, "icon": c.get("icon") or "🎓",
                        "title": v["title"], "desc": v.get("bio") or "", "texts": {l: {"title": x["title"], "desc": x.get("bio") or ""} for l, x in c["versions"].items() if l != "en"}})
    for s in sims.public_list():
        if not s.get("free"):
            out.append({"id": "sim:" + s["id"], "kind": "sim", "refs": [s["id"]], "level": "", "price": price("sim", s, cfg), "days": 0, "on": True, "icon": s.get("icon") or "🧪",
                        "title": s["title"], "desc": s.get("desc") or "", "texts": s.get("texts") or {}})
    return out + [{**i, "refs": [], "level": ""} for i in cfg["store"]]


def _covers(kind, refs, level, x):
    """Is this simulator or course (x) part of an item?"""
    return x["id"] in refs if refs else kind == "sim" or not level or x.get("level") == level


def unlocked(email):
    """The member's unlocks, for the pages that check them: {sim(x), course(x): bool, cv, resource, cert: bool}."""
    own = _owned(_peek(email), config(), _now()) if email else []
    return {**{k: (lambda x, k=k: any(o[0] == k and _covers(*o, x) for o in own)) for k in ("sim", "course")},
            **{k: any(o[0] == k for o in own) for k in ("cv", "resource", "cert")}}


def _things(cfg):
    return {"sim": [{"id": s["id"], "title": s["title"], "icon": s.get("icon", ""), "own": s.get("gems") or 0} for s in sims.public_list() if not s.get("free")],
            "course": [{"id": c["id"], "title": (c["versions"].get("en") or next(iter(c["versions"].values())))["title"], "icon": c.get("icon", ""), "level": c["level"], "own": c.get("gems") or 0}
                       for c in ds.courses() if c.get("premium")],
            "resource": [{"id": r["id"], "title": r["title"], "icon": r.get("icon", "")} for r in cfg["resources"] if r["on"]]}


def _content(item, things):
    """The simulators, courses or resources of a store item (cv and cert: None, nothing to list)."""
    if item["kind"] not in things:
        return None
    return [x for x in things[item["kind"]] if item["kind"] == "resource" or _covers(item["kind"], item["refs"], item["level"], x)]


def _store(w, cfg, premium, now):
    things, out, own = _things(cfg), [], _owned(w, cfg, now)
    levels = {c["id"]: c for c in things["course"]}
    for i in _items(cfg):
        u = w["unlocks"].get(i["id"]) or {}
        x = levels.get(i["refs"][0], {"id": i["refs"][0]}) if i["refs"] else None
        mine = any(o[0] == i["kind"] and _covers(*o, x) for o in own) if x else bool(u and _left(u, now))
        what = _content(i, things)
        if not i["on"] and not mine:
            continue
        state = "owned" if mine else "included" if premium and i["kind"] != "cert" else "empty" if what == [] else "open" if w["b"] >= i["price"] else "short"
        out.append({**{k: i[k] for k in ("id", "kind", "icon", "price", "days", "title", "desc", "texts")}, "state": state,
                    "until": u.get("until", 0) if mine else 0, "at": u.get("t", 0) if mine else 0, "content": what if i["kind"] == "resource" else None, "ref": i["refs"][0] if i["refs"] else ""})
    return out


def unlock(email, iid, premium):
    """Pays an item of the store with Diamonds: checked and taken in one step."""
    with _Book() as b:
        w = b.wallet(email)
        i = next((x for x in _items(b.cfg) if x["id"] == iid and x["on"]), None)
        if not i or not b.cfg["on"]:
            raise LookupError("This is not in the store any more.")
        if w["fz"]:
            raise PermissionError(FROZEN)
        if next(x for x in _store(w, b.cfg, False, b.now) if x["id"] == iid)["state"] == "owned":
            raise ValueError("You already unlocked this.")
        if premium and i["kind"] != "cert":
            raise ValueError("Your access already includes this.")
        if _content(i, _things(b.cfg)) == []:
            raise ValueError("There is nothing in it yet. Please come back later.")
        if w["b"] < i["price"]:
            raise ValueError("You do not have enough Diamonds.")
        x = _move(b, w, -i["price"], "buy", "store:" + iid, i["title"])
        w["unlocks"][iid] = {"t": b.now, "until": b.now + i["days"] * 86400 if i["days"] else 0, "price": i["price"], "kind": i["kind"],
                             "refs": i["refs"], "level": i["level"], "tx": x["id"] if x else ""}
        return _answer(w, [], item=iid)


def cv_pay(email, tid, premium):
    """One analysis of a CV (#/ai?tab=cv): each one costs prices.cv Diamonds, nothing with full access. tid: made by the page for each
    try, so that sending it again after a lost connection does not cost twice. The CV itself is never sent here."""
    tid = str(tid or "")
    if not re.fullmatch(r"[A-Za-z0-9-]{8,40}", tid):
        raise ValueError("Something went wrong. Reload the page and try again.")
    with _Book() as b:
        w, price, ref = b.wallet(email), b.cfg["prices"]["cv"], "cv:" + tid
        if premium or not b.cfg["on"] or not price or any(x["r"] == ref for x in w["tx"]):
            return _answer(w, [], paid=0)
        if w["fz"]:
            raise PermissionError(FROZEN)
        _move(b, w, -price, "use", ref)
        return _answer(w, [], paid=price)


def cv_prompt(email, premium):
    """The instructions of the full CV evaluation: only for those who unlocked it (the AI itself runs on the member's device)."""
    if not premium and not unlocked(email)["cv"]:
        raise PermissionError("Unlock the AI CV Evaluation in the Diamonds Store first.")
    return CV_PROMPT


CV_PROMPT = """You are a senior recruiter for automotive engineering (embedded software, AUTOSAR, ADAS, functional safety, diagnostics, EV, testing). \
Evaluate the CV below for the target job. Use only what the CV says: never invent experience, employers or numbers. Answer in Markdown, in {lang}, with exactly these sections:
## Overall score
One line: a score out of 100 and the reason in one sentence.
## Scores
A list with a score out of 10 and one short reason each: technical skills, project experience, tools and standards, results and numbers, structure and clarity, fit for the target job.
## Strengths
3 to 5 points, each quoting the part of the CV it comes from.
## Gaps for the target job
3 to 5 missing or weak points, the most important first, each with how to close it.
## Rewritten sentences
Take 3 weak sentences of the CV. For each: "Before:" the sentence, "After:" a stronger one with an action verb. Write [number] where a figure is missing.
## Keywords to add
A comma-separated list of keywords an applicant tracking system looks for in this job, only those the person could truthfully add.
## Next 4 weeks
One concrete step per week."""


# ---------------------------------------------------------------- rewarded ads
# Google's rules for rewarded ads (support.google.com/adsense/answer/9121589): the member asks for the ad, knows the reward before, can
# close it, and the reward has no cash value and cannot be given away. Only two products of Google are supported: a rewarded ad unit of AdSense
# (beta) and Google Ad Manager's rewarded ads for the web. The browser reports the end of the ad (neither product tells the server on the
# web in a documented way), so the server limits what can be earned: one-time number, time, daily and weekly limit, low amount.
def ads_on(cfg):
    r = cfg["ads"]["rewarded"]
    return bool(cfg["on"] and r["provider"] != "none" and r["unit"] and (r["provider"] != "adsense" or cfg["ads"]["standard"]["client"]))


def _ad_left(b, w):
    l, r = _limits(b, w), b.cfg["ads"]["rewarded"]
    return max(0, min(r["day"] - l["D"].get("ad", 0), r["week"] - l["W"].get("ad", 0)))


def ad_start(email):
    with _Book() as b:
        w, r = b.wallet(email), b.cfg["ads"]["rewarded"]
        if not ads_on(b.cfg):
            raise LookupError("Rewarded ads are not available.")
        if w["fz"]:
            raise PermissionError(FROZEN)
        if not _ad_left(b, w):
            raise ValueError("You reached the limit of rewarded ads for now.")
        for x in w["ads"]:
            if x["state"] == "started":
                x["state"] = "left"
        x = {"id": secrets.token_urlsafe(18), "t": b.now, "state": "started", "provider": r["provider"]}
        w["ads"] = [x] + w["ads"][:199]
        return {"id": x["id"], "provider": r["provider"], "unit": r["unit"], "client": b.cfg["ads"]["standard"]["client"], "amount": r["amount"], "test": r["test"]}


def ad_done(email, aid, result):
    """result: viewed (Google granted the reward), dismissed, or none (no ad was available)."""
    with _Book() as b:
        w = b.wallet(email)
        x = next((x for x in w["ads"] if x["id"] == aid and x["state"] == "started"), None)
        if not x:
            raise LookupError("This ad was already counted.")
        r, took = b.cfg["ads"]["rewarded"], b.now - x["t"]
        if result != "viewed":
            x["state"] = "dismissed" if result == "dismissed" else "none"
            return _answer(w, [])
        if not AD_MIN <= took <= AD_MAX or not ads_on(b.cfg) or w["fz"]:
            x["state"] = "refused"   # kept: not raised as an error, which would save nothing
            _flag(w, "fast", b.now)
            return _answer(w, [], refused=True)
        if not _ad_left(b, w):
            raise ValueError("You reached the limit of rewarded ads for now.")
        l = _limits(b, w)
        l["D"]["ad"], l["W"]["ad"] = l["D"].get("ad", 0) + 1, l["W"].get("ad", 0) + 1
        x.update(state="paid", took=took)
        w["done"]["ad:" + aid] = b.now
        _move(b, w, r["amount"], "ad", "ad:" + aid, "")
        return _answer(w, [{"kind": "ad", "amount": r["amount"], "text": ""}])


def standard_ads():
    """The normal AdSense ads {client, list, article}, or None: shown on the news pages only, never paid with Diamonds."""
    s = config()["ads"]["standard"]
    return {k: s[k] for k in ("client", "list", "article")} if s["on"] and s["client"] else None


def ads_txt():
    """/ads.txt: which account may sell the ads of this site (AdSense asks for it), or None."""
    client = config()["ads"]["standard"]["client"]
    return f"google.com, {client.removeprefix('ca-')}, DIRECT, f08c47fec0942fa0\n" if client else None


# ---------------------------------------------------------------- what the pages show
def balance(email):
    """From the board: a cheap answer for every page. None: the economy is off."""
    if not config()["on"]:
        return None
    return (ds.cached(BOARD, _balances)).get(ds._hash(email), 0)


def _balances(board):
    return {h: r["b"] for h, r in board.items()}


def _shown_goal(w, c, n, items, topics, **more):
    return {"possible": _possible(w, c, n, items, topics), **{k: c[k] for k in ("id", "icon", "color", "title", "desc", "texts", "target", "reward", "metric", "match")}, "n": min(n, c["target"]), **more}


def overview(email, premium):
    """Everything of the page #/diamonds and of the dashboard's box."""
    cfg, w, now, topics = config(), _peek(email), _now(), _topics()
    b = type("View", (), {"cfg": cfg, "now": now})()
    l, s = _limits(b, w), w["streak"]
    alive = s["day"] in (_day(now), _day(now - 86400))
    n = s["n"] if alive else 0
    after = next((x for x in sorted(cfg["streaks"], key=lambda x: x["days"]) if x["days"] > n), None)
    week, items = _week_start(now), _open_items()
    ach = [_shown_goal(w, a, _count(w, a["metric"], a["match"], 0, topics), items, topics, at=w["ach"].get(a["id"], 0)) for a in cfg["achievements"] if a["on"] or a["id"] in w["ach"]]
    weekly = [_shown_goal(w, c, _count(w, c["metric"], c["match"], week, topics), items, topics, done=f"weekly:{_week(now)}:{c['id']}" in w["done"], badge=bool(c.get("badge")),
                          won=len(w["wb"].get(c["id"], []))) for c in cfg["weekly"] if c["on"] or w["wb"].get(c["id"])]
    r = cfg["ads"]["rewarded"]
    own = _owned(w, cfg, now)
    res = premium or any(o[0] == "resource" for o in own)
    return {"on": cfg["on"], "balance": w["b"], "earned": w["te"], "spent": w["ts"], "frozen": bool(w["fz"]), "hidden": bool(w["hide"]), "board": cfg["board"],
            "streak": {"n": n, "best": s["best"], "today": s["day"] == _day(now), "next": after, "steps": sorted(cfg["streaks"], key=lambda x: x["days"])},
            "rewards": [{"kind": k, **{f: cfg["rewards"][k][f] for f in ("amount", "day", "week")}, "today": l["D"].get(k, 0), "inWeek": l["W"].get(k, 0)}
                        for k in REWARDS if cfg["rewards"][k]["on"]],
            "caps": {**cfg["caps"], "today": l["dn"], "inWeek": l["wn"]}, "rules": cfg["rules"],
            "weekly": [c for c in weekly if any(c["id"] == x["id"] and x["on"] for x in cfg["weekly"])], "weekBadges": [c for c in weekly if c["won"]],
            "weekEnds": week + 7 * 86400, "monthEnds": _month_end(now), "achievements": ach,
            "store": _store(w, cfg, premium, now), "resources": [{**{k: x[k] for k in ("id", "icon", "title", "desc", "texts")}, "url": x["url"] if res else ""} for x in cfg["resources"] if x["on"]],
            "gold": any(o[0] == "cert" for o in own), "history": w["tx"][:50], "more": len(w["tx"]) > 50 or _older(w),
            "ad": {"amount": r["amount"], "left": _ad_left(b, w), "provider": r["provider"]} if ads_on(cfg) and not w["fz"] else None}


def summary(email):
    """What every page of the platform needs (with /api/me): the balance and what is unlocked."""
    cfg = config()
    if not email:
        return {"diamonds": None}
    w = _peek(email)
    own = _owned(w, cfg, _now())
    kinds = {o[0] for o in own}
    offers = {k: {} for k in SELLS}   # what can be unlocked now, and its price: shown where the member meets a lock
    for i in _store(w, cfg, False, _now()) if cfg["on"] else []:
        if i["state"] in ("open", "short"):
            offers[i["kind"]][i["ref"] or i["id"]] = i["price"]
    return {"diamonds": {"on": cfg["on"], "balance": w["b"], "day": w["streak"]["day"], "own": sorted(kinds), "offers": offers,
                         "sims": [s["id"] for s in sims.public_list() if any(o[0] == "sim" and _covers(*o, s) for o in own)] if "sim" in kinds else [],
                         "courses": [c["id"] for c in ds.courses() if any(o[0] == "course" and _covers(*o, c) for o in own)] if "course" in kinds else []}}


def _older(w):
    return bool(w["tx"] and w["days"] and w["days"][0] < _day(w["tx"][-1]["t"])) or len(w["tx"]) == TX_KEEP


def history(email, after):
    """The next 50 transactions older than the one with this id: from the wallet, then from the ledger's days."""
    w = _peek(email)
    ids = [x["id"] for x in w["tx"]]
    if after in ids[:-1]:
        at = ids.index(after) + 1
        return {"items": w["tx"][at:at + 50], "more": at + 50 < len(ids) or _older(w)}
    out, found = [], after == (ids[-1] if ids else "")
    start = _day(w["tx"][-1]["t"]) if found else None
    for day in reversed(w["days"]):   # normally one or two days are read
        if start and day > start:
            continue
        for x in sorted((r for r in ds.read(f"diamonds/tx-{day}.json", []) if r["w"] == w["id"]), key=lambda r: -r["t"]):
            if x["id"] == after:
                found, out = True, []
            elif found and x["id"] not in ids:
                out.append({k: v for k, v in x.items() if k != "w"})
        if len(out) > 50:
            break
    return {"items": out[:50], "more": len(out) > 50}


def set_hidden(email, on):
    with _Book() as b:
        b.wallet(email)["hide"] = bool(on)
        return {"hidden": bool(on)}


def leaderboard(me, period, admins=(), editors=()):
    """The members who earned the most Diamonds this week or month: rank, username, picture. Not listed: the team, frozen wallets,
    those who chose not to be, and Diamonds from ads or from an admin."""
    if not config()["board"]:
        return {"rows": [], "me": None}
    now, f = _now(), "mo" if period == "month" else "wk"
    p, board, rows = _day(now)[:7] if f == "mo" else _week(now), ds.read(BOARD, {}), []
    for e, u in ds.read("users.json", {}).items():
        r = board.get(ds._hash(e))
        if not r or r[f][0] != p or r[f][1] <= 0 or r["fz"] or (r["hide"] and e != me) or not u.get("username") or e in editors or e in admins:
            continue
        rows.append({"name": u["username"], "picture": u.get("picture", ""), "n": r[f][1], "me": e == me, "hidden": r["hide"], "h": ds._hash(e, 16), "_t": r["t"]})
    rows.sort(key=lambda x: (-x["n"], x["_t"]))
    rank = 0
    for x in rows:
        x.pop("_t")
        if not x["hidden"]:
            rank += 1
        x["rank"] = 0 if x["hidden"] else rank
    mine = next((x for x in rows if x["me"]), None)
    return {"rows": [x for x in rows if not x["hidden"]][:50], "me": mine, "ends": _month_end(now) if f == "mo" else _week_start(now) + 7 * 86400}


# ---------------------------------------------------------------- the member's data
def export(email):
    if ds.read_text(_file(email)) is None:
        return {"diamonds": None}
    w = _peek(email)
    tx = [{k: v for k, v in x.items() if k != "w"} for day in w["days"] for x in ds.read(f"diamonds/tx-{day}.json", []) if x["w"] == w["id"]]
    return {"diamonds": {**{k: w[k] for k in ("te", "ts", "unlocks", "streak", "ach", "wb", "done", "ads", "hide")}, "balance": w["b"], "transactions": tx}}


def forget(email):
    """The account is deleted: the wallet and its line of the board go. The ledger only has the wallet's random id, which nothing
    links to a person any more."""
    with ds.lock:
        board = ds.read(BOARD, {})
        ds.write_text(_file(email), None)
        if board.pop(ds._hash(email), None):
            _dump(BOARD, board)
        log = ds.read(AUDIT, [])
        if any(x.get("who") == email for x in log):
            for x in log:
                if x.get("who") == email:
                    x["who"] = ds._deleted_tag(email)
            _dump(AUDIT, log)


# ---------------------------------------------------------------- admin
def _audit(by, what, who="", text=""):
    log = ds.read(AUDIT, [])
    log.insert(0, {"t": _now(), "by": by or "", "what": what, "who": who, "text": ds.clean_str(text, 1000)})
    _dump(AUDIT, log[:AUDIT_KEEP])


def _int(v, lo, hi, name):
    try:
        n = int(v)
    except (TypeError, ValueError):
        raise ValueError(f"{name}: enter a number.")
    if isinstance(v, bool) or not lo <= n <= hi:
        raise ValueError(f"{name}: enter a number from {lo} to {hi}.")
    return n


def _line(v, n):
    return ds.clean_str(" ".join(str(v or "").split()), n)


def _texts(x, what):
    title = _line(x.get("title"), 80)
    if len(title) < 2:
        raise ValueError(f"{what}: give it a name.")
    raw, texts = x.get("texts") if isinstance(x.get("texts"), dict) else {}, {}
    for l in ("es", "fr", "de"):
        y = raw.get(l) if isinstance(raw.get(l), dict) else {}
        if _line(y.get("title"), 80) or _line(y.get("desc"), 300):
            texts[l] = {"title": _line(y.get("title"), 80), "desc": _line(y.get("desc"), 300)}
    return {"title": title, "desc": _line(x.get("desc"), 300), "texts": texts}


def _ids(items, old):
    """Gives new items an id; an id is never used twice (what members won or bought is kept under it)."""
    known, seen = {x["id"] for x in old}, set()
    for x, raw in items:
        i = str(raw.get("id") or "")
        if i not in known or i in seen:
            slug = re.sub(r"[^a-z0-9]+", "-", x["title"].lower()).strip("-")[:24].strip("-") or "item"
            i = f"{slug}-{secrets.token_hex(3)}"
        seen.add(i)
        x["id"] = i
    return [x for x, _ in items]


def _goal(x, what):
    if x.get("metric") not in METRICS:
        raise ValueError(f"{what}: choose what counts.")
    return {**_texts(x, what), "on": bool(x.get("on")), "metric": x["metric"], "match": _line(x.get("match"), 300) if x["metric"] in ("lessons", "quizzes", "courses") else "",
            "target": _int(x.get("target"), 1, 100000, f"{what}, target"), "reward": _int(x.get("reward"), 0, 10000, f"{what}, reward"),
            "icon": ds.clean_str(x.get("icon"), 16) or "🏅", "color": x.get("color") if x.get("color") in COLORS else COLORS[0]}


def _clean(section, v, cfg):
    """One part of the settings, as the admin page sends it."""
    rows = [x for x in v if isinstance(x, dict)][:100] if isinstance(v, list) else []
    if section == "general":
        caps, rules = v.get("caps") or {}, v.get("rules") or {}
        lim = {"readMin": (0, 600), "readMax": (0, 1800), "courseLessons": (0, 100), "postChars": (0, 5000), "postVotes": (0, 20), "replyChars": (0, 3000),
               "votes": (1, 100), "voterDays": (0, 365), "pairWeek": (1, 100)}
        r = {k: _int(rules.get(k, cfg["rules"][k]), lo, hi, k) for k, (lo, hi) in lim.items()}
        if r["readMin"] > r["readMax"]:
            raise ValueError("The shortest reading time must not be longer than the longest one.")
        return {"on": bool(v.get("on")), "board": bool(v.get("board")),
                "caps": {"day": _int(caps.get("day"), 0, MAX_AMOUNT, "Limit per day"), "week": _int(caps.get("week"), 0, MAX_AMOUNT, "Limit per week")}, "rules": r}
    if section == "rewards":
        out = {}
        for k in REWARDS:
            x = (v or {}).get(k) or {}
            out[k] = {"on": bool(x.get("on")), "amount": _int(x.get("amount"), 0, 10000, "Diamonds"),
                      "day": 1 if k == "daily" else _int(x.get("day"), 0, 1000, "Times per day"), "week": 7 if k == "daily" else _int(x.get("week"), 0, 5000, "Times per week")}
        return {"rewards": out}
    if section == "streaks":
        out = {}
        for x in rows[:20]:
            out[_int(x.get("days"), 2, 3650, "Days")] = _int(x.get("amount"), 1, 10000, "Diamonds")
        return {"streaks": [{"days": d, "amount": out[d]} for d in sorted(out)]}
    if section == "store":
        out = []
        for x in rows:
            if x.get("kind") not in KINDS:
                raise ValueError("Choose what the item unlocks.")
            t = _texts(x, "Store item")
            out.append(({**t, "kind": x["kind"], "price": _int(x.get("price"), 1, MAX_AMOUNT, f"{t['title']}, price"), "days": _int(x.get("days") or 0, 0, 3650, f"{t['title']}, days"),
                         "on": bool(x.get("on")), "icon": ds.clean_str(x.get("icon"), 16) or "🔓"}, x))
        return {"store": _ids(out, cfg["store"])}
    if section == "prices":
        return {"prices": {"course": _int(v.get("course"), 1, MAX_AMOUNT, "Premium course"), "sim": _int(v.get("sim"), 1, MAX_AMOUNT, "Premium simulator"),
                           "cv": _int(v.get("cv", cfg["prices"]["cv"]), 0, MAX_AMOUNT, "CV analysis")}}
    if section == "weekly":
        if any(x.get("metric") in ("streak", "earned") for x in rows):
            raise ValueError("A weekly challenge counts lessons, quizzes, courses, articles, community or days.")
        return {"weekly": _ids([({**_goal(x, "Weekly challenge"), "badge": bool(x.get("badge"))}, x) for x in rows], cfg["weekly"])}
    if section == "achievements":
        return {"achievements": _ids([(_goal(x, "Achievement"), x) for x in rows], cfg["achievements"])}
    if section == "resources":
        out = []
        for x in rows:
            t = _texts(x, "Resource")
            if not re.fullmatch(r"/uploads/[\w.-]+\.pdf", str(x.get("url") or "")):
                raise ValueError(f"{t['title']}: upload its PDF file.")
            out.append(({**t, "on": bool(x.get("on")), "url": x["url"], "icon": ds.clean_str(x.get("icon"), 16) or "📄"}, x))
        return {"resources": _ids(out, cfg["resources"])}
    if section == "ads":
        s, r = v.get("standard") or {}, v.get("rewarded") or {}
        client = _line(s.get("client"), 40)
        client = "ca-" + client if client.startswith("pub-") else client
        if client and not re.fullmatch(r"ca-pub-\d{10,20}", client):
            raise ValueError("The AdSense publisher ID looks like ca-pub-1234567890123456.")
        slots = {k: _line(s.get(k), 20) for k in ("list", "article")}
        if any(x and not re.fullmatch(r"\d{6,20}", x) for x in slots.values()):
            raise ValueError("An ad unit's ID (slot) is a number.")
        if s.get("on") and not client:
            raise ValueError("Enter the AdSense publisher ID first.")
        provider, unit = r.get("provider") if r.get("provider") in ("none", "adsense", "gam") else "none", _line(r.get("unit"), 200)
        if provider == "adsense" and not (client and re.fullmatch(r"\d{6,20}", unit)):
            raise ValueError("A rewarded AdSense unit needs the publisher ID and the unit's ID (slot), a number.")
        if provider == "gam" and not re.fullmatch(r"/\d+(,\d+)?(/[\w.*\-\\!<:()]+)+", unit):
            raise ValueError("The Ad Manager unit looks like /1234567/rewarded.")
        return {"ads": {"standard": {"on": bool(s.get("on")), "client": client, **slots},
                        "rewarded": {"provider": provider, "unit": unit, "amount": _int(r.get("amount"), 1, 1000, "Diamonds"), "day": _int(r.get("day"), 1, 20, "Times per day"),
                                     "week": _int(r.get("week"), 1, 100, "Times per week"), "test": bool(r.get("test"))}}}
    raise ValueError("Nothing to save.")


def _diff(old, new, path=""):
    """["lesson.amount: 20 → 25"]: what changed, for the audit list."""
    if isinstance(old, dict) and isinstance(new, dict):
        return [y for k in {**old, **new} for y in _diff(old.get(k), new.get(k), f"{path}.{k}" if path else str(k))]
    if isinstance(old, list) and isinstance(new, list) and all(isinstance(x, dict) and "id" in x for x in old + new):
        return _diff({x["id"]: x for x in old}, {x["id"]: x for x in new}, path)
    if old == new:
        return []
    short = lambda x: "—" if x is None else str(x.get("title", "…") if isinstance(x, dict) else x)[:60]
    return [f"{path}: {short(old)} → {short(new)}"]


def _item_prices(value):
    said, todo = [], {"course": {}, "sim": {}}
    for k, v in (value if isinstance(value, dict) else {}).items():
        kind, _, iid = str(k).partition(":")
        if kind in todo:
            todo[kind][iid] = ds.gem_price({"gems": v})
    for kind, name, key in (("course", "courses.json", "courses"), ("sim", "sims.json", "sims")):
        d = (ds.read(name, {key: []}) if kind == "course" else sims._data()) if todo[kind] else {key: []}
        found = [x for x in d[key] if x["id"] in todo[kind] and (x.get("premium") if kind == "course" else not x.get("free")) and (x.get("gems") or 0) != todo[kind][x["id"]]]
        for x in found:
            said.append(f"{kind} {x['id']}: {x.get('gems') or '—'} → {todo[kind][x['id']] or '—'}")
            x["gems"] = todo[kind][x["id"]]
        if found:
            ds.write(name, d)
    if not said:
        raise ValueError("Nothing to save.")
    return said


def save(section, value, by):
    if not isinstance(value, (dict, list)):
        raise ValueError("Nothing to save.")
    with ds.lock:
        cfg = config()
        if section == "itemPrices":   # {"course:<id>": Diamonds or 0 = the standard price}: kept with the course or simulator itself
            _audit(by, "settings", "", "; ".join(_item_prices(value)))
            return admin_config()
        new = _clean(section, value, cfg)
        diff = _diff({k: cfg[k] for k in new}, new)
        if diff:
            ds.write(FILE, {**cfg, **new})
            _audit(by, "settings", "", "; ".join(diff))
    return admin_config()


def admin_config():
    cfg = config()
    return {"config": cfg, "things": _things(cfg), "metrics": list(METRICS), "colors": list(COLORS), "kinds": list(KINDS), "levels": list(ds.LEVELS)}


def _member(email):
    email = str(email or "").strip().lower()
    if not ds.profile(email):
        raise LookupError("This member does not exist (any more).")
    return email


def adjust(email, amount, reason, by):
    """An admin gives or takes Diamonds: always with a reason, in the member's history and in the audit list."""
    email, n, reason = _member(email), _int(amount, -MAX_AMOUNT, MAX_AMOUNT, "Diamonds"), _line(reason, 140)
    if not n:
        raise ValueError("Enter how many Diamonds to give (or to take, with a minus).")
    if len(reason) < 3:
        raise ValueError("Write the reason: the member and the other admins see it.")
    with _Book() as b:
        w = b.wallet(email)
        if w["b"] + n < 0:
            raise ValueError(f"The member only has {w['b']} Diamonds.")
        _move(b, w, n, "admin" if n > 0 else "take", "", reason)
        b.notes.append((email, "admin", reason, n))
        _audit(by, "credit" if n > 0 else "debit", email, f"{n:+d}: {reason}")
    return member(email)


def freeze(email, on, reason, by):
    """A frozen wallet earns and spends nothing; what is unlocked stays."""
    email, reason = _member(email), _line(reason, 200)
    if on and len(reason) < 3:
        raise ValueError("Write the reason (only admins see it).")
    with _Book() as b:
        b.wallet(email)["fz"] = {"t": b.now, "why": reason} if on else None
        _audit(by, "freeze" if on else "unfreeze", email, reason)
    return member(email)


def reviewed(email, by):
    """An admin looked at what seemed suspicious: it was fine."""
    email = _member(email)
    with _Book() as b:
        b.wallet(email)["flags"] = {}
        _audit(by, "reviewed", email)
    return member(email)


def wallets(admins=()):
    board, out = ds.read(BOARD, {}), []
    for e, u in ds.read("users.json", {}).items():
        if not u.get("role"):
            continue
        r = board.get(ds._hash(e)) or {"b": 0, "te": 0, "ts": 0, "wk": ["", 0], "mo": ["", 0], "t": 0, "fl": {}, "fz": False, "hide": False}
        out.append({"email": e, "name": u.get("name", ""), "username": u.get("username", ""), **{k: r[k] for k in ("b", "te", "ts", "t", "fl", "fz", "hide")},
                    "week": r["wk"][1] if r["wk"][0] == _week(_now()) else 0, "staff": e in admins})
    out.sort(key=lambda x: (-x["b"], x["email"]))
    return out


def _names():
    """{wallet id: e-mail}, for the ledger."""
    board = ds.read(BOARD, {})
    return {board[h]["id"]: e for e in ds.read("users.json", {}) if (h := ds._hash(e)) in board}


def ledger(first, last, kind="", email=""):
    """The transactions of these days (at most 92), newest first: {rows (at most 1000), n, given, taken}."""
    try:
        a, z = datetime.strptime(first or _day(_now()), "%Y-%m-%d"), datetime.strptime(last or _day(_now()), "%Y-%m-%d")
    except ValueError:
        raise ValueError("Choose the first and the last day.")
    if not 0 <= (z - a).days <= 92:
        raise ValueError("Choose at most 3 months, the first day before the last one.")
    names, rows = _names(), []
    q = email.strip().lower()
    for i in range((z - a).days + 1):
        for x in ds.read(f"diamonds/tx-{(z - timedelta(days=i)).strftime('%Y-%m-%d')}.json", [])[::-1]:
            who = names.get(x["w"], "")
            if (not kind or x["k"] == kind) and (not q or q in who):
                rows.append({**{k: v for k, v in x.items() if k != "w"}, "who": who})
    return {"rows": rows[:1000], "n": len(rows), "given": sum(x["n"] for x in rows if x["n"] > 0), "taken": -sum(x["n"] for x in rows if x["n"] < 0)}


def member(email):
    """One wallet for the admins, with a check of its balance against the ledger."""
    email = _member(email)
    w = _peek(email)
    tx = [x for day in w["days"] for x in ds.read(f"diamonds/tx-{day}.json", []) if x["w"] == w["id"]]
    return {"email": email, "name": ds._display_name(email), "username": ds.public_name(email), "b": w["b"], "te": w["te"], "ts": w["ts"], "fz": w["fz"], "since": w["t"],
            "flags": {k: len(v) for k, v in w["flags"].items() if v}, "streak": w["streak"], "unlocks": w["unlocks"], "ach": w["ach"], "tx": w["tx"][:100],
            "ads": {k: sum(1 for x in w["ads"] if x["state"] == k) for k in ("paid", "dismissed", "none", "refused", "left")},
            "ledger": sum(x["n"] for x in tx), "ok": sum(x["n"] for x in tx) == w["b"]}


def suspicious(admins=()):
    return [x for x in wallets(admins) if x["fl"] or x["fz"]]


def stats():
    """The first tab of the admin page: the last 30 days by day and by kind."""
    now, board = _now(), ds.read(BOARD, {})
    days, kinds, items = [], {}, {}
    for i in range(29, -1, -1):
        day = _day(now - i * 86400)
        rows = ds.read(f"diamonds/tx-{day}.json", [])
        days.append({"day": day, "given": sum(x["n"] for x in rows if x["n"] > 0), "spent": -sum(x["n"] for x in rows if x["k"] in SPENT), "people": len({x["w"] for x in rows})})
        for x in rows:
            k = kinds.setdefault(x["k"], {"n": 0, "sum": 0})
            k["n"], k["sum"] = k["n"] + 1, k["sum"] + x["n"]
            if x["k"] == "buy":
                items[x["r"][6:]] = items.get(x["r"][6:], 0) + 1
    return {"days": days, "kinds": kinds, "items": items, "wallets": len(board), "balance": sum(r["b"] for r in board.values()),
            "earned": sum(r["te"] for r in board.values()), "spent": sum(r["ts"] for r in board.values()),
            "suspicious": sum(1 for r in board.values() if r["fl"] and not r["fz"]), "frozen": sum(1 for r in board.values() if r["fz"])}


def audit():
    return ds.read(AUDIT, [])[:500]
