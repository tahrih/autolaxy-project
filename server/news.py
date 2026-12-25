"""News articles. Three ways in:
- written in the admin site (admin.html#/news), with the same editor as the lessons (images, tables, videos…);
- sent by an automation tool (n8n, Make, Zapier, a script…) to POST /api/v1/news with an API key;
- imported from RSS, Atom or JSON feeds (news APIs, WordPress sites…) that the server reads on its own.

Everything is stored in data/news.json: {articles, keys, feeds}. Until the first change, the sample articles of
server/news_seed.json are used.

An article: {id, title, summary, html, cat, image, lang, status: "draft" | "published", date: "YYYY-MM-DD", author,
source: {name, url}, origin: "admin" | "api" | "feed" | "sample", via (name of the key or feed), extId, feed, mins,
created, updated}. A published article dated in the future is shown from that day on (scheduled).
The HTML always goes through pages.clean (the allow-list of the information pages and lessons); YouTube and Vimeo
players sent as <iframe>, <oembed> or a lone link become the editor's video blocks.
An API key: {id, name, hash (sha256 of the key: the key itself is shown once, when it is made), tail, publish, created, used}.
A feed: {id, name, url, path, every (minutes), cat, lang, publish, full, header: [name, value], active, last, error, found, added}.
"""
import hashlib
import html as H
import ipaddress
import json
import os
import re
import secrets
import socket
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

import datastore as ds
import pages

NAME = "news.json"
SEED = os.path.join(ds.ROOT, "server", "news_seed.json")
LANGS = ds.LANGS
ID_RE = re.compile(r"[a-z0-9][a-z0-9-]{1,79}")
IMG_RE = re.compile(r"/uploads/[\w.-]{1,100}|https://[^\s\"'<>()]{4,1000}")
URL_RE = re.compile(r"https?://[^\s\"'<>]{4,1000}", re.I)
MAX_ARTICLES = 3000      # the oldest imported articles are removed beyond this
MAX_HTML = 500000
MAX_KEYS, MAX_FEEDS = 20, 30
MAX_PER_FETCH = 30       # new articles taken from one feed at a time
FEED_BYTES = 3 * 1024 * 1024
FEED_TIMEOUT = 15
EVERY = (15, 30, 60, 180, 360, 720, 1440)  # minutes between two reads of a feed
ALLOW_LOCAL = False      # tests only: lets the server read feeds from this computer
AGENT = "AutolaxyNewsReader/1.0 (+RSS, Atom, JSON)"


# ---------------------------------------------------------------- storage
def _seed():
    try:
        with open(SEED, encoding="utf-8") as f:
            return json.load(f)["articles"]
    except (OSError, ValueError, KeyError):
        return []


def _data():
    d = ds.read(NAME, None)
    if not isinstance(d, dict):
        d = {"articles": _seed()}
    for k in ("articles", "keys", "feeds"):
        if not isinstance(d.get(k), list):
            d[k] = []
    return d


def _save(d):
    """Saves the news. The comments of articles that are gone (deleted, trimmed) go too (data/comments.json)."""
    before = ds.read(NAME, None)
    ds.write(NAME, d)
    if isinstance(before, dict):
        now = {a.get("id") for a in d["articles"]}
        for aid in {a.get("id") for a in before.get("articles", [])} - now:
            ds.drop_comments(aid)


# The home page shows the newest home_count() articles (1 to ds.MAX_HOME, chosen by the admin; "homeCount" in news.json).
HOME_DEFAULT = 3


def home_count():
    d = ds.read(NAME, None)
    return (ds._count(d.get("homeCount")) if isinstance(d, dict) else None) or HOME_DEFAULT


def save_home_count(raw):
    n = ds._count(raw)
    if not n:
        raise ValueError(f"Choose a number from 1 to {ds.MAX_HOME}.")
    with ds.lock:
        d = _data()
        d["homeCount"] = n
        _save(d)
    return n


def today():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _line(v, n):
    """One line of plain text, at most n characters."""
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip()[:n]


def _plain(html_text):
    """The text of some HTML (tags and figures removed, entities decoded)."""
    t = re.sub(r"<(script|style)\b.*?</\1\s*>", " ", str(html_text or ""), flags=re.I | re.S)
    t = re.sub(r"<figure\b.*?</figure\s*>", " ", t, flags=re.I | re.S)   # videos, PDFs, charts: their titles are not text
    t = re.sub(r"<br\s*/?>|</(p|div|li|h\d|tr|blockquote)>", " ", t, flags=re.I)
    return re.sub(r"\s+", " ", H.unescape(re.sub(r"<[^>]*>", " ", t))).strip()


def _cut(text, n):
    if len(text) <= n:
        return text
    t = text[:n - 1]
    return (t[:t.rfind(" ")] if " " in t[n // 2:] else t).rstrip(" ,;:.-") + "…"


def _slug(title, taken):
    s = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:60].strip("-")
    if len(s) < 2:
        s = "article"
    out, n = s, 2
    while out in taken:
        out, n = f"{s}-{n}", n + 1
    return out


def _date(v):
    """YYYY-MM-DD from an ISO date or date-time, an e-mail style date (RSS), or a Unix time; "" when unreadable."""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        try:
            return datetime.fromtimestamp(v / 1000 if v > 1e11 else v, timezone.utc).strftime("%Y-%m-%d")
        except (OverflowError, OSError, ValueError):
            return ""
    s = str(v or "").strip()
    if not s:
        return ""
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        try:
            return datetime.strptime(s, "%Y-%m-%d").strftime("%Y-%m-%d")
        except ValueError:
            return ""
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00").replace(" ", "T", 1) if re.match(r"\d{4}-\d{2}-\d{2}[ T]", s) else s)
    except ValueError:
        try:
            d = parsedate_to_datetime(s)
        except (TypeError, ValueError, IndexError):
            return ""
    if d.tzinfo:
        d = d.astimezone(timezone.utc)
    return d.strftime("%Y-%m-%d")


def _image(v):
    v = str(v or "").strip()
    return v if IMG_RE.fullmatch(v) else ""


def _url(v):
    v = str(v or "").strip()
    return v if URL_RE.fullmatch(v) else ""


# ---------------------------------------------------------------- videos and HTML
def _seconds(t):
    m = re.fullmatch(r"(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?", t or "")
    return (int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0)) if m else 0


def video_of(url):
    """{src, id, start…} of a YouTube or Vimeo address, else None (same rules as parseVideo in js/richtext.js)."""
    url = H.unescape(str(url or "")).strip()
    if url.startswith("//"):
        url = "https:" + url
    if not re.match(r"https?://", url, re.I):
        url = "https://" + url
    try:
        u = urllib.parse.urlsplit(url)
        host = re.sub(r"^(www|m|music)\.", "", (u.hostname or "").lower())
    except ValueError:
        return None
    path = [p for p in u.path.split("/") if p]
    q = urllib.parse.parse_qs(u.query)
    t = (q.get("t") or q.get("start") or [""])[0] or (re.search(r"t=([\dhms]+)", u.fragment) or [None, ""])[1]
    start = _seconds(t)
    if host == "youtu.be":
        v = {"src": "youtube", "id": path[0] if path else ""}
    elif host in ("youtube.com", "youtube-nocookie.com"):
        v = {"src": "youtube", "id": (q.get("v") or [""])[0] or (path[1] if len(path) > 1 and path[0] in ("embed", "shorts", "live", "v") else "")}
    elif host in ("vimeo.com", "player.vimeo.com"):
        i = next((i for i, x in enumerate(path) if re.fullmatch(r"\d{6,12}", x)), None)
        if i is None:
            return None
        v = {"src": "vimeo", "id": path[i]}
        h = (q.get("h") or [""])[0] or (path[i + 1] if len(path) > i + 1 else "")
        if re.fullmatch(r"[0-9a-fA-F]{6,20}", h):
            v["hash"] = h
    else:
        return None
    if not re.fullmatch(r"[\w-]{11}" if v["src"] == "youtube" else r"\d{6,12}", v["id"], re.A):
        return None
    if 0 < start < 86400:
        v["start"] = start
    return v


def _figure(v, title=""):
    v = {**v, "title": _line(title, 120)}
    return f'<figure class="ax-video" data-video="{H.escape(json.dumps(v, ensure_ascii=False))}">{H.escape(v["title"])}</figure>'


def _embeds(text):
    """Video players written in other ways (an <iframe>, an <oembed>, a WordPress embed block or a link alone in its
    paragraph) become the editor's video blocks; other iframes are removed by pages.clean."""
    def frame(m):
        src = re.search(r"""\s(?:src|url|data-src)\s*=\s*["']([^"']+)["']""", m.group(0), re.I)
        title = re.search(r"""\stitle\s*=\s*["']([^"']*)["']""", m.group(0), re.I)
        v = src and video_of(src.group(1))
        return _figure(v, title.group(1) if title else "") if v else ""
    text = re.sub(r"<iframe\b[^>]*>(?:.*?</iframe\s*>)?", frame, text, flags=re.I | re.S)
    text = re.sub(r"<oembed\b[^>]*>(?:.*?</oembed\s*>)?", frame, text, flags=re.I | re.S)

    def block(m):
        link = re.search(r"https?://[^\s<>\"']+", m.group(0))
        v = link and video_of(link.group(0))
        return _figure(v) if v else m.group(0)
    text = re.sub(r"<figure\b[^>]*wp-block-embed[^>]*>.*?</figure\s*>", block, text, flags=re.I | re.S)
    return re.sub(r"<p\b[^>]*>\s*(?:<a\b[^>]*>)?\s*https?://[^\s<>\"']+\s*(?:</a>)?\s*</p>", block, text, flags=re.I)


def _inline(s):
    """Markdown inside a line: images, links, bold, italics, code. The text is escaped first."""
    s = H.escape(s)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    s = re.sub(r"!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)", r'<img src="\2" alt="\1">', s)
    s = re.sub(r"\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)", r'<a href="\2">\1</a>', s)
    s = re.sub(r"\*\*(.+?)\*\*|__(.+?)__", lambda m: f"<strong>{m.group(1) or m.group(2)}</strong>", s)
    s = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\*)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)", lambda m: f"<em>{m.group(1) or m.group(2)}</em>", s)
    s = re.sub(r"~~(.+?)~~", r"<s>\1</s>", s)
    return s


def markdown(src):
    """A Markdown subset (what AI tools and n8n usually write): headings, paragraphs, lists, quotes, tables, images,
    links, rules and video links alone on a line."""
    out, para, lines, i = [], [], str(src or "").replace("\r\n", "\n").split("\n"), 0

    def flush():
        if para:
            out.append("<p>" + "<br>".join(_inline(x) for x in para) + "</p>")
            para.clear()
    cell = lambda r: [c.strip() for c in r.strip().strip("|").split("|")]
    while i < len(lines):
        ln = lines[i].rstrip()
        st = ln.strip()
        if not st:
            flush()
        elif re.fullmatch(r"(-{3,}|\*{3,}|_{3,})", st):
            flush()
            out.append("<hr>")
        elif re.match(r"#{1,6}\s", st):
            flush()
            n = len(st) - len(st.lstrip("#"))
            tag = "h2" if n <= 2 else "h3" if n == 3 else "h4"
            out.append(f"<{tag}>{_inline(st[n:].strip().rstrip('#').strip())}</{tag}>")
        elif URL_RE.fullmatch(st) and video_of(st):
            flush()
            out.append(_figure(video_of(st)))
        elif re.match(r"([-*+]|\d{1,4}[.)])\s", st):
            flush()
            ordered = bool(re.match(r"\d", st))
            items = []
            while i < len(lines) and re.match(r"\s*([-*+]|\d{1,4}[.)])\s", lines[i]) and bool(re.match(r"\s*\d", lines[i])) == ordered:
                items.append("<li>" + _inline(re.sub(r"^\s*([-*+]|\d{1,4}[.)])\s+", "", lines[i])) + "</li>")
                i += 1
            out.append(("<ol>" if ordered else "<ul>") + "".join(items) + ("</ol>" if ordered else "</ul>"))
            continue
        elif st.startswith(">"):
            flush()
            q = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                q.append(_inline(lines[i].strip()[1:].strip()))
                i += 1
            out.append("<blockquote><p>" + "<br>".join(q) + "</p></blockquote>")
            continue
        elif st.startswith("|") and i + 1 < len(lines) and re.fullmatch(r"\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?", lines[i + 1].strip()):
            flush()
            rows = ["<tr>" + "".join(f"<th>{_inline(c)}</th>" for c in cell(st)) + "</tr>"]
            i += 2
            while i < len(lines) and lines[i].strip().startswith("|"):
                rows.append("<tr>" + "".join(f"<td>{_inline(c)}</td>" for c in cell(lines[i])) + "</tr>")
                i += 1
            out.append("<table><tbody>" + "".join(rows) + "</tbody></table>")
            continue
        else:
            para.append(st)
        i += 1
    flush()
    return "\n".join(out)


def text_html(src):
    """Plain text: paragraphs at the empty lines; a video link alone in its paragraph becomes a player."""
    out = []
    for block in re.split(r"\n\s*\n", str(src or "").replace("\r\n", "\n").strip()):
        b = block.strip()
        if not b:
            continue
        v = URL_RE.fullmatch(b) and video_of(b)
        out.append(_figure(v) if v else "<p>" + "<br>".join(H.escape(x.strip()) for x in b.split("\n")) + "</p>")
    return "\n".join(out)


def to_html(raw, kind="html"):
    raw = str(raw or "")
    if len(raw) > MAX_HTML:
        raise ValueError(f"The text is too long (at most {MAX_HTML // 1000} 000 characters).")
    if kind == "markdown":
        raw = markdown(raw)
    elif kind == "text":
        raw = text_html(raw)
    return pages.clean(_embeds(raw)).strip()


def _mins(html_text):
    return max(1, round(len(_plain(html_text).split()) / 200))


# ---------------------------------------------------------------- articles
def _clean_article(b, old=None, taken=(), past="refuse"):
    """Checks an article sent by the admin site or the API. old: the article it replaces.
    A published article is dated today or later (a later date = scheduled); an article that was already published keeps
    its date. past: "refuse" (admin site: an error) or "today" (automation tools: the date becomes today)."""
    title = _line(b.get("title"), 200)
    if not title:
        raise ValueError("Give the article a title.")
    html_text = b["html"] if "html" in b and b["html"] is not None else (old or {}).get("html", "")
    summary = _line(b.get("summary"), 300) or _cut(_plain(html_text), 280)
    image = str(b.get("image") or "").strip()
    if image and not _image(image):
        raise ValueError("The cover picture must be an uploaded picture or an https:// address.")
    date = _date(b.get("date")) or (old or {}).get("date") or today()
    src = b.get("source") if isinstance(b.get("source"), dict) else {}
    source = {"name": _line(src.get("name"), 80), "url": _url(src.get("url"))}
    if src.get("url") and not source["url"]:
        raise ValueError("The source address must start with https:// or http://.")
    status = "published" if b.get("status") == "published" else "draft"
    if status == "published" and date < today() and not (old and old.get("status") == "published" and old.get("date") == date):
        if past == "refuse":
            raise ValueError("A published article is dated today or later. Choose today, or a later day to schedule it.")
        date = today()
    if status == "published" and not (ds._has_content(html_text) or source["url"]):
        raise ValueError("Write the article, or give the address of the original, before publishing it.")
    aid = str(b.get("id") or "").strip().lower()
    if aid and not ID_RE.fullmatch(aid):
        raise ValueError("The address of an article can only use a-z, 0-9 and -, 2 to 80 characters.")
    if aid in taken:
        raise ValueError("Another article already uses this address.")
    now = int(time.time())
    a = {**(old or {}), "id": aid or (old or {}).get("id") or _slug(title, taken), "title": title, "summary": summary,
         "html": html_text, "cat": _line(b.get("cat") or b.get("category"), 40) or "News", "image": image,
         "lang": b.get("lang") if b.get("lang") in LANGS else "en", "status": status, "date": date,
         "author": _line(b.get("author"), 80), "source": source if source["name"] or source["url"] else None,
         "mins": _mins(html_text), "updated": now}
    if "quiz" in b:   # the knowledge check under the article (server/diamonds.py pays it once); the answers never leave the server
        a["quiz"] = ds._clean_questions([q for q in b["quiz"] or [] if isinstance(q, dict)], MAX_CHECK, "", "The knowledge check") if isinstance(b["quiz"], list) else []
    a.setdefault("created", now)
    a.setdefault("origin", "admin")
    return {k: v for k, v in a.items() if v is not None}


MAX_CHECK = 5   # questions of an article's knowledge check


def _visible(a, day=None):
    return a.get("status") == "published" and a.get("date", "") <= (day or today())


def _out(a, full=False):
    o = {k: a.get(k) for k in ("id", "title", "summary", "cat", "image", "lang", "date", "author", "source", "mins", "updated")}
    o["sample"] = a.get("origin") == "sample"
    o["check"] = len(a.get("quiz") or [])   # how many questions its knowledge check has
    if full:
        o["html"] = a.get("html", "")
        o["quiz"] = [{"q": q["q"], "options": q["options"]} for q in a.get("quiz") or []]   # never which answer is right
    return o


def for_check(aid):
    """A published article with the answers of its knowledge check (server/diamonds.py)."""
    a = next((a for a in _data()["articles"] if a.get("id") == aid), None)
    if not a or not _visible(a):
        raise LookupError("This article does not exist.")
    return a


def _order(arts):
    return sorted(arts, key=lambda a: (a.get("date", ""), a.get("created", 0)), reverse=True)


def public_list(limit=300):
    """The published articles, newest first, without their text."""
    day = today()
    return [_out(a) for a in _order(_data()["articles"]) if _visible(a, day)][:limit]


def public_get(aid, drafts=False):
    a = next((a for a in _data()["articles"] if a.get("id") == aid), None)
    if not a or not (drafts or _visible(a)):
        raise LookupError("This article does not exist.")
    o = _out(a, True)
    if drafts:
        o["status"] = a.get("status")
    return o


def _key_out(k):
    return {x: k.get(x) for x in ("id", "name", "tail", "publish", "created", "used")}


def _feed_out(f):
    o = {k: v for k, v in f.items() if k != "header"}
    h = f.get("header") or ["", ""]
    o["headerName"], o["headerSet"] = h[0], bool(h[1])
    return o


def admin_all():
    d = _data()
    arts = [{**_out(a), "status": a.get("status"), "origin": a.get("origin"), "via": a.get("via", ""), "created": a.get("created")}
            for a in _order(d["articles"])]
    cats = sorted({a.get("cat") for a in d["articles"] if a.get("cat")} | {f.get("cat") for f in d["feeds"] if f.get("cat")})
    return {"articles": arts, "keys": [_key_out(k) for k in d["keys"]], "feeds": [_feed_out(f) for f in d["feeds"]],
            "cats": cats, "today": today(), "homeCount": home_count()}


def admin_get(aid):
    a = next((a for a in _data()["articles"] if a.get("id") == aid), None)
    if not a:
        raise LookupError("This article does not exist.")
    return {**a, "sample": a.get("origin") == "sample"}


def save_article(b, original_id=None):
    """Saved from the admin site. The HTML is cleaned here, whatever the browser sent."""
    if not isinstance(b, dict):
        raise ValueError("Not an article.")
    b = {**b, "html": to_html(b.get("html", ""))}
    with ds.lock:
        d = _data()
        old = next((a for a in d["articles"] if a.get("id") == original_id), None) if original_id else None
        if original_id and not old:
            raise LookupError("This article was deleted in the meantime.")
        taken = {a["id"] for a in d["articles"] if a is not old}
        a = _clean_article(b, old, taken)
        if old:
            ds.move_comments(old["id"], a["id"])   # a new address: the comments follow
            d["articles"][d["articles"].index(old)] = a
        else:
            d["articles"].append(a)
        _save(d)
    return a


def delete_article(aid):
    with ds.lock:
        d = _data()
        n = len(d["articles"])
        d["articles"] = [a for a in d["articles"] if a.get("id") != aid]
        if len(d["articles"]) == n:
            raise LookupError("This article does not exist.")
        _save(d)


def delete_samples():
    with ds.lock:
        d = _data()
        d["articles"] = [a for a in d["articles"] if a.get("origin") != "sample"]
        _save(d)


def _trim(d):
    """Beyond MAX_ARTICLES, the oldest imported articles go (drafts first); what the admin wrote is never removed."""
    extra = len(d["articles"]) - MAX_ARTICLES
    if extra <= 0:
        return
    old = sorted((a for a in d["articles"] if a.get("origin") == "feed"),
                 key=lambda a: (a.get("status") == "published", a.get("date", ""), a.get("created", 0)))[:extra]
    drop = {id(a) for a in old}
    d["articles"] = [a for a in d["articles"] if id(a) not in drop]


# ---------------------------------------------------------------- API keys (automation tools)
def new_key(name, publish):
    name = _line(name, 60)
    if not name:
        raise ValueError("Give the key a name, e.g. the tool that uses it (n8n).")
    secret = "axk_" + secrets.token_urlsafe(30)
    with ds.lock:
        d = _data()
        if len(d["keys"]) >= MAX_KEYS:
            raise ValueError(f"At most {MAX_KEYS} keys. Delete one you no longer use.")
        k = {"id": secrets.token_hex(4), "name": name, "hash": hashlib.sha256(secret.encode()).hexdigest(),
             "tail": secret[-4:], "publish": bool(publish), "created": int(time.time()), "used": 0}
        d["keys"].append(k)
        _save(d)
    return secret, _key_out(k)


def set_key(kid, publish):
    with ds.lock:
        d = _data()
        k = next((k for k in d["keys"] if k["id"] == kid), None)
        if not k:
            raise LookupError("This key does not exist.")
        k["publish"] = bool(publish)
        _save(d)


def delete_key(kid):
    with ds.lock:
        d = _data()
        d["keys"] = [k for k in d["keys"] if k["id"] != kid]
        _save(d)


def check_key(raw):
    """The key entry for a key sent by a tool, or None."""
    raw = str(raw or "").strip()
    if not raw.startswith("axk_") or len(raw) > 100:
        return None
    h = hashlib.sha256(raw.encode()).hexdigest()
    with ds.lock:
        d = _data()
        k = next((k for k in d["keys"] if secrets.compare_digest(k["hash"], h)), None)
        if k and time.time() - k.get("used", 0) > 60:
            k["used"] = int(time.time())
            _save(d)
    return k


def _api_fields(b):
    """The fields an automation tool sends, with the usual other names, mapped to an article."""
    pick = lambda *names: next((b[n] for n in names if b.get(n) not in (None, "")), None)
    fmt = str(b.get("format") or "").lower()
    if b.get("html") not in (None, ""):
        body, kind = b["html"], "html"
    elif b.get("markdown") not in (None, ""):
        body, kind = b["markdown"], "markdown"
    elif b.get("text") not in (None, ""):
        body, kind = b["text"], "text"
    elif b.get("content") not in (None, ""):
        body, kind = b["content"], fmt if fmt in ("markdown", "text") else "html"
    else:
        body, kind = None, "html"
    out = {"title": pick("title", "headline"), "summary": pick("summary", "excerpt", "description"),
           "cat": pick("category", "cat"), "image": pick("image", "image_url", "cover"), "lang": pick("lang", "language"),
           "date": pick("date", "published_at", "publishedAt"), "author": pick("author"), "id": pick("id", "slug"),
           "source": {"name": pick("source_name"), "url": pick("source_url", "url", "link")}}
    if isinstance(out["lang"], str):
        out["lang"] = out["lang"][:2].lower()
    if body is not None:
        out["html"] = to_html(body if isinstance(body, str) else json.dumps(body), kind)
    return out, b.get("status")


def api_save(key, b):
    """Creates or updates an article for an automation tool. The same external_id (or id) updates the same article.
    Returns (article, created)."""
    if not isinstance(b, dict):
        raise ValueError("Send a JSON object.")
    fields, want = _api_fields(b)
    ext = _line(b.get("external_id") or b.get("externalId"), 300)
    with ds.lock:
        d = _data()
        old = None
        if ext:
            old = next((a for a in d["articles"] if a.get("origin") == "api" and a.get("extId") == ext), None)
        if not old and fields["id"]:
            old = next((a for a in d["articles"] if a.get("id") == str(fields["id"]).lower()), None)
            if old and old.get("origin") != "api":
                raise PermissionError("This article was not made through the API: change it in the admin site.")
        if old:
            fields = {k: v for k, v in fields.items() if v not in (None, "") and k != "source"} | (
                {"source": fields["source"]} if fields["source"]["name"] or fields["source"]["url"] else {"source": old.get("source") or {}})
            fields.setdefault("title", old.get("title"))
            for k in ("summary", "cat", "image", "lang", "author"):
                fields.setdefault(k, old.get(k))
            if "summary" not in b and "excerpt" not in b and "description" not in b and "html" in fields:
                fields["summary"] = ""  # new text: a new summary is made from it
        # published only when the key may publish; otherwise a draft for the admin to check
        status = want if want in ("draft", "published") else ("published" if key.get("publish") else "draft")
        if status == "published" and not key.get("publish"):
            status = "draft"
        if old and want not in ("draft", "published"):
            status = old.get("status") if key.get("publish") or old.get("status") == "draft" else "draft"
        taken = {a["id"] for a in d["articles"] if a is not old}
        if fields.get("id") and old and str(fields["id"]).lower() == old["id"]:
            fields.pop("id")
        a = _clean_article({**fields, "status": status}, old, taken, past="today")
        a.update(origin="api", via=key.get("name", ""))
        if ext:
            a["extId"] = ext
        if old:
            ds.move_comments(old["id"], a["id"])
            d["articles"][d["articles"].index(old)] = a
        else:
            d["articles"].append(a)
        _trim(d)
        _save(d)
    return a, old is None


def api_list(limit=50):
    """The newest articles, for a tool that checks what is there (drafts included)."""
    return [{**_out(a), "status": a.get("status"), "origin": a.get("origin"), "external_id": a.get("extId", "")}
            for a in _order(_data()["articles"])[:limit]]


def api_delete(aid="", ext=""):
    with ds.lock:
        d = _data()
        a = next((a for a in d["articles"] if a.get("origin") == "api" and ((aid and a.get("id") == aid) or (ext and a.get("extId") == ext))), None)
        if not a:
            raise LookupError("No article made through the API has this id or external_id.")
        d["articles"].remove(a)
        _save(d)
    return a["id"]


# ---------------------------------------------------------------- feeds (RSS, Atom, JSON news APIs)
def _clean_feed(b, old=None):
    name, url = _line(b.get("name"), 80), str(b.get("url") or "").strip()
    if not name:
        raise ValueError("Give the source a name.")
    if not URL_RE.fullmatch(url):
        raise ValueError("The feed address must start with https:// or http://.")
    path = str(b.get("path") or "").strip()
    if not re.fullmatch(r"[\w.-]{0,100}", path):
        raise ValueError("The path of the list can only hold letters, numbers, dots and dashes, e.g. data.items")
    hname, hval = str(b.get("headerName") or "").strip(), str(b.get("headerValue") or "")
    if hname and not re.fullmatch(r"[A-Za-z0-9-]{1,60}", hname):
        raise ValueError("The header name can only hold letters, numbers and dashes, e.g. X-Api-Key")
    if re.search(r"[\r\n]", hval) or len(hval) > 500:
        raise ValueError("The header value must be one line, at most 500 characters.")
    keep = (old or {}).get("header") or ["", ""]
    header = [hname, hval or (keep[1] if hname and keep[0] == hname else "")] if hname else ["", ""]
    every = int(b.get("every") or 60) if str(b.get("every") or "60").isdigit() else 60
    f = {**(old or {}), "name": name, "url": url, "path": path, "every": every if every in EVERY else 60,
         "cat": _line(b.get("cat"), 40), "lang": b.get("lang") if b.get("lang") in LANGS else "en",
         "publish": bool(b.get("publish")), "full": bool(b.get("full")), "active": b.get("active") is not False, "header": header}
    f.setdefault("id", secrets.token_hex(4))
    f.setdefault("added", int(time.time()))
    for k, v in (("last", 0), ("error", ""), ("found", 0), ("count", 0)):
        f.setdefault(k, v)
    return f


def save_feed(b):
    if not isinstance(b, dict):
        raise ValueError("Not a feed.")
    with ds.lock:
        d = _data()
        old = next((f for f in d["feeds"] if f["id"] == b.get("id")), None) if b.get("id") else None
        if b.get("id") and not old:
            raise LookupError("This source was deleted in the meantime.")
        if not old and len(d["feeds"]) >= MAX_FEEDS:
            raise ValueError(f"At most {MAX_FEEDS} sources.")
        f = _clean_feed(b, old)
        if old and (old["url"] != f["url"] or old.get("path") != f["path"]):
            f.update(last=0, error="")  # read again at once
        if old:
            d["feeds"][d["feeds"].index(old)] = f
        else:
            d["feeds"].append(f)
        _save(d)
    return _feed_out(f)


def delete_feed(fid, articles=False):
    """Removes a source; its imported articles stay unless articles is true."""
    with ds.lock:
        d = _data()
        d["feeds"] = [f for f in d["feeds"] if f["id"] != fid]
        if articles:
            d["articles"] = [a for a in d["articles"] if not (a.get("origin") == "feed" and a.get("feed") == fid)]
        _save(d)


def _check_host(url):
    """Feeds are read from public addresses only: never from this computer or the local network."""
    u = urllib.parse.urlsplit(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise ValueError("Only http:// and https:// addresses can be read.")
    if ALLOW_LOCAL:
        return
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError):
        raise ValueError(f"The address {u.hostname} could not be found.")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if not ip.is_global or ip.is_multicast:
            raise ValueError("This address is on a private network; only public sites can be read.")


class _Redirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _check_host(newurl)
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urllib.parse.urlsplit(newurl).hostname != urllib.parse.urlsplit(req.full_url).hostname:
            for k in list(new.headers):  # the secret header is only sent to the site it was given for
                if k.lower() not in ("user-agent", "accept"):
                    del new.headers[k]
        return new


def fetch(url, header=None):
    _check_host(url)
    req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "application/rss+xml, application/atom+xml, application/json, application/xml;q=0.9, */*;q=0.5"})
    if header and header[0] and header[1]:
        req.add_header(header[0], header[1])
    opener = urllib.request.build_opener(_Redirects)
    try:
        with opener.open(req, timeout=FEED_TIMEOUT) as r:
            data = r.read(FEED_BYTES + 1)
    except urllib.error.HTTPError as e:
        raise ValueError(f"The site answered {e.code} {e.reason}.")
    except (urllib.error.URLError, OSError) as e:
        raise ValueError(f"The site could not be reached ({getattr(e, 'reason', e)}).")
    if len(data) > FEED_BYTES:
        raise ValueError("The feed is larger than 3 MB.")
    return data


def _local(tag):
    return str(tag).rsplit("}", 1)[-1].lower()


def _xml_text(el):
    if el is None:
        return ""
    return (el.text or "").strip() if not len(el) else "".join(ET.tostring(c, encoding="unicode") for c in el).strip()


def _xml_items(data):
    if re.search(rb"<!ENTITY", data[:5000], re.I):
        raise ValueError("This feed declares its own entities, which are not read for safety.")
    try:
        root = ET.fromstring(data)
    except ET.ParseError as e:
        raise ValueError(f"This is not a valid RSS, Atom or JSON feed ({e}).")
    items = []
    for el in root.iter():
        kind = _local(el.tag)
        if kind not in ("item", "entry"):
            continue
        it = {"title": "", "link": "", "summary": "", "content": "", "date": "", "image": "", "ext": "", "cat": "", "author": ""}
        for c in el:
            n, ns = _local(c.tag), c.tag[1:].split("}")[0] if str(c.tag).startswith("{") else ""
            text = _xml_text(c)
            if n == "title":
                it["title"] = text
            elif n == "link":
                href = c.get("href")
                if href and c.get("rel", "alternate") == "alternate" and not it["link"]:
                    it["link"] = href
                elif not href and text:
                    it["link"] = text
            elif n in ("guid", "id"):
                it["ext"] = text
            elif n in ("description", "summary"):
                it["summary"] = it["summary"] or text
            elif n == "encoded" or (n == "content" and "mrss" not in ns and not c.get("url")):
                it["content"] = text
            elif n in ("pubdate", "published", "date", "issued"):
                it["date"] = it["date"] or text
            elif n in ("updated", "modified"):
                it["updated"] = text
            elif n == "category":
                it["cat"] = it["cat"] or c.get("term") or text
            elif n in ("creator", "author"):
                it["author"] = it["author"] or (_xml_text(next((x for x in c if _local(x.tag) == "name"), None)) if len(c) else text)
            elif n == "enclosure" and str(c.get("type", "")).startswith("image") and not it["image"]:
                it["image"] = c.get("url", "")
            elif n in ("content", "thumbnail") and c.get("url") and not it["image"] and (
                    n == "thumbnail" or c.get("medium") == "image" or str(c.get("type", "")).startswith("image")
                    or re.search(r"\.(jpe?g|png|gif|webp)(\?|$)", c.get("url", ""), re.I)):
                it["image"] = c.get("url", "")
            elif n == "group":  # media:group
                t = next((x for x in c if _local(x.tag) in ("thumbnail", "content") and x.get("url")), None)
                if t is not None and not it["image"]:
                    it["image"] = t.get("url")
        it["date"] = it["date"] or it.pop("updated", "")
        it.pop("updated", None)
        items.append(it)
    return items


def _get(d, path):
    for part in path.split("."):
        if isinstance(d, dict):
            d = d.get(part)
        elif isinstance(d, list) and part.isdigit() and int(part) < len(d):
            d = d[int(part)]
        else:
            return None
    return d


def _pick(d, *paths):
    for p in paths:
        v = _get(d, p)
        if isinstance(v, list) and v and isinstance(v[0], (str, int, float)):
            v = v[0]
        if isinstance(v, (str, int, float)) and not isinstance(v, bool) and str(v).strip():
            return v if isinstance(v, (int, float)) else v.strip()
    return ""


def _json_items(obj, path=""):
    items = _get(obj, path) if path else obj
    if not path and isinstance(obj, dict):
        lists = ("items", "articles", "results", "data", "news", "posts", "entries", "stories", "docs", "hits")
        items = next((obj[k] for k in lists if isinstance(obj.get(k), list)), None)
        if items is None:  # one level deeper: {"data": {"items": […]}}, {"response": {"docs": […]}}
            items = next((v[k] for v in obj.values() if isinstance(v, dict) for k in lists if isinstance(v.get(k), list)), None)
    if not isinstance(items, list):
        raise ValueError("No list of articles was found in this JSON. Give the path of the list, e.g. data.items")
    out = []
    for i in items[:200]:
        if not isinstance(i, dict):
            continue
        out.append({"title": _pick(i, "title.rendered", "title", "headline", "name", "webTitle"),
                    "link": _pick(i, "url", "link", "href", "web_url", "webUrl", "permalink", "canonical_url"),
                    "summary": _pick(i, "excerpt.rendered", "summary", "description", "excerpt", "abstract", "snippet", "lead", "fields.trailText"),
                    "content": _pick(i, "content.rendered", "content_html", "content", "body", "html", "fields.body", "content_text", "text"),
                    "date": _pick(i, "date_published", "publishedAt", "published_at", "pubDate", "date_gmt", "date", "published", "webPublicationDate", "created_at", "time"),
                    "image": _pick(i, "image", "urlToImage", "image_url", "imageUrl", "banner_image", "thumbnail", "featured_image",
                                   "_embedded.wp:featuredmedia.0.source_url", "fields.thumbnail", "enclosure.url", "image.url"),
                    "ext": str(_pick(i, "id", "guid.rendered", "guid", "article_id", "uuid", "url", "link")),
                    "cat": _pick(i, "category", "section", "sectionName", "categories", "tags"),
                    "author": _pick(i, "author.name", "author", "authors.0.name", "creator", "byline", "source.name")})
    return out


def parse_feed(data, path=""):
    head = data.lstrip()[:1]
    if head in (b"{", b"[") or path:
        try:
            obj = json.loads(data.decode("utf-8-sig"))
        except (ValueError, UnicodeDecodeError):
            raise ValueError("This is not valid JSON.")
        return _json_items(obj, path)
    return _xml_items(data)


def _import(feed, items, d):
    """Adds the items not seen before (by their id or link). Returns the number added."""
    seen = {(a.get("feed"), a.get("extId")) for a in d["articles"] if a.get("origin") == "feed"}
    links = {(a.get("source") or {}).get("url") for a in d["articles"]} - {"", None}
    taken = {a["id"] for a in d["articles"]}
    added, day = 0, today()
    for it in items:
        if added >= MAX_PER_FETCH:
            break
        title = _line(_plain(it["title"]), 200)
        link = _url(it["link"])
        ext = _line(it["ext"] or link or title, 300)
        if not title or (feed["id"], ext) in seen or (link and link in links):
            continue
        summary = _cut(_plain(it["summary"]) or _plain(it["content"]), 280)
        try:
            if feed.get("full") and (it["content"] or it["summary"]):
                body = to_html(it["content"] or it["summary"])
            else:
                body = pages.clean("<p>" + H.escape(summary) + "</p>") if summary else ""
        except ValueError:
            continue
        image = it["image"] if isinstance(it["image"], str) else ""
        if not _image(image):  # the first picture of the text
            m = re.search(r"""<img\b[^>]*\ssrc\s*=\s*["'](https://[^"']+)""", str(it["content"] or it["summary"]), re.I)
            image = H.unescape(m.group(1)) if m else ""
        date = _date(it["date"]) or day
        now = int(time.time())
        a = {"id": _slug(title, taken), "title": title, "summary": summary, "html": body,
             "cat": feed.get("cat") or _line(_plain(it["cat"]), 40) or "News", "image": _image(image), "lang": feed.get("lang", "en"),
             "status": "published" if feed.get("publish") else "draft", "date": min(date, day),
             "author": _line(_plain(it["author"]), 80), "source": {"name": feed["name"], "url": link} if link else {"name": feed["name"], "url": ""},
             "origin": "feed", "via": feed["name"], "feed": feed["id"], "extId": ext, "mins": _mins(body), "created": now, "updated": now}
        d["articles"].append(a)
        taken.add(a["id"])
        seen.add((feed["id"], ext))
        if link:
            links.add(link)
        added += 1
    return added


def fetch_feed(fid):
    """Reads one source now. Returns {added, found, error}."""
    with ds.lock:
        feed = next((dict(f) for f in _data()["feeds"] if f["id"] == fid), None)
    if not feed:
        raise LookupError("This source does not exist.")
    added, found, error = 0, 0, ""
    try:
        items = parse_feed(fetch(feed["url"], feed.get("header")), feed.get("path", ""))
        found = len(items)
    except ValueError as e:
        items, error = [], str(e)[:300]
    except Exception as e:  # a feed must never stop the server
        items, error = [], f"Could not read the feed ({type(e).__name__})."
    with ds.lock:
        d = _data()
        f = next((f for f in d["feeds"] if f["id"] == fid), None)
        if not f:
            return {"added": 0, "found": found, "error": "This source was deleted in the meantime."}
        if items:
            added = _import(f, items, d)
            _trim(d)
        f.update(last=int(time.time()), error=error, found=found, count=f.get("count", 0) + added)
        _save(d)
    return {"added": added, "found": found, "error": error}


def run_due():
    """Reads the sources whose time has come (called every minute by server.py)."""
    now = time.time()
    with ds.lock:
        due = [f["id"] for f in _data()["feeds"] if f.get("active", True) and now - f.get("last", 0) >= f.get("every", 60) * 60]
    for fid in due:
        fetch_feed(fid)
    return len(due)


def preview_feed(b):
    """Reads a source without saving it: what the admin would get."""
    f = _clean_feed(b)
    items = parse_feed(fetch(f["url"], f["header"]), f["path"])
    return {"found": len(items), "items": [{"title": _line(_plain(i["title"]), 200), "date": _date(i["date"]), "link": _url(i["link"]),
                                            "image": _image(i["image"] if isinstance(i["image"], str) else ""),
                                            "summary": _cut(_plain(i["summary"]) or _plain(i["content"]), 200)} for i in items[:5]]}


# ---------------------------------------------------------------- pages for search engines
# Every article has its own address, /news/<id>, sent as a complete HTML page with its title, description, canonical
# address, Open Graph and Twitter tags and schema.org NewsArticle data, so that search engines and social networks read
# it without running the app. /sitemap.xml lists the pages to index, /news/feed.xml is the RSS feed of the news.
OG_LOCALE = {"en": "en_GB", "es": "es_ES", "fr": "fr_FR", "de": "de_DE"}
SITE = "AUTOLAXY"
LOGO = "/assets/logo.jpg"


def indexable(a, day=None):
    """Published, dated today or before, and written here or sent by a tool: imported feed items (a summary of an article
    of another site) are shown, but not given to search engines, which see them as copies (noindex, canonical = original)."""
    return _visible(a, day) and a.get("origin") != "feed"


def _abs(base, url):
    return base + url if str(url).startswith("/") else url


def _iso(ts):
    return datetime.fromtimestamp(ts or 0, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _ld(obj):
    """JSON-LD inside <script>: <, > and & are written as JSON unicode escapes, so that no text can end the script or start a comment."""
    return json.dumps(obj, ensure_ascii=False).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")


def _day(d):
    try:
        return datetime.strptime(d, "%Y-%m-%d").strftime("%-d %b %Y" if os.name != "nt" else "%#d %b %Y")
    except ValueError:
        return d


CC = [(r"software|sdv|cyber|code|digital|connect", 0), (r"adas|autonom|driver|driving|sensor|lidar|radar", 1),
      (r"regulat|law|rule|standard|safety|norm|homolog", 2), (r"electric|ev\b|batter|charg|energy|hydrogen", 3),
      (r"industry|business|market|supply|manufactur", 4)]


def _cc(cat):
    """The colour class of a category (cc0…cc4 in style.css), from words in its name, otherwise from the sum of its
    characters. Same rule as newsCC in js/app.js."""
    c = str(cat or "").lower()
    return f"cc{next((n for r, n in CC if re.search(r, c)), sum(ord(x) for x in c) % 5)}"


def _card(a):
    """A story of the "More news" list (same markup as newsCard in js/app.js)."""
    esc = H.escape
    lang = esc(a.get("lang", "en"))
    cover = (f'<img class="nw-img" src="{esc(a["image"])}" alt="" loading="lazy" referrerpolicy="no-referrer">' if a.get("image")
             else '<div class="nw-img nw-ph" aria-hidden="true"></div>')
    return (f'<a class="nw-story {_cc(a.get("cat"))}" href="/news/{esc(a["id"])}">{cover}<span class="nw-cat">{esc(a.get("cat", ""))}</span>'
            f'<h3 class="nw-hl" translate="no" lang="{lang}">{esc(a["title"])}</h3>'
            f'<p class="nw-sum" translate="no" lang="{lang}">{esc(a.get("summary", ""))}</p>'
            f'<span class="nw-meta"><time datetime="{esc(a["date"])}" data-d="{esc(a["date"])}">{esc(_day(a["date"]))}</time>'
            f'<span>{a.get("mins") or 1} min read</span></span></a>')


_SV = 'viewBox="0 0 24 24" aria-hidden="true" focusable="false"'
_ST = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'
SHARE_ICONS = {
    "linkedin": f'<svg {_SV}><rect x="3" y="9" width="4" height="12"/><circle cx="5" cy="5" r="2.1"/>'
                '<path d="M10 9h3.8v1.8c.6-1.1 2-2.1 4-2.1 3.4 0 4.2 2.2 4.2 5.1V21h-4v-6.3c0-1.5-.1-3.3-2-3.3-2 0-2.2 1.5-2.2 3.1V21H10z"/></svg>',
    "x": f'<svg {_SV}><path d="M3.5 3h5l4.3 6 5.2-6h2.2l-6.4 7.4L21 21h-5l-4.6-6.4L5.8 21H3.6l6.8-7.8z"/></svg>',
    "facebook": f'<svg {_SV}><path d="M14 8V6.6c0-.9.4-1.6 1.6-1.6H17.5V2h-2.8C11.7 2 10.5 3.9 10.5 6.4V8H8v3.3h2.5V22H14V11.3h2.9L17.4 8z"/></svg>',
    "whatsapp": f'<svg {_SV}><path {_ST} d="M12 3.2a8.8 8.8 0 0 0-7.6 13.2L3.2 20.8l4.5-1.2A8.8 8.8 0 1 0 12 3.2z"/>'
                '<path d="M9 7.9c.2-.4.5-.5.8-.5h.5l.9 2-.7.9c.5 1 1.4 1.9 2.4 2.4l.9-.7 2 .9v.5c0 .3-.1.6-.5.8-.6.4-1.6.5-2.6.1a7.8 7.8 0 0 1-3.8-3.8c-.4-1-.3-1.9.1-2.6z"/></svg>',
    "email": f'<svg {_SV}><rect {_ST} x="3" y="5" width="18" height="14" rx="2"/><path {_ST} d="m4 7 8 6 8-6"/></svg>',
    "copy": f'<svg {_SV}><path {_ST} d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    "comment": f'<svg {_SV}><path {_ST} d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5z"/></svg>',
    "more": f'<svg {_SV}><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/>'
            f'<path {_ST} d="m8.3 10.8 7.4-4.4M8.3 13.2l7.4 4.4"/></svg>',
}


def share_links(url, title):
    """(network, label, address) of the share buttons of an article. Where the network allows it, the post opens
    already written: the title and the link (LinkedIn's post editor, X, WhatsApp, e-mail). Facebook only takes the
    link and builds the post from the page's Open Graph tags. LinkedIn and Facebook read the page for the preview:
    base_url must be the public address of the site for that (a localhost link cannot be read by them)."""
    q = lambda v: urllib.parse.quote(v, safe="")
    post = f"{title}\n\n{url}"
    return [("linkedin", "LinkedIn", f"https://www.linkedin.com/feed/?shareActive=true&text={q(post)}"),
            ("x", "X", f"https://x.com/intent/post?url={q(url)}&text={q(title)}"),
            ("facebook", "Facebook", f"https://www.facebook.com/sharer/sharer.php?u={q(url)}"),
            ("whatsapp", "WhatsApp", f"https://wa.me/?text={q(post)}"),
            ("email", "Email", f"mailto:?subject={q(title)}&body={q(post)}")]


def render_article(aid, base, admin=False, ads=None):
    """The article page, or None. Drafts and scheduled articles only for admins (and never indexed).
    ads: AdSense's normal ads {client, article} (server/diamonds.py standard_ads). An article with a knowledge check, which gives
    Diamonds, shows none: a reward and an ad are never on the same page."""
    esc = H.escape
    arts = _data()["articles"]
    a = next((x for x in arts if x.get("id") == aid), None)
    day = today()
    if not a or not (admin or _visible(a, day)):
        return None
    lang, src = a.get("lang", "en"), a.get("source") or {}
    url = f"{base}/news/{a['id']}"
    canonical = src.get("url") if a.get("origin") == "feed" and src.get("url") else url
    robots = "index, follow, max-image-preview:large, max-snippet:-1" if indexable(a, day) else "noindex, follow"
    title, desc = a["title"], _cut(a.get("summary") or _plain(a.get("html")), 160)
    image = _abs(base, a["image"]) if a.get("image") else ""
    published, modified = a["date"] + "T00:00:00Z", _iso(max(a.get("updated", 0), a.get("created", 0)))
    data = {"@context": "https://schema.org", "@type": "NewsArticle", "headline": title[:110], "description": desc,
            "datePublished": published, "dateModified": max(published, modified), "inLanguage": lang,
            "articleSection": a.get("cat", ""), "mainEntityOfPage": {"@type": "WebPage", "@id": url}, "url": url,
            "author": {"@type": "Person", "name": a["author"]} if a.get("author") else {"@type": "Organization", "name": SITE, "url": base + "/"},
            "publisher": {"@type": "Organization", "name": SITE, "url": base + "/", "logo": {"@type": "ImageObject", "url": base + LOGO}},
            "wordCount": len(_plain(a.get("html")).split())}
    if image:
        data["image"] = [image]
    if src.get("url"):
        data["isBasedOn"] = src["url"]
    crumbs = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": SITE, "item": base + "/"},
        {"@type": "ListItem", "position": 2, "name": "News", "item": base + "/#/news"},
        {"@type": "ListItem", "position": 3, "name": title}]}
    head = f"""<title>{esc(title)} — {SITE} News</title>
<meta name="description" content="{esc(desc)}">
<meta name="robots" content="{robots}">
<link rel="canonical" href="{esc(canonical)}">
<link rel="alternate" type="application/rss+xml" title="{SITE} News" href="{base}/news/feed.xml">
<meta property="og:type" content="article">
<meta property="og:site_name" content="{SITE}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{esc(url)}">
<meta property="og:locale" content="{OG_LOCALE.get(lang, "en_GB")}">
{f'<meta property="og:image" content="{esc(image)}">' if image else ""}
<meta property="article:published_time" content="{published}">
<meta property="article:modified_time" content="{max(published, modified)}">
<meta property="article:section" content="{esc(a.get("cat", ""))}">
<meta name="twitter:card" content="{"summary_large_image" if image else "summary"}">
<meta name="twitter:title" content="{esc(title)}">
<meta name="twitter:description" content="{esc(desc)}">
{f'<meta name="twitter:image" content="{esc(image)}">' if image else ""}
<script type="application/ld+json">{_ld(data)}</script>
<script type="application/ld+json">{_ld(crumbs)}</script>"""
    notice = ""
    if a.get("status") != "published":
        notice = '<div class="notice small">Draft: only admins can see this article.</div>'
    elif a["date"] > day:
        notice = f'<div class="notice small">Scheduled: visitors see this article from {esc(_day(a["date"]))}.</div>'
    meta = (f'<span class="nw-by" translate="no">{esc(a["author"])}</span>' if a.get("author") else "") + \
        f'<time datetime="{esc(a["date"])}" data-d="{esc(a["date"])}">{esc(_day(a["date"]))}</time><span>{a.get("mins") or 1} min read</span>' + \
        ('<span class="tag">Sample</span>' if a.get("origin") == "sample" else "")
    host = urllib.parse.urlsplit(src.get("url", "")).hostname or ""
    source = (f'<div class="nw-src"><span><span>Originally published by</span> <b translate="no">{esc(src.get("name") or host.removeprefix("www."))}</b></span>'
              f'<a href="{esc(src["url"])}" target="_blank" rel="noopener noreferrer">Read the original article</a></div>') if src.get("url") else ""
    ask = urllib.parse.quote("Explain this news article simply, and one key term in it: " + title)
    others = [x for x in _order(arts) if x.get("id") != a["id"] and _visible(x, day) and (x.get("lang") in ("en", lang))]
    others = sorted(others, key=lambda x: x.get("cat") != a.get("cat"))[:3]
    more = (f'<section class="nw-more" aria-labelledby="moreH"><h2 id="moreH">More news</h2><div class="nw-grid three">'
            + "".join(_card(x) for x in others) + "</div></section>") if others else ""
    # Page order: the article's picture or video first, then the title and its details, then the text.
    # The cover picture comes first; an article without one shows its first video at the top instead
    # (taken out of the text so it is not shown twice).
    body = pages.clean(a.get("html", ""))
    if a.get("image"):
        hero = (f'<figure class="nw-hero"><img src="{esc(a["image"])}" alt="{esc(title)}" fetchpriority="high" '
                f'referrerpolicy="no-referrer"></figure>')
    else:
        video = re.search(r'<figure class="ax-video"[^>]*>.*?</figure>', body, re.S)
        hero = f'<div class="nw-hero" id="artHero">{video.group(0)}</div>' if video else ""
        if video:
            body = (body[:video.start()] + body[video.end():]).strip()
    cat = a.get("cat", "")
    cat_link = f'<a class="nw-cat" href="/#/news?cat={urllib.parse.quote(cat)}">{esc(cat)}</a>' if cat else ""
    # Sharing: small icons next to the byline and a box with labelled buttons after the text (js/pages.js adds
    # copy link, the device's own share menu, small share windows and the news_share event). Published articles only.
    shareable = a.get("status") == "published" and a["date"] <= day
    # Comments (published articles): js/pages.js loads and draws them from /api/news/<id>/comments.
    n = ds.comments_for(a["id"])["count"] if shareable else 0
    comment_link = (f'<a class="nw-clink" href="#comments">{SHARE_ICONS["comment"]}<span>'
                    + ("Comment" if not n else "1 comment" if n == 1 else f"{n} comments") + '</span></a>') if shareable else ""
    comments = ('<section class="nw-comments" id="comments" aria-labelledby="comH">'
                f'<h2 id="comH">Comments{f" <span class=\"nw-cn\">{n}</span>" if n else ""}</h2>'
                '<div id="comBox" aria-live="polite"><p class="cm-wait">Loading comments…</p></div></section>') if shareable else ""
    check = '<section class="gm-check" id="checkBox" aria-labelledby="gmChH" hidden></section>' if a.get("quiz") and shareable else ""   # drawn by js/pages.js
    ad = ""
    if ads and ads.get("article") and shareable and not check:
        head += f'\n<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client={esc(ads["client"])}" crossorigin="anonymous"></script>'
        ad = (f'<aside class="ad-box" aria-label="Advertisement"><span>Advertisement</span><ins class="adsbygoogle" style="display:block" data-ad-client="{esc(ads["client"])}" '
              f'data-ad-slot="{esc(ads["article"])}" data-ad-format="auto" data-full-width-responsive="true"></ins></aside><script>(adsbygoogle = window.adsbygoogle || []).push({{}});</script>')
    nets = share_links(url, title)
    share_top = ('<div class="nw-icons" role="group" aria-label="Share this article">'
                 + "".join(f'<a class="nw-ic n-{n}" href="{esc(h)}" data-net="{n}" target="_blank" rel="noopener noreferrer" '
                           f'aria-label="{label}" title="{label}">{SHARE_ICONS[n]}</a>' for n, label, h in nets)
                 + f'<button type="button" class="nw-ic n-copy" data-copy aria-label="Copy link" title="Copy link">{SHARE_ICONS["copy"]}</button>'
                 '</div>') if shareable else ""
    share = ('<section class="nw-sharebox" aria-labelledby="shareH"><div><h2 id="shareH">Share this article</h2>'
             '<p>Found it useful? Send it to a colleague.</p></div><div class="nw-sharebtns">'
             + "".join(f'<a class="nw-sbtn n-{n}" href="{esc(h)}" data-net="{n}" target="_blank" rel="noopener noreferrer">'
                       f'{SHARE_ICONS[n]}<span>{label}</span></a>' for n, label, h in nets)
             + f'<button type="button" class="nw-sbtn n-copy" data-copy>{SHARE_ICONS["copy"]}<span>Copy link</span></button>'
             f'<button type="button" class="nw-sbtn n-more" data-native hidden>{SHARE_ICONS["more"]}<span>Other apps</span></button>'
             '</div><p class="nw-copied" role="status"></p></section>') if shareable else ""
    # One box: the picture or video across its top, then the title, the text, the source, the AI help and sharing.
    main = f"""<div class="nw-page {_cc(cat)}">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/#/news">News</a> › <span>{esc(cat)}</span></nav>
{notice}
<article class="nw-article" data-id="{esc(a["id"])}" data-url="{esc(url)}">
{hero}
<div class="nw-inner">
<header class="nw-ahead">
{cat_link}
<h1 class="nw-hl" translate="no" lang="{esc(lang)}">{esc(title)}</h1>
<div class="nw-bar"><p class="nw-meta nw-byline">{meta}{comment_link}</p>{share_top}</div>
</header>
<div class="lesson-body rich nw-body" id="artBody" translate="no" lang="{esc(lang)}">{body}</div>
{check}
{share}
{source}
<section class="nw-ai"><div><h2>AI explanation</h2><p>Ask the local AI model to explain this article for your level.</p></div>
<a class="btn" href="/#/ai?ask={ask}">Explain it simply</a></section>
</div>
</article>
{ad}
{comments}
<p class="nw-back"><a href="/#/news">← All news</a></p>
</div>
{more}"""
    return pages.shell(head, main, lang, "wrap", "#news")


def sitemap(base):
    """The pages search engines should index: the home page, the published information pages and the news articles."""
    day, esc = today(), H.escape
    urls = [(base + "/", day)]
    urls += [(f"{base}/{p['id']}.html", _iso(p.get("updated", 0))[:10]) for p in pages.all_pages() if p.get("published")]
    urls += [(f"{base}/news/{a['id']}", _iso(max(a.get("updated", 0), a.get("created", 0)))[:10])
             for a in _order(_data()["articles"]) if indexable(a, day)]
    body = "".join(f"<url><loc>{esc(u)}</loc><lastmod>{m}</lastmod></url>\n" for u, m in urls)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{body}</urlset>\n'


def robots(base):
    return f"User-agent: *\nDisallow: /admin.html\nDisallow: /auth/\nDisallow: /api/admin/\nDisallow: /api/v1/\n\nSitemap: {base}/sitemap.xml\n"


def rss(base, limit=30):
    """RSS 2.0 feed of the newest articles written here or sent by tools."""
    esc, day = H.escape, today()
    items = []
    for a in [a for a in _order(_data()["articles"]) if indexable(a, day)][:limit]:
        link = f"{base}/news/{a['id']}"
        pub = datetime.strptime(a["date"], "%Y-%m-%d").replace(tzinfo=timezone.utc).strftime("%a, %d %b %Y %H:%M:%S +0000")
        img = _abs(base, a["image"]) if a.get("image") else ""
        kind = "jpeg" if re.search(r"\.jpe?g", img, re.I) else "webp" if img.lower().endswith(".webp") else "gif" if img.lower().endswith(".gif") else "png"
        items.append(f"<item><title>{esc(a['title'])}</title><link>{esc(link)}</link><guid isPermaLink=\"true\">{esc(link)}</guid>"
                     f"<pubDate>{pub}</pubDate><category>{esc(a.get('cat', ''))}</category><description>{esc(a.get('summary', ''))}</description>"
                     + (f'<enclosure url="{esc(img)}" type="image/{kind}" length="0"/>' if img else "")
                     + "</item>")
    return (f'<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>'
            f"<title>{SITE} News</title><link>{base}/#/news</link><description>Automotive news: electric vehicles, ADAS, software and regulations.</description>"
            f'<atom:link href="{base}/news/feed.xml" rel="self" type="application/rss+xml"/>' + "\n".join(items) + "</channel></rss>\n")
