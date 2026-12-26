"""Job listings, read by themselves from job services through their APIs. The admin manages it in admin.html#/jobs.

Services: Adzuna (one free App ID + App Key, 19 countries), Jooble (one free key per country, 100 searches a day each) and
Arbeitnow (no key, mostly Germany). Every search term is asked in every chosen country; one update makes at most BUDGET
searches per service and the next one goes on where it stopped (`pos`). What a search finds replaces what the same search
had found before, so closed jobs disappear; a listing no search has found for KEEP days goes too.

Their terms, to keep true when this changes:
  - Adzuna: free only while the listings can be seen without an account (#/jobs is in GUEST_PAGES of js/app.js), each with a
    link "Adzuna" of at least 116 x 23 px, never sold; no numbers of vacancies made from them.
  - Arbeitnow: a link back to the site; commercial use is to be agreed with them.
The keys stay on the server: the admin site gets their last characters only.

data/jobs.json: {"set": {on, adzuna: {on, id, key, countries}, jooble: [{country, key}], arbeitnow, terms, skip, days},
                 "jobs": [{id, src, q (the search that found it), title, company, country (ISO code or ""), city, remote, type, level,
                           spec, text, salary, url, date, seen}], "hidden": [ids], "pos": {service: n},
                 "runs": {service: {t, found, error}}, "last": seconds, "started": seconds}"""
import html
import json
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import datastore as ds

FILE = "jobs.json"
ADZUNA = {"gb": "co.uk", "us": "com", "de": "de", "fr": "fr", "es": "es", "it": "it", "nl": "nl", "be": "be", "at": "at", "ch": "ch", "pl": "pl",
          "ca": "ca", "au": "com.au", "nz": "co.nz", "in": "in", "sg": "sg", "za": "co.za", "br": "com.br", "mx": "com.mx"}
JOOBLE = ("ma ae sa qa eg kw ng za tr in pk id my ph sg th hk tw jp kr kz us ca mx br ar cl gb ie de at ch fr be nl es pt it gr pl cz sk hu ro bg "
          "hr rs ua dk se no fi il au nz").split()
SERVICES = ("adzuna", "jooble", "arbeitnow")
EVERY = 11 * 3600      # between two updates by themselves
BUDGET = {"adzuna": 20, "jooble": 20, "arbeitnow": 5}   # searches in one update (Adzuna: 25 a minute; Jooble: 100 a day)
SECONDS, TIMEOUT = 38, 10   # an update must end before Vercel stops it (60 s)
KEEP = 12 * 86400
MAX_JOBS, MAX_TERMS, MAX_BYTES = 900, 12, 6 * 1024 * 1024
AGENT = "AutolaxyJobs/1.0"
TERMS = ["automotive engineer", "AUTOSAR", "ADAS", "ISO 26262", "automotive embedded software", "battery management system",
         "de: Entwicklungsingenieur Fahrzeug", "fr: ingénieur automobile", "es: ingeniero automoción", "ma: ingénieur automobile"]
SKIP = ["sales", "account executive", "account manager", "recruiter", "talent acquisition", "truck driver", "delivery driver", "car wash", "detailer",
        "receptionist", "cleaner", "insurance", "cashier", "verkäufer", "verkaufsberater", "vendeur", "vendedor", "conseiller commercial"]


def _now():
    return time.time()


# ---------------------------------------------------------------- settings
def _data():
    d = ds.read(FILE, None)
    d = d if isinstance(d, dict) else {}
    s = d.setdefault("set", {})
    for k, v in (("on", True), ("adzuna", {"on": True, "id": "", "key": "", "countries": ["de", "fr", "gb", "es", "us"]}), ("jooble", []),
                 ("arbeitnow", False), ("terms", list(TERMS)), ("skip", list(SKIP)), ("days", 45)):
        s.setdefault(k, v)
    for k, v in (("jobs", []), ("hidden", []), ("pos", {}), ("runs", {}), ("last", 0), ("started", 0)):
        d.setdefault(k, v)
    return d


def _line(v, n):
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def _lines(v, n, size):
    out = []
    for x in v if isinstance(v, list) else []:
        x = _line(x, size)
        if x and x.lower() not in (y.lower() for y in out):
            out.append(x)
    return out[:n]


def _key(new, old, what):
    """A key typed by the admin; an empty field keeps the saved one."""
    new = str(new or "").strip()
    if not new:
        return old
    if not re.fullmatch(r"[A-Za-z0-9-]{4,80}", new):
        raise ValueError(f"{what}: this does not look like a key. Copy it again, without spaces.")
    return new


def save(b):
    """The settings of admin.html#/jobs. What belongs to a service or a search that was removed goes at once."""
    with ds.lock:
        d = _data()
        old = d["set"]
        a = b.get("adzuna") if isinstance(b.get("adzuna"), dict) else {}
        adz = {"on": a.get("on") is True, "id": _key(a.get("id"), old["adzuna"]["id"], "Adzuna App ID"), "key": _key(a.get("key"), old["adzuna"]["key"], "Adzuna App Key"),
               "countries": [c for c in ADZUNA if c in (a.get("countries") or [])]}
        if a.get("forget") is True:
            adz.update(id="", key="")
        had, joo = {j["country"]: j["key"] for j in old["jooble"]}, []
        for j in (b.get("jooble") if isinstance(b.get("jooble"), list) else [])[:20]:
            c = str((j or {}).get("country") or "").lower()
            if c not in JOOBLE or c in (x["country"] for x in joo):
                raise ValueError("Jooble: choose each country once.")
            key = _key(j.get("key"), had.get(c, ""), "Jooble")
            if not key:
                raise ValueError("Jooble: a key is missing. Paste it, or remove the country.")
            joo.append({"country": c, "key": key})
        terms = _lines(b.get("terms"), MAX_TERMS, 80)
        if not terms:
            raise ValueError("Write at least one search.")
        days = b.get("days")
        d["set"] = {"on": b.get("on") is True, "adzuna": adz, "jooble": joo, "arbeitnow": b.get("arbeitnow") is True, "terms": terms,
                    "skip": _lines(b.get("skip"), 80, 60), "days": max(3, min(90, days if isinstance(days, int) else 45))}
        if d["set"] != old:   # a corrected key or a new search is tried at once
            d["last"] = d["started"] = 0
        d["jobs"] = _fit(d["jobs"], d["set"])
        d["runs"] = {k: v for k, v in d["runs"].items() if _pairs(d["set"], k)}
        ds.write(FILE, d)


def _pairs(s, service):
    """Every search of a service, (country, words); the first term in all countries first. "fr: words" = only in France."""
    if service == "arbeitnow":
        return [("", str(n)) for n in range(1, 6)] if s["arbeitnow"] else []   # its pages: it has no search
    if service == "adzuna":
        places = s["adzuna"]["countries"] if s["adzuna"]["on"] and s["adzuna"]["id"] and s["adzuna"]["key"] else []
    else:
        places = [j["country"] for j in s["jooble"]]
    out = []
    for t in s["terms"]:
        m = re.match(r"([a-z]{2})\s*:\s*(.+)", t, re.I)
        only, words = (m[1].lower(), m[2]) if m else ("", t)
        only = "gb" if only == "uk" else only
        out += [(c, words) for c in places if not only or c == only]
    return out


def _fold(s):
    return "".join(c for c in unicodedata.normalize("NFKD", str(s).lower()) if not unicodedata.combining(c))


def _fit(jobs, s):
    """The jobs that still follow the settings: their search exists, no hidden word in the title, not too old."""
    searches = {k: {f"{c}|{w}" for c, w in _pairs(s, k)} for k in SERVICES}
    skip = re.compile("|".join(rf"\b{re.escape(_fold(w))}\b" for w in s["skip"])) if s["skip"] else None
    now = _now()
    return [j for j in jobs if j["q"] in searches[j["src"]] and (j["src"] == "arbeitnow" or _fits(j)) and not (skip and skip.search(_fold(j["title"])))
            and j["date"] > now - s["days"] * 86400 and j["seen"] > now - KEEP]


# The services search loosely ("ADAS" also finds nurses): a listing is kept when its title is an engineering job and the listing,
# its title or its employer speaks of cars. The texts are compared in lower case without accents (_fold).
TECH = re.compile(r"engineer|ingenieur|ingenier|entwickl|developer|developpeur|desarrollador|programm(?:er|ierer)|architect|architekt|architecte|arquitect|konstrukteur|software|logiciel|"
                  r"firmware|hardware|embedded|embarque|embebid|autosar|\badas\b|\baspice\b|26262|functional safety|funktionale|validation|validierung|validacion|homologa|calibrat|kalibr|"
                  r"applikateur|integrateur|integrator|perception|robotics|scientist|simulation|\bhil\b|\btest(?:s|er|ing|ingenieur)?\b|versuch|essais|ensayos|powertrain|battery|batterie|"
                  r"mechatroni|mecatroni|\bcad\b|project manager|projektleit|chef de projet|jefe de proyecto|system")
NOT_TECH = re.compile(r"\b(mechanic|mechaniker\w*|mecanicien\w*|mecanico\w*|technicien vitrage|panel beater|body ?shop|tyre|fitter|flying doc\w*|(?:test|truck|delivery|van|bus|shuttle|vehicle|safety) driver|fahrer|testfahrer|chauffeur|"
                      r"business development|bid writer|tender manager\w*|vertrieb\w*|commercial[e]?|buyer|einkauf\w*|acheteur|accountant|comptable|buchhalt\w*|nurse|teacher|field service|service technician|"
                      r"structural engineer|civil engineer|real estate|immunoassay)\b")
CARS = re.compile(r"automotive|automobil|automoci|autosar|\badas\b|\bvehicles?\b|vehicul|fahrzeug|26262|powertrain|antriebsstrang|elektromobil|electromobil|e-mobil|\bevs?\b|self-driving|"
                  r"autonomous driving|autonomes fahren|conduite autonome|\bbms\b|battery management|\bcanoe\b|\bcan[- ]bus\b|\becus?\b|steuergerat|calculateur|\baspice\b|\boem\b")
OWN_CAR = re.compile(r"location automobile|car rental|(company|service|own|personal|your|reliable|motor) (vehicle|car)s?|vehicle (allowance|provided)|vehicule (de service|de fonction|personnel)|vehiculo propio|firmenfahrzeug|dienstfahrzeug")
FIRMS = re.compile(r"\b(bmw|audi|porsche|volkswagen|cariad|mercedes|daimler|renault|ampere|stellantis|peugeot|citroen|opel|fiat|ferrari|seat|cupra|skoda|volvo|scania|iveco|ford|gm|general motors|tesla|"
                   r"rivian|lucid|toyota|honda|nissan|hyundai|kia|mazda|jaguar|jlr|bentley|mclaren|aston martin|lotus|polestar|byd|nio|bosch|continental|aumovio|zf|valeo|forvia|faurecia|hella|"
                   r"magna|denso|aptiv|autoliv|schaeffler|vitesco|mahle|brose|dana|borgwarner|visteon|lear|marelli|gestamp|ficosa|antolin|idiada|avl|fev|horiba mira|bertrandt|edag|iav|etas|"
                   r"elektrobit|vector informatik|dspace|mobileye|wayve|waymo|waabi|zoox|aurora|nuro|motional|cummins|paccar|knorr|webasto|seg automotive|jtekt)\b")
EMBEDDED = re.compile(r"embedded|embarque|embebid|firmware|autosar|\badas\b|\becu\b|26262")


def _fits(j):
    title, body = _fold(j["title"]), _fold(j["title"] + " " + j["text"])
    if not TECH.search(title) or NOT_TECH.search(title):
        return False
    return bool(EMBEDDED.search(title) or CARS.search(OWN_CAR.sub(" ", body)) or FIRMS.search(_fold(j["company"])))


# ---------------------------------------------------------------- what the services send
class Refused(ValueError):
    """The service does not accept the key (or no more searches today): no use asking again now."""


def _call(url, body=None):
    req = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), headers={
        "User-Agent": AGENT, "Accept": "application/json", **({"Content-Type": "application/json"} if body is not None else {})})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            raw = r.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("The answer is too large.")
        return json.loads(raw)
    except urllib.error.HTTPError as e:   # never the address in an error: it holds the key
        if e.code in (401, 403):
            raise Refused("The key was not accepted. Check it and save it again.")
        if e.code == 429:
            raise Refused("No more searches allowed for now. The next update tries again.")
        raise ValueError(f"The service answered {e.code}.")
    except (urllib.error.URLError, OSError):
        raise ValueError("The service could not be reached.")
    except (ValueError, RecursionError) as e:
        raise ValueError(str(e) if "too large" in str(e) else "The answer could not be read.")


def _text(v, n):
    t = html.unescape(re.sub(r"<[^>]*>", " ", html.unescape(str(v or ""))))
    t = re.sub(r"\s+", " ", t).strip()
    return t if len(t) <= n else t[:n].rsplit(" ", 1)[0] + "…"


def _when(v):
    try:
        if isinstance(v, (int, float)):
            return int(v)
        t = datetime.fromisoformat(re.sub(r"\.\d+", "", str(v)).replace("Z", "+00:00"))
        return int((t if t.tzinfo else t.replace(tzinfo=timezone.utc)).timestamp())
    except (ValueError, OverflowError, OSError):
        return 0


INTERN = re.compile(r"\b(intern|internship|praktik\w*|werkstudent\w*|working student|stage|stagiaire|alternance|alternant\w*|becari[oa]|practicas|tirocinio|stagista|apprenti\w*|trainee)\b")
GRAD = re.compile(r"\b(graduate|absolvent\w*|jeune diplome\w*|recien titulad\w*|new grad)\b")
LOW = re.compile(r"\b(junior|entry[- ]level|berufseinsteiger\w*|debutant\w*)\b")
HIGH = re.compile(r"\b(senior|sr|lead|leader|principal|staff|head|chief|director|leiter\w*|teamleiter\w*|expert\w*)\b")
REMOTE = re.compile(r"\b(remote|home ?office|teletravail|teletrabajo|work from home)\b")
SPECS = [(n, re.compile(r)) for n, r in (
    ("Cybersecurity", r"cyber|iso.?21434|\bpki\b"), ("Functional Safety", r"26262|functional safety|funktionale sicherheit|surete de fonctionnement|seguridad funcional|\basil\b"),
    ("AUTOSAR", r"autosar"), ("ADAS", r"\badas\b|driver assist|fahrerassist|autonomous|autonom|perception|\bradar\b|lidar"),
    ("Electric Vehicles", r"batter|electric vehicle|\bev\b|\bbms\b|high.?voltage|hochvolt|elektromobil|e-mobil|vehicule electrique|vehiculo electrico"),
    ("Diagnostics", r"diagnos|\buds\b|\bobd"), ("Networks", r"\bcan bus\b|\bcanoe\b|automotive ethernet|flexray"),
    ("Testing", r"\btest|validation|validierung|verification|\bhil\b|homologation|essais"), ("Embedded Software", r"embedded|embarque|embebid|firmware|software|softwar|logiciel"),
    ("Project Management", r"project manage|projektleit|projektmanage|chef de projet|program manage|jefe de proyecto"),
    ("System Engineering", r"system(s)? engineer|systemingenieur|systems? architect|ingenieur systeme"),
    ("Mechanical", r"mechanic|mechanik|konstruktion|\bcad\b|chassis|fahrwerk|powertrain|mecani"))]


def _job(src, q, sid, title, company, country, city, text, url, date, salary="", kind="", remote=False):
    title, url = _text(title, 160), str(url or "").strip()
    if not title or not sid or not re.match(r"https?://[^\s\"'<>]+$", url) or len(url) > 1500:
        return None
    t, body = _fold(title), _fold(title + " " + text)
    return {"id": f"{src[:2]}-{country}-{_line(sid, 80)}", "src": src, "q": q, "title": title, "company": _text(company, 100), "country": country, "city": _text(city, 100),
            "remote": bool(remote or REMOTE.search(t + " " + _fold(city))), "type": "Internship" if INTERN.search(t) else "Graduate" if GRAD.search(t) else kind,
            "level": "Entry" if INTERN.search(t) or GRAD.search(t) or LOW.search(t) else "Senior" if HIGH.search(t) else "",
            "spec": next((n for n, r in SPECS if r.search(t)), None) or next((n for n, r in SPECS if r.search(body)), ""),
            "text": text, "salary": _line(salary, 60), "url": url, "date": date or int(_now()), "seen": int(_now())}


MONEY = {"gb": "£", "us": "$", "ca": "CA$", "au": "A$", "nz": "NZ$", "sg": "S$", "in": "₹", "za": "R", "br": "R$", "mx": "MX$", "pl": "PLN ", "ch": "CHF "}


def _adzuna(s, country, words):
    a = s["adzuna"]   # Adzuna reads "ADAS" alone as another word (nurses, clerks…)
    r = _call(f"https://api.adzuna.com/v1/api/jobs/{country}/search/1?" + urllib.parse.urlencode({
        "app_id": a["id"], "app_key": a["key"], "results_per_page": 50, "what": "ADAS engineer" if words.upper() == "ADAS" else words, "max_days_old": s["days"], "sort_by": "relevance", "content-type": "application/json"}))
    out = []
    for x in r.get("results") or []:
        lo, hi = x.get("salary_min"), x.get("salary_max")
        pay = ""
        if isinstance(lo, (int, float)) and lo > 0 and str(x.get("salary_is_predicted")) != "1":   # an estimate would need its own label
            cur = MONEY.get(country, "€")
            pay = f"{cur}{lo:,.0f}" + (f" – {cur}{hi:,.0f}" if isinstance(hi, (int, float)) and hi > lo else "")
        kind = {"full_time": "Full-time", "part_time": "Part-time"}.get(x.get("contract_time"), "") or ("Contract" if x.get("contract_type") == "contract" else "")
        out.append(_job("adzuna", f"{country}|{words}", x.get("id"), x.get("title"), (x.get("company") or {}).get("display_name"), country,
                        (x.get("location") or {}).get("display_name"), _text(x.get("description"), 400), x.get("redirect_url"), _when(x.get("created")), pay, kind))
    return out


def _jooble(s, country, words):
    key = next(j["key"] for j in s["jooble"] if j["country"] == country)
    site = {"us": "", "gb": "uk."}.get(country, country + ".")
    r = _call(f"https://{site}jooble.org/api/{key}", {"keywords": words, "location": "", "page": "1"})
    kinds = {"full-time": "Full-time", "part-time": "Part-time", "temporary": "Contract", "contract": "Contract", "internship": "Internship"}
    return [_job("jooble", f"{country}|{words}", x.get("id"), x.get("title"), x.get("company"), country, x.get("location"), _text(x.get("snippet"), 400),
                 x.get("link"), _when(x.get("updated")), x.get("salary"), kinds.get(str(x.get("type") or "").strip().lower(), "")) for x in r.get("jobs") or []]


# Arbeitnow has every kind of job: only those of the car industry are kept
CAR = re.compile(r"automotive|autosar|\badas\b|fahrzeug|automobil|vehicle|26262|elektromobil|powertrain|\bcan[- ]bus\b|canoe\b")
CAR_TEXT = re.compile(r"automotive|autosar|\badas\b|automobilindustrie|automobilbranche|fahrzeugentwicklung|26262|can[- ]bus\b|canoe\b")
ENGINEER = re.compile(r"engineer|ingenieur|entwickler|developer|architect|architekt|techniker|konstrukteur|software|hardware|embedded|test")
PLACES = (("gb", "united kingdom|england|scotland|wales"), ("de", "germany|deutschland|bayern|bavaria|hessen|sachsen|nrw|nordrhein|baden|niedersachsen|berlin|munich|munchen|hamburg|koln|"
          "cologne|stuttgart|frankfurt|dusseldorf|leipzig|nurnberg"), ("at", "austria|osterreich|wien|vienna"), ("ch", "switzerland|schweiz|zurich"), ("fr", "france|paris"), ("nl", "netherlands"))


def _arbeitnow(s, _, page):
    r = _call(f"https://www.arbeitnow.com/api/job-board-api?page={page}")
    out = []
    for x in r.get("data") or []:
        full = _text(x.get("description"), 20000)
        t = _fold(x.get("title") or "")
        if CAR.search(t) or (ENGINEER.search(t) and len(CAR_TEXT.findall(_fold(full))) > 1):
            loc = _line(x.get("location"), 100)
            country = next((c for c, r2 in PLACES if re.search(rf"\b({r2})\b", _fold(loc))), "")
            kinds = " ".join(map(str, x.get("job_types") or [])).lower()
            j = _job("arbeitnow", f"|{page}", x.get("slug"), x.get("title"), x.get("company_name"), country, loc, _text(full, 400), x.get("url"), _when(x.get("created_at")),
                     "", "Part-time" if "part" in kinds or "teilzeit" in kinds else "Full-time" if "full" in kinds or "vollzeit" in kinds else "", x.get("remote") is True)
            out.append(j)
    return out


ASK = {"adzuna": _adzuna, "jooble": _jooble, "arbeitnow": _arbeitnow}


def _ask(service, s, pos, until):
    """Searches of one service, from place `pos`: ({search: jobs}, the next place, error)."""
    pairs, found, error, bad = _pairs(s, service), {}, "", set()
    n = 0
    while n < min(BUDGET[service], len(pairs)) and _now() < until:
        country, words = pairs[(pos + n) % len(pairs)]
        n += 1
        if country in bad:
            continue
        try:
            found[f"{country}|{words}"] = [j for j in ASK[service](s, country, words) if j]
        except Refused as e:
            error = (f"{country.upper()}: " if service == "jooble" else "") + str(e)
            bad.add(country)
            if service != "jooble":   # one key for all countries
                break
        except ValueError as e:
            error = str(e)
        except Exception as e:   # an answer in another form must never stop the server
            error = f"The answer could not be read ({type(e).__name__})."
    return found, (pos + n) % len(pairs), error


# ---------------------------------------------------------------- updates
def _due(d, every=EVERY):
    return bool(d["set"]["on"] and any(_pairs(d["set"], k) for k in SERVICES) and _now() - max(d["last"], d["started"]) >= every)


def run(every=EVERY):
    """Updates the listings when it is time. False: not yet, or another server is doing it."""
    if not _due(_data(), every):
        return False
    with ds.lock:   # one server takes it; the services are asked outside the lock
        d = _data()
        if not _due(d, every):
            return False
        d["started"] = int(_now())
        ds.write(FILE, d)
    s, until = d["set"], _now() + SECONDS
    todo = [k for k in SERVICES if _pairs(s, k)]
    with ThreadPoolExecutor(len(todo)) as pool:
        got = dict(zip(todo, pool.map(lambda k: _ask(k, s, d["pos"].get(k, 0), until), todo)))
    with ds.lock:
        d = _data()
        now = int(_now())
        for k, (found, pos, error) in got.items():
            new = {j["id"]: j for js in found.values() for j in js}
            d["jobs"] = [j for j in d["jobs"] if not (j["src"] == k and (j["q"] in found or j["id"] in new))] + list(new.values())
            d["pos"][k] = pos
            d["runs"][k] = {"t": now, "found": len(new), "error": error}
        seen, out = set(), []
        for j in sorted(_fit(d["jobs"], d["set"]), key=lambda j: -j["date"]):   # the same job from two searches or two services: once
            k = re.sub(r"\b(ltd|limited|gmbh|inc|llc|plc|ag|sa|sas|group|espana)\b|\W", "", _fold(f"{j['title']} {j['company'] or j['id']}")) + j["country"]   # several towns: once
            if k not in seen:
                seen.add(k)
                out.append(j)
        d["jobs"] = out[:MAX_JOBS]
        ids = {j["id"] for j in out}
        d["hidden"] = [i for i in d["hidden"] if i in ids]
        d["last"] = now
        ds.write(FILE, d)
    return True


def hide(jid, on):
    with ds.lock:
        d = _data()
        if not any(j["id"] == jid for j in d["jobs"]):
            raise LookupError("This listing is no longer there.")
        d["hidden"] = [i for i in d["hidden"] if i != jid] + ([jid] if on else [])
        ds.write(FILE, d)


# ---------------------------------------------------------------- what the pages get
def _out(j):
    o = {k: v for k, v in j.items() if k not in ("q", "seen")}
    o["site"] = {"adzuna": f"https://www.adzuna.{ADZUNA.get(j['country'], 'co.uk')}", "arbeitnow": "https://www.arbeitnow.com",
                 "jooble": "https://" + {"us": "", "gb": "uk."}.get(j["country"], j["country"] + ".") + "jooble.org"}[j["src"]]
    return o


def _live(d):
    hidden = set(d["hidden"])
    return [j for j in _fit(d["jobs"], d["set"]) if j["id"] not in hidden] if d["set"]["on"] else []


def public():
    """The Jobs page. stale: it is time for an update; the page then asks for one (online no thread runs)."""
    d = _data()
    return {"jobs": [_out(j) for j in _live(d)], "stale": _due(d)}


def any_live():
    return bool(_live(_data()))


def admin():
    d = _data()
    s, hidden = d["set"], set(d["hidden"])
    tail = lambda k: k[-4:] if len(k) > 12 else k[-2:]
    return {"set": {**s, "adzuna": {"on": s["adzuna"]["on"], "id": tail(s["adzuna"]["id"]), "key": tail(s["adzuna"]["key"]), "countries": s["adzuna"]["countries"]},
                    "jooble": [{"country": j["country"], "key": tail(j["key"])} for j in s["jooble"]]},
            "countries": {"adzuna": list(ADZUNA), "jooble": JOOBLE}, "runs": d["runs"], "last": d["last"], "maxTerms": MAX_TERMS,
            "rounds": max([-(-len(_pairs(s, k)) // BUDGET[k]) for k in SERVICES] + [1]), "ready": any(_pairs(s, k) for k in SERVICES),
            "jobs": [{**_out(j), "hidden": j["id"] in hidden} for j in d["jobs"]]}
