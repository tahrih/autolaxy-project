"""Information pages (about, contact, privacy, terms… and the ones the admin adds), written in the admin site.

They are sent as complete HTML pages with their own address (/about.html), so search engines and Google AdSense can read
them. The top bar and the footer are taken from index.html, so there is one place to change them. The text is stored in
data/pages.json; until the admin saves something, the original texts in server/pages_seed.json are used.

A page: {id, kind: "page" | "contact" | "faq", builtin, group, published, showDate, updated, versions: {en: {title, desc, html}, es…}}
group: "top" (top menu), the id of a footer column, or "" (no menu). The footer columns are in data/pages.json
"columns": [{id, names: {en, es…}}], in their order; a column without a published page is not shown.
A "faq" page (questions and answers) has items: [{q, a}] in each version (a = answer HTML) and no text of its own.
The order of the list is the order in the footer columns. Every page can be deleted; data/pages.json keeps the ids of the
deleted built-in pages in "removed", and a built-in page that is neither there nor removed (added to the seed later)
is added from the seed."""
import html
import json
import os
import re
import time
from html.parser import HTMLParser

import datastore as ds
import plans
import social

INDEX = os.path.join(ds.ROOT, "index.html")
SEED = os.path.join(ds.ROOT, "server", "pages_seed.json")
SLUG_RE = re.compile(r"[a-z0-9-]{2,40}")
RESERVED = {"index", "admin"}
TOP = "top"  # group of the pages shown in the top menu; "" = in no menu (reached by its address only)
DEFAULT_COLUMNS = [
    {"id": "company", "names": {"en": "Company", "es": "Empresa", "fr": "Entreprise", "de": "Unternehmen"}},
    {"id": "legal", "names": {"en": "Legal", "es": "Información legal", "fr": "Informations légales", "de": "Rechtliches"}},
]
MAX_COLUMNS = 6
COL_RE = re.compile(r"[a-z0-9-]{1,40}")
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
    """A chart, video, PDF or HTML file: only its checked data is kept; the browser draws it (AXRich.render)."""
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
                if not re.fullmatch(r"/uploads/[\w.-]+\.(pdf|html)", str(d.get("url") or ""), re.A):  # a PDF, or an HTML file run in a sandbox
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


def _removed():
    """The built-in pages the admin deleted (kept so that they are not added again from the seed)."""
    data = ds.read("pages.json", None)
    return list(data.get("removed", [])) if data else []


def all_pages():
    """Every page, in the order of the footer columns."""
    data = ds.read("pages.json", None)
    if not data:
        return _seed()
    pages, gone = data["pages"], set(data.get("removed", []))
    have = {p["id"] for p in pages}
    for i, s in enumerate(_seed()):  # a built-in page that is neither there nor deleted is new
        if s["builtin"] and s["id"] not in have and s["id"] not in gone:
            pages.insert(min(i, len(pages)), s)
    return pages


def columns():
    data = ds.read("pages.json", None)
    return data["columns"] if data and isinstance(data.get("columns"), list) else json.loads(json.dumps(DEFAULT_COLUMNS))


def _places():
    return {TOP, ""} | {c["id"] for c in columns()}


def _write(pages, removed=None, cols=None, menu=None):
    data = ds.read("pages.json", None) or {}
    ds.write("pages.json", {"pages": pages, "removed": sorted(set(_removed() if removed is None else removed)),
                            "columns": columns() if cols is None else cols,
                            "menu": data.get("menu", []) if menu is None else menu})


# The links of the platform in the top menu; the pages placed in the top menu are sorted together with them.
NAV = [("academy", "Academy"), ("simulators", "Simulators"), ("news", "News"), ("community", "Community"),
       ("ai", "AI Assistant"), ("jobs", "Jobs"), ("challenges", "Challenges"),
       ("diamonds", "Rewards & Diamonds"), ("pricing", "Pricing")]
NAV = [x for x in NAV if plans.SELLING or x[0] != "pricing"]
NAV_LABEL = {"#" + k: t for k, t in NAV}
MEMBERS_ONLY = {"#academy", "#simulators", "#community", "#ai", "#jobs", "#challenges", "#diamonds"}   # marked data-members: shown to everyone, members-only pages (js/app.js GUEST_PAGES)


def menu_order(pages=None):
    """The top menu from left to right: "#academy"… for the platform's links, page ids for the pages placed there.
    Stored as "menu" in data/pages.json; a link or page that is not in it yet comes at the end."""
    pages = all_pages() if pages is None else pages
    data = ds.read("pages.json", None) or {}
    keys = list(NAV_LABEL) + [p["id"] for p in pages if p["group"] == TOP]
    saved = [k for k in data.get("menu", []) if k in keys]
    return saved + [k for k in keys if k not in saved]


def save_menu(keys):
    with ds.lock:
        pages = all_pages()
        if not isinstance(keys, list) or sorted(map(str, keys)) != sorted(menu_order(pages)):
            raise ValueError("The top menu has changed. Reload the page and try again.")
        _write(pages, menu=keys)
        return keys


def save_columns(raw):
    """The footer columns, in their order: [{id, names}]. The pages of a column that is removed are put in no menu."""
    with ds.lock:
        if not isinstance(raw, list) or len(raw) > MAX_COLUMNS:
            raise ValueError(f"The footer can have up to {MAX_COLUMNS} columns.")
        cols, seen = [], set()
        for c in raw:
            cid = ds.clean_str((c or {}).get("id"), 40).lower() if isinstance(c, dict) else ""
            if not COL_RE.fullmatch(cid) or cid in seen or cid == TOP:
                raise ValueError("A column has a wrong id. Reload the page and try again.")
            names = {l: ds.clean_str((c.get("names") or {}).get(l), 40) for l in ds.LANGS}
            names = {l: n for l, n in names.items() if n}
            if not names.get("en"):
                raise ValueError("Give every column an English name.")
            seen.add(cid)
            cols.append({"id": cid, "names": names})
        pages = all_pages()
        for p in pages:
            if p["group"] not in seen | {TOP, ""}:
                p["group"] = ""
        _write(pages, cols=cols)
        return cols


def missing():
    """Built-in pages that were deleted and can be brought back."""
    seed = {p["id"]: p for p in _seed()}
    return [{"id": i, "title": (seed[i]["versions"].get("en") or next(iter(seed[i]["versions"].values())))["title"]}
            for i in _removed() if i in seed]


def arrange(order):
    """Footer columns and order: order = [{id, group}] for every page, in the new order."""
    with ds.lock:
        pages = all_pages()
        by_id = {p["id"]: p for p in pages}
        if not isinstance(order, list) or sorted(str(o.get("id")) for o in order if isinstance(o, dict)) != sorted(by_id):
            raise ValueError("The list of pages has changed. Reload the page and try again.")
        out, places = [], _places()
        for o in order:
            p = by_id[o["id"]]
            p["group"] = o.get("group") if o.get("group") in places else p["group"]
            out.append(p)
        _write(out)
        return out


MAX_ITEMS = 150


def _items(raw, name):
    """The questions and answers of one language version of a "faq" page."""
    out = []
    for it in (raw if isinstance(raw, list) else [])[:MAX_ITEMS + 50]:
        if not isinstance(it, dict):
            continue
        q, a = ds.clean_str(it.get("q"), 300), clean(str(it.get("a") or "")[:50000])
        has_a = ds._has_content(a)
        if not q and not has_a:
            continue  # an empty question is not kept
        if not q:
            raise ValueError(f"An answer of the {name} version has no question.")
        if not has_a:
            raise ValueError(f"The question “{q}” of the {name} version has no answer yet.")
        out.append({"q": q, "a": a})
    if not out:
        raise ValueError(f"The {name} version of the page has no question yet.")
    if len(out) > MAX_ITEMS:
        raise ValueError(f"A page can hold up to {MAX_ITEMS} questions.")
    return out


def _versions(raw, kind):
    out = {}
    for lang in ds.LANGS:
        v = (raw or {}).get(lang)
        if not isinstance(v, dict):
            continue
        title, text = ds.clean_str(v.get("title"), 120), clean(str(v.get("html") or "")[:500000])
        has_text = ds._has_content(text)
        items = v.get("items") if kind == "faq" else None
        if not title and not has_text and not any(isinstance(x, dict) and (x.get("q") or x.get("a")) for x in items or []):
            continue  # a version left empty is not kept
        name = ds.LANG_NAMES[lang]
        if not title:
            raise ValueError(f"Give the {name} version of the page a title.")
        if not has_text and kind == "page":
            raise ValueError(f"The {name} version of the page has no text yet.")
        out[lang] = {"title": title, "desc": ds.clean_str(v.get("desc"), 200), "html": text if has_text and kind != "faq" else ""}
        if kind == "faq":  # only questions and answers
            out[lang]["items"] = _items(items, name)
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
        kind = old["kind"] if old else ("faq" if b.get("kind") == "faq" else "page")  # a page keeps its kind
        versions = _versions(b.get("versions"), kind)
        pid = old["id"] if fixed else ds.clean_str(b.get("id"), 40).lower()  # the original pages keep their address
        if not SLUG_RE.fullmatch(pid):
            raise ValueError("Page address: 2–40 lowercase letters, digits or dashes.")
        if pid in RESERVED or any(p["id"] == pid and p is not old for p in pages):
            raise ValueError("Another page already uses this address.")
        if not old and len(pages) >= MAX_PAGES:
            raise ValueError("There are too many pages. Delete one first.")
        page = {"id": pid, "kind": kind, "builtin": fixed, "group": b.get("group") if b.get("group") in _places() else (old["group"] if old else ""),
                "published": bool(b.get("published")), "showDate": bool(b.get("showDate")), "updated": int(time.time()),
                "versions": versions}
        if old:
            pages[pages.index(old)] = page
        else:
            pages.append(page)
        _write(pages)
        return page


def restore(pid):
    """Puts the original text of a built-in page back, or brings a deleted built-in page back (where it first was)."""
    with ds.lock:
        pages, seed = all_pages(), next((p for p in _seed() if p["id"] == pid), None)
        if not seed:
            raise ValueError("This page has no original text.")
        if any(p["id"] == pid for p in pages):
            pages = [seed if p["id"] == pid else p for p in pages]
        else:
            order = [p["id"] for p in _seed()]
            before = order[:order.index(pid)]
            pages.insert(max([i + 1 for i, p in enumerate(pages) if p["id"] in before], default=0), seed)
        _write(pages, [i for i in _removed() if i != pid])
        return seed


def delete(pid):
    with ds.lock:
        pages = all_pages()
        p = next((p for p in pages if p["id"] == pid), None)
        if not p:
            return
        _write([x for x in pages if x is not p], _removed() + ([pid] if p["builtin"] else []))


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
    """Puts the links to the published pages in the top menu (<!--PAGES:top-->) and in the footer columns
    (<!--PAGES:footer-->), and the year. Column names, like page titles, are in every language (data-l)."""
    shown = [p for p in pages if p["published"]]
    by_id = {p["id"]: p for p in shown}
    top = "\n      ".join(f'<a href="#/{k[1:]}"{" data-members" if k in MEMBERS_ONLY else ""}>{esc(NAV_LABEL[k])}</a>'
                          if k in NAV_LABEL else _link(by_id[k], current)
                          for k in menu_order(pages) if k in NAV_LABEL or k in by_id)
    cols = ""
    for c in columns():
        items = "".join(f"<li>{_link(p, current)}</li>" for p in shown if p["group"] == c["id"])
        if items:
            cols += (f'<div><h2 translate="no" data-l="{esc(json.dumps(c["names"], ensure_ascii=False))}">{esc(c["names"]["en"])}</h2>'
                     f'<ul>{items}</ul></div>')
    if not plans.SELLING:
        text = re.sub(r'<li><a href="/?#/pricing">Pricing</a></li>', "", text)
    text = text.replace("<!--PAGES:top-->", top).replace("<!--PAGES:footer-->", cols).replace("<!--SOCIAL-->", social.footer_html())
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


def shell(head, main, lang="en", main_class="wrap", nav=None):
    """A complete page with the top bar and the footer of index.html (used by the news articles, server/news.py).
    head: the <title>, meta and structured data; nav: the platform link of the top menu to mark as open ("#news")."""
    idx, pages = _index(), all_pages()
    root = lambda s: re.sub(r'(href|src)="(assets|css|js)/', r'\1="/\2/', s).replace('href="#/', 'href="/#/')
    part = lambda a, b: root(idx[idx.index(a):idx.index(b)])
    top = root(_fill(part('<header class="topbar">', "</header>"), pages))
    if nav:
        top = top.replace(f'<a href="/#/{nav[1:]}">', f'<a href="/#/{nav[1:]}" class="active" aria-current="page">', 1)
    ver = re.search(r"i18n\.js\?v=(\w+)", idx).group(1)
    scripts = "\n".join(f'<script src="/js/{s}.js?v={ver}"></script>' for s in ("visit", "diamonds", "notify", "usermenu", "richtext", "pages"))   # i18n: in <head> (copied from index.html)
    return f"""<!DOCTYPE html>
<html lang="{esc(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{head}
{part('<link rel="icon"', "</head>")}</head>
<body>
{top}</header>

<main id="app" class="{esc(main_class)}" tabindex="-1">
<button type="button" class="back-btn no-print" id="backBtn" title="Back to the previous page" aria-label="Back to the previous page">←</button>
{main}
</main>

{_fill(part('<footer class="sitefoot"', "</footer>"), pages)}</footer>

<div id="toast" class="toast" role="status" aria-live="polite"></div>
{scripts}
</body>
</html>
"""


def render(pid, drafts=False):
    """The complete page, or None. Every language is in the page; js/pages.js shows the visitor's."""
    pages = all_pages()
    p = next((x for x in pages if x["id"] == pid), None)
    if not p or not (p["published"] or drafts):
        return None
    idx = _index()
    root = lambda s: re.sub(r'(href|src)="(assets|css|js)/', r'\1="/\2/', s).replace('href="#/', 'href="/#/')
    part = lambda a, b: root(idx[idx.index(a):idx.index(b)])
    contact, faq = p["kind"] == "contact", p["kind"] == "faq"
    first = next(iter(p["versions"]))  # English when there is an English version
    arts = []
    for lang, v in p["versions"].items():
        date = f'<p class="page-date">{esc(_date(p["updated"], lang))}</p>' if p["showDate"] else ""
        if faq:
            text = (f'<div class="rich page-intro">{v["html"]}</div>' if v["html"] else "") + '<div class="faq-list">' + "".join(
                f'<details class="faq-item"><summary>{esc(it["q"])}</summary><div class="rich faq-a">{it["a"]}</div></details>'
                for it in v.get("items", [])) + "</div>" + date
        elif contact:
            text = f'<div class="rich page-intro">{v["html"]}</div>'
        else:
            text = f'<div class="card rich">{v["html"]}{date}</div>'
        arts.append(f'<article class="legal{" faq" if faq else ""}" lang="{lang}" translate="no"{"" if lang == first else " hidden"}>\n'
                    f'<div class="page-head"><h1>{esc(v["title"])}</h1></div>\n{text}\n</article>')
    if contact:
        privacy = next((x for x in pages if x["id"] == "privacy" and x["published"]), None)
        arts.append(CONTACT_FORM % (_link(privacy) if privacy else ""))
    v = p["versions"][first]
    plain = html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]*>", " ", v["html"]))).strip()
    ver = re.search(r"i18n\.js\?v=(\w+)", idx).group(1)
    scripts = "\n".join(f'<script src="/js/{s}.js?v={ver}"></script>' for s in ("visit", "diamonds", "notify", "usermenu", "richtext", "pages"))   # i18n: in <head> (copied from index.html)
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
{root(_fill(part('<header class="topbar">', "</header>"), pages, pid))}</header>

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
