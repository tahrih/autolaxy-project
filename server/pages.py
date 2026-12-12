"""Information pages (about, contact, privacy, terms… and the ones the admin adds), written in the admin site.

They are sent as complete HTML pages with their own address (/about.html), so search engines and Google AdSense can read
them. The top bar and the footer are taken from index.html, so there is one place to change them. The text is stored in
data/pages.json; until the admin saves something, the original texts in server/pages_seed.json are used.

A page: {id, kind: "page" | "contact", builtin, group: "company" | "legal" | "", published, showDate, updated,
         versions: {en: {title, desc, html}, es…}}"""
import html
import json
import os
import re
import time
from html.parser import HTMLParser

import datastore as ds

INDEX = os.path.join(ds.ROOT, "index.html")
SEED = os.path.join(ds.ROOT, "server", "pages_seed.json")
SLUG_RE = re.compile(r"[a-z0-9-]{2,40}")
RESERVED = {"index", "admin"}
GROUPS = ("company", "legal", "")
MAX_PAGES = 100
esc = html.escape


# ---------------------------------------------------------------- allow-list for the page text (same rules as js/richtext.js)
KEEP = set("p br h2 h3 h4 b strong i em u s strike sub sup span font div blockquote pre code ul ol li a img table thead tbody "
           "tfoot tr th td caption hr figure figcaption mark".split())
DROP = set("script style iframe object svg math template noscript title button select textarea form audio video canvas dialog "
           "frameset applet xmp plaintext noembed noframes".split())   # removed with everything inside them
VOID = {"br", "hr", "img"}
RENAME = {"h1": "h2", "h5": "h4", "h6": "h4"}
CSS_OK = {"color", "background-color", "font-family", "font-size", "font-weight", "font-style", "text-decoration",
          "text-decoration-line", "text-align", "width", "max-width", "float", "margin-left", "vertical-align"}


def _href(v):
    v = v.strip()
    if v.startswith("#/"):
        v = "/" + v  # "#/academy" is a page of the platform, which lives at "/"
    return v if re.match(r"(https?://|mailto:)", v, re.I) or re.fullmatch(r"/(?![/\\])[^\s\\]*", v) else None


def _style(v, tag=""):
    out = []
    for d in v.split(";"):
        k, _, x = d.partition(":")
        k, x = k.strip().lower(), x.strip()
        if (k == "height" and tag == "tr" and re.fullmatch(r"[0-9]{1,4}px", x)) or (k == "margin-right" and tag in ("table", "img") and x == "auto"):
            out.append(f"{k}:{x}")  # row height, centred table or image
        elif k in CSS_OK and 0 < len(x) <= 80 and re.fullmatch(r"[#\w\s.,%()'\"-]+", x, re.A) and not re.search(r"url\(|expression|javascript", x, re.I):
            out.append(f"{k}:{x}")
    return ";".join(out)


def _num(v, lo, hi):
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and lo <= v <= hi else 0


def _figure(cls, a):
    """A chart, video or PDF: only its checked data is kept; the browser draws it (AXRich.render)."""
    for kind in ("chart", "video", "file"):
        if "ax-" + kind not in cls:
            continue
        try:
            d = json.loads(a.get("data-" + kind) or "")
            text = str(d.get("title") or "")[:120]
            if kind == "video":
                vid = str(d.get("id") or "")
                if not re.fullmatch({"youtube": r"[\w-]{11}", "vimeo": r"\d{6,12}"}[d.get("src")], vid, re.A):
                    return ""
                o = {"src": d["src"], "id": vid, "title": text}
                if d["src"] == "vimeo" and re.fullmatch(r"[0-9a-fA-F]{6,20}", str(d.get("hash") or "")):
                    o["hash"] = d["hash"]
                if _num(d.get("start"), 1, 86399):
                    o["start"] = int(d["start"])
            elif kind == "file":
                if not re.fullmatch(r"/uploads/[\w.-]+\.pdf", str(d.get("url") or ""), re.A):
                    return ""
                o = {"url": d["url"], "title": text, "size": _num(d.get("size"), 0, 1e9)}
            else:
                rows = [[str(r[0])[:40], float(r[1])] for r in d.get("rows", [])[:30]]
                o = {"type": d.get("type") if d.get("type") in ("column", "bar", "line", "pie") else "column", "title": text,
                     "unit": str(d.get("unit") or "")[:12], "rows": [r for r in rows if r[1] == r[1] and abs(r[1]) < 1e300]}
            if _num(d.get("w"), 20, 99):  # size and place chosen in the editor
                o["w"] = int(d["w"])
            if d.get("align") in ("center", "right"):
                o["align"] = d["align"]
            if kind == "file" and _num(d.get("h"), 200, 1600):
                o["h"] = int(d["h"])
        except (ValueError, TypeError, KeyError, IndexError, AttributeError):
            return ""
        return f'<figure class="ax-{kind}" data-{kind}="{esc(json.dumps(o, ensure_ascii=False))}">{esc(text)}</figure>'
    return None


class _Cleaner(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.open, self.skip, self.depth = [], [], None, 0

    def handle_starttag(self, tag, attrs):
        if self.skip:
            self.depth += tag == self.skip
            return
        if tag in DROP:
            self.skip, self.depth = tag, 1
            return
        tag = RENAME.get(tag, tag)
        if tag not in KEEP:
            return  # unknown tag: its content is kept
        a = {k: v or "" for k, v in attrs}
        if tag == "figure":
            fig = _figure(a.get("class", "").split(), a)
            if fig is not None:
                self.out.append(fig)
                self.skip, self.depth = "figure", 1
                return
        keep = {}
        if _style(a.get("style", ""), tag):
            keep["style"] = _style(a["style"], tag)
        if tag == "a" and _href(a.get("href", "")):
            keep["href"] = _href(a["href"])
            if not keep["href"].startswith("/"):
                keep.update(target="_blank", rel="noopener noreferrer")
        if tag == "img":
            if not re.fullmatch(r"/uploads/[\w.-]+|https://[^\s\"'<>]+", a.get("src", "")):
                return
            keep.update(src=a["src"], alt=a.get("alt", "")[:200], loading="lazy")
        if tag in ("td", "th"):
            keep.update({k: a[k] for k in ("colspan", "rowspan") if re.fullmatch(r"[0-9]{1,2}", a.get(k, ""))})
        if tag == "ol" and re.fullmatch(r"[0-9]{1,4}", a.get("start", "")):
            keep["start"] = a["start"]
        if tag == "font":
            for k, rx in (("face", r"[\w\s,'\"-]{1,80}"), ("size", r"[1-7]"), ("color", r"#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20}")):
                if re.fullmatch(rx, a.get(k, ""), re.A):
                    keep[k] = a[k]
        self.out.append("<" + tag + "".join(f' {k}="{esc(v)}"' for k, v in keep.items()) + ">")
        if tag not in VOID:
            self.open.append(tag)

    def handle_endtag(self, tag):
        if self.skip:
            self.depth -= tag == self.skip
            if not self.depth:
                self.skip = None
            return
        tag = RENAME.get(tag, tag)
        if tag in self.open:  # a closing tag without its opening tag is dropped: the text cannot break out of the page
            while True:
                t = self.open.pop()
                self.out.append(f"</{t}>")
                if t == tag:
                    break

    def handle_data(self, data):
        if not self.skip:
            self.out.append(esc(data, quote=False))


def clean(text):
    c = _Cleaner()
    c.feed(text)
    c.close()
    c.skip = None
    return "".join(c.out) + "".join(f"</{t}>" for t in reversed(c.open))


# ---------------------------------------------------------------- data
def _seed():
    with open(SEED, encoding="utf-8") as f:
        return json.load(f)["pages"]


def all_pages():
    data = ds.read("pages.json", None)
    return data["pages"] if data else _seed()


def _versions(raw, contact):
    out = {}
    for lang in ds.LANGS:
        v = (raw or {}).get(lang)
        if not isinstance(v, dict):
            continue
        title, text = ds.clean_str(v.get("title"), 120), clean(str(v.get("html") or "")[:500000])
        has_text = ds._has_content(text)
        if not title and not has_text:
            continue  # a version left empty is not kept
        name = ds.LANG_NAMES[lang]
        if not title:
            raise ValueError(f"Give the {name} version of the page a title.")
        if not has_text and not contact:
            raise ValueError(f"The {name} version of the page has no text yet.")
        out[lang] = {"title": title, "desc": ds.clean_str(v.get("desc"), 200), "html": text if has_text else ""}
    if not out:
        raise ValueError("Give the page a title and a text.")
    return out


def save(b):
    """Create or change a page. originalId: the address it had before (empty for a new page)."""
    with ds.lock:
        pages = all_pages()
        original = ds.clean_str(b.get("originalId"), 40)
        old = next((p for p in pages if p["id"] == original), None)
        if original and not old:
            raise ValueError("This page does not exist any more.")
        fixed = bool(old and old["builtin"])
        versions = _versions(b.get("versions"), bool(old) and old["kind"] == "contact")
        pid = old["id"] if fixed else ds.clean_str(b.get("id"), 40).lower()  # the original pages keep their address
        if not SLUG_RE.fullmatch(pid):
            raise ValueError("Page address: 2–40 lowercase letters, digits or dashes.")
        if pid in RESERVED or any(p["id"] == pid and p is not old for p in pages):
            raise ValueError("Another page already uses this address.")
        if not old and len(pages) >= MAX_PAGES:
            raise ValueError("There are too many pages. Delete one first.")
        page = {"id": pid, "kind": old["kind"] if old else "page", "builtin": fixed, "group": b.get("group") if b.get("group") in GROUPS else "company",
                "published": bool(b.get("published")), "showDate": bool(b.get("showDate")), "updated": int(time.time()),
                "versions": versions}
        if old:
            pages[pages.index(old)] = page
        else:
            pages.append(page)
        ds.write("pages.json", {"pages": pages})
        return page


def restore(pid):
    """Puts the original text of one of the first five pages back."""
    with ds.lock:
        pages, seed = all_pages(), next((p for p in _seed() if p["id"] == pid), None)
        if not seed:
            raise ValueError("This page has no original text.")
        ds.write("pages.json", {"pages": [seed if p["id"] == pid else p for p in pages]})
        return seed


def delete(pid):
    with ds.lock:
        pages = all_pages()
        p = next((p for p in pages if p["id"] == pid), None)
        if p and p["builtin"]:
            raise ValueError("This page cannot be deleted. Hide it instead.")
        ds.write("pages.json", {"pages": [x for x in pages if x is not p]})


# ---------------------------------------------------------------- HTML
MONTHS = {
    "en": "January February March April May June July August September October November December".split(),
    "es": "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
    "de": "Januar Februar März April Mai Juni Juli August September Oktober November Dezember".split(),
}
DATE = {"en": "Last updated: {d} {m} {y}", "es": "Última actualización: {d} de {m} de {y}",
        "fr": "Dernière mise à jour : {d} {m} {y}", "de": "Zuletzt aktualisiert: {d}. {m} {y}"}


def _date(ts, lang):
    t = time.localtime(ts)
    return DATE[lang].format(d=t.tm_mday, m=MONTHS[lang][t.tm_mon - 1], y=t.tm_year)


def _link(p, current=None):
    """A link with the page's title in each language; js/i18n.js shows the visitor's."""
    titles = {l: v["title"] for l, v in p["versions"].items()}
    return (f'<a href="/{p["id"]}.html" data-page="{p["id"]}" translate="no" data-l="{esc(json.dumps(titles, ensure_ascii=False))}"'
            + (' aria-current="page"' if p["id"] == current else "") + f'>{esc(next(iter(titles.values())))}</a>')


def _fill(text, pages, current=None):
    """Puts the links to the published pages, and the year, in the footer."""
    for g in ("company", "legal"):
        items = "".join(f"<li>{_link(p, current)}</li>" for p in pages if p["published"] and p["group"] == g)
        text = text.replace(f"<!--PAGES:{g}-->", items)
    return text.replace("<!--YEAR-->", str(time.localtime().tm_year))


def _index():
    with open(INDEX, encoding="utf-8") as f:
        return f.read()


def render_home():
    return _fill(_index(), all_pages())


CONTACT_FORM = """<form class="card" id="ctF">
  <label for="ctName">Your name</label><input id="ctName" required maxlength="80" autocomplete="name">
  <label for="ctMail">Your e-mail address</label><input id="ctMail" type="email" required maxlength="120" autocomplete="email">
  <label for="ctTopic">Topic</label><select id="ctTopic"><option value="General question">General question</option><option value="Courses and certificates">Courses and certificates</option><option value="Report a mistake">Report a mistake</option><option value="Privacy and my data">Privacy and my data</option><option value="Partnership or advertising">Partnership or advertising</option></select>
  <label for="ctMsg">Your message</label><textarea id="ctMsg" required minlength="10" maxlength="3000" rows="7"></textarea>
  <div class="ct-hp" aria-hidden="true"><label for="ctWeb">Website</label><input id="ctWeb" tabindex="-1" autocomplete="off"></div>
  <p class="small muted"><span>We use your name and e-mail address only to answer you.</span> %s</p>
  <button>Send message</button>
  <p class="small" id="ctOut" role="status"></p>
</form>"""


def render(pid, drafts=False):
    """The complete page, or None. Every language is in the page; js/pages.js shows the visitor's."""
    pages = all_pages()
    p = next((x for x in pages if x["id"] == pid), None)
    if not p or not (p["published"] or drafts):
        return None
    idx = _index()
    root = lambda s: re.sub(r'(href|src)="(assets|css|js)/', r'\1="/\2/', s).replace('href="#/', 'href="/#/')
    part = lambda a, b: root(idx[idx.index(a):idx.index(b)])
    contact = p["kind"] == "contact"
    first = next(iter(p["versions"]))  # English when there is an English version
    arts = []
    for lang, v in p["versions"].items():
        date = f'<p class="page-date">{esc(_date(p["updated"], lang))}</p>' if p["showDate"] else ""
        text = f'<div class="rich page-intro">{v["html"]}</div>' if contact else f'<div class="card rich">{v["html"]}{date}</div>'
        arts.append(f'<article class="legal" lang="{lang}" translate="no"{"" if lang == first else " hidden"}>\n'
                    f'<div class="page-head"><h1>{esc(v["title"])}</h1></div>\n{text}\n</article>')
    if contact:
        privacy = next((x for x in pages if x["id"] == "privacy" and x["published"]), None)
        arts.append(CONTACT_FORM % (_link(privacy) if privacy else ""))
    v = p["versions"][first]
    plain = html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]*>", " ", v["html"]))).strip()
    ver = re.search(r"i18n\.js\?v=(\w+)", idx).group(1)
    scripts = "\n".join(f'<script src="/js/{s}.js?v={ver}"></script>' for s in ("i18n-strings", "i18n", "richtext", "pages"))
    return f"""<!DOCTYPE html>
<html lang="{first}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(v["title"])} — AUTOLAXY</title>
<meta name="description" content="{esc(v["desc"] or plain[:155])}">
{'' if p["published"] else '<meta name="robots" content="noindex">'}
{part('<link rel="icon"', "</head>")}</head>
<body>
{part('<header class="topbar">', "</header>")}</header>

<main id="app" class="wrap" tabindex="-1">
<button type="button" class="back-btn no-print" id="backBtn" title="Back to the previous page" aria-label="Back to the previous page">←</button>
{chr(10).join(arts)}
</main>

{_fill(part('<footer class="sitefoot"', "</footer>"), pages, pid)}</footer>

<div id="toast" class="toast" role="status" aria-live="polite"></div>
{scripts}
</body>
</html>
"""
