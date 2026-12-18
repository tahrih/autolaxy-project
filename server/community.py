"""AUTOLAXY community: communities ("spaces") that members join, posts and their replies, votes, follows, reports,
the review queue, member restrictions and the moderation settings. Data in data/community.json.

A post or reply waits for an admin (status "pending") when it contains a link (unless the member is trusted or the
site is in allowDomains), a word of the banned-word list (when wordAction is "review"; "block" refuses it), when it is
the first post of a new member (reviewNew), or when hideAfter different members reported it. Admins' own posts are
never held. Removed posts stay in the file (status "removed") so that an admin can put them back; members cannot see
them. Members are told by notifications (datastore._notify, kinds f…) when someone replies in a discussion they follow,
upvotes their post, accepts their answer, and when an admin approves or removes one of their posts.

News & Announcements (ANN) is built in: nobody can change, close or delete it (its texts are the ones of SEED_SPACES),
only the team posts in it, and every member belongs to it (computed, not stored in its members list), so nobody can
leave it. When an admin publishes or changes a course or a simulator, the admin site asks whether to announce it
(for a course, course_changes says what is new: new language versions, chapters and lessons, found by their titles);
when the admin agrees, server.py calls announce(): a post of the team appears there (auto {type course|sim, id,
event new|update, names {lang}, descs {lang}, items}, written in the visitor's language by js/app.js until an admin
edits it) and members get a notification (kind "fann", cid = "<type>-<event>"): about something new, everyone; about
a changed course, the learners who started it or saved it as a favourite (and the members whose language it now
has); about a changed simulator, everyone.

data/community.json: {version, spaces: [space], threads: [thread], reports: [report], bans: {email: {until, reason, t}},
trusted: [email], settings}
  space:  {id, icon, name, desc, texts {es|fr|de: {name, desc}}, color 0-9, post "all"|"members"|"admins",
           status "active"|"pending" (proposed by a member)|"archived" (read only), by (proposer's e-mail), t, members [h], rules}
  thread: {id, space, kind, title, body, tags, author, email, t, last, edited, status, why [link|words|new|reports],
           hits [what was found], note (admin's reason), pinned, locked, base, voters [h], followers [h], replies [reply],
           team (written by the team, no e-mail), auto (see announce)}
  reply:  {id, body, author, email, t, edited, status, why, hits, note, accepted, base, voters [h]}
  report: {id, tid, rid, reason, note, by h, name, t, open, action}
h = datastore._hash(email, 16). Seed posts (server/forum_seed.json) have no e-mail.
"""
import json
import os
import re
import threading
import time
import unicodedata
from datetime import datetime, timezone

import datastore as ds
import roles

FILE = "community.json"
SEED_PATH = os.path.join(ds.ROOT, "server", "forum_seed.json")
KINDS = ("question", "discussion", "news", "resource", "project", "announcement")   # announcement: admins only
REASONS = ("offensive", "spam", "harassment", "misinformation", "offtopic", "other")
POST_RIGHTS = ("all", "members", "admins")
MAX_TITLE, MAX_BODY, MAX_REPLY, MAX_REPLIES, MAX_TAGS = 140, 8000, 4000, 500, 5
PER_PAGE, MAX_PER_PAGE = 20, 500
REP = {"thread": 5, "reply": 2, "vote": 1, "accepted": 15}   # reputation; also told in js/app.js (help, community page)
LEVELS = ((300, "Mentor"), (100, "Expert"), (20, "Contributor"), (0, "Newcomer"))
TEAM = "AUTOLAXY team"
ANON = "Anonymous member"
JOIN_TO_READ = "Only the members of this community can read its posts. Join it to read them."   # a member who chose not to show their username on a post (create {anon: true})
ID_RE = re.compile(r"^[a-z0-9-]{2,40}$")
EXCERPT = 600   # characters of a post shown in the lists
ANN = "announcements"   # the built-in community every member belongs to

DEFAULT_SETTINGS = {
    "linkReview": True,        # posts and replies with a link wait for an admin
    "allowDomains": [],        # links to these sites are not held (the platform's own address never is)
    "words": ["fuck*", "shit*", "bitch*", "asshole*", "bastard*", "cunt*", "dickhead*", "motherfuck*", "wank*",
              "puta*", "mierda", "gilipollas", "cabrón", "pendejo*", "merde", "connard*", "salope*", "enculé*",
              "putain", "scheiße", "arschloch*", "wichser*", "hurensohn*", "fotze*"],
    "wordAction": "review",    # "review": held for an admin; "block": refused
    "hideAfter": 3,            # reports by this many different members hide a post until an admin looks at it (0: never)
    "reviewNew": False,        # the first post of every member waits for an admin
    "proposals": True,         # members may propose new communities
    "rules": [],               # the community rules shown to members (empty: the built-in rules of js/app.js)
}

SEED_SPACES = [
    ("announcements", "\U0001F4E3", "News & Announcements", "Platform news, updates and events from the AUTOLAXY team.", 0, "admins",
     {"es": ("Noticias y anuncios", "Novedades, actualizaciones y eventos del equipo de AUTOLAXY."),
      "fr": ("Actualités et annonces", "Nouveautés, mises à jour et événements de l’équipe AUTOLAXY."),
      "de": ("News & Ankündigungen", "Neuigkeiten, Updates und Events vom AUTOLAXY-Team.")}),
    ("automotive-electronics", "\U0001F50C", "Automotive Electronics", "ECUs, sensors, wiring, power electronics and vehicle networks.", 1, "all",
     {"es": ("Electrónica del automóvil", "ECU, sensores, cableado, electrónica de potencia y redes del vehículo."),
      "fr": ("Électronique automobile", "Calculateurs, capteurs, câblage, électronique de puissance et réseaux du véhicule."),
      "de": ("Fahrzeugelektronik", "Steuergeräte, Sensoren, Bordnetz, Leistungselektronik und Fahrzeugnetzwerke.")}),
    ("adas", "\U0001F697", "ADAS & Autonomous Driving", "Radar, camera, lidar, sensor fusion and driver assistance.", 2, "all",
     {"es": ("ADAS y conducción autónoma", "Radar, cámara, lidar, fusión de sensores y asistencia a la conducción."),
      "fr": ("ADAS et conduite autonome", "Radar, caméra, lidar, fusion de capteurs et aides à la conduite."),
      "de": ("ADAS & autonomes Fahren", "Radar, Kamera, Lidar, Sensorfusion und Fahrerassistenz.")}),
    ("embedded", "\U0001F9E9", "Embedded Systems", "Microcontrollers, RTOS, AUTOSAR, C and low-level software.", 3, "all",
     {"es": ("Sistemas embebidos", "Microcontroladores, RTOS, AUTOSAR, C y software de bajo nivel."),
      "fr": ("Systèmes embarqués", "Microcontrôleurs, RTOS, AUTOSAR, C et logiciel bas niveau."),
      "de": ("Eingebettete Systeme", "Mikrocontroller, RTOS, AUTOSAR, C und hardwarenahe Software.")}),
    ("electric-vehicles", "\U0001F50B", "Electric Vehicles", "Batteries, BMS, charging, motors and inverters.", 4, "all",
     {"es": ("Vehículos eléctricos", "Baterías, BMS, carga, motores e inversores."),
      "fr": ("Véhicules électriques", "Batteries, BMS, recharge, moteurs et onduleurs."),
      "de": ("Elektrofahrzeuge", "Batterien, BMS, Laden, Motoren und Wechselrichter.")}),
    ("automotive-software", "\U0001F4BB", "Automotive Software", "Software-defined vehicles, testing, diagnostics and tools.", 0, "all",
     {"es": ("Software automotriz", "Vehículos definidos por software, pruebas, diagnóstico y herramientas."),
      "fr": ("Logiciel automobile", "Véhicules définis par logiciel, tests, diagnostic et outils."),
      "de": ("Fahrzeugsoftware", "Software-definierte Fahrzeuge, Tests, Diagnose und Tools.")}),
    ("technical-problems", "\U0001F6E0️", "Technical Problems", "Stuck on a bench, a tool or a bug? Ask here.", 1, "all",
     {"es": ("Problemas técnicos", "¿Atascado con un banco de pruebas, una herramienta o un error? Pregunta aquí."),
      "fr": ("Problèmes techniques", "Bloqué sur un banc, un outil ou un bug ? Posez votre question ici."),
      "de": ("Technische Probleme", "Hängst du an einem Prüfstand, einem Tool oder einem Fehler? Frag hier.")}),
    ("career-advice", "\U0001F4BC", "Career Advice", "Jobs, interviews, CVs and how to grow in the automotive industry.", 2, "all",
     {"es": ("Consejos de carrera", "Empleos, entrevistas, CV y cómo crecer en la industria del automóvil."),
      "fr": ("Conseils de carrière", "Emplois, entretiens, CV et évolution dans l’industrie automobile."),
      "de": ("Karrieretipps", "Jobs, Vorstellungsgespräche, Lebensläufe und Wachstum in der Automobilbranche.")}),
    ("projects", "\U0001F680", "Project Showcase", "Share what you built: benches, tools, simulations and student projects.", 3, "all",
     {"es": ("Proyectos", "Comparte lo que construiste: bancos, herramientas, simulaciones y proyectos de estudiantes."),
      "fr": ("Vitrine de projets", "Partagez vos réalisations : bancs, outils, simulations et projets étudiants."),
      "de": ("Projekt-Showcase", "Zeig, was du gebaut hast: Prüfstände, Tools, Simulationen und Studienprojekte.")}),
    ("study-groups", "\U0001F4DA", "Study Groups", "Find people to learn with, prepare exams and follow courses together.", 4, "all",
     {"es": ("Grupos de estudio", "Encuentra personas con quien aprender, preparar exámenes y seguir cursos juntos."),
      "fr": ("Groupes d’étude", "Trouvez des personnes avec qui apprendre, préparer les examens et suivre des cours."),
      "de": ("Lerngruppen", "Finde Leute zum gemeinsamen Lernen, für Prüfungen und Kurse.")}),
]
# the categories of the first forum (forum.json, forum_seed.json) and the community each one became
OLD_CATS = {"Automotive Electronics": "automotive-electronics", "ADAS & Autonomous Driving": "adas", "Embedded Systems": "embedded",
            "Electric Vehicles": "electric-vehicles", "Automotive Software": "automotive-software",
            "Career Advice": "career-advice", "Technical Problems": "technical-problems"}

TLDS = ("com|net|org|io|co|info|biz|me|ly|gg|xyz|app|dev|site|online|shop|store|link|click|top|live|pro|club|ru|cn|de|fr|es|"
        "it|nl|pl|uk|us|eu|tk|ml|ga|cf|in|tv|cc|ws|to|so|ai|ma|dz|tn|eg|sa|ae|tr|br|mx|ar|ca|au|jp|kr")
LINK_RE = re.compile(r"(?:https?://|www\.)[^\s<>\"']+|(?<![\w@.-])(?:[a-z0-9-]{1,63}\.)+(?:" + TLDS + r")(?![\w-])(?:/[^\s<>\"']*)?"
                     r"|[\w.+-]+@(?:[a-z0-9-]{1,63}\.)+(?:" + TLDS + r")(?![\w-])", re.I)


def _now():
    return int(time.time())


def _h(email):
    return ds._hash(email, 16) if email else ""


# ---------------------------------------------------------------- the file
def _blank():
    return {"version": 1, "spaces": [_seed_space(s) for s in SEED_SPACES], "threads": [], "reports": [], "bans": {},
            "trusted": [], "settings": dict(DEFAULT_SETTINGS)}


def _seed_space(s):
    sid, icon, name, desc, color, post, texts = s
    return {"id": sid, "icon": icon, "name": name, "desc": desc, "texts": {k: {"name": v[0], "desc": v[1]} for k, v in texts.items()},
            "color": color, "post": post, "status": "active", "by": "", "t": _now(), "members": [], "rules": ""}


def _day_ts(d):
    try:
        return int(datetime.strptime(str(d), "%Y-%m-%d").replace(hour=12, tzinfo=timezone.utc).timestamp())
    except ValueError:
        return _now()


def _from_forum(old):
    """The threads of the first forum (forum.json, or the samples of forum_seed.json) in the new form."""
    out = []
    for t in old.get("threads", []):
        reps = [{"id": r["id"], "body": r["body"], "author": r["author"], "email": r.get("email"), "t": _day_ts(r["date"]),
                 "edited": 0, "status": "published", "why": [], "hits": [], "note": "", "accepted": bool(r.get("accepted")),
                 "base": r.get("base", 0), "voters": r.get("voters", [])} for r in t.get("replies", [])]
        ts = _day_ts(t["date"])
        out.append({"id": t["id"], "space": OLD_CATS.get(t.get("cat"), "technical-problems"),
                    "kind": "question" if t.get("cat") in ("Technical Problems", "Career Advice") or t["title"].rstrip().endswith("?") else "discussion",
                    "title": t["title"], "body": t["body"], "tags": [], "author": t["author"], "email": t.get("email"), "t": ts,
                    "last": max([ts] + [r["t"] for r in reps]), "edited": 0, "status": "published", "why": [], "hits": [], "note": "",
                    "pinned": False, "locked": False, "base": t.get("base", 0), "voters": t.get("voters", []),
                    "followers": [_h(t["email"])] if t.get("email") else [], "replies": reps})
    return out


def _data():
    d = ds.read(FILE, None)
    if isinstance(d, dict) and d.get("version"):
        for k, v in DEFAULT_SETTINGS.items():
            d.setdefault("settings", {}).setdefault(k, v)
        _builtin(d)
        return d
    d = _blank()
    old = ds.read("forum.json", None)   # the forum of the first version: its threads come along
    if old is None:
        try:
            with open(SEED_PATH, encoding="utf-8") as f:
                old = json.load(f)
        except (OSError, ValueError):
            old = {"threads": []}
    d["threads"] = _from_forum(old)
    ds.write(FILE, d)
    return d


def _save(d):
    ds.write(FILE, d)


def _builtin(d):
    """News & Announcements is always there, first, open, with its own texts, and only the team posts in it."""
    s = next((x for x in d["spaces"] if x["id"] == ANN), None)
    if s:
        d["spaces"].remove(s)
    seed = _seed_space(SEED_SPACES[0])
    d["spaces"].insert(0, {**seed, "t": (s or seed)["t"], "rules": ""})


# ---------------------------------------------------------------- checks: links, words, restrictions
def _fold(s):
    s = unicodedata.normalize("NFKD", str(s).lower())
    return "".join(c for c in s if not unicodedata.combining(c)).replace("ß", "ss")


def _word_re(words):
    parts = []
    for w in words:
        w = _fold(w).strip()
        if not w:
            continue
        stem = w.endswith("*")
        w = re.escape(w.rstrip("*"))
        parts.append(rf"\b{w}\w*" if stem else rf"\b{w}(?:s|es)?\b")
    return re.compile("|".join(parts)) if parts else None


def find_links(text):
    return [m.group(0).rstrip(".,;:!?)]}") for m in LINK_RE.finditer(str(text or ""))]


def _host(link):
    s = re.sub(r"^[a-z]+://", "", link.lower())
    s = s.split("@")[-1].split("/")[0].split("?")[0].split("#")[0].split(":")[0]
    return s[4:] if s.startswith("www.") else s


def _allowed(host, allow):
    return any(host == d or host.endswith("." + d) for d in allow if d)


def screen(d, email, text, admin, own_host=""):
    """(status, why, hits) of a new or changed text. Raises ValueError when the text uses a banned word and the
    settings refuse such texts."""
    if admin:
        return "published", [], []
    s, why, hits = d["settings"], [], []
    wre = _word_re(s.get("words") or [])
    found = sorted({m.group(0) for m in wre.finditer(_fold(text))}) if wre else []
    if found:
        if s.get("wordAction") == "block":
            raise ValueError("Your text contains words that are not allowed in the community. Please rephrase it.")
        why.append("words")
        hits += found
    if s.get("linkReview") and email not in d.get("trusted", []):
        allow = [x.lower() for x in (s.get("allowDomains") or [])] + ([own_host] if own_host else [])
        links = [l for l in find_links(text) if not _allowed(_host(l), allow)]
        if links:
            why.append("link")
            hits += links[:10]
    if s.get("reviewNew") and not _has_published(d, email):
        why.append("new")
    return ("pending" if why else "published"), why, hits


def _has_published(d, email):
    for t in d["threads"]:
        if t.get("email") == email and t["status"] == "published":
            return True
        if any(r.get("email") == email and r["status"] == "published" for r in t["replies"]):
            return True
    return False


def ban_of(d, email):
    b = d.get("bans", {}).get(email) if email else None
    if not b or (b.get("until") and b["until"] <= _now()):
        return None
    return b


def _can_write(d, email):
    if ban_of(d, email):
        raise PermissionError("You cannot post in the community at the moment.")
    ds._author(email)   # raises when the member never finished creating their account


# ---------------------------------------------------------------- reputation
def reputation(d):
    """{key: points}: key = the e-mail, or "n:<name>" for the sample authors. Only published posts count."""
    rep = {}

    def add(p, n):
        k = p.get("email") or ("n:" + p["author"] if p.get("author") else None)
        if k:
            rep[k] = rep.get(k, 0) + n
    for t in d["threads"]:
        if t["status"] != "published":
            continue
        if not t.get("team"):
            add(t, REP["thread"] + REP["vote"] * _votes(t))
        for r in t["replies"]:
            if r["status"] == "published":
                add(r, REP["reply"] + REP["vote"] * _votes(r) + (REP["accepted"] if r.get("accepted") else 0))
    return rep


def level(points):
    return next(name for lo, name in LEVELS if points >= lo)


def _votes(p):
    return p.get("base", 0) + len(p.get("voters", []))


# ---------------------------------------------------------------- what members see
def _space(d, sid, include_hidden=False):
    s = next((x for x in d["spaces"] if x["id"] == sid), None)
    if not s or (not include_hidden and s["status"] == "pending"):
        raise LookupError("This community does not exist (any more).")
    return s


def _space_out(d, s, me):
    h, ann = _h(me), s["id"] == ANN
    n = sum(1 for t in d["threads"] if t["space"] == s["id"] and t["status"] == "published")
    return {"id": s["id"], "icon": s["icon"], "name": s["name"], "desc": s["desc"], "texts": s.get("texts", {}), "color": s.get("color", 0),
            "post": s.get("post", "all"), "status": s["status"], "rules": s.get("rules", ""), "threads": n,
            "members": len(ds.read("users.json", {})) if ann else len(s.get("members", [])),
            "joined": bool(h and (ann or h in s.get("members", []))), "builtin": ann,
            "quiet": bool(h and s["id"] in d.get("quiet", {}).get(h, [])),
            "open": ann or s.get("open", True) is not False,
            "mine": bool(me and s.get("by") == me)}


def _visible(t, me, admin):
    return t["status"] == "published" or admin or (me and t.get("email") == me and t["status"] == "pending")


# ---------------------------------------------------------------- who is shown as the author
# Posts and answers of the staff (admins, and editors: server/roles.py) are signed by the team, without a name ("team",
# stored when written, and checked live for older ones). A member signs with their username (their name when they have
# none) or, if they chose it, as an anonymous member ("anon"; their answers in their own anonymous discussion too).
# Admins still see who wrote them (realName). Reputation counts either way, but these posts are not on the member's page.
_cache = {}


def _cached(name, fn):
    """users.json / roles.json read once per change: they are needed for every post shown."""
    try:
        m = os.stat(ds._path(name)).st_mtime_ns
    except OSError:
        m = 0
    c = _cache.get((ds.DATA_DIR, name))
    if not c or c[0] != m:
        c = _cache[(ds.DATA_DIR, name)] = (m, fn(ds.read(name, {})))
    return c[1]


def _usernames():
    return _cached("users.json", lambda u: {e: x.get("username") or "" for e, x in u.items() if isinstance(x, dict)})


def _editors():
    return _cached("roles.json", lambda r: {e for e, x in r.items() if isinstance(x, dict) and x.get("role") == "editor"})


def _staff(email, admins=()):
    return bool(email and (email in admins or email in _editors()))


def _signed(email, admin_or_staff=False):
    """The flags a new post or answer is stored with."""
    return {"team": True} if admin_or_staff or _staff(email) else {}


def _shown(p, admins=()):
    """(the name shown, team, anonymous) of a post or an answer."""
    if p.get("team") or _staff(p.get("email"), admins):
        return TEAM, True, False
    if p.get("anon"):
        return ANON, False, True
    return (_usernames().get(p.get("email")) or p.get("author") or ""), False, False


def _person(p, rep, admins, admin=False):
    name, team, anon = _shown(p, admins)
    k = p.get("email") or ("n:" + p["author"] if p.get("author") else "")
    pts = 0 if team or anon else rep.get(k, 0)
    out = {"author": name, "ah": "" if team or anon else _h(p.get("email")), "rep": pts, "level": "" if team or anon else level(pts),
           "team": team, "anon": anon}
    if admin and (team or anon) and p.get("email"):   # moderation: the admins know who wrote it
        out["realName"] = p.get("author", "")
    return out


def _summary(t, me, admin, rep, admins):
    h = _h(me)
    reps = [r for r in t["replies"] if r["status"] == "published"]
    body = re.sub(r"```.*?(```|$)", " ", t["body"], flags=re.S)
    # a good part of the post for the list (js/app.js shows up to 5 lines): spaces folded, one line break per paragraph
    ex = re.sub(r"\s*\n\s*", "\n", re.sub(r"[ \t\r\f\v]+", " ", body)).strip()
    ex = ex if len(ex) <= EXCERPT else ex[:EXCERPT].rsplit(" ", 1)[0] + " …"
    return {"id": t["id"], "space": t["space"], "kind": t["kind"], "title": t["title"], "excerpt": ex,
            "tags": t.get("tags", []), "t": t["t"], "last": t.get("last", t["t"]), "replies": len(reps), "votes": _votes(t),
            "voted": bool(h and h in t.get("voters", [])), "answered": any(r.get("accepted") for r in reps),
            "pinned": bool(t.get("pinned")), "locked": bool(t.get("locked")), "status": t["status"],
            "mine": bool(me and t.get("email") == me), "auto": _auto_out(t), **_person(t, rep, admins, admin)}


def _auto_out(t):
    """What js/app.js needs to write a team post about a course or simulator in the visitor's language
    (None once an admin edited the post: their text is shown)."""
    a = t.get("auto")
    return {**{k: a[k] for k in ("type", "id", "event", "names", "descs")}, "items": a.get("items") or []} if a and not t.get("edited") else None


def overview(me, admin, admins):
    d = _data()
    rep = reputation(d)
    spaces = [_space_out(d, s, me) for s in d["spaces"] if s["status"] != "pending" or admin or (me and s.get("by") == me)]
    pub = [t for t in d["threads"] if t["status"] == "published"]
    who = lambda p: _h(p.get("email")) or "n:" + p["author"]
    people = {who(t) for t in pub} | {who(r) for t in pub for r in t["replies"] if r["status"] == "published"}
    for s in d["spaces"]:
        people |= set(s.get("members", []))
    names = {}
    for t in pub:
        for p in [t] + [r for r in t["replies"] if r["status"] == "published"]:
            k = p.get("email") or "n:" + p["author"]
            names.setdefault(k, p)
    top = sorted(((k, v) for k, v in rep.items() if k in names and not _staff(k if "@" in k else "", admins)), key=lambda kv: -kv[1])[:5]
    shown = lambda k: (_usernames().get(k) or ds._display_name(k)) if "@" in k else names[k]["author"]
    my = None
    if me:
        b = ban_of(d, me)
        pending = sum(1 for t in d["threads"] if t.get("email") == me and t["status"] == "pending") + \
            sum(1 for t in d["threads"] for r in t["replies"] if r.get("email") == me and r["status"] == "pending")
        my = {"rep": rep.get(me, 0), "level": level(rep.get(me, 0)), "h": _h(me), "pending": pending, "trusted": me in d.get("trusted", []),
              "muted": b and {"until": b.get("until", 0), "reason": b.get("reason", "")}}
    s = d["settings"]
    return {"spaces": spaces, "me": my, "admin": admin,
            "top": [{"author": shown(k), "ah": _h(names[k].get("email")), "rep": v, "level": level(v)} for k, v in top],
            "stats": {"threads": len(pub), "replies": sum(1 for t in pub for r in t["replies"] if r["status"] == "published"), "members": len(people)},
            "rules": s.get("rules") or [], "linkReview": bool(s.get("linkReview")), "proposals": bool(s.get("proposals")),
            "allowDomains": s.get("allowDomains") or [], "reviewNew": bool(s.get("reviewNew")), "rep": REP}


def feed(me, admin, admins, q):
    """The posts a page lists. q: space, kind, sort (latest|top|new|unanswered), q (words), joined (1: my communities),
    author (h), page, per."""
    d = _data()
    rep = reputation(d)
    h = _h(me)
    hidden = {s["id"] for s in d["spaces"] if s["status"] == "pending" and not admin}
    joined = {s["id"] for s in d["spaces"] if h and (s["id"] == ANN or h in s.get("members", []))} if q.get("joined") == "1" else None
    words = _fold(q.get("q", "")).split()
    closed = {s["id"] for s in d["spaces"] if not _readable(s, me, admin)}   # members only, and not one of theirs
    items = []
    for t in d["threads"]:
        if t["space"] in hidden or not _visible(t, me, admin) or (t["status"] == "removed"):
            continue
        if t["space"] in closed and not (me and t.get("email") == me):
            continue
        if q.get("space") and t["space"] != q["space"]:
            continue
        if joined is not None and t["space"] not in joined:
            continue
        if q.get("kind") and t["kind"] != q["kind"]:
            continue
        if q.get("author") and (_h(t.get("email")) != q["author"] or (_shown(t, admins)[0] in (TEAM, ANON) and t.get("email") != me)):
            continue
        if words:
            text = _fold(" ".join([t["title"], t["body"], " ".join(t.get("tags", [])), _shown(t, admins)[0]]))
            if not all(w in text for w in words):
                continue
        items.append(t)
    sort = q.get("sort", "latest")
    if sort == "unanswered":
        items = [t for t in items if t["kind"] == "question" and not any(r.get("accepted") for r in t["replies"])
                 and not any(r["status"] == "published" for r in t["replies"])]
    key = {"top": lambda t: (-_votes(t), -t["t"]), "new": lambda t: -t["t"]}.get(sort, lambda t: -t.get("last", t["t"]))
    items.sort(key=key)
    if sort == "latest" and not words:   # pinned posts first
        items.sort(key=lambda t: not t.get("pinned"))
    try:
        per = max(1, min(MAX_PER_PAGE, int(q.get("per") or PER_PAGE)))
        page = max(1, int(q.get("page") or 1))
    except ValueError:
        per, page = PER_PAGE, 1
    total = len(items)
    return {"threads": [_summary(t, me, admin, rep, admins) for t in items[(page - 1) * per: page * per]],
            "total": total, "page": page, "pages": max(1, -(-total // per))}


def _thread(d, tid):
    t = next((x for x in d["threads"] if x["id"] == tid), None)
    if not t:
        raise LookupError("This discussion does not exist (any more).")
    return t


def _reply(t, rid):
    r = next((x for x in t["replies"] if x["id"] == rid), None)
    if not r:
        raise LookupError("This answer does not exist (any more).")
    return r


def _post_out(p, me, admin, rep, admins, reported):
    h = _h(me)
    mine = bool(me and p.get("email") == me)
    out = {"id": p["id"], "body": p["body"], "t": p["t"], "edited": p.get("edited", 0), "status": p["status"],
           "votes": _votes(p), "voted": bool(h and h in p.get("voters", [])), "mine": mine,
           "reported": p["id"] in reported, **_person(p, rep, admins, admin)}
    if admin or mine:
        out.update(why=p.get("why", []), note=p.get("note", ""))
    if admin:
        out.update(hits=p.get("hits", []))
    return out


def thread_out(tid, me, admin, admins, d=None):
    d = d or _data()
    t = _thread(d, tid)
    if not _visible(t, me, admin) and not (me and t.get("email") == me):
        raise LookupError("This discussion does not exist (any more).")
    s = _space(d, t["space"], include_hidden=admin or (me and t.get("email") == me))
    if not _readable(s, me, admin) and not (me and t.get("email") == me):   # only the community's banner and how to join
        return {"id": t["id"], "membersOnly": True, "error": JOIN_TO_READ, "space": _space_out(d, s, me)}
    rep = reputation(d)
    h = _h(me)
    reported = {r["rid"] or r["tid"] for r in d["reports"] if r["by"] == h and r["tid"] == tid} if h else set()
    replies = [r for r in t["replies"] if r["status"] == "published" or admin or (me and r.get("email") == me and r["status"] != "removed")]
    return {**_post_out(t, me, admin, rep, admins, reported), "kind": t["kind"], "title": t["title"], "tags": t.get("tags", []), "auto": _auto_out(t),
            "space": _space_out(d, s, me), "pinned": bool(t.get("pinned")), "locked": bool(t.get("locked")),
            "following": bool(h and h in t.get("followers", [])), "followers": len(t.get("followers", [])),
            "replies": [{**_post_out(r, me, admin, rep, admins, reported), "accepted": bool(r.get("accepted"))} for r in replies]}


def member(h, me, admin, admins):
    """The public page of a member (h = hashed e-mail)."""
    users = ds.read("users.json", {})
    email = next((e for e in users if _h(e) == h), None)
    if not email or not users[email].get("role"):
        raise LookupError("This member does not exist (any more).")
    d = _data()
    rep = reputation(d)
    u = users[email]
    pts = rep.get(email, 0)
    named = lambda p: p.get("email") == email and not p.get("anon") and not p.get("team")   # what is signed with their name
    replies = sum(1 for t in d["threads"] if t["status"] == "published" for r in t["replies"] if named(r) and r["status"] == "published")
    accepted = sum(1 for t in d["threads"] if t["status"] == "published" for r in t["replies"] if named(r) and r.get("accepted"))
    spaces = [_space_out(d, s, me) for s in d["spaces"] if h in s.get("members", []) and s["status"] == "active"]
    posts = [_summary(t, me, admin, rep, admins) for t in sorted(d["threads"], key=lambda t: -t["t"])
             if (named(t) or me == email) and t.get("email") == email and t["status"] == "published"
             and (me == email or _readable(next((x for x in d["spaces"] if x["id"] == t["space"]), {"id": ANN}), me, admin))][:20]
    return {"name": u.get("username") or u.get("name") or email.split("@")[0], "h": h, "rep": pts, "level": level(pts), "team": _staff(email, admins),
            "joined": time.strftime("%Y-%m-%d", time.gmtime(u.get("first_seen") or time.time())), "role": u.get("role", ""),
            "country": u.get("country", ""), "threads": len(posts), "replies": replies, "accepted": accepted, "spaces": spaces,
            "posts": posts, "muted": bool(admin and ban_of(d, email))}


# ---------------------------------------------------------------- what members do
def _clean_tags(raw):
    tags = []
    for x in (raw if isinstance(raw, list) else str(raw or "").split(","))[:MAX_TAGS * 2]:
        x = re.sub(r"[^\w +#.-]", "", str(x)).strip().lower()[:24]
        if x and x not in tags:
            tags.append(x)
    return tags[:MAX_TAGS]


def _text(v, n):
    return re.sub(r"\n{3,}", "\n\n", str(v or "").replace("\r", "")).strip()[:n]


def _member_of(s, email):
    return bool(email and (s["id"] == ANN or _h(email) in s.get("members", [])))


def _readable(s, email, admin):
    """Its posts can be read by its members, the admins, and everyone else only when the admins leave it open
    (the community's "open", true unless an admin unticks "Non-members can read its posts")."""
    return bool(admin or s["id"] == ANN or s.get("open", True) is not False or _member_of(s, email))


def _check_read(d, t, email, admin):
    s = next((x for x in d["spaces"] if x["id"] == t["space"]), None)
    if s and not _readable(s, email, admin) and not (email and t.get("email") == email):
        raise PermissionError(JOIN_TO_READ)


def _may_post_in(d, s, email, admin):
    """Only the members who joined a community post and answer in it (admins everywhere; News & Announcements: the team)."""
    if admin:
        return
    if s["status"] != "active":
        raise PermissionError("This community is closed: nothing new can be posted in it.")
    if s.get("post") == "admins":
        raise PermissionError("Only the AUTOLAXY team posts in this community.")
    if not _member_of(s, email):
        raise PermissionError("Join this community to post in it.")


def _follow(t, email):
    h = _h(email)
    if h and h not in t.setdefault("followers", []):
        t["followers"].append(h)


def _actor(email, anon=False):
    """(name, hashed e-mail) of who votes or accepts, for a notification, named as the community shows them."""
    name = TEAM if _staff(email) else ANON if anon else (_usernames().get(email) or ds._display_name(email))
    return (name, _h(email))


def _tell_followers(d, t, r, email):
    """A reply was published: everyone who follows the discussion hears of it (not the one who wrote it)."""
    notes = ds._notes()
    users = ds.read("users.json", {})
    by_h = {_h(e): e for e in users}
    for fh in t.get("followers", []):
        who = by_h.get(fh)
        if who and who != r.get("email"):
            ds._notify(notes, who, "freply", (_shown(r)[0], _h(r.get("email"))), t["id"], t["title"], r["id"], r["body"])
    ds.write("notifications.json", notes)


def _tell_members(d, t):
    """A new post is published in a community: its members hear of it ("fpost"; News & Announcements: every member),
    except its author and those who muted that community (d["quiet"] {hashed e-mail: [space ids]}, `quiet`)."""
    if t.get("status") != "published":
        return
    sid, ann = t["space"], t["space"] == ANN
    s = next((x for x in d["spaces"] if x["id"] == sid), None)
    if not s:
        return
    members, quiet = set(s.get("members", [])), d.get("quiet", {})
    notes = ds._notes()
    for e, u in ds.read("users.json", {}).items():
        h = _h(e)
        if e == t.get("email") or sid in quiet.get(h, []) or not (h in members or (ann and u.get("role"))):
            continue
        ds._notify(notes, e, "fpost", (_shown(t)[0], _h(t.get("email"))), t["id"], t["title"], sid, t["body"])
    ds.write("notifications.json", notes)


def quiet(email, body):
    """{space, quiet: true|false}: a member stops (or starts again) hearing of the new posts of a community."""
    with ds.lock:
        d = _data()
        s = _space(d, str(body.get("space") or ""))
        h = _h(email)
        mine = [x for x in d.setdefault("quiet", {}).get(h, []) if x != s["id"]]
        if body.get("quiet"):
            mine.append(s["id"])
        if mine:
            d["quiet"][h] = mine
        else:
            d["quiet"].pop(h, None)
        _save(d)
        return bool(body.get("quiet"))


def create(email, admin, body, own_host=""):
    with ds.lock:
        d = _data()
        _can_write(d, email)
        s = _space(d, str(body.get("space") or ""))
        _may_post_in(d, s, email, admin)
        kind = body.get("kind") if body.get("kind") in KINDS else "discussion"
        if kind == "announcement" and not admin:
            kind = "news"
        title, text = ds.clean_str(body.get("title"), MAX_TITLE), _text(body.get("body"), MAX_BODY)
        if len(title) < 5 or len(text) < 5:
            raise ValueError("Write a title and some details (at least 5 characters each).")
        status, why, hits = screen(d, email, title + "\n" + text, admin, own_host)
        now = _now()
        sign = _signed(email, admin) or ({"anon": True} if body.get("anon") is True else {})   # the staff sign as the team
        t = {**sign, "id": ds._new_id("t"), "space": s["id"], "kind": kind, "title": title, "body": text, "tags": _clean_tags(body.get("tags")),
             "author": ds._author(email), "email": email, "t": now, "last": now, "edited": 0, "status": status, "why": why, "hits": hits,
             "note": "", "pinned": False, "locked": False, "base": 0, "voters": [], "followers": [_h(email)], "replies": []}
        d["threads"].insert(0, t)
        h = _h(email)
        if s["id"] != ANN and h not in s.setdefault("members", []):   # posting in a community joins it
            s["members"].append(h)
        _save(d)
        _tell_members(d, t)   # held for review: when an admin approves it (moderate)
        return {"id": t["id"], "status": status, "why": why}


def edit(email, admin, body, own_host=""):
    """Changes a post ({thread, title, body, tags, kind}) or a reply ({thread, reply, body}). A changed text is checked
    again: with a link it waits for an admin again."""
    with ds.lock:
        d = _data()
        t = _thread(d, str(body.get("thread") or ""))
        rid = body.get("reply")
        p = _reply(t, rid) if rid else t
        if p.get("email") != email and not admin:
            raise PermissionError("You can only change your own posts.")
        if p["status"] == "removed" and not admin:
            raise PermissionError("An admin removed this post: it cannot be changed.")
        if not admin:
            _can_write(d, email)
        text = _text(body.get("body"), MAX_REPLY if rid else MAX_BODY)
        if len(text) < (2 if rid else 5):
            raise ValueError("Write your answer first." if rid else "Write a title and some details (at least 5 characters each).")
        check = text
        if not rid:
            title = ds.clean_str(body.get("title"), MAX_TITLE)
            if len(title) < 5:
                raise ValueError("Write a title and some details (at least 5 characters each).")
            check = title + "\n" + text
            t["title"], t["tags"] = title, _clean_tags(body.get("tags"))
            if body.get("kind") in KINDS and (body["kind"] != "announcement" or admin):
                t["kind"] = body["kind"]
        p["body"], p["edited"] = text, _now()
        if p.get("email") == email and p["status"] != "removed":   # an admin who changes someone's post does not send it to the queue
            status, why, hits = screen(d, email, check, admin, own_host)
            if p["status"] == "pending" and "reports" in p.get("why", []):   # reported: an admin decides
                status, why = "pending", sorted(set(why) | {"reports"})
            p.update(status=status, why=why, hits=hits)
        _save(d)
        return t["id"]


def reply(email, admin, body, own_host=""):
    with ds.lock:
        d = _data()
        _can_write(d, email)
        t = _thread(d, str(body.get("thread") or ""))
        if t["status"] != "published":
            raise PermissionError("You can answer once this post is published.")
        s = _space(d, t["space"])
        if t.get("locked") and not admin:
            raise PermissionError("This discussion is closed: no new answers.")
        if s["status"] != "active" and not admin:
            raise PermissionError("This community is closed: nothing new can be posted in it.")
        if not admin and not _member_of(s, email):
            raise PermissionError("Join this community to answer in it.")
        if len(t["replies"]) >= MAX_REPLIES:
            raise ValueError("This discussion is full.")
        text = _text(body.get("body"), MAX_REPLY)
        if len(text) < 2:
            raise ValueError("Write your answer first.")
        status, why, hits = screen(d, email, text, admin, own_host)
        sign = _signed(email, admin) or ({"anon": True} if t.get("anon") and t.get("email") == email else {})   # the author stays anonymous
        r = {**sign, "id": ds._new_id("r"), "body": text, "author": ds._author(email), "email": email, "t": _now(), "edited": 0,
             "status": status, "why": why, "hits": hits, "note": "", "accepted": False, "base": 0, "voters": []}
        t["replies"].append(r)
        _follow(t, email)
        if status == "published":
            t["last"] = r["t"]
        _save(d)
        if status == "published":
            _tell_followers(d, t, r, email)
        return {"status": status, "why": why, "id": r["id"]}


def vote(email, body, admin=False):
    """Upvote a post or a reply, or take the vote back. Not one's own."""
    with ds.lock:
        d = _data()
        if ban_of(d, email):
            raise PermissionError("You cannot post in the community at the moment.")
        t = _thread(d, str(body.get("thread") or ""))
        _check_read(d, t, email, admin)
        p = _reply(t, body["reply"]) if body.get("reply") else t
        if p["status"] != "published" or t["status"] != "published":
            raise PermissionError("You can vote once this post is published.")
        if p.get("email") == email:
            raise PermissionError("You cannot vote for your own post.")
        h = _h(email)
        voters = p.setdefault("voters", [])
        on = h not in voters
        voters.append(h) if on else voters.remove(h)
        _save(d)
        owner = p.get("email")
        if owner:
            notes = ds._notes()
            if on:
                ds._notify(notes, owner, "fvote", _actor(email), t["id"], t["title"], p["id"], p["body"])
            else:   # a vote taken back before it was read: out of the notification
                mine = notes.get(ds._hash(owner, 32), [])
                n = next((n for n in mine if n["kind"] == "fvote" and n["cid"] == p["id"] and not n["read"] and h in n["who"]), None)
                if n:
                    i = n["who"].index(h)
                    del n["who"][i], n["names"][i]
                    if not n["who"]:
                        mine.remove(n)
            ds.write("notifications.json", notes)


def accept(email, admin, body):
    with ds.lock:
        d = _data()
        t = _thread(d, str(body.get("thread") or ""))
        if t.get("email") != email and not admin:
            raise PermissionError("Only the author of the question can accept an answer.")
        r = _reply(t, str(body.get("reply") or ""))
        if r["status"] != "published":
            raise PermissionError("You can accept this answer once it is published.")
        on = not r.get("accepted")
        for x in t["replies"]:
            x["accepted"] = x is r and on
        _save(d)
        if on and r.get("email") and r["email"] != email:
            notes = ds._notes()
            ds._notify(notes, r["email"], "faccept", _actor(email, t.get("anon") and t.get("email") == email), t["id"], t["title"], r["id"], r["body"])
            ds.write("notifications.json", notes)


def follow(email, body, admin=False):
    with ds.lock:
        d = _data()
        t = _thread(d, str(body.get("thread") or ""))
        _check_read(d, t, email, admin)
        h = _h(email)
        f = t.setdefault("followers", [])
        f.remove(h) if h in f else f.append(h)
        _save(d)
        return h in f


def join(email, body):
    """Join a community, or leave it."""
    with ds.lock:
        d = _data()
        s = _space(d, str(body.get("space") or ""))
        if s["status"] != "active":
            raise PermissionError("This community is closed: nothing new can be posted in it.")
        if s["id"] == ANN:
            raise PermissionError("Every member belongs to News & Announcements.")
        ds._author(email)
        h = _h(email)
        m = s.setdefault("members", [])
        m.remove(h) if h in m else m.append(h)
        _save(d)
        return h in m


def propose(email, body):
    """A member proposes a new community: an admin accepts it (status pending → active) or deletes it."""
    with ds.lock:
        d = _data()
        if not d["settings"].get("proposals"):
            raise PermissionError("New communities cannot be proposed at the moment.")
        _can_write(d, email)
        if sum(1 for s in d["spaces"] if s.get("by") == email and s["status"] == "pending") >= 3:
            raise ValueError("You already have 3 proposals waiting for an admin.")
        name, desc = ds.clean_str(body.get("name"), 60), ds.clean_str(body.get("desc"), 240)
        if len(name) < 3 or len(desc) < 10:
            raise ValueError("Give the community a name (3 characters or more) and a short description (10 or more).")
        base = re.sub(r"[^a-z0-9]+", "-", _fold(name)).strip("-")[:32] or "community"
        sid, n = base, 2
        while any(s["id"] == sid for s in d["spaces"]):
            sid, n = f"{base}-{n}", n + 1
        icon = ds.clean_str(body.get("icon"), 8) or "\U0001F4AC"
        s = {"id": sid, "icon": icon, "name": name, "desc": desc, "texts": {}, "color": len(d["spaces"]) % 10, "post": "all",
             "status": "pending", "by": email, "t": _now(), "members": [_h(email)], "rules": ""}
        d["spaces"].append(s)
        _save(d)
        return sid


def report(email, body, admins):
    """A member reports a post or a reply. Reports by hideAfter different members hide it until an admin decides."""
    reason = body.get("reason")
    if reason not in REASONS:
        raise ValueError("Choose why you report this post.")
    with ds.lock:
        d = _data()
        ds._author(email)
        t = _thread(d, str(body.get("thread") or ""))
        _check_read(d, t, email, email in admins)
        rid = str(body.get("reply") or "")
        p = _reply(t, rid) if rid else t
        if t["status"] != "published" or p["status"] != "published":   # members only see (and report) published posts
            raise LookupError("This discussion does not exist (any more).")
        if t["space"] == ANN:   # the team's announcements: nothing to report (no Report button there either)
            raise ValueError("Posts in News & Announcements cannot be reported.")
        if p.get("email") == email:
            raise ValueError("You cannot report your own post.")
        h = _h(email)
        if any(r["by"] == h and r["tid"] == t["id"] and r["rid"] == rid and r["open"] for r in d["reports"]):
            raise ValueError("You already reported this post. An admin will look at it.")
        d["reports"].insert(0, {"id": ds._new_id("p"), "tid": t["id"], "rid": rid, "reason": reason,
                                "note": ds.clean_str(body.get("note"), 500), "by": h, "name": ds._display_name(email),
                                "t": _now(), "open": True, "action": ""})
        del d["reports"][3000:]
        n = len({r["by"] for r in d["reports"] if r["open"] and r["tid"] == t["id"] and r["rid"] == rid})
        limit = int(d["settings"].get("hideAfter") or 0)
        if limit and n >= limit and p["status"] == "published" and p.get("email") not in admins:
            p["status"] = "pending"
            p["why"] = sorted(set(p.get("why", [])) | {"reports"})
        _save(d)


def delete(email, admin, tid, rid=None):
    """The author deletes their own post (with its replies) or reply; admins any."""
    with ds.lock:
        d = _data()
        t = _thread(d, tid)
        p = _reply(t, rid) if rid else t
        if not admin and p.get("email") != email:
            raise PermissionError("You can only delete your own posts.")
        if rid:
            t["replies"].remove(p)
        else:
            d["threads"].remove(t)
        d["reports"] = [r for r in d["reports"] if not (r["tid"] == tid and (not rid or r["rid"] == rid))]
        _save(d)
    gone = {rid} if rid else {tid} | {r["id"] for r in t["replies"]}
    ds._forget_notes(lambda n: n["kind"].startswith("f") and (n["cid"] in gone or (not rid and n["aid"] == tid)))


# ---------------------------------------------------------------- admin
def _tell(email, kind, tid, title, cid, text):
    if not email:
        return
    with ds.lock:
        notes = ds._notes()
        ds._notify(notes, email, kind, (TEAM, "team"), tid, title, cid, text)
        ds.write("notifications.json", notes)


# ---------------------------------------------------------------- the team's posts about new and changed courses and simulators
AUTO_TEXT = {   # stored in English (search, admin site); js/app.js (autoText) writes the same in the visitor's language
    ("course", "new"): ("New course: {0}", "A new course is now available in the Academy."),
    ("course", "update"): ("Course updated: {0}", "This course has new or improved content."),
    ("sim", "new"): ("New simulator: {0}", "A new simulator is ready to try."),
    ("sim", "update"): ("Simulator updated: {0}", "This simulator has been improved."),
}
ITEM_TEXT = {"chapter": "New chapter: {0}", "lesson": "New lesson: {0}", "lang": "Now available in {0}"}   # also in js/app.js
LANG_NAMES = {"en": "English", "es": "Spanish", "fr": "French", "de": "German"}
COURSE_KEYS = ("versions", "image", "category", "level", "premium", "hours", "icon", "skills")   # what learners see of a course
MAX_ITEMS = 40


def _pick(texts, lang):
    return texts.get(lang) or texts.get("en") or next(iter(texts.values()), "")


def course_changes(old, c):
    """What saving course c brings to learners (old: the course before, in the same shape, or None): (event, items).
    event None: nothing to announce (a draft, or saved without a change); "new": it is published for the first time;
    "update": items = new language versions {k:"lang", l}, new chapters {k:"chapter", ci, t {lang: title}} each
    followed by its lessons, and new lessons {k:"lesson", ci, li, t}, in course order. Chapters and lessons have no
    ids (progress matches them by place), so "new" means: a title the course's main language did not have."""
    if not c.get("published"):
        return None, []
    if not old or not old.get("published"):
        return "new", []
    if all(old.get(k) == c.get(k) for k in COURSE_KEYS):
        return None, []
    vs, ovs = c["versions"], old.get("versions") or {}
    items = [{"k": "lang", "l": l} for l in vs if l not in ovs]
    ref = "en" if "en" in vs and "en" in ovs else next((l for l in vs if l in ovs), None)
    if ref:
        oc = ovs[ref].get("chapters") or []
        old_ch = {_fold(ch["title"]) for ch in oc}
        old_ls = {_fold(lesson["title"]) for ch in oc for lesson in ch.get("lessons", [])}

        def titles(ci, li=None):   # the same place in every language version
            out = {}
            for lang, v in vs.items():
                chs = v.get("chapters") or []
                if ci < len(chs) and (li is None or li < len(chs[ci]["lessons"])):
                    out[lang] = chs[ci]["title"] if li is None else chs[ci]["lessons"][li]["title"]
            return out
        for ci, ch in enumerate(vs[ref].get("chapters") or []):
            fresh = _fold(ch["title"]) not in old_ch
            if fresh:
                items.append({"k": "chapter", "ci": ci, "t": titles(ci)})
            items += [{"k": "lesson", "ci": ci, "li": li, "t": titles(ci, li), **({"in": True} if fresh else {})}
                      for li, lesson in enumerate(ch["lessons"]) if fresh or _fold(lesson["title"]) not in old_ls]
    return "update", items[:MAX_ITEMS]


def _item_line(it):
    name = LANG_NAMES.get(it.get("l"), it.get("l", "")) if it["k"] == "lang" else _pick(it.get("t") or {}, "en")
    return ("  " if it["k"] == "lesson" and it.get("in") else "") + "- " + ITEM_TEXT[it["k"]].replace("{0}", name)


def announce(kind, ref, event, names, descs=None, by="", who=None, items=None):
    """The admin chose to announce that a course or a simulator (kind "course"|"sim", id ref) was published (event
    "new") or changed ("update"). names, descs: {lang: text}; items: see course_changes. by: the admin (not notified).
    who(email) -> bool: the members told about an update (None: everyone). Returns the id of the post."""
    names = {k: ds.clean_str(v, 120) for k, v in names.items() if v}
    descs = {k: ds.clean_str(v, 400) for k, v in (descs or {}).items() if v}
    if not names or (kind, event) not in AUTO_TEXT:
        raise ValueError("Nothing to announce.")
    items = [it for it in (items or []) if it.get("k") in ITEM_TEXT][:MAX_ITEMS]
    now = _now()
    with ds.lock:
        d = _data()
        if event == "new" and any((t.get("auto") or {}).get("type") == kind and t["auto"].get("id") == ref for t in d["threads"]):
            event = "update"   # shown again after being hidden: it was announced before
        title, line = AUTO_TEXT[(kind, event)]
        body = "\n".join([line] + ([""] + [_item_line(it) for it in items] if items else []) + (["", _pick(descs, "en")] if descs else []))
        t = {"id": ds._new_id("t"), "space": ANN, "kind": "announcement", "title": title.replace("{0}", _pick(names, "en"))[:MAX_TITLE],
             "body": body[:MAX_BODY], "tags": [], "author": TEAM, "email": None, "team": True, "t": now, "last": now, "edited": 0,
             "status": "published", "why": [], "hits": [], "note": "", "pinned": False, "locked": False, "base": 0,
             "voters": [], "followers": [], "replies": [],
             "auto": {"type": kind, "id": ref, "event": event, "names": names, "descs": descs, "items": items}}
        d["threads"].insert(0, t)
        _save(d)
    # reading every member's learner state can take a moment: the admin does not wait for it
    threading.Thread(target=_tell_all, args=(t["id"], kind, event, names, by, who), daemon=True).start()
    return t["id"]


def told(event, by="", who=None):
    """How many members a notification would reach (shown to the admin before announcing)."""
    users = ds.read("users.json", {})
    return sum(1 for e in users if e != by and (who is None or event == "new" or who(e)))


def _tell_all(tid, kind, event, names, by, who):
    users = ds.read("users.json", {})
    to = [e for e in users if e != by and (who is None or event == "new" or who(e))]
    with ds.lock:
        notes = ds._notes()
        for e in to:   # the title in the member's language when there is one
            ds._notify(notes, e, "fann", (TEAM, "team"), tid, _pick(names, (users.get(e) or {}).get("lang") or "en"), f"{kind}-{event}", "")
        ds.write("notifications.json", notes)


def _admin_post(d, t, p, rep):
    open_reports = [r for r in d["reports"] if r["open"] and r["tid"] == t["id"] and r["rid"] == (p["id"] if p is not t else "")]
    email = p.get("email")
    return {"tid": t["id"], "rid": "" if p is t else p["id"], "title": t["title"], "space": t["space"], "kind": t["kind"],
            "body": p["body"], "status": p["status"], "why": p.get("why", []), "hits": p.get("hits", []), "note": p.get("note", ""),
            "t": p["t"], "edited": p.get("edited", 0), "author": p["author"], "email": email or "",
            "muted": bool(ban_of(d, email)), "trusted": bool(email and email in d.get("trusted", [])),
            "reports": [{"reason": r["reason"], "note": r["note"], "name": r["name"], "t": r["t"]} for r in open_reports],
            "votes": _votes(p), "pinned": bool(t.get("pinned")) if p is t else False, "locked": bool(t.get("locked")) if p is t else False,
            "replies": len(t["replies"]) if p is t else 0, "rep": rep.get(email or "", 0)}


def admin_all(admins):
    d = _data()
    rep = reputation(d)
    users = ds.read("users.json", {})
    queue, reported = [], []
    for t in d["threads"]:
        for p in [t] + t["replies"]:
            if p["status"] == "pending" and (p is t or t["status"] != "removed"):
                queue.append(_admin_post(d, t, p, rep))
            elif p["status"] == "published" and any(r["open"] and r["tid"] == t["id"] and r["rid"] == (p["id"] if p is not t else "") for r in d["reports"]):
                reported.append(_admin_post(d, t, p, rep))
    queue.sort(key=lambda x: x["t"])
    reported.sort(key=lambda x: -len(x["reports"]))
    threads = [{"id": t["id"], "title": t["title"], "space": t["space"], "kind": t["kind"], "status": t["status"], "author": t["author"],
                "email": t.get("email") or "", "t": t["t"], "last": t.get("last", t["t"]), "replies": len(t["replies"]),
                "votes": _votes(t), "pinned": bool(t.get("pinned")), "locked": bool(t.get("locked")), "note": t.get("note", "")}
               for t in d["threads"]]
    # members: everyone who posted, reported, joined, is restricted or trusted
    stat = {}

    def one(e):
        return stat.setdefault(e, {"email": e, "name": (users.get(e) or {}).get("name") or e.split("@")[0], "threads": 0, "replies": 0,
                                   "removed": 0, "reported": 0, "pending": 0, "last": 0})
    for t in d["threads"]:
        for p in [t] + t["replies"]:
            e = p.get("email")
            if not e:
                continue
            m = one(e)
            m["threads" if p is t else "replies"] += p["status"] == "published"
            m["removed"] += p["status"] == "removed"
            m["pending"] += p["status"] == "pending"
            m["last"] = max(m["last"], p["t"])
    for r in d["reports"]:
        t = next((x for x in d["threads"] if x["id"] == r["tid"]), None)
        p = t and (next((x for x in t["replies"] if x["id"] == r["rid"]), None) if r["rid"] else t)
        if p and p.get("email"):
            one(p["email"])["reported"] += 1
    for e in list(d.get("bans", {})) + d.get("trusted", []):
        if e in users:
            one(e)
    members = []
    for e, m in stat.items():
        b = ban_of(d, e)
        members.append({**m, "rep": rep.get(e, 0), "level": level(rep.get(e, 0)), "admin": e in admins, "trusted": e in d.get("trusted", []),
                        "muted": b and {"until": b.get("until", 0), "reason": b.get("reason", ""), "t": b.get("t", 0)}})
    members.sort(key=lambda m: -m["last"])
    spaces = []
    for s in d["spaces"]:
        o = _space_out(d, s, None)
        o.update(by=s.get("by", ""), byName=ds._display_name(s["by"]) if s.get("by") else "", t=s.get("t", 0),
                 pending=sum(1 for t in d["threads"] if t["space"] == s["id"] and t["status"] == "pending"))
        spaces.append(o)
    handled = [{**r, "by": "", "title": next((t["title"] for t in d["threads"] if t["id"] == r["tid"]), "(deleted)")}
               for r in d["reports"] if not r["open"]][:100]
    return {"queue": queue, "reported": reported, "handled": handled, "threads": threads, "spaces": spaces, "members": members,
            "settings": d["settings"], "kinds": KINDS, "reasons": REASONS,
            "counts": {"queue": len(queue), "reported": len(reported), "proposals": sum(1 for s in d["spaces"] if s["status"] == "pending")}}


def counts():
    a = _data()
    q = sum(1 for t in a["threads"] for p in [t] + t["replies"] if p["status"] == "pending" and (p is t or t["status"] != "removed"))
    r = len({(x["tid"], x["rid"]) for x in a["reports"] if x["open"]})
    return {"queue": q, "reports": r, "proposals": sum(1 for s in a["spaces"] if s["status"] == "pending")}


def _close_reports(d, tid, rid, action):
    for r in d["reports"]:
        if r["open"] and r["tid"] == tid and r["rid"] == rid:
            r.update(open=False, action=action, done=_now())


def moderate(body, admins):
    """POST /api/admin/community: {action, thread, reply, note, ...}."""
    a = body.get("action")
    tell = None
    with ds.lock:
        d = _data()
        if a in ("approve", "reject", "remove", "restore", "dismiss", "pin", "lock", "move", "delete"):
            t = _thread(d, str(body.get("thread") or ""))
            rid = str(body.get("reply") or "")
            p = _reply(t, rid) if rid else t
            note = ds.clean_str(body.get("note"), 300)
            was, held = p["status"], p["status"] == "pending" and p.get("why") != ["reports"]
            if a == "approve" or a == "restore":
                p.update(status="published", why=[], hits=[], note="")
                _close_reports(d, t["id"], rid, "kept")
                if rid and t["status"] == "published":
                    t["last"] = max(t.get("last", 0), p["t"])
                if held:   # the author waited for this (not a post hidden by reports, nor one put back)
                    tell = (p.get("email"), "fok", t["id"], t["title"], rid or t["id"], p["body"])
                if rid and was != "published":
                    _save(d)
                    _tell_followers(d, t, p, None)
                if not rid and held:   # a new post that waited for review: now its community hears of it
                    _save(d)
                    _tell_members(d, t)
            elif a in ("reject", "remove"):
                p.update(status="removed", note=note)
                if rid:
                    p["accepted"] = False
                _close_reports(d, t["id"], rid, "removed")
                tell = (p.get("email"), "fno", t["id"], t["title"], rid or t["id"], note)   # the excerpt is the reason
            elif a == "dismiss":   # the reports were not right: the post stays (or comes back)
                _close_reports(d, t["id"], rid, "kept")
                if p["status"] == "pending" and p.get("why") == ["reports"]:
                    p.update(status="published", why=[])
            elif a == "pin":
                t["pinned"] = not t.get("pinned")
            elif a == "lock":
                t["locked"] = not t.get("locked")
            elif a == "move":
                t["space"] = _space(d, str(body.get("space") or ""), include_hidden=True)["id"]
            elif a == "delete":
                return delete(None, True, t["id"], rid or None) or admin_all(admins)
        elif a in ("mute", "unmute"):
            email = str(body.get("email") or "").strip().lower()
            if not ds.EMAIL_RE.match(email):
                raise ValueError("Unknown member.")
            if email in admins:
                raise ValueError("Admins cannot be restricted.")
            if a == "mute":
                days = body.get("days")
                until = 0 if not days else _now() + int(float(days) * 86400)
                d.setdefault("bans", {})[email] = {"until": until, "reason": ds.clean_str(body.get("note"), 300), "t": _now()}
                if body.get("hide"):   # also takes their waiting posts out of the queue
                    for t in d["threads"]:
                        for p in [t] + t["replies"]:
                            if p.get("email") == email and p["status"] == "pending":
                                p.update(status="removed", note="")
            else:
                d.get("bans", {}).pop(email, None)
        elif a == "trust":
            email = str(body.get("email") or "").strip().lower()
            tr = d.setdefault("trusted", [])
            tr.remove(email) if email in tr else tr.append(email)
        elif a == "space":
            _save_space(d, body.get("space") or {}, body.get("originalId"))
        elif a == "spaceOrder":
            order = [ANN] + [str(x) for x in body.get("order") or [] if x != ANN]   # the built-in one stays first
            d["spaces"].sort(key=lambda s: order.index(s["id"]) if s["id"] in order else len(order))
        elif a == "spaceStatus":
            s = _space(d, str(body.get("id") or ""), include_hidden=True)
            if s["id"] == ANN:
                raise ValueError("News & Announcements is built in: it stays open.")
            if body.get("status") not in ("active", "archived"):
                raise ValueError("Unknown status.")
            if s["status"] == "pending" and body["status"] == "active" and s.get("by"):
                tell = (s["by"], "fspace", "", s["name"], s["id"], s["desc"])
            s["status"] = body["status"]
        elif a == "spaceDelete":
            s = _space(d, str(body.get("id") or ""), include_hidden=True)
            if s["id"] == ANN:
                raise ValueError("News & Announcements is built in: it cannot be deleted.")
            if any(t["space"] == s["id"] for t in d["threads"]):
                into = _space(d, str(body.get("into") or ""), include_hidden=True)
                if into["id"] == s["id"]:
                    raise ValueError("Choose another community for its posts.")
                for t in d["threads"]:
                    if t["space"] == s["id"]:
                        t["space"] = into["id"]
            d["spaces"].remove(s)
        elif a == "settings":
            d["settings"] = _clean_settings(body.get("settings") or {})
        else:
            raise ValueError("Nothing to do.")
        _save(d)
    if tell:
        _tell(*tell)
    return admin_all(admins)


def _save_space(d, s, original):
    if not isinstance(s, dict):
        raise ValueError("Send a community.")
    sid = str(s.get("id") or "").strip().lower()
    if not ID_RE.match(sid):
        raise ValueError("The address must be 2 to 40 characters: lowercase letters, digits and dashes.")
    name, desc = ds.clean_str(s.get("name"), 60), ds.clean_str(s.get("desc"), 240)
    if len(name) < 2:
        raise ValueError("Give the community a name.")
    old = next((x for x in d["spaces"] if x["id"] == (original or sid)), None) if original else None
    if (old and old["id"] == ANN) or sid == ANN:
        raise ValueError("News & Announcements is built in: it cannot be changed.")
    if (not old or sid != old["id"]) and any(x["id"] == sid for x in d["spaces"]):
        raise ValueError("Another community already uses this address.")
    texts = {}
    for lang in ("es", "fr", "de"):
        x = (s.get("texts") or {}).get(lang) or {}
        n, de = ds.clean_str(x.get("name"), 60), ds.clean_str(x.get("desc"), 240)
        if n or de:
            texts[lang] = {"name": n, "desc": de}
    new = {"id": sid, "icon": ds.clean_str(s.get("icon"), 8) or "\U0001F4AC", "name": name, "desc": desc, "texts": texts,
           "color": int(s.get("color") or 0) % 10, "post": s.get("post") if s.get("post") in POST_RIGHTS else "all",
           "open": s.get("open") is not False,   # non-members can read its posts
           "rules": _text(s.get("rules"), 2000)}
    if old:
        if old["id"] != sid:
            for t in d["threads"]:
                if t["space"] == old["id"]:
                    t["space"] = sid
        old.update(new)
    else:
        d["spaces"].append({**new, "status": "active", "by": "", "t": _now(), "members": []})


def _clean_settings(s):
    words = s.get("words") if isinstance(s.get("words"), list) else str(s.get("words") or "").split("\n")
    doms = s.get("allowDomains") if isinstance(s.get("allowDomains"), list) else re.split(r"[\s,]+", str(s.get("allowDomains") or ""))
    rules = s.get("rules") if isinstance(s.get("rules"), list) else str(s.get("rules") or "").split("\n")
    try:
        hide = max(0, min(50, int(s.get("hideAfter") or 0)))
    except (TypeError, ValueError):
        hide = 3
    return {"linkReview": bool(s.get("linkReview")),
            "allowDomains": sorted({_host(x) for x in doms if x.strip()})[:200],
            "words": sorted({ds.clean_str(w, 40).lower() for w in words if ds.clean_str(w, 40).strip("*")})[:1000],
            "wordAction": "block" if s.get("wordAction") == "block" else "review",
            "hideAfter": hide, "reviewNew": bool(s.get("reviewNew")), "proposals": bool(s.get("proposals")),
            "rules": [ds.clean_str(r, 300) for r in rules if ds.clean_str(r, 300)][:30]}


# ---------------------------------------------------------------- the member's own data
def export(email):
    d = _data()
    strip = lambda p: {k: v for k, v in p.items() if k not in ("email", "voters", "base", "followers", "replies", "hits")}
    return {"communityPosts": [strip(t) for t in d["threads"] if t.get("email") == email],
            "communityReplies": [{"thread": t["title"], **strip(r)} for t in d["threads"] for r in t["replies"] if r.get("email") == email],
            "communityReports": [{k: v for k, v in r.items() if k != "by"} for r in d["reports"] if r["by"] == _h(email)],
            "communities": [s["name"] for s in d["spaces"] if s["id"] == ANN or _h(email) in s.get("members", [])],
            "communityRestriction": d.get("bans", {}).get(email),
            "communitiesMuted": [s["name"] for s in d["spaces"] if s["id"] in d.get("quiet", {}).get(_h(email), [])]}


def forget(email):
    """The member deleted their account: their posts stay without their name; their votes, follows, memberships,
    reports, restriction and proposals go."""
    h = _h(email)
    with ds.lock:
        d = _data()
        for t in d["threads"]:
            for p in [t] + t["replies"]:
                if p.get("email") == email:
                    p.update(email=None, author="Deleted member")
                if h in p.get("voters", []):
                    p["voters"].remove(h)
            if h in t.get("followers", []):
                t["followers"].remove(h)
        for s in d["spaces"]:
            if h in s.get("members", []):
                s["members"].remove(h)
            if s.get("by") == email:
                s["by"] = ""
        d["spaces"] = [s for s in d["spaces"] if not (s["status"] == "pending" and not s.get("by"))]
        for r in d["reports"]:
            if r["by"] == h:
                r.update(by="", name="Deleted member")
        d.get("bans", {}).pop(email, None)
        d.get("quiet", {}).pop(h, None)
        d["trusted"] = [e for e in d.get("trusted", []) if e != email]
        _save(d)
