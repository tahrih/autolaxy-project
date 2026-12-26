"""Simulators (the Simulators page of the platform), edited in the admin site (admin.html#/sims).

Every simulator is made of HTML files, one per language (en, es, fr, de), that the admin uploads and can download.
A simulator: {id, icon, title, desc, intro, texts: {es|fr|de: {title, desc, intro}}, free, gems (price in Diamonds of a Premium one, 0 = the standard price), published, height, image,
files: {lang: {v, size} | {seed}}, updated}
- title (name), desc (the cards) and intro (above the simulator) are the English texts; texts holds the other languages
  (an empty field shows the English text).
- files: the HTML file of each language. {v: time it was saved in ms, size} = data/sims/<id>.<lang>.html;
  {seed: "can"} = the original file server/sims_seed/can.<lang>.html (made by scripts/build-sim-files.mjs), used until the
  admin uploads one. Visitors get the file of their language, else the English one, else the first there is.
- height: 0 = the frame fits the content (js/sim-frame.js reports it), otherwise a fixed height in pixels.
- image: an uploaded picture (/uploads/…) shown on the simulator's card, or "".

The files are sent at /sims/<id>.html?lang= (server.py send_sim) with js/sim-frame.js added to their <head> and the header
"Content-Security-Policy: sandbox": they run in an origin of their own, without the visitor's cookies, storage or the
platform's API, also when opened directly. The platform shows them in an <iframe sandbox> (js/app.js simPage).

data/sims.json: {version: 2, sims: [in the order of the Simulators page], seeded: [ids of the original simulators that
were added once]}. Until the first change the originals of server/sims_seed.json are used; an original added to the seed
later is added to the list once. The first version (built-in engines, one file per simulator) is converted on reading."""
import json
import os
import re
import time

import datastore as ds

SEED = os.path.join(ds.ROOT, "server", "sims_seed.json")
SEED_DIR = os.path.join(ds.ROOT, "server", "sims_seed")
FRAME_JS = os.path.join(ds.ROOT, "js", "sim-frame.js")   # put into every file that is shown (with_frame)
ID_RE = re.compile(r"[a-z0-9-]{2,40}")
LANGS = ("en", "es", "fr", "de")
OTHER = LANGS[1:]                    # English is the main text (title, desc, intro)
MAX_HTML = 10 * 1024 * 1024         # per file; also in js/admin-sims.js
MAX_SIMS = 60
MAX_TITLE, MAX_DESC, MAX_INTRO = 80, 240, 600   # also in js/admin-sims.js
MIN_H, MAX_H = 200, 3000
HTML_HINT = re.compile(r"<\s*(!doctype|html|head|body|div|main|section|canvas|svg|script|style|p|h1|h2|table|form|button)\b", re.I)


# ---------------------------------------------------------------- the originals and the stored list
def _seed():
    with open(SEED, encoding="utf-8") as f:
        meta = json.load(f)
    out = []
    for m in meta:
        files = {l: {"seed": m["id"]} for l in LANGS if os.path.exists(os.path.join(SEED_DIR, f"{m['id']}.{l}.html"))}
        out.append({"id": m["id"], "icon": m["icon"], "title": m["title"], "desc": m["desc"], "intro": m["intro"],
                    "texts": m.get("texts", {}), "free": bool(m.get("free")), "published": True, "height": 0, "image": "",
                    "files": files, "updated": 0})
    return out


def _name(sid, lang):
    """The data file of an uploaded simulator."""
    return f"sims/{sid}.{lang}.html"


def _seed_path(f, lang):
    return os.path.join(SEED_DIR, f"{f['seed']}.{lang}.html")


def _file(s, lang):
    """Is there a file of this language for a simulator?"""
    f = (s.get("files") or {}).get(lang)
    if not f:
        return False
    return os.path.exists(_seed_path(f, lang)) if f.get("seed") else ds.exists(_name(s["id"], lang))


def _version(s, lang):
    f = s["files"][lang]
    if f.get("seed"):
        return int(os.path.getmtime(_seed_path(f, lang)) * 1000) if _file(s, lang) else 0
    return f.get("v", 0)


def _size(s, lang):
    f = s["files"][lang]
    if f.get("seed"):
        return os.path.getsize(_seed_path(f, lang)) if _file(s, lang) else 0
    return f.get("size", 0)


def _move(a, b):
    ds.write_text(b, ds.read_text(a))
    ds.write_text(a, None)


def _migrate(d):
    """First version → files per language. Built-in simulators become their original files (with their translations
    when their English texts were not changed); an uploaded file becomes the English file."""
    seed = {s["id"]: s for s in _seed()}
    sims = []
    for s in d.get("sims", []):
        old = s.get("file") and ds.exists(f"sims/{s['id']}.html")
        n = {k: s.get(k) for k in ("id", "icon", "title", "desc", "intro", "free", "published", "height", "image", "updated")}
        n["texts"], n["files"] = s.get("texts") or {}, {}
        o = seed.get(s.get("engine") or "")
        if o:
            n["files"] = {l: dict(f) for l, f in o["files"].items()}
            for l in OTHER:   # unchanged texts: the translations of the original
                if l not in n["texts"] and all(s.get(k) == o[k] for k in ("title", "desc", "intro")) and l in o["texts"]:
                    n["texts"][l] = o["texts"][l]
        if old and (s.get("content") == "html" or not o):
            _move(f"sims/{s['id']}.html", _name(s["id"], "en"))
            n["files"]["en"] = {"v": s.get("file"), "size": s.get("size", 0)}
        sims.append(n)
    return {"version": 2, "sims": sims, "seeded": sorted({s["id"] for s in sims if s["id"] in seed} | set(d.get("removed", [])))}


def _data():
    with ds.lock:
        d = ds.read("sims.json", None)
        if not isinstance(d, dict) or not isinstance(d.get("sims"), list):
            d = {"version": 2, "sims": [], "seeded": []}
        elif d.get("version") != 2:
            d = _migrate(d)
            ds.write("sims.json", d)
        new = [s for s in _seed() if s["id"] not in d["seeded"] and not any(x["id"] == s["id"] for x in d["sims"])]
        d["sims"] += new
        d["seeded"] = sorted(set(d["seeded"]) | {s["id"] for s in new})
        return d


def all_sims():
    return _data()["sims"]


def get(sid):
    return next((s for s in all_sims() if s["id"] == sid), None)


def _langs(s):
    return [l for l in LANGS if _file(s, l)]


def _public(s):
    langs = _langs(s)
    out = {k: s.get(k) for k in ("id", "icon", "title", "desc", "intro", "texts", "free", "gems", "published", "height", "image")}
    out["langs"] = langs
    out["src"] = f"/sims/{s['id']}.html?v={max([_version(s, l) for l in langs] or [0])}"
    return out


def public_list(admin=False):
    """The simulators of the platform, in order: the published ones with a file, and for admins every one."""
    return [_public(s) for s in all_sims() if admin or (s.get("published") and _langs(s))]


def admin_all():
    d = _data()
    used = {s["id"] for s in d["sims"]} | {f["seed"] for s in d["sims"] for f in s.get("files", {}).values() if f.get("seed")}
    return {"sims": [{**_public(s), "updated": s.get("updated", 0),
                      "files": {l: {"v": _version(s, l), "size": _size(s, l), "original": bool(s["files"][l].get("seed"))} for l in _langs(s)}}
                     for s in d["sims"]],
            "originals": [{"id": o["id"], "icon": o["icon"], "title": o["title"]} for o in _seed() if o["id"] not in used],
            "maxHtml": MAX_HTML}


def _write(d):
    ds.write("sims.json", d)
    return admin_all()


def _find(d, sid):
    s = next((x for x in d["sims"] if x["id"] == sid), None)
    if not s:
        raise LookupError("This simulator no longer exists.")
    return s


# ---------------------------------------------------------------- changes
def _texts(raw):
    out = {}
    for l in OTHER:
        t = raw.get(l) if isinstance(raw, dict) else None
        if not isinstance(t, dict):
            continue
        t = {"title": ds.clean_str(t.get("title"), MAX_TITLE), "desc": ds.clean_str(t.get("desc"), MAX_DESC),
             "intro": ds.clean_str(t.get("intro"), MAX_INTRO)}
        if any(t.values()):
            out[l] = t
    return out


def save(b, original_id=None):
    """Creates or changes a simulator (everything but its files: see save_file)."""
    if not isinstance(b, dict):
        raise ValueError("Send a simulator.")
    with ds.lock:
        d = _data()
        sims = d["sims"]
        old = _find(d, original_id) if original_id else None
        sid = ds.clean_str(b.get("id"), 40).lower()
        if not ID_RE.fullmatch(sid):
            raise ValueError("The address must be 2 to 40 characters: lowercase letters, digits and dashes.")
        if any(s["id"] == sid and s is not old for s in sims):
            raise ValueError(f"Another simulator already has the address “{sid}”.")
        if not old and len(sims) >= MAX_SIMS:
            raise ValueError(f"There can be at most {MAX_SIMS} simulators.")
        title = ds.clean_str(b.get("title"), MAX_TITLE)
        if not title:
            raise ValueError("Give the simulator an English name.")
        image = ds.clean_str(b.get("image"), 120)
        if image and not ds.IMAGE_URL_RE.fullmatch(image):
            raise ValueError("The picture must be an uploaded PNG, JPEG, GIF or WebP image.")
        try:
            height = int(b.get("height") or 0)
        except (TypeError, ValueError):
            height = 0
        s = {"id": sid, "icon": ds.clean_str(b.get("icon"), 16) or "🧪", "title": title,
             "desc": ds.clean_str(b.get("desc"), MAX_DESC), "intro": ds.clean_str(b.get("intro"), MAX_INTRO),
             "texts": _texts(b.get("texts")), "free": bool(b.get("free")), "gems": 0 if b.get("free") else ds.gem_price(b), "published": bool(b.get("published")),
             "height": 0 if height <= 0 else max(MIN_H, min(MAX_H, height)), "image": image,
             "files": (old or {}).get("files", {}), "updated": int(time.time())}
        if old and old["id"] != sid:   # new address: its uploaded files move with it
            for l, f in s["files"].items():
                if not f.get("seed") and ds.exists(_name(old["id"], l)):
                    _move(_name(old["id"], l), _name(sid, l))
        if old:
            sims[sims.index(old)] = s
        else:
            sims.append(s)
        return _write(d)


def save_file(sid, lang, text):
    """Uploads the HTML file of one language (text) or removes it (text None)."""
    if lang not in LANGS:
        raise ValueError("Unknown language.")
    with ds.lock:
        d = _data()
        s = _find(d, sid)
        if text is None:
            f = s["files"].pop(lang, None)
            if f and not f.get("seed"):
                ds.write_text(_name(sid, lang), None)
            if not any(_file(s, l) for l in LANGS):
                s["published"] = False   # nothing left to show
        else:
            if not isinstance(text, str):
                raise ValueError("The simulator file must be an HTML text file.")
            data = text.encode("utf-8")
            if len(data) > MAX_HTML:
                raise ValueError(f"The HTML file can be at most {MAX_HTML // (1024 * 1024)} MB.")
            if not HTML_HINT.search(text[:200000]):
                raise ValueError("This file does not look like an HTML page.")
            ds.check_online_size(data)
            ds.write_text(_name(sid, lang), text)
            s["files"][lang] = {"v": int(time.time() * 1000), "size": len(data)}
        s["updated"] = int(time.time())
        return _write(d)


def set_published(sid, published):
    with ds.lock:
        d = _data()
        s = _find(d, sid)
        if published and not _langs(s):
            raise ValueError("Upload an HTML file of the simulator first.")
        s["published"], s["updated"] = bool(published), int(time.time())
        return _write(d)


def arrange(ids):
    """Puts the simulators in the given order (ids missing from the list keep their place at the end)."""
    if not isinstance(ids, list):
        raise ValueError("Send the list of simulators.")
    with ds.lock:
        d = _data()
        rank = {str(i): n for n, i in enumerate(ids)}
        d["sims"].sort(key=lambda s: rank.get(s["id"], len(rank)))
        return _write(d)


def delete(sid):
    with ds.lock:
        d = _data()
        s = _find(d, sid)
        d["sims"].remove(s)
        for l, f in s.get("files", {}).items():
            if not f.get("seed"):
                ds.write_text(_name(sid, l), None)
        return _write(d)


def restore(oid):
    """Adds an original simulator again (server/sims_seed), with its texts and files, at the end of the list."""
    with ds.lock:
        d = _data()
        o = next((s for s in _seed() if s["id"] == oid), None)
        if not o:
            raise LookupError("There is no original simulator with this address.")
        if any(s["id"] == oid for s in d["sims"]):
            raise ValueError(f"Another simulator already has the address “{oid}”.")
        d["sims"].append(o)
        return _write(d)


# ---------------------------------------------------------------- the files
def pick_lang(s, lang):
    """The language whose file a visitor gets: theirs, else English, else the first there is."""
    have = _langs(s)
    return lang if lang in have else "en" if "en" in have else (have[0] if have else None)


def raw_file(sid, lang):
    """The HTML file of one language as it was uploaded (for downloading), or None."""
    s = get(sid)
    if not s or lang not in LANGS or not _file(s, lang):
        return None
    f = s["files"][lang]
    if not f.get("seed"):
        return ds.read_text(_name(sid, lang)).encode("utf-8")
    with open(_seed_path(f, lang), "rb") as h:
        return h.read()


def page(s, lang, theme, file_lang=None):
    """The file for a visitor (file_lang: that language's file, for the admin's preview) with js/sim-frame.js added to
    its <head> (height, language, theme, storage, badges). None if there is none."""
    lang = lang if lang in LANGS else "en"
    data = raw_file(s["id"], file_lang if file_lang in LANGS and _file(s, file_lang) else pick_lang(s, lang) or "en")
    if data is None:
        return None
    theme = "light" if theme == "light" else "dark"
    return with_frame(data.decode("utf-8", errors="replace"), f' data-lang="{lang}" data-theme="{theme}"')


def _free_fonts(text):
    """The <link>s to Google Fonts in the head (before any script) load beside the page instead of before it: until they
    answer, the browser would show nothing at all."""
    end = re.search(r"<script\b|</head>|<body\b", text, re.I)
    cut = end.start() if end else 0

    def free(m):
        t = m.group(0)
        if not re.search(r"\brel\s*=\s*[\"']?stylesheet\b", t, re.I) or re.search(r"\s(media|onload)\s*=", t, re.I):
            return t
        return t[:5] + ' media="print" onload="this.media=\'all\'"' + t[5:]
    return re.sub(r"<link\b[^>]*https://fonts\.googleapis\.com/[^>]*>", free, text[:cut], flags=re.I) + text[cut:]


def with_frame(text, attrs=""):
    """text with js/sim-frame.js at the top of its <head>. Also used for the HTML files of lessons (server.py
    send_upload_html), which take the language and theme from their address (?lang=&theme=).
    Made to show at once: a sandboxed page shares no browser cache, so each request it makes is made again at every visit.
    The script is therefore written into the page, and Google's font styles no longer block it (_free_fonts)."""
    with open(FRAME_JS, encoding="utf-8") as f:
        tag = f"<script{attrs}>{f.read()}</script>"
    text = _free_fonts(text)
    for rx in (r"<head\b[^>]*>", r"<html\b[^>]*>", r"<!doctype[^>]*>"):  # same rule as inject() in js/admin-sims.js
        m = re.search(rx, text, re.I)
        if m:
            return text[:m.end()] + tag + text[m.end():]
    return tag + text
