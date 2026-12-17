"""The platform's social media links: added, ordered and saved in the admin site (admin.html#/social,
js/admin-social.js), shown as a row of icons in the footer of every page, under the brand (<!--SOCIAL--> in index.html,
filled by pages._fill).

data/social.json: {"links": [{"net": "facebook", "url": "https://…", "name": ""}]}, in the order the admin chose;
"name" is only used by "other" (the admin names the link). The icons are line drawings in the style of the site's
other icons (.ax-ic in css/style.css): one source for the footer and the admin page (GET /api/admin/social).
"""
import re
import urllib.parse
from html import escape

import datastore as ds

# id: (name, inner SVG on a 24×24 grid, drawn with the stroke of .ax-ic; "dot" parts are filled)
NETWORKS = {
    "facebook": ("Facebook", '<circle cx="12" cy="12" r="9.2"/><path d="M15.2 7.6h-1.4a2.4 2.4 0 0 0-2.4 2.4v11.1M9 13.2h5.6"/>'),
    "instagram": ("Instagram", '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="3.9"/>'
                               '<circle cx="16.9" cy="7.1" r=".7" fill="currentColor" stroke="none"/>'),
    "x": ("X (Twitter)", '<path d="M4.5 4h4.2l10.8 16h-4.2z"/><path d="M19.4 4l-6.2 6.9M10.8 13.2 4.6 20"/>'),
    "linkedin": ("LinkedIn", '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/>'
                             '<path d="M8 10.5v6M8 7.6v.01M11.8 16.5v-6M11.8 13.2a2.6 2.6 0 0 1 5.2 0v3.3"/>'),
    "youtube": ("YouTube", '<rect x="2.6" y="5.6" width="18.8" height="12.8" rx="4"/>'
                           '<path d="M10.2 9.4v5.2l4.5-2.6z" fill="currentColor"/>'),
    "tiktok": ("TikTok", '<path d="M13.6 3.8v11a3.6 3.6 0 1 1-3.6-3.6"/><path d="M13.6 3.8a5 5 0 0 0 5 4.4"/>'),
    "snapchat": ("Snapchat", '<path d="M12 3.8c-2.9 0-4.7 2.1-4.7 4.8v2.1l-1.7.5c.3.9 1.1 1.1 1.7 1.3-.5 1.4-1.7 2.5-3.5 3.1'
                             '.4.8 1.4.9 2.1 1l.4 1.3c1-.1 1.7-.2 2.6.3.9.5 1.7 1.1 3.1 1.1s2.2-.6 3.1-1.1c.9-.5 1.6-.4 2.6-.3'
                             'l.4-1.3c.7-.1 1.7-.2 2.1-1-1.8-.6-3-1.7-3.5-3.1.6-.2 1.4-.4 1.7-1.3l-1.7-.5V8.6c0-2.7-1.8-4.8-4.7-4.8z"/>'),
    "github": ("GitHub", '<path d="M15 21.5v-3.5a4.2 4.2 0 0 0-.9-3.1c2.7 0 5.4-1.8 5.4-4.9a4.6 4.6 0 0 0-.9-3.1 4.3 4.3 0 0 0 0-3.1'
                         's-.9 0-2.7 1.3a10.4 10.4 0 0 0-7.2 0C6.9 3.8 6 3.8 6 3.8a4.3 4.3 0 0 0 0 3.1 4.6 4.6 0 0 0-.9 3.1'
                         'c0 3.1 2.7 4.9 5.4 4.9a4.2 4.2 0 0 0-.9 3.1v3.5"/><path d="M9.6 18.3c-3.6 1.6-4-1.6-5.6-1.6"/>'),
    "discord": ("Discord", '<path d="M8.6 6.3a13 13 0 0 0-3.4 1.1C3.3 10.2 2.8 13 3 15.7c1.4 1.1 2.8 1.7 4.2 2.1l.9-1.6'
                           'M15.4 6.3a13 13 0 0 1 3.4 1.1c1.9 2.8 2.4 5.6 2.2 8.3-1.4 1.1-2.8 1.7-4.2 2.1l-.9-1.6'
                           'M7.6 15.4c2.9 1.4 5.9 1.4 8.8 0M8.4 7.8c2.4-.7 4.8-.7 7.2 0"/>'
                           '<circle cx="9.4" cy="12.3" r="1.2" fill="currentColor" stroke="none"/>'
                           '<circle cx="14.6" cy="12.3" r="1.2" fill="currentColor" stroke="none"/>'),
    "telegram": ("Telegram", '<path d="M21 4.2 2.8 11.3l5.6 2.1 2.1 6.4 3.2-3.9 4.9 3.6z"/><path d="m8.4 13.4 9-6.1-6.9 8.2"/>'),
    "whatsapp": ("WhatsApp", '<path d="M4 20l1.3-4.3A8.4 8.4 0 1 1 8.4 18.8z"/>'
                             '<path d="M9.3 8.5c-.4 1.6.4 3.3 1.7 4.6s3 2.1 4.6 1.7l.5-1.6-1.8-.8-.8.8'
                             'c-.9-.4-1.8-1.3-2.2-2.2l.8-.8-.8-1.8z"/>'),
    "pinterest": ("Pinterest", '<circle cx="12" cy="12" r="9.2"/><path d="M10.8 8.6h1.9a2.7 2.7 0 0 1 0 5.4h-1.9M10.8 8.6 9.2 20.6"/>'),
    "reddit": ("Reddit", '<ellipse cx="12" cy="14.2" rx="7.8" ry="5.3"/><path d="M9.6 16.4c1.5.8 3.3.8 4.8 0M12 8.9l1.1-4.6 3.4.8"/>'
                         '<circle cx="18" cy="5.3" r="1.3"/><circle cx="9.2" cy="13.6" r="1" fill="currentColor" stroke="none"/>'
                         '<circle cx="14.8" cy="13.6" r="1" fill="currentColor" stroke="none"/>'),
    "threads": ("Threads", '<path d="M17.6 8.6C16.5 5.4 14.4 4 11.9 4 7.6 4 5 7.2 5 12s2.6 8 6.9 8c3.4 0 6-2 6-4.8 0-2.6-2.2-4.2-5.4-4.2'
                           '-2.3 0-3.8 1.1-3.8 2.6s1.3 2.5 3 2.5c2.4 0 3.8-1.8 3.8-5.2"/>'),
    "twitch": ("Twitch", '<path d="M20.5 3H3.5v14h4.5v3.5l3.5-3.5h4.5l4.5-4.5zM11 11V7.5M15.5 11V7.5"/>'),
    "website": ("Website", '<circle cx="12" cy="12" r="9.2"/><path d="M2.8 12h18.4M12 2.8c2.6 2.6 3.8 5.7 3.8 9.2s-1.2 6.6-3.8 9.2'
                           'c-2.6-2.6-3.8-5.7-3.8-9.2S9.4 5.4 12 2.8z"/>'),
    "email": ("E-mail", '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="m3.8 7 8.2 6.2L20.2 7"/>'),
    "other": ("Other link", '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/>'
                            '<path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
}
MAX = 20   # links in the footer
EMAIL_RE = re.compile(r"[^@\s<>\"']{1,64}@[^@\s<>\"']{1,190}\.[A-Za-z]{2,24}")


def links():
    """The saved links, in the admin's order."""
    return [l for l in ds.read("social.json", {"links": []}).get("links", []) if l.get("net") in NETWORKS]


def _url(net, raw):
    """The link as it is saved: https://… (http:// is allowed) or, for e-mail, mailto:…; ValueError when not valid."""
    v = str(raw or "").strip()
    name = NETWORKS[net][0]
    if net == "email":
        addr = v[7:] if v.lower().startswith("mailto:") else v
        if not EMAIL_RE.fullmatch(addr):
            raise ValueError(f"{name}: enter an e-mail address, like contact@example.com.")
        return "mailto:" + addr
    if v and "://" not in v:
        v = "https://" + v   # "facebook.com/autolaxy" is fine
    u = urllib.parse.urlsplit(v)
    if u.scheme not in ("https", "http") or "." not in u.netloc or re.search(r"[\s<>\"']", v) or len(v) > 500:
        raise ValueError(f"{name}: enter the full address of the page, like https://www.example.com/autolaxy.")
    return v


def clean(raw):
    """The list sent by the admin site, checked: [{net, url, name}] in its order."""
    if not isinstance(raw, list):
        raise ValueError("Send the list of links.")
    if len(raw) > MAX:
        raise ValueError(f"The footer shows at most {MAX} links.")
    out = []
    for i, item in enumerate(raw):
        if not isinstance(item, dict) or item.get("net") not in NETWORKS:
            raise ValueError(f"Link {i + 1}: choose a network.")
        net = item["net"]
        name = " ".join(str(item.get("name") or "").split())[:30] if net == "other" else ""
        if net == "other" and not name:
            raise ValueError(f"Link {i + 1}: give the link a name (it is shown when the mouse is over the icon).")
        out.append({"net": net, "url": _url(net, item.get("url")), "name": name})
    return out


def save(raw):
    with ds.lock:
        ds.write("social.json", {"links": clean(raw)})


def icon(net):
    return f'<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true">{NETWORKS[net][1]}</svg>'


def networks():
    """The networks the admin can choose, with their icon (admin site)."""
    return [{"id": k, "name": n, "svg": icon(k)} for k, (n, _) in NETWORKS.items()]


def footer_html():
    """The row of icons for <!--SOCIAL-->, or nothing when there is no link."""
    items = []
    for l in links():
        name = l["name"] if l["net"] == "other" else NETWORKS[l["net"]][0]
        ext = "" if l["net"] == "email" else ' target="_blank" rel="noopener me"'
        # brand names stay as they are (translate="no"); "Website", "E-mail" and the label of the list are translated
        tr = "" if l["net"] in ("website", "email") else ' translate="no"'
        items.append(f'<li><a href="{escape(l["url"])}"{ext} aria-label="{escape(name)}" title="{escape(name)}"{tr}>'
                     f'{icon(l["net"])}</a></li>')
    if not items:
        return ""
    return f'<ul class="foot-social" aria-label="AUTOLAXY on social media">{"".join(items)}</ul>'
