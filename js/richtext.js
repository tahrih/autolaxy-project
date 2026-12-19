/* AXRich: rich lesson content for admin-made courses.
   - clean(html): allow-list sanitizer. Everything shown to learners passes through it.
   - render(el): draws what lessons store as data: charts (<figure class="ax-chart" data-chart="{…}">),
     videos (ax-video / data-video), PDF documents and interactive HTML files (ax-file / data-file, the url's extension
     says which: an HTML file runs in a sandboxed frame, like the simulators). renderCharts(el) draws only the charts.
   - fromMarkdown(text): the small markdown subset used by older plain-text lessons.
   - editor(host, html, opts): the Word-style editor used in the admin site. */
window.AXRich = (function(){
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const num = (v, unit) => Number(v).toLocaleString("en-GB", { maximumFractionDigits:2 }) + (unit ? (/^[%°]/.test(unit) ? unit : " " + unit) : "");

  /* ================================================================ sanitizer */
  const KEEP = new Set(["P","BR","H2","H3","H4","B","STRONG","I","EM","U","S","STRIKE","SUB","SUP","SPAN","FONT","DIV","BLOCKQUOTE","PRE","CODE",
    "UL","OL","LI","A","IMG","TABLE","THEAD","TBODY","TFOOT","TR","TH","TD","CAPTION","HR","FIGURE","FIGCAPTION","MARK"]);
  const DROP = new Set(["SCRIPT","STYLE","IFRAME","FRAME","OBJECT","EMBED","SVG","MATH","TEMPLATE","NOSCRIPT","TITLE","META","LINK","BASE",
    "BUTTON","INPUT","SELECT","TEXTAREA","FORM","AUDIO","VIDEO","SOURCE","CANVAS","DIALOG"]);
  const RENAME = { H1:"H2", H5:"H4", H6:"H4" };
  const CSS_OK = new Set(["color","background-color","font-family","font-size","font-weight","font-style","text-decoration","text-decoration-line",
    "text-align","width","max-width","float","margin-left","vertical-align"]);
  const safeHref = h => /^(https?:\/\/|mailto:|#\/|\/(?![\/\\])[^\s\\]*$)/i.test(h.trim()) ? h.trim() : null;   // "/about.html": a page of this site
  const safeSrc = s => /^\/uploads\/[\w.-]+$/.test(s) || /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : null;
  function cleanStyle(st, tag){
    return String(st || "").split(";").map(d => {
      const i = d.indexOf(":"); if (i < 0) return "";
      const p = d.slice(0, i).trim().toLowerCase(), v = d.slice(i + 1).trim();
      if ((p === "height" && tag === "TR" && /^\d{1,4}px$/.test(v)) || (p === "margin-right" && (tag === "TABLE" || tag === "IMG") && v === "auto")) return `${p}:${v}`;   // row height, centred table or image
      if (!CSS_OK.has(p) || !v || v.length > 80 || !/^[#\w\s.,%()'"-]+$/.test(v) || /url\(|expression|javascript/i.test(v)) return "";
      return `${p}:${v}`;
    }).filter(Boolean).join(";");
  }
  function cleanChart(json){
    try {
      const c = JSON.parse(json);
      const type = ["column","bar","line","pie"].includes(c.type) ? c.type : "column";
      const rows = (Array.isArray(c.rows) ? c.rows : []).slice(0, 30)
        .map(r => [String(r[0] ?? "").slice(0, 40), Number(r[1])]).filter(r => isFinite(r[1]));
      return JSON.stringify(okSize(c, { type, title:String(c.title || "").slice(0, 120), unit:String(c.unit || "").slice(0, 12), rows }));
    } catch(e){ return null; }
  }
  /* Videos: only YouTube and Vimeo, stored as an ID (never as a free address), so no other site can be embedded. */
  function parseVideo(url){
    const code = url.match(/<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/i);   // the "Embed" code of YouTube or Vimeo works too
    url = (code ? code[1].replace(/&amp;/g, "&") : url).trim().replace(/^\/\//, "https://");
    let u; try { u = new URL(/^https?:\/\//i.test(url.trim()) ? url.trim() : "https://" + url.trim()); } catch(e){ return null; }
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, ""), path = u.pathname.split("/").filter(Boolean);
    const t = u.searchParams.get("t") || u.searchParams.get("start") || (u.hash.match(/t=([\dhms]+)/) || [])[1] || "";
    const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/) || [], start = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
    if (host === "youtu.be") return okVideo({ src:"youtube", id:path[0], start });
    if (host === "youtube.com" || host === "youtube-nocookie.com")
      return okVideo({ src:"youtube", id:u.searchParams.get("v") || (["embed","shorts","live","v"].includes(path[0]) ? path[1] : ""), start });
    if (host === "vimeo.com" || host === "player.vimeo.com"){
      const i = path.findIndex(x => /^\d{6,12}$/.test(x)); if (i < 0) return null;
      return okVideo({ src:"vimeo", id:path[i], hash:u.searchParams.get("h") || path[i + 1] || "", start });   // unlisted videos have a hash
    }
    return null;
  }
  /* Size and place of a video, PDF, HTML file or chart, chosen in the editor: w = width in %, align, h = height of a PDF
     or HTML file in px (none: a PDF gets the default height, an HTML file fits its content). */
  function okSize(from, out){
    const w = Math.round(Number(from.w)), h = Math.round(Number(from.h));
    if (w >= 20 && w < 100) out.w = w;
    if (from.align === "center" || from.align === "right") out.align = from.align;
    if (out.url && h >= 200 && h <= 1600) out.h = h;
    return out;
  }
  function okVideo(v){
    const id = String(v.id || "");
    if (v.src === "youtube" ? !/^[\w-]{11}$/.test(id) : v.src !== "vimeo" || !/^\d{6,12}$/.test(id)) return null;
    const out = { src:v.src, id, title:String(v.title || "").slice(0, 120) };
    if (v.src === "vimeo" && /^[0-9a-f]{6,20}$/i.test(v.hash || "")) out.hash = v.hash;
    const start = Math.floor(Number(v.start)); if (start > 0 && start < 86400) out.start = start;
    return okSize(v, out);
  }
  function okFile(f){
    if (!/^\/uploads\/[\w.-]+\.(pdf|html)$/.test(String(f.url || ""))) return null;   // same rule as _figure in server/pages.py
    return okSize(f, { url:f.url, title:String(f.title || "").slice(0, 120), size:Math.max(0, Math.floor(Number(f.size)) || 0) });
  }
  const readJson = s => { try { return JSON.parse(s) || {}; } catch(e){ return {}; } };
  function walk(node){
    [...node.childNodes].forEach(n => {
      if (n.nodeType === 8){ n.remove(); return; }           // comments
      if (n.nodeType !== 1) return;                           // text stays
      let tag = n.tagName.toUpperCase();
      if (DROP.has(tag)){ n.remove(); return; }
      if (RENAME[tag]){ const r = n.ownerDocument.createElement(RENAME[tag]); while (n.firstChild) r.appendChild(n.firstChild); n.replaceWith(r); n = r; tag = r.tagName; }
      if (!KEEP.has(tag)){ walk(n); n.replaceWith(...n.childNodes); return; }   // unknown tag: keep its content
      const keep = {};
      const st = cleanStyle(n.getAttribute("style"), tag); if (st) keep.style = st;
      if (tag === "A"){ const h = safeHref(n.getAttribute("href") || ""); if (h){ keep.href = h; if (!/^[#\/]/.test(h)){ keep.target = "_blank"; keep.rel = "noopener noreferrer"; } } }
      if (tag === "IMG"){
        const s = safeSrc(n.getAttribute("src") || ""); if (!s){ n.remove(); return; }
        keep.src = s; keep.alt = (n.getAttribute("alt") || "").slice(0, 200); keep.loading = "lazy";
      }
      if (tag === "TD" || tag === "TH") ["colspan","rowspan"].forEach(a => { const v = n.getAttribute(a); if (/^\d{1,2}$/.test(v || "")) keep[a] = v; });
      if (tag === "OL" && /^\d{1,4}$/.test(n.getAttribute("start") || "")) keep.start = n.getAttribute("start");
      if (tag === "FONT"){
        const f = n.getAttribute("face"), s = n.getAttribute("size"), c = n.getAttribute("color");
        if (f && /^[\w\s,'"-]{1,80}$/.test(f)) keep.face = f;
        if (/^[1-7]$/.test(s || "")) keep.size = s;
        if (c && /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i.test(c)) keep.color = c;
      }
      if (tag === "FIGURE" && n.classList.contains("ax-chart")){
        const d = cleanChart(n.getAttribute("data-chart") || "");
        if (!d){ n.remove(); return; }
        keep.class = "ax-chart"; keep["data-chart"] = d;
        n.innerHTML = "";                                        // drawn again by renderCharts
      }
      if (tag === "FIGURE" && (n.classList.contains("ax-video") || n.classList.contains("ax-file"))){
        const video = n.classList.contains("ax-video"), attr = video ? "data-video" : "data-file";
        const d = (video ? okVideo : okFile)(readJson(n.getAttribute(attr)));
        if (!d){ n.remove(); return; }
        keep.class = video ? "ax-video" : "ax-file"; keep[attr] = JSON.stringify(d);
        n.textContent = d.title;                                 // found by the search; drawn again by renderMedia
      }
      [...n.attributes].forEach(a => n.removeAttribute(a.name));
      Object.entries(keep).forEach(([k, v]) => n.setAttribute(k, v));
      walk(n);
    });
  }
  function clean(html){
    const doc = new DOMParser().parseFromString(`<body>${html || ""}</body>`, "text/html");
    walk(doc.body);
    return doc.body.innerHTML;
  }

  /* ================================================================ markdown subset (older lessons) */
  function fromMarkdown(src){
    const inline = s => esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\[([^\]]+)\]\((#\/[\w\/-]*|https?:\/\/[^\s)]+)\)/g, (m, t, u) => `<a href="${u}"${u.startsWith("http") ? ' target="_blank" rel="noopener"' : ""}>${t}</a>`);
    const out = []; let list = null;
    const close = () => { if (list){ out.push(`</${list}>`); list = null; } };
    String(src || "").split(/\r?\n/).forEach(line => {
      const t = line.trim(); let m;
      if (!t){ close(); return; }
      if ((m = t.match(/^#{2,3}\s+(.*)/))){ close(); out.push(`<h3>${inline(m[1])}</h3>`); return; }
      if ((m = t.match(/^[-*]\s+(.*)/))){ if (list !== "ul"){ close(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(m[1])}</li>`); return; }
      if ((m = t.match(/^\d+[.)]\s+(.*)/))){ if (list !== "ol"){ close(); out.push("<ol>"); list = "ol"; } out.push(`<li>${inline(m[1])}</li>`); return; }
      close(); out.push(`<p>${inline(t)}</p>`);
    });
    close();
    return out.join("");
  }

  /* ================================================================ charts */
  // Single-series charts use the brand teal; pie slices use a fixed categorical order (never cycled — extra slices fold into "Other").
  const CAT = ["#338ced","#e76624","#00a888","#d28e05","#e24d8b","#0aac23","#9887ef","#eb6263"];
  function nice(max, ticks = 4){
    if (max <= 0) return { max:1, step:1 };
    const raw = max / ticks, p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw);
    return { max: Math.ceil(max / step) * step, step };
  }
  const short = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
  function chartSvg(c){
    const rows = c.rows.length ? c.rows : [["", 0]], u = c.unit;
    if (c.type === "pie"){
      let data = rows.filter(r => r[1] > 0);
      if (data.length > 8){ const rest = data.slice(7).reduce((s, r) => s + r[1], 0); data = data.slice(0, 7).concat([["Other", rest]]); }
      const total = data.reduce((s, r) => s + r[1], 0) || 1, R = 100, r0 = 58, cx = 120, cy = 120;
      let a = -Math.PI / 2;
      const arcs = data.map((d, i) => {
        const a2 = a + d[1] / total * Math.PI * 2, large = a2 - a > Math.PI ? 1 : 0;
        const P = (ang, rad) => `${(cx + rad * Math.cos(ang)).toFixed(2)},${(cy + rad * Math.sin(ang)).toFixed(2)}`;
        const path = data.length === 1 ? `M${cx - R},${cy}A${R},${R} 0 1 1 ${cx + R},${cy}A${R},${R} 0 1 1 ${cx - R},${cy}M${cx - r0},${cy}A${r0},${r0} 0 1 0 ${cx + r0},${cy}A${r0},${r0} 0 1 0 ${cx - r0},${cy}Z`
          : `M${P(a, R)}A${R},${R} 0 ${large} 1 ${P(a2, R)}L${P(a2, r0)}A${r0},${r0} 0 ${large} 0 ${P(a, r0)}Z`;
        a = a2;
        return `<path d="${path}" fill="${CAT[i]}" class="axc-slice"><title>${esc(d[0])}: ${esc(num(d[1], u))} (${Math.round(d[1] / total * 100)}%)</title></path>`;
      }).join("");
      const legend = data.map((d, i) => `<g transform="translate(260,${30 + i * 26})"><rect width="12" height="12" rx="3" fill="${CAT[i]}"/>
        <text x="20" y="10.5" class="axc-txt">${esc(short(d[0], 22))}</text><text x="330" y="10.5" text-anchor="end" class="axc-val">${esc(num(d[1], u))} · ${Math.round(d[1] / total * 100)}%</text></g>`).join("");
      return `<svg viewBox="0 0 600 ${Math.max(240, 40 + data.length * 26)}" role="img" aria-label="${esc(c.title || "Pie chart")}">${arcs}${legend}</svg>`;
    }
    const max0 = Math.max(0, ...rows.map(r => r[1])), { max, step } = nice(max0);
    if (c.type === "bar"){   // horizontal bars
      const rowH = 30, W = 600, H = rows.length * rowH + 10, lx = 160, iw = W - lx - 70;
      return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.title || "Bar chart")}">
        <line x1="${lx}" x2="${lx}" y1="0" y2="${H - 6}" class="axc-base"/>
        ${rows.map((r, i) => { const w = Math.max(r[1] > 0 ? 2 : 0, r[1] / max * iw), y = 6 + i * rowH;
          return `<g><title>${esc(r[0])}: ${esc(num(r[1], u))}</title>
            <text x="${lx - 8}" y="${y + 13}" text-anchor="end" class="axc-txt">${esc(short(r[0], 24))}</text>
            <path d="M${lx},${y + 2}h${Math.max(0, w - 4)}a4,4 0 0 1 4,4v10a4,4 0 0 1 -4,4h-${Math.max(0, w - 4)}z" class="axc-mark"/>
            <text x="${lx + w + 6}" y="${y + 15}" class="axc-val">${esc(num(r[1], u))}</text></g>`; }).join("")}</svg>`;
    }
    const W = 600, H = 300, m = { l:52, r:16, t:22, b:44 }, iw = W - m.l - m.r, ih = H - m.t - m.b, n = rows.length;
    const y = v => m.t + ih - v / max * ih;
    let grid = "";
    for (let v = 0; v <= max + 1e-9; v += step)
      grid += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" class="${v ? "axc-grid" : "axc-base"}"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end" class="axc-tick">${esc(num(+v.toFixed(6)))}</text>`;
    const every = Math.ceil(n / 10);
    if (c.type === "line"){
      const x = i => m.l + (n === 1 ? iw / 2 : i * iw / (n - 1));
      const pts = rows.map((r, i) => [x(i), y(r[1])]);
      const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join("");
      const last = pts[n - 1];
      return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.title || "Line chart")}">${grid}
        <path d="${d}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z" class="axc-area"/><path d="${d}" class="axc-line"/>
        ${rows.map((r, i) => `<g><title>${esc(r[0])}: ${esc(num(r[1], u))}</title><circle cx="${pts[i][0]}" cy="${pts[i][1]}" r="4" class="axc-dot"/><circle cx="${pts[i][0]}" cy="${pts[i][1]}" r="12" fill="transparent"/></g>`).join("")}
        <text x="${Math.min(last[0], W - m.r)}" y="${last[1] - 10}" text-anchor="end" class="axc-val">${esc(num(rows[n - 1][1], u))}</text>
        ${rows.map((r, i) => i % every === 0 || i === n - 1 ? `<text x="${x(i)}" y="${H - m.b + 18}" text-anchor="${n > 1 && i === 0 ? "start" : n > 1 && i === n - 1 ? "end" : "middle"}" class="axc-tick">${esc(short(r[0], 12))}</text>` : "").join("")}</svg>`;
    }
    // column (vertical bars)
    const band = iw / n, bw = Math.min(36, band * .62);
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.title || "Column chart")}">${grid}
      ${rows.map((r, i) => { const h = Math.max(r[1] > 0 ? 2 : 0, r[1] / max * ih), x0 = m.l + i * band + (band - bw) / 2, y0 = m.t + ih - h, rr = Math.min(4, h);
        return `<g><title>${esc(r[0])}: ${esc(num(r[1], u))}</title>
          <path d="M${x0},${m.t + ih}v-${Math.max(0, h - rr)}a${rr},${rr} 0 0 1 ${rr},-${rr}h${bw - 2 * rr}a${rr},${rr} 0 0 1 ${rr},${rr}v${Math.max(0, h - rr)}z" class="axc-mark"/>
          ${n <= 12 ? `<text x="${x0 + bw / 2}" y="${y0 - 6}" text-anchor="middle" class="axc-val">${esc(num(r[1], u))}</text>` : ""}
          ${i % every === 0 ? `<text x="${x0 + bw / 2}" y="${H - m.b + 18}" text-anchor="middle" class="axc-tick">${esc(short(r[0], Math.max(6, Math.floor(band / 7))))}</text>` : ""}</g>`; }).join("")}</svg>`;
  }
  function drawChart(fig){
    let c; try { c = JSON.parse(fig.getAttribute("data-chart")); } catch(e){ return; }
    fit(fig, okSize(c, {}));
    fig.innerHTML = `${c.title ? `<figcaption class="axc-title">${esc(c.title)}</figcaption>` : ""}${chartSvg(c)}
      <details class="axc-data"><summary>Show the data</summary><table><tr><th>${c.type === "line" ? "Point" : "Item"}</th><th class="num">Value${c.unit ? ` (${esc(c.unit)})` : ""}</th></tr>
      ${c.rows.map(r => `<tr><td>${esc(r[0])}</td><td class="num">${esc(num(r[1]))}</td></tr>`).join("")}</table></details>`;
  }
  function renderCharts(el){ (el || document).querySelectorAll("figure.ax-chart").forEach(drawChart); }

  /* ================================================================ videos and PDF documents */
  const T = (s, ...a) => window.I18N ? I18N.t(s, ...a) : a.reduce((o, v, i) => o.replace(`{${i}}`, v), s);   // the page translator skips lessons
  const SITE = { youtube:"YouTube", vimeo:"Vimeo" };
  const watchUrl = v => v.src === "youtube" ? `https://www.youtube.com/watch?v=${v.id}${v.start ? `&t=${v.start}s` : ""}`
    : `https://vimeo.com/${v.id}${v.hash ? "/" + v.hash : ""}${v.start ? `#t=${v.start}s` : ""}`;
  const embedUrl = v => v.src === "youtube" ? `https://www.youtube-nocookie.com/embed/${v.id}?rel=0&hl=${document.documentElement.lang || "en"}${v.start ? `&start=${v.start}` : ""}`
    : `https://player.vimeo.com/video/${v.id}?dnt=1${v.hash ? `&h=${v.hash}` : ""}${v.start ? `#t=${v.start}s` : ""}`;
  const fileSize = n => { const mb = n / 1048576, o = { maximumFractionDigits:1 }, l = document.documentElement.lang || "en";
    return !n ? "" : mb >= 1 ? mb.toLocaleString(l, o) + " MB" : Math.max(1, Math.round(n / 1024)).toLocaleString(l) + " KB"; };
  function fit(fig, d){
    d.w ? fig.style.setProperty("--w", d.w + "%") : fig.style.removeProperty("--w");
    d.h ? fig.style.setProperty("--h", d.h + "px") : fig.style.removeProperty("--h");
    if (d.align) fig.dataset.align = d.align; else delete fig.dataset.align;
    const f = fig.querySelector("iframe.axh-frame");   // an HTML file: a height chosen in the editor, or its content's
    if (f) f.style.height = !d.h && f.dataset.fit ? f.dataset.fit + "px" : "";
  }
  /* The same figure is not drawn twice: drawing again would reload its player. */
  const drawn = (fig, d, editing) => { fit(fig, d); const key = [JSON.stringify({ ...d, w:0, h:0, align:0 }), !!editing, document.documentElement.lang].join("|");
    if (fig._ax === key && fig.querySelector("iframe, .axf-row")) return true; fig._ax = key; return false; };
  /* The player itself is part of the lesson (YouTube's no-cookie address). It is loaded when the reader scrolls near it. */
  function drawVideo(fig, editing){
    const v = okVideo(readJson(fig.getAttribute("data-video"))); if (!v || drawn(fig, v, editing)) return;
    const link = editing ? "" : `<a href="${esc(watchUrl(v))}" target="_blank" rel="noopener">${esc(T("Open on {0}", SITE[v.src]))} ↗</a>`;
    const cap = [v.title ? `<b>${esc(v.title)}</b>` : "", link].filter(Boolean).join(" · ");
    fig.innerHTML = `<iframe class="axv-box" title="${esc(v.title || T("Video"))}" loading="lazy" allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen
      referrerpolicy="strict-origin-when-cross-origin" src="${esc(embedUrl(v))}"></iframe>${cap ? `<figcaption>${cap}</figcaption>` : ""}`;
  }
  /* An interactive HTML file (a graph, a histogram, a small simulation…) made by the admin. It runs in a sandboxed frame,
     in an origin of its own, like the simulators: it never sees the learner's account (server.py sends it with the same
     sandbox, also when it is opened directly). js/sim-frame.js, added by the server, reports its height (the frame
     fits it unless the editor set one), gives it the language and theme, and keeps localStorage in memory. */
  const SANDBOX = "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock";   // = SIM_SANDBOX in server.py
  const isHtml = d => /\.html$/.test(d.url);
  const theme = () => window.AXTheme ? AXTheme.get() : "dark";
  const htmlSrc = d => `${d.url}?lang=${encodeURIComponent(document.documentElement.lang || "en")}&theme=${theme()}`;
  function drawHtml(fig, d, editing){
    const name = d.title || T("Interactive content");
    fig.classList.add("ax-html");
    fig.innerHTML = `<iframe class="axh-frame" title="${esc(name)}" loading="lazy" sandbox="${SANDBOX}" allow="fullscreen" allowfullscreen
        referrerpolicy="same-origin" src="${esc(htmlSrc(d))}"></iframe>
      ${editing ? "" : `<figcaption>${d.title ? `<b>${esc(d.title)}</b>` : ""}<span class="axh-btns">
        <button type="button" class="ghost small" data-axh="full">⛶ ${esc(T("Full screen"))}</button>
        <a class="btn ghost small" href="${esc(htmlSrc(d))}" target="_blank" rel="noopener">${esc(T("Open in a new tab"))} ↗</a></span></figcaption>`}`;
    fit(fig, d);
    const b = fig.querySelector('[data-axh="full"]'), f = fig.querySelector("iframe");
    if (b) b.onclick = () => { if (f.requestFullscreen) f.requestFullscreen().catch(() => window.open(htmlSrc(d), "_blank", "noopener")); else window.open(htmlSrc(d), "_blank", "noopener"); };
  }
  if (!window.__axHtmlFrames){
    window.__axHtmlFrames = true;
    const frames = () => document.querySelectorAll("figure.ax-file iframe.axh-frame");
    addEventListener("message", e => {
      const m = e.data; if (!m || m.autolaxy !== "height") return;
      const f = [...frames()].find(x => x.contentWindow === e.source); if (!f) return;
      const h = Math.round(+m.height); if (!(h > 0)) return;
      f.dataset.fit = Math.min(Math.max(h, 120), 3000);                                    // a page made of 100vh would grow forever
      const fig = f.closest("figure"); fit(fig, okSize(readJson(fig.getAttribute("data-file")), { url:"x" }));
    });
    addEventListener("ax-theme", () => frames().forEach(f => { if (f.contentWindow) f.contentWindow.postMessage({ autolaxy:"theme", theme:theme() }, "*"); }));
  }
  /* The document is open inside the lesson. Most phones cannot show a PDF in a page: they get the buttons only. */
  function drawFile(fig, editing){
    const d = okFile(readJson(fig.getAttribute("data-file"))); if (!d || drawn(fig, d, editing)) return;
    if (isHtml(d)) return drawHtml(fig, d, editing);
    const name = d.title || T("PDF document"), save = name.replace(/[\\/:*?"<>|]+/g, " ").trim().replace(/\.pdf$/i, "") + ".pdf";
    const inline = navigator.pdfViewerEnabled !== false;
    const show = () => { const f = document.createElement("iframe"); f.title = name; f.loading = "lazy"; f.src = d.url + "#navpanes=0&view=FitH"; fig.appendChild(f); };
    fig.innerHTML = `<div class="axf-row"><span class="axf-ic" aria-hidden="true">PDF</span>
        <span class="axf-name"><b>${esc(name)}</b><small>${esc([T("PDF document"), fileSize(d.size)].filter(Boolean).join(" · "))}</small></span>
        ${editing ? "" : `<span class="axf-btns">${inline ? `<button type="button" class="ghost small" aria-expanded="true">${esc(T("Close"))}</button>` : ""}
          <a class="btn ghost small" href="${esc(d.url)}" target="_blank" rel="noopener">${esc(T("Open in a new tab"))}</a>
          <a class="btn ghost small" href="${esc(d.url)}" download="${esc(save)}">${esc(T("Download"))}</a></span>`}</div>`;
    if (inline) show();
    const b = fig.querySelector("button");
    if (b) b.onclick = () => {
      const open = fig.querySelector("iframe");
      if (open) open.remove(); else show();
      b.textContent = T(open ? "Read here" : "Close"); b.setAttribute("aria-expanded", String(!open));
    };
  }
  function renderMedia(el, editing){
    (el || document).querySelectorAll("figure.ax-video").forEach(f => drawVideo(f, editing));
    (el || document).querySelectorAll("figure.ax-file").forEach(f => drawFile(f, editing));
  }
  function render(el){ renderCharts(el); renderMedia(el); }

  /* ================================================================ editor */
  function editor(host, html, opts = {}){
    const ui = `
      <div class="rte">
        <div class="rte-bar" role="toolbar" aria-label="Formatting">
          <span class="rte-grp"><button type="button" data-c="undo" title="Undo (Ctrl+Z)">↶</button><button type="button" data-c="redo" title="Redo (Ctrl+Y)">↷</button></span>
          <span class="rte-grp">
            <select data-s="block" title="Paragraph style" aria-label="Paragraph style">
              <option value="p">Normal text</option><option value="h2">Title 1</option><option value="h3">Title 2</option><option value="h4">Title 3</option>
              <option value="blockquote">Quote</option><option value="pre">Code</option></select>
            <select data-s="font" title="Font" aria-label="Font">
              <option value="">Font</option><option value="system-ui, sans-serif">Sans</option><option value="Georgia, serif">Serif</option><option value="Consolas, monospace">Monospace</option></select>
            <select data-s="size" title="Text size" aria-label="Text size">
              <option value="">Size</option><option value="2">Small</option><option value="3">Normal</option><option value="4">Large</option><option value="5">Larger</option><option value="6">Huge</option></select>
          </span>
          <span class="rte-grp"><button type="button" data-c="bold" title="Bold (Ctrl+B)"><b>B</b></button><button type="button" data-c="italic" title="Italic (Ctrl+I)"><i>I</i></button>
            <button type="button" data-c="underline" title="Underline (Ctrl+U)"><u>U</u></button><button type="button" data-c="strikeThrough" title="Strikethrough"><s>S</s></button>
            <button type="button" data-c="superscript" title="Superscript">x²</button><button type="button" data-c="subscript" title="Subscript">x₂</button></span>
          <span class="rte-grp"><label class="rte-color" title="Text colour">A<input type="color" data-k="foreColor" value="#1de9c3" aria-label="Text colour"></label>
            <label class="rte-color hl" title="Highlight">▮<input type="color" data-k="hiliteColor" value="#f2b53a" aria-label="Highlight colour"></label></span>
          <span class="rte-grp"><button type="button" data-c="justifyLeft" title="Align left">⯇</button><button type="button" data-c="justifyCenter" title="Centre">≡</button>
            <button type="button" data-c="justifyRight" title="Align right">⯈</button><button type="button" data-c="justifyFull" title="Justify">☰</button></span>
          <span class="rte-grp"><button type="button" data-c="insertUnorderedList" title="Bulleted list">• List</button><button type="button" data-c="insertOrderedList" title="Numbered list">1. List</button>
            <button type="button" data-c="outdent" title="Decrease indent">⇤</button><button type="button" data-c="indent" title="Increase indent">⇥</button></span>
          <span class="rte-grp"><button type="button" data-x="link" title="Link">🔗</button><button type="button" data-x="image" title="Insert image">🖼 Image</button>
            <button type="button" data-x="video" title="Insert a YouTube or Vimeo video">▶ Video</button><button type="button" data-x="pdf" title="Insert a PDF document">📄 PDF</button>
            <button type="button" data-x="html" title="Insert an interactive HTML file: a graph, a histogram, a small simulation…">🧩 HTML</button>
            <button type="button" data-x="table" title="Insert table">▦ Table</button><button type="button" data-x="chart" title="Insert chart">📊 Chart</button>
            <button type="button" data-c="insertHorizontalRule" title="Horizontal line">―</button><button type="button" data-c="removeFormat" title="Clear formatting">⌫ Clear</button></span>
          <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden data-file>
        </div>
        <div class="rte-ctx" hidden></div>
        <div class="rte-doc lesson-body rich" contenteditable="true" spellcheck="true" aria-label="Lesson content" role="textbox" aria-multiline="true"></div>
        <div class="rte-foot"><span data-wc></span><span class="muted">Tip: paste from Word keeps headings, bold, lists and tables. Drag images, PDF and HTML files in.</span></div>
      </div>`;
    host.innerHTML = ui;
    const root = host.querySelector(".rte"), doc = root.querySelector(".rte-doc"), ctx = root.querySelector(".rte-ctx");
    const fileIn = root.querySelector("[data-file]");
    doc.innerHTML = clean(html) || "<p><br></p>";
    const FIGS = "figure.ax-chart, figure.ax-video, figure.ax-file";
    const isBlank = n => !!n && n.nodeType === 1 && /^(P|DIV)$/.test(n.tagName) && !n.textContent.replace(/[\s\u200b]/g, "") && !n.querySelector("img, figure, table, hr, iframe");
    const isFig = n => !!n && n.nodeType === 1 && n.matches(FIGS);
    const near = (n, side) => { let s = n[side]; while (s && s.nodeType === 3 && !s.data.trim()) s = s[side]; return s; };   // skips spaces between tags
    /* A video, PDF or chart is a block of its own: taken out of the paragraph it was inserted in (which is split around it). */
    function hoist(f){
      for (let p = f.parentElement; p && p !== doc && p.matches("p,div,h2,h3,h4,pre,span,font,b,strong,i,em,u,s,a"); p = f.parentElement){
        const rest = p.cloneNode(false); while (f.nextSibling) rest.appendChild(f.nextSibling);
        p.after(f);
        if (rest.textContent.trim() || rest.querySelector("img, figure")) f.after(rest);
        if (!p.textContent.trim() && !p.querySelector("img, figure")) p.remove();
      }
    }
    const line = () => { const p = document.createElement("p"); p.innerHTML = "<br>"; return p; };
    /* Draws the figures, and keeps an empty line where the writer could otherwise not put the cursor: before a figure that
       comes first, after one that comes last, between two figures. html() takes these lines out again. */
    const prepFigures = () => {
      doc.querySelectorAll(FIGS).forEach(hoist);
      renderCharts(doc); renderMedia(doc, true);
      doc.querySelectorAll(FIGS).forEach(f => {
        f.setAttribute("contenteditable", "false"); f.setAttribute("draggable", "true");
        if (!near(f, "previousSibling")) f.before(line());
        const n = near(f, "nextSibling"); if (!n || isFig(n)) f.after(line());
      });
    };
    prepFigures();
    let range = null, selected = null, changed = () => {}, gripFor = null;
    const grip = document.createElement("div"); grip.className = "rte-grip"; grip.hidden = true;
    grip.innerHTML = `<i data-g="m" title="Select the whole table">✥</i><i data-g="w" title="Drag to change the size"></i><i data-g="h" title="Drag to change the height"></i><span hidden></span>`; root.appendChild(grip);
    const exec = (c, v) => { restore(); document.execCommand("styleWithCSS", false, true); document.execCommand(c, false, v); doc.focus(); save(); fire(); };
    const save = () => { const s = getSelection(); if (s.rangeCount && doc.contains(s.getRangeAt(0).commonAncestorContainer)) range = s.getRangeAt(0).cloneRange(); };
    const restore = () => { doc.focus(); const s = getSelection();
      if (!range || !doc.contains(range.commonAncestorContainer)){ range = document.createRange(); range.selectNodeContents(doc.lastElementChild || doc); range.collapse(false); }   // never clicked in the text: at the end
      s.removeAllRanges(); s.addRange(range); };
    const fire = () => { wc(); placeGrip(); changed(); };
    const wc = () => { const t = doc.innerText.trim(); root.querySelector("[data-wc]").textContent = `${t ? t.split(/\s+/).length : 0} words`; };
    const insertHTML = h => { restore(); document.execCommand("insertHTML", false, h); prepFigures(); save(); fire(); };

    root.querySelectorAll("[data-c]").forEach(b => { b.onmousedown = e => e.preventDefault(); b.onclick = () => {
      const a = { justifyLeft:"left", justifyCenter:"center", justifyRight:"right", justifyFull:"" }[b.dataset.c];
      if (a === undefined || !selected) return exec(b.dataset.c);
      if (a) place(selected, a);                                                         // the selected image, table, video, PDF or chart, not the text
    }; });
    root.querySelector('[data-s="block"]').onchange = e => { exec("formatBlock", `<${e.target.value}>`); };
    root.querySelector('[data-s="font"]').onchange = e => { if (e.target.value) exec("fontName", e.target.value); e.target.value = ""; };
    root.querySelector('[data-s="size"]').onchange = e => { if (e.target.value) exec("fontSize", e.target.value); e.target.value = ""; };
    root.querySelectorAll("[data-k]").forEach(inp => inp.onchange = () => exec(inp.dataset.k, inp.value));
    document.addEventListener("selectionchange", save);
    doc.addEventListener("input", fire);
    doc.addEventListener("keyup", syncBlock); doc.addEventListener("mouseup", syncBlock);
    function syncBlock(){
      const s = getSelection(); if (!s.rangeCount) return;
      let n = s.anchorNode; n = n && n.nodeType === 3 ? n.parentNode : n;
      const b = n && n.closest && n.closest("h2,h3,h4,blockquote,pre,p,li,td,th");
      const v = b ? b.tagName.toLowerCase() : "p";
      root.querySelector('[data-s="block"]').value = ["h2","h3","h4","blockquote","pre"].includes(v) ? v : "p";
      showCtx();
    }

    // ---- links
    root.querySelector('[data-x="link"]').onmousedown = e => e.preventDefault();
    root.querySelector('[data-x="link"]').onclick = () => {
      const url = prompt("Link address (https://…, or a page of this site: /about.html, #/course/…):", "https://");
      if (!url) return;
      if (!safeHref(url)) return alert("Use an address that starts with https://, http://, mailto:, / or #/");
      if (range && range.collapsed) insertHTML(`<a href="${esc(url)}">${esc(url)}</a>`); else exec("createLink", url);
    };

    // ---- images
    const upload = async file => {
      if (!opts.upload) return;
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return alert("Use a PNG, JPEG, GIF or WebP image.");
      if (file.size > 8 * 1024 * 1024) return alert("The image is larger than 8 MB.");
      try { const url = await opts.upload(file); insertHTML(`<img src="${esc(url)}" alt="" style="max-width:100%">`); }
      catch(e){ alert(e.message); }
    };
    root.querySelector('[data-x="image"]').onmousedown = e => e.preventDefault();
    root.querySelector('[data-x="image"]').onclick = () => fileIn.click();
    fileIn.onchange = () => { [...fileIn.files].forEach(upload); fileIn.value = ""; };

    // ---- videos
    /* Inserted where the cursor is, then selected, so the buttons to move or edit it are at hand. */
    const insertFigure = (kind, data) => {
      const before = new Set(doc.querySelectorAll(FIGS));
      insertHTML(`<figure class="ax-${kind}" data-${kind}="${esc(JSON.stringify(data))}"></figure><p><br></p>`);
      const f = [...doc.querySelectorAll(FIGS)].find(x => !before.has(x)); if (!f) return;
      if (isBlank(near(f, "nextSibling")) && near(near(f, "nextSibling"), "nextSibling") && !isFig(near(near(f, "nextSibling"), "nextSibling"))) near(f, "nextSibling").remove();   // the text goes on below
      select(f); showCtx(); f.scrollIntoView({ block:"nearest" });
    };
    const videoDialog = (v, onSave) => dialog(`<h3>${v ? "Edit video" : "Insert a video"}</h3>
        <label>YouTube or Vimeo link, or embed code<input name="vurl" required maxlength="2000" value="${v ? esc(watchUrl(v)) : ""}" placeholder="https://www.youtube.com/watch?v=…  or  https://vimeo.com/…"></label>
        <p class="small muted" data-msg style="margin:.3rem 0 .8rem">Paste the link, or the code from YouTube’s Share › Embed. The video plays inside the lesson.</p>
        <label>Title shown to learners<input name="vtitle" maxlength="120" value="${v ? esc(v.title) : ""}" placeholder="e.g. How CAN arbitration works"></label>`,
      f => onSave({ ...parseVideo(f.vurl.value), title:f.vtitle.value.trim() }), v ? "Update video" : "Insert video", f => {
        const msg = f.querySelector("[data-msg]");
        const check = () => {
          const p = parseVideo(f.vurl.value);
          f.vurl.setCustomValidity(p || !f.vurl.value ? "" : "Use the link of a YouTube or Vimeo video.");
          msg.textContent = p ? `✓ ${SITE[p.src]} video found${p.start ? `, starts at ${Math.floor(p.start / 60)}:${String(p.start % 60).padStart(2, "0")}` : ""}.`
            : f.vurl.value ? "This is not a link to a YouTube or Vimeo video." : "Paste the link, or the code from YouTube’s Share › Embed. The video plays inside the lesson.";
        };
        f.vurl.oninput = check; check();
      });
    root.querySelector('[data-x="video"]').onmousedown = e => e.preventDefault();
    root.querySelector('[data-x="video"]').onclick = () => { save(); videoDialog(null, v => insertFigure("video", v)); };

    // ---- PDF documents
    const isPdf = f => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    const uploadPdf = async (file, title) => {
      if (!opts.upload) return;
      if (file.size > 25 * 1024 * 1024) return alert("The PDF is larger than 25 MB.");
      if (window.toast) toast("Uploading the PDF…");
      try { const url = await opts.upload(file); insertFigure("file", { url, title:title || file.name.replace(/\.pdf$/i, ""), size:file.size }); if (window.toast) toast("PDF added"); }
      catch(e){ alert(e.message); }
    };
    const pdfDialog = (d, onSave) => dialog(`<h3>${d ? "Edit PDF" : "Insert a PDF document"}</h3>
        ${d ? "" : `<label>PDF file (up to 25 MB)<input type="file" name="pfile" accept="application/pdf,.pdf" required></label>`}
        <label>Title shown to learners<input name="ptitle" maxlength="120" value="${d ? esc(d.title) : ""}" placeholder="e.g. CAN frame format, summary sheet"></label>`,
      onSave, d ? "Update" : "Insert PDF", f => {
        if (f.pfile) f.pfile.onchange = () => {
          const x = f.pfile.files[0];
          f.pfile.setCustomValidity(!x || isPdf(x) ? "" : "Choose a PDF file.");
          if (x && !f.ptitle.value) f.ptitle.value = x.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").slice(0, 120);
        };
      });
    root.querySelector('[data-x="pdf"]').onmousedown = e => e.preventDefault();
    root.querySelector('[data-x="pdf"]').onclick = () => { save(); pdfDialog(null, f => uploadPdf(f.pfile.files[0], f.ptitle.value.trim())); };

    // ---- interactive HTML files: one file with its own styles and scripts, run in a sandboxed frame (drawHtml)
    const MAX_HTML = 10 * 1024 * 1024;   // = MAX_LESSON_HTML in server/datastore.py
    const isHtmlFile = f => /^text\/html$/.test(f.type) || /\.html?$/i.test(f.name);
    const htmlName = n => n.replace(/\.html?$/i, "").replace(/[_-]+/g, " ").slice(0, 120);
    const uploadHtml = async (file, title, onUrl) => {
      if (!opts.upload) return;
      if (file.size > MAX_HTML) return alert("The HTML file is larger than 10 MB.");
      if (window.toast) toast("Uploading the HTML file…");
      try {
        const url = await opts.upload(new File([file], file.name, { type:"text/html" }));   // text/html: the server stores it as an HTML file
        if (onUrl) onUrl(url, file.size); else insertFigure("file", { url, title:title ?? htmlName(file.name), size:file.size });
        if (window.toast) toast("HTML file added");
      } catch(e){
        // a server started before HTML files existed answers that only images and PDFs are allowed
        alert(/images and PDF files can be uploaded/.test(e.message)
          ? "The server is running an older version that cannot store HTML files yet. Restart it (stop npm run dev with Ctrl+C, then start it again) and upload the file again."
          : e.message);
      }
    };
    const htmlDialog = (d, onSave) => dialog(`<h3>${d ? "Edit HTML file" : "Insert an interactive HTML file"}</h3>
        <label>${d ? "Replace the file (optional)" : "HTML file (up to 10 MB)"}<input type="file" name="hfile" accept=".html,.htm,text/html" ${d ? "" : "required"}></label>
        <p class="small muted" style="margin:.3rem 0 .8rem">One file with its styles, scripts and data inside it (pictures and libraries can also come from https:// addresses).
          It runs inside the lesson in a safe frame: its scripts work, but it cannot see the learner's account. The frame fits its content unless you set a height.
          It can read <span class="mono">AUTOLAXY.lang</span> and <span class="mono">AUTOLAXY.theme</span> (see assets/simulator-starter.html).</p>
        <label>Title shown to learners (optional)<input name="htitle" maxlength="120" value="${d ? esc(d.title) : ""}" placeholder="e.g. Battery temperature histogram"></label>`,
      onSave, d ? "Update" : "Insert HTML", f => {
        f.hfile.onchange = () => {
          const x = f.hfile.files[0];
          f.hfile.setCustomValidity(!x || isHtmlFile(x) ? (x && x.size > MAX_HTML ? "The HTML file is larger than 10 MB." : "") : "Choose an HTML file (.html).");
          if (x && !f.htitle.value && !d) f.htitle.value = htmlName(x.name);
        };
      });
    root.querySelector('[data-x="html"]').onmousedown = e => e.preventDefault();
    root.querySelector('[data-x="html"]').onclick = () => { save(); htmlDialog(null, f => uploadHtml(f.hfile.files[0], f.htitle.value.trim())); };
    const editFigure = f => {
      if (f.matches(".ax-chart")) return editChart(f);
      const kind = f.matches(".ax-video") ? "video" : "file", old = readJson(f.getAttribute("data-" + kind));
      const put = d => { f.setAttribute("data-" + kind, JSON.stringify(okSize(old, { ...d }))); renderMedia(doc, true); fire(); showCtx(); };   // keeps its size and place
      if (kind === "video") videoDialog(old, put);
      else if (/\.html$/.test(old.url || "")) htmlDialog(old, x => {
        const title = x.htitle.value.trim(), file = x.hfile.files[0];
        if (file) uploadHtml(file, title, (url, size) => put({ ...old, url, size, title })); else put({ ...old, title });
      });
      else pdfDialog(old, x => put({ ...old, title:x.ptitle.value.trim() }));
    };

    // ---- moving a video, PDF or chart: drag it, or use the buttons of the context bar
    const tidy = f => ["previousSibling", "nextSibling"].forEach(side => { const n = near(f, side); if (isBlank(n)) n.remove(); });
    const moved = f => { prepFigures(); fire(); select(f); showCtx(); f.scrollIntoView({ block:"nearest" }); };
    function moveFigure(f, dir){
      const side = dir < 0 ? "previousSibling" : "nextSibling";
      let s = near(f, side); while (isBlank(s)) s = near(s, side);                       // an empty line is not a step
      if (!s && f.parentElement !== doc) s = f.parentElement.closest("table, ul, ol") || f.parentElement;   // out of a cell or list
      if (!s || !doc.contains(s) || s === doc) return;
      tidy(f); dir < 0 ? s.before(f) : s.after(f); moved(f);
    }
    /* Where a dragged figure would land: before `ref` in `box` (the text, a table cell or a list item), or at its end. */
    function dropSpot(e){
      let box = e.target.closest ? e.target.closest("td, th, li") : null;
      if (!box || !doc.contains(box)) box = doc;
      const kids = [...box.children].filter(k => k !== dragged && !/^inline/.test(getComputedStyle(k).display) && k.tagName !== "BR");
      const ref = kids.find(k => { const r = k.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; }) || null;
      const b = box.getBoundingClientRect(), last = kids[kids.length - 1];
      return { box, ref, y: ref ? ref.getBoundingClientRect().top - 4 : last ? last.getBoundingClientRect().bottom + 4 : b.bottom, b };
    }
    let dragged = null;
    const mark = document.createElement("div"); mark.className = "rte-drop"; mark.hidden = true; root.appendChild(mark);
    const endDrag = () => { if (dragged) dragged.classList.remove("rte-drag"); dragged = null; mark.hidden = true; placeGrip(); };
    doc.addEventListener("dragstart", e => {
      const f = e.target.closest && e.target.closest(FIGS); if (!f) return;
      dragged = f; f.classList.add("rte-drag"); select(f); grip.hidden = true;
      e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/x-autolaxy-figure", "1");
    });
    doc.addEventListener("dragend", endDrag);
    doc.addEventListener("dragover", e => {
      if (!dragged) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move";
      const s = dropSpot(e), r = root.getBoundingClientRect(), pad = s.box === doc ? 24 : 4;
      mark.hidden = false; mark.style.top = s.y - r.top + "px"; mark.style.left = s.b.left - r.left + pad + "px"; mark.style.width = s.b.width - 2 * pad + "px";
    });
    doc.addEventListener("drop", e => {
      if (!dragged) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const f = dragged, s = dropSpot(e); endDrag();
      const around = [near(f, "previousSibling"), near(f, "nextSibling")];
      if (s.ref && around[1] === s.ref) return;                                           // dropped where it was
      around.forEach(n => { if (isBlank(n) && n !== s.ref) n.remove(); });                // the empty lines that were only there for it
      s.box.insertBefore(f, s.ref);
      moved(f);
    });

    doc.addEventListener("dragover", e => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
    doc.addEventListener("drop", e => {
      const all = [...(e.dataTransfer && e.dataTransfer.files || [])], files = all.filter(f => f.type.startsWith("image/")), pdfs = all.filter(isPdf), htmls = all.filter(isHtmlFile);
      if (all.length) e.preventDefault();   // otherwise the browser would leave the editor and open the file
      if (pdfs.length || htmls.length){
        const r = document.caretRangeFromPoint && document.caretRangeFromPoint(e.clientX, e.clientY); if (r) range = r;
        pdfs.forEach(f => uploadPdf(f)); htmls.forEach(f => uploadHtml(f));
      }
      if (!files.length) return;
      e.preventDefault();
      const r = document.caretRangeFromPoint && document.caretRangeFromPoint(e.clientX, e.clientY); if (r) range = r;
      files.forEach(upload);
    });
    doc.addEventListener("paste", e => {
      const cd = e.clipboardData; if (!cd) return;
      const files = [...cd.files].filter(f => f.type.startsWith("image/"));
      if (files.length){ e.preventDefault(); files.forEach(upload); return; }
      // a YouTube or Vimeo embed code, or its link alone on an empty line, becomes the player
      const txt = cd.getData("text/plain").trim(), s = getSelection();
      const at = s.anchorNode && (s.anchorNode.nodeType === 3 ? s.anchorNode.parentNode : s.anchorNode), block = at && at.closest("p, div, li, td, th, h2, h3, h4");
      const video = (/^<iframe[\s\S]*<\/iframe>$/i.test(txt) || (/^https?:\/\/\S+$/i.test(txt) && s.isCollapsed && block && !block.textContent.trim())) && parseVideo(txt);
      if (video){ e.preventDefault(); save(); insertFigure("video", { ...video, title:"" }); return; }
      const h = cd.getData("text/html");
      if (h){ e.preventDefault(); save(); insertHTML(clean(h.replace(/<!--\[if[\s\S]*?endif\]-->/g, "").replace(/<o:p>[\s\S]*?<\/o:p>/g, ""))); }
    });

    // ---- tables
    root.querySelector('[data-x="table"]').onmousedown = e => e.preventDefault();
    root.querySelector('[data-x="table"]').onclick = () => {
      save();
      dialog(`<h3>Insert a table</h3><div class="form-grid"><label>Rows<input type="number" name="r" min="1" max="40" value="3"></label>
        <label>Columns<input type="number" name="c" min="1" max="12" value="3"></label></div>
        <label class="check"><input type="checkbox" name="h" checked> First row is a header</label>`, f => {
        const R = Math.max(1, Math.min(40, +f.r.value)), C = Math.max(1, Math.min(12, +f.c.value)), H = f.h.checked;
        const row = (cell, i) => `<tr>${Array.from({ length:C }, (_, j) => `<${cell}>${cell === "th" ? `Heading ${j + 1}` : "<br>"}</${cell}>`).join("")}</tr>`;
        insertHTML(`<table><tbody>${H ? row("th") : ""}${Array.from({ length: H ? Math.max(1, R - 1) : R }, () => row("td")).join("")}</tbody></table><p><br></p>`);
      }, "Insert table");
    };
    const cellOf = () => { const s = getSelection(); if (!s.rangeCount) return null; let n = s.anchorNode; n = n && n.nodeType === 3 ? n.parentNode : n; const c = n && n.closest && n.closest("td,th"); return isCell(c) ? c : null; };
    const isCell = c => !!c && doc.contains(c) && !c.closest("figure");   // a chart has a table of its own data
    /* The table as a grid: g[row][column] is the cell that covers this place (merged cells cover several). */
    function gridOf(table){
      const rows = [...table.rows], g = rows.map(() => []), pos = new Map();
      rows.forEach((tr, r) => { let c = 0; [...tr.cells].forEach(cell => {
        while (g[r][c]) c++;
        const cs = cell.colSpan, rs = Math.min(cell.rowSpan || rows.length, rows.length - r);
        pos.set(cell, { r, c, rs, cs });
        for (let y = 0; y < rs; y++) for (let x = 0; x < cs; x++) g[r + y][c + x] = cell;
        c += cs;
      }); });
      return { rows, g, pos, cols:Math.max(0, ...g.map(x => x.length)) };
    }
    const span = (cell, a, n) => n > 1 ? cell.setAttribute(a, n) : cell.removeAttribute(a);
    const blankCell = tag => { const c = document.createElement(tag); c.innerHTML = "<br>"; return c; };
    const insertCell = (G, r, col, cell) => G.rows[r].insertBefore(cell, [...G.rows[r].cells].find(x => G.pos.has(x) && G.pos.get(x).c >= col) || null);
    /* Column widths in % of the table, as they are on the screen. */
    function colsOf(table, G = gridOf(table)){
      const e = []; G.pos.forEach((p, cell) => { const b = cell.getBoundingClientRect(); e[p.c] = b.left; e[p.c + p.cs] = b.right; });
      for (let i = 1; i < G.cols; i++) if (e[i] === undefined){ let j = i; while (e[j] === undefined) j++; e[i] = e[i - 1] + (e[j] - e[i - 1]) / (j - i + 1); }
      const all = e[G.cols] - e[0] || 1;
      return Array.from({ length:G.cols }, (_, i) => Math.max(0, e[i + 1] - e[i]) / all * 100);
    }
    const tidyStyle = el => { if (!el.getAttribute("style")) el.removeAttribute("style"); };
    function setCols(table, w){
      const sum = w.reduce((a, b) => a + b, 0) || 1;
      gridOf(table).pos.forEach((p, cell) => { cell.style.width = p.cs === 1 ? Math.round(w[p.c] / sum * 1000) / 10 + "%" : ""; tidyStyle(cell); });
    }
    /* The cell to the right or below, when the two make a rectangle together. */
    function mergeWith(cell, G, down){
      const p = G.pos.get(cell), n = down ? (G.g[p.r + p.rs] || [])[p.c] : G.g[p.r][p.c + p.cs], q = n && G.pos.get(n);
      if (!q || (down ? q.c !== p.c || q.cs !== p.cs || n.parentNode.parentNode !== cell.parentNode.parentNode : q.r !== p.r || q.rs !== p.rs)) return null;
      return n;
    }
    function tableAction(act, cell){
      const table = cell.closest("table"); let G = gridOf(table); const p = G.pos.get(cell);
      const sized = [...G.pos.keys()].some(c => c.style.width), w = sized && colsOf(table, G);
      if (act === "rowAbove" || act === "rowBelow"){
        const at = act === "rowAbove" ? p.r : p.r + p.rs, tr = document.createElement("tr");
        for (let c = 0; c < G.cols;){
          const over = at > 0 && G.g[at - 1][c], here = at < G.rows.length && G.g[at][c], like = G.g[p.r][c];
          if (over && over === here){ span(over, "rowspan", G.pos.get(over).rs + 1); c += G.pos.get(over).cs; continue; }   // a merged cell goes on through the new row
          const n = blankCell("td"); if (like && like.colSpan === 1) n.style.width = like.style.width; tidyStyle(n); tr.appendChild(n); c++;
        }
        act === "rowAbove" ? G.rows[at].before(tr) : G.rows[at - 1].after(tr);
      }
      if (act === "colLeft" || act === "colRight"){
        const at = act === "colLeft" ? p.c : p.c + p.cs, done = new Set();
        G.rows.forEach((tr, r) => {
          const left = at > 0 && G.g[r][at - 1], here = G.g[r][at];
          if (left && left === here){ if (!done.has(left)){ done.add(left); span(left, "colspan", left.colSpan + 1); } return; }
          const like = G.g[r][act === "colLeft" ? at : at - 1];
          insertCell(G, r, at, blankCell(like && like.tagName === "TH" ? "th" : "td"));
        });
        if (w){ w.splice(at, 0, 100 / G.cols); setCols(table, w); }
      }
      if (act === "delRow") for (let i = 0; i < p.rs; i++){
        G = gridOf(table);
        new Set(G.g[p.r]).forEach(c => {
          const q = G.pos.get(c); if (!q || q.rs === 1) return;
          span(c, "rowspan", q.rs - 1);
          if (q.r === p.r) insertCell(G, p.r + 1, q.c, c);                                    // it starts in this row and goes on below
        });
        G.rows[p.r].remove();
      }
      if (act === "delCol"){
        const cells = new Set(); G.g.forEach(row => row.slice(p.c, p.c + p.cs).forEach(c => cells.add(c)));
        cells.forEach(c => { const q = G.pos.get(c), gone = Math.min(q.c + q.cs, p.c + p.cs) - Math.max(q.c, p.c); if (gone >= q.cs) c.remove(); else span(c, "colspan", q.cs - gone); });
        G.rows.forEach(tr => { if (!tr.cells.length) tr.remove(); });
        if (w && table.rows.length){ w.splice(p.c, p.cs); setCols(table, w); }
      }
      if (act === "mergeRight" || act === "mergeDown"){
        const down = act === "mergeDown", n = mergeWith(cell, G, down), q = n && G.pos.get(n); if (!n) return;
        const empty = c => !c.textContent.trim() && !c.querySelector("img, figure, table");
        if (!empty(n)){ if (empty(cell)) cell.innerHTML = ""; else cell.appendChild(document.createElement("br")); cell.append(...n.childNodes); }
        n.remove(); down ? span(cell, "rowspan", p.rs + q.rs) : span(cell, "colspan", p.cs + q.cs);
        if (w) setCols(table, w);
      }
      if (act === "split"){
        span(cell, "colspan", 1); span(cell, "rowspan", 1);
        for (let y = 0; y < p.rs; y++) for (let x = y ? 0 : 1; x < p.cs; x++) insertCell(G, p.r + y, p.c + (y ? 0 : 1), blankCell(cell.tagName));
        if (w) setCols(table, w);
      }
      if (act === "even") setCols(table, Array(G.cols).fill(1));
      if (act === "auto"){ [table, ...table.rows, ...G.pos.keys()].forEach(x => { x.style.width = ""; x.style.height = ""; tidyStyle(x); }); }
      if (act === "header"){
        const first = [...G.rows[0].cells], to = first.every(c => c.tagName === "TH") ? "td" : "th";
        first.forEach(c => { const n = document.createElement(to); [...c.attributes].forEach(a => n.setAttribute(a.name, a.value)); n.append(...c.childNodes); c.replaceWith(n); if (c === cell) getSelection().collapse(n, 0); });
      }
      if (act === "delTable" || !table.querySelector("td,th")) table.remove();
      if (!doc.firstElementChild) doc.appendChild(line());
      if (selected && !doc.contains(selected)) select(null);
      fire(); showCtx();
    }

    // ---- size of images, videos, PDFs and tables: drag the handle, or use the context bar
    const figOf = el => { const k = el.matches("figure.ax-video") ? "data-video" : el.matches("figure.ax-chart") ? "data-chart" : "data-file"; return { k, d:readJson(el.getAttribute(k)) }; };
    const setFig = (el, patch) => { const { k, d } = figOf(el), n = okSize({ ...d, ...patch }, (({ w, h, align, ...rest }) => rest)(d)); el.setAttribute(k, JSON.stringify(n)); fit(el, n); };
    const isPx = el => el.tagName === "IMG" && !!el.closest("td,th");                  // in a cell, % would depend on the cell, which depends on the image
    const limits = el => isPx(el) ? [20, 1200] : el.tagName === "IMG" ? [5, 100] : [20, 100];
    const boxOf = el => (el.matches("figure.ax-video") && el.querySelector(".axv-box") || el).getBoundingClientRect();
    function roomOf(el){ let p = el.parentElement; while (p !== doc && /^inline/.test(getComputedStyle(p).display)) p = p.parentElement; const s = getComputedStyle(p); return p.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) || 1; }
    const widthOf = el => { const set = el.matches("figure") ? figOf(el).d.w || 100 : parseFloat(el.style.width.endsWith(isPx(el) ? "px" : "%") ? el.style.width : "");
      return Math.round(set || (isPx(el) ? boxOf(el).width : Math.min(100, boxOf(el).width / roomOf(el) * 100))); };
    function setWidth(el, v){
      const [lo, hi] = limits(el); v = Math.max(lo, Math.min(hi, Math.round(v)));
      if (el.matches("figure")) setFig(el, { w:v }); else { el.style.width = v + (isPx(el) ? "px" : "%"); if (el.tagName === "IMG") el.style.maxWidth = "100%"; }
    }
    const alignOf = el => el.matches("figure") ? figOf(el).d.align || "left"
      : el.tagName === "TABLE" ? (el.style.marginLeft !== "auto" ? "left" : el.style.marginRight === "auto" ? "center" : "right")
      : /^(left|right)$/.test(el.style.float) ? el.style.float : el.style.marginLeft === "auto" ? (el.style.marginRight === "auto" ? "center" : "right") : el.style.marginRight === "auto" ? "left" : getComputedStyle(el.parentElement).textAlign.replace(/^(?!center|right).*/, "left");
    function setAlign(el, a){
      if (el.matches("figure")) return setFig(el, { align:a });
      el.style.marginLeft = a === "left" ? "" : "auto"; el.style.marginRight = a === "center" ? "auto" : "";
      if (el.tagName === "IMG"){
        el.style.float = "";
        let p = el.parentElement; while (p !== doc && /^inline/.test(getComputedStyle(p).display)) p = p.parentElement;
        if (p !== doc && p.style.textAlign && !p.textContent.trim()){ p.style.textAlign = ""; tidyStyle(p); }      // an alignment that was only there for the image
        if (a === "left" && /center|right/.test(getComputedStyle(p).textAlign)) el.style.marginRight = "auto";
      }
      tidyStyle(el);
    }
    /* Moves an element to the left, centre or right; wrap: the text goes on beside it (images). One that fills the whole
       width has no room to move: it is made narrower first. */
    function place(el, a, wrap){
      if ((a !== "left" || wrap) && !isPx(el) && boxOf(el).width > roomOf(el) * .97){ setWidth(el, 60); if (window.toast) toast("Made narrower (60%) so that it can move. You can change its width."); }
      setAlign(el, a); if (wrap){ el.style.marginLeft = el.style.marginRight = ""; el.style.float = a; }
      fire(); showCtx();
    }
    const pdfHeight = el => { const f = el.querySelector("iframe"); return f ? Math.round(f.getBoundingClientRect().height) : 0; };
    function placeGrip(){
      const el = gripFor; if (grip.hidden = !el || !doc.contains(el)) return;
      const b = boxOf(el), r = root.getBoundingClientRect();
      Object.assign(grip.style, { left:b.left - r.left - root.clientLeft + "px", top:b.top - r.top - root.clientTop + "px", width:b.width + "px", height:b.height + "px" });
      grip.querySelector('[data-g="m"]').hidden = el.tagName !== "TABLE"; grip.classList.toggle("left", alignOf(el) === "right"); grip.querySelector('[data-g="h"]').hidden = !(el.matches("figure.ax-file") && pdfHeight(el));
    }
    const watch = new ResizeObserver(placeGrip); watch.observe(doc);
    /* Follows the mouse until the button is released. */
    let dragging = false;
    function track(e, label, move){
      const x = e.clientX, y = e.clientY, badge = grip.querySelector("span"); dragging = true; let last = false;
      const go = ev => { ev.preventDefault(); last = true; move(ev.clientX - x, ev.clientY - y); placeGrip(); badge.hidden = false; badge.textContent = label(); };
      const stop = () => { removeEventListener("pointermove", go); removeEventListener("pointerup", stop); removeEventListener("pointercancel", stop);
        badge.hidden = true; setTimeout(() => { dragging = false; }); if (last) fire(); showCtx(); };
      addEventListener("pointermove", go); addEventListener("pointerup", stop); addEventListener("pointercancel", stop);
    }
    function dragWidth(e, el){
      const w = boxOf(el).width, room = roomOf(el), a = alignOf(el), k = a === "center" ? 2 : a === "right" ? -1 : 1;
      track(e, () => widthOf(el) + (isPx(el) ? " px" : "%"), dx => setWidth(el, isPx(el) ? w + k * dx : (w + k * dx) / room * 100));
    }
    grip.addEventListener("pointerdown", e => {
      const el = gripFor, g = e.target.dataset.g; if (!g || !el || e.button) return;
      e.preventDefault();
      if (g === "m"){ select(selected === el ? null : el); return showCtx(); }
      if (g === "w") return dragWidth(e, el);
      const h = pdfHeight(el); track(e, () => pdfHeight(el) + " px", (dx, dy) => setFig(el, { h:Math.max(200, Math.min(1600, h + dy)) }));
    });
    grip.addEventListener("mousedown", e => e.preventDefault());                       // the cursor stays in the text
    /* The line of a table under the mouse: the right side of column k, or the bottom of row k. */
    function lineAt(e){
      const cell = e.target.closest && e.target.closest("td,th"); if (!isCell(cell)) return null;
      const b = cell.getBoundingClientRect(), R = b.right - e.clientX < 6, L = e.clientX - b.left < 5, B = b.bottom - e.clientY < 6, U = e.clientY - b.top < 5;
      if (!R && !L && !B && !U) return null;
      const table = cell.closest("table"), G = gridOf(table), p = G.pos.get(cell);
      return R ? { cell, table, G, col:p.c + p.cs - 1 } : L && p.c ? { cell, table, G, col:p.c - 1 } : B ? { cell, table, G, row:p.r + p.rs - 1 } : U && p.r ? { cell, table, G, row:p.r - 1 } : null;
    }
    doc.addEventListener("pointermove", e => {
      if (dragging || dragged) return;
      const l = e.buttons ? null : lineAt(e);
      doc.classList.toggle("rte-col", !!l && l.col !== undefined); doc.classList.toggle("rte-row", !!l && l.row !== undefined);
    });
    doc.addEventListener("pointerdown", e => {
      const l = e.button ? null : lineAt(e); if (!l) return;
      e.preventDefault(); select(null);
      const at = cellOf(); if (!at || at.closest("table") !== l.table){ doc.focus({ preventScroll:true }); getSelection().collapse(l.cell, 0); save(); showCtx(); }
      const { table, G } = l; gripFor = table;
      if (l.row !== undefined){
        const tr = G.rows[l.row], h = tr.getBoundingClientRect().height;
        return track(e, () => Math.round(tr.getBoundingClientRect().height) + " px", (dx, dy) => { tr.style.height = Math.max(20, Math.min(1200, Math.round(h + dy))) + "px"; });
      }
      if (l.col === G.cols - 1 && alignOf(table) !== "right") return dragWidth(e, table);       // the outer line: the whole table
      if (l.col === G.cols - 1) return;
      const w = colsOf(table, G), all = table.getBoundingClientRect().width, k = l.col;
      track(e, () => Math.round(colsOf(table)[k]) + "%", dx => {
        if (!table.style.width) setWidth(table, all / roomOf(table) * 100);
        const d = Math.max(Math.min(0, 4 - w[k]), Math.min(Math.max(0, w[k + 1] - 4), dx / all * 100));
        setCols(table, w.map((x, i) => i === k ? x + d : i === k + 1 ? x - d : x));
      });
    });
    doc.addEventListener("mousedown", e => { if (dragging) e.preventDefault(); });

    // ---- charts
    const chartDialog = (data, onSave) => {
      const c = data || { type:"column", title:"", unit:"", rows:[["A", 10], ["B", 20], ["C", 15]] };
      dialog(`<h3>${data ? "Edit chart" : "Insert a chart"}</h3>
        <div class="form-grid"><label>Chart type<select name="type">
          ${[["column","Columns (compare values)"],["bar","Horizontal bars (long labels)"],["line","Line (change over time)"],["pie","Donut (parts of a whole)"]].map(([v, t]) => `<option value="${v}" ${c.type === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label>Title<input name="title" maxlength="120" value="${esc(c.title)}" placeholder="What the chart shows"></label>
          <label>Unit (optional)<input name="unit" maxlength="12" value="${esc(c.unit)}" placeholder="e.g. km, %, kWh"></label></div>
        <p class="small muted" style="margin:.6rem 0 .2rem">Data — one row per bar, point or slice. You can paste two columns from Excel into the first box.</p>
        <div class="axc-rows"></div><button type="button" class="ghost small" data-add>＋ Add row</button>
        <div class="axc-preview lesson-body rich"></div>`, f => {
        onSave(read(f));
      }, data ? "Update chart" : "Insert chart", f => {
        let rows = c.rows.map(r => [...r]);
        const box = f.querySelector(".axc-rows"), prev = f.querySelector(".axc-preview");
        const draw = () => {
          box.innerHTML = rows.map((r, i) => `<div class="row" style="gap:.4rem;flex-wrap:nowrap;margin:.25rem 0">
            <input data-i="${i}" data-j="0" value="${esc(r[0])}" placeholder="Label" maxlength="40" aria-label="Label ${i + 1}">
            <input data-i="${i}" data-j="1" type="number" step="any" value="${esc(r[1])}" placeholder="Value" aria-label="Value ${i + 1}" style="max-width:9rem">
            <button type="button" class="ghost small" data-del="${i}" aria-label="Remove row ${i + 1}" ${rows.length > 1 ? "" : "disabled"}>✕</button></div>`).join("");
          box.querySelectorAll("input").forEach(inp => inp.oninput = () => { rows[+inp.dataset.i][+inp.dataset.j] = inp.dataset.j === "1" ? +inp.value : inp.value; preview(); });
          box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { rows.splice(+b.dataset.del, 1); draw(); });
          box.querySelector('[data-j="0"]').onpaste = e => {
            const t = e.clipboardData.getData("text"); if (!/\t/.test(t)) return;
            e.preventDefault();
            rows = t.trim().split(/\r?\n/).map(l => { const [a, b] = l.split("\t"); return [a.trim(), +String(b || "0").replace(",", ".").replace(/[^\d.-]/g, "") || 0]; }).slice(0, 30);
            draw();
          };
          preview();
        };
        read = f => ({ type:f.type.value, title:f.title.value.trim(), unit:f.unit.value.trim(), rows: rows.filter(r => String(r[0]).trim() || r[1]).map(r => [String(r[0]).trim(), +r[1] || 0]) });
        const preview = () => { prev.innerHTML = `<figure class="ax-chart" data-chart="${esc(JSON.stringify(read(f)))}"></figure>`; renderCharts(prev); };
        f.querySelector("[data-add]").onclick = () => { rows.push(["", 0]); draw(); };
        ["type","title","unit"].forEach(n => f[n].addEventListener("input", preview));
        draw();
      });
    };
    let read = () => ({});
    root.querySelector('[data-x="chart"]').onmousedown = e => e.preventDefault();
    root.querySelector('[data-x="chart"]').onclick = () => { save(); chartDialog(null, c => insertFigure("chart", c)); };

    // ---- selecting images and charts, context toolbar
    doc.addEventListener("click", e => {
      const t = e.target.closest("img, " + FIGS);
      select(t && doc.contains(t) ? t : null);
      showCtx();
    });
    doc.addEventListener("dblclick", e => {
      const f = e.target.closest(FIGS);
      if (f) editFigure(f);
    });
    const editChart = f => { const old = JSON.parse(f.getAttribute("data-chart")); chartDialog(old, c => { f.setAttribute("data-chart", JSON.stringify(okSize(old, c))); drawChart(f); fire(); }); };
    doc.addEventListener("keydown", e => { if (selected && !/^(Control|Shift|Alt|Meta|CapsLock)$/.test(e.key) && !e.ctrlKey && !e.metaKey) select(null); });   // writing again: the buttons are for the text
    function select(el){ if (selected) selected.classList.remove("rte-sel"); selected = el; if (el) el.classList.add("rte-sel"); }
    function showCtx(){
      let cell = cellOf(); if (selected && selected.tagName === "TABLE" && !selected.contains(cell)) cell = selected.querySelector("td,th");
      const el = selected || (cell && cell.closest("table"));
      if (gripFor) watch.unobserve(gripFor);
      gripFor = el; if (el) watch.observe(el); placeGrip();
      const btn = (attr, v, t, on) => `<button type="button" class="ghost small ${on ? "on" : ""}" data-${attr}="${v}">${t}</button>`;
      const unit = el && isPx(el) ? "px" : "%", now = el ? widthOf(el) : 0;
      const size = el ? `<span class="rte-set">Width: ${(unit === "px" ? [80, 160, 240, 320] : [25, 50, 75, 100]).map(v => btn("w", v, v + (unit === "%" ? "%" : ""), v === now)).join("")}
        <input type="number" data-wn min="${limits(el)[0]}" max="${limits(el)[1]}" value="${now}" aria-label="Width in ${unit === "%" ? "percent" : "pixels"}"> ${unit}</span>` : "";
      const wraps = el && el.tagName === "IMG" && /^(left|right)$/.test(el.style.float) ? el.style.float : "";
      const where = () => `<span class="rte-set">Position: ${[["left", "Left"], ["center", "Centred"], ["right", "Right"]].map(([v, t]) => btn("al", v, t, !wraps && alignOf(el) === v)).join("")}</span>`;
      let h = "";
      if (selected && selected.tagName === "IMG"){
        h = `<b>Image</b> ${size}
          ${where()} <span class="rte-set">Beside the text: ${btn("img", "left", "On its left", wraps === "left")}${btn("img", "right", "On its right", wraps === "right")}</span>
          <button type="button" class="ghost small" data-img="alt">Description…</button><button type="button" class="ghost small" data-img="del">Remove</button>
          <span class="small muted">Or drag the corner of the image.</span>`;
      } else if (selected && selected.matches("figure.ax-chart")){
        h = `<b>Chart</b> <button type="button" class="small" data-ch="edit">Edit data…</button> ${size} ${where()}
          <button type="button" class="ghost small" data-ch="up" title="Move up">↑ Move up</button><button type="button" class="ghost small" data-ch="down" title="Move down">↓ Move down</button>
          <button type="button" class="ghost small" data-ch="del">Remove</button> <span class="small muted">Drag it to any place in the text, or drag its corner to change the size. </span>`;
      } else if (selected && selected.matches("figure.ax-video, figure.ax-file")){
        const video = selected.matches(".ax-video"), d = readJson(selected.getAttribute(video ? "data-video" : "data-file")), web = !video && /\.html$/.test(d.url || "");
        h = `<b>${video ? "Video" : web ? "HTML file" : "PDF"}</b> <button type="button" class="small" data-ch="edit">${video || web ? "Edit…" : "Edit title…"}</button>
          <a class="btn ghost small" href="${esc(video ? watchUrl(d) : d.url)}" target="_blank" rel="noopener">Open ↗</a> ${size} ${where()}
          ${!video && pdfHeight(selected) ? `<span class="rte-set">Height: <input type="number" data-hn min="200" max="1600" step="20" value="${pdfHeight(selected)}" aria-label="Height in pixels"> px ${btn("h0", 1, web ? "Fit the content" : "Automatic", !d.h)}</span>` : ""}
          <button type="button" class="ghost small" data-ch="up" title="Move up">↑ Move up</button><button type="button" class="ghost small" data-ch="down" title="Move down">↓ Move down</button>
          <button type="button" class="ghost small" data-ch="del">Remove</button> <span class="small muted">Drag it to any place in the text, or drag its corner to change the size.</span>`;
      } else if (cell){
        const G = gridOf(el), p = G.pos.get(cell);
        h = `<b>Table</b> ${size} ${btn("t", "auto", "Automatic size")} ${btn("t", "even", "Equal columns")} ${where()}
          <button type="button" class="ghost small" data-t="rowAbove">＋ Row above</button><button type="button" class="ghost small" data-t="rowBelow">＋ Row below</button>
          <button type="button" class="ghost small" data-t="colLeft">＋ Column left</button><button type="button" class="ghost small" data-t="colRight">＋ Column right</button>
          ${mergeWith(cell, G) ? btn("t", "mergeRight", "Merge right") : ""}${mergeWith(cell, G, true) ? btn("t", "mergeDown", "Merge down") : ""}${p.cs * p.rs > 1 ? btn("t", "split", "Split cell") : ""}
          <button type="button" class="ghost small" data-t="header">Header row on/off</button>
          <button type="button" class="ghost small" data-t="delRow">Delete row</button><button type="button" class="ghost small" data-t="delCol">Delete column</button><button type="button" class="ghost small" data-t="delTable">Delete table</button>
          <span class="small muted">Drag the lines between columns and rows to move them. Click ✥ to select the whole table.</span>`;
      }
      ctx.hidden = !h; ctx.innerHTML = h;
      ctx.style.top = `calc(7.4rem + ${root.querySelector(".rte-bar").offsetHeight}px)`;   // stays in view under the toolbar
      ctx.querySelectorAll("button").forEach(b => b.onmousedown = e => e.preventDefault());
      ctx.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { const c = cellOf() || cell; if (c) tableAction(b.dataset.t, c); });
      ctx.querySelectorAll("[data-ch]").forEach(b => b.onclick = () => {
        const f = selected; if (!f) return;
        const a = b.dataset.ch;
        if (a === "edit") editFigure(f); else if (a === "up" || a === "down") moveFigure(f, a === "up" ? -1 : 1); else { tidy(f); f.remove(); if (!doc.firstElementChild) doc.appendChild(line()); prepFigures(); select(null); fire(); showCtx(); }
      });
      const sized = () => { placeGrip(); fire(); ctx.querySelectorAll("[data-w]").forEach(b => b.classList.toggle("on", +b.dataset.w === widthOf(el))); };
      ctx.querySelectorAll("[data-w]").forEach(b => b.onclick = () => { setWidth(el, +b.dataset.w); sized(); ctx.querySelector("[data-wn]").value = widthOf(el); });
      ctx.querySelectorAll("[data-al]").forEach(b => b.onclick = () => place(el, b.dataset.al));
      ctx.querySelectorAll("[data-h0]").forEach(b => b.onclick = () => { setFig(el, { h:0 }); fire(); showCtx(); });
      ctx.querySelectorAll("input").forEach(i => {
        i.oninput = () => { if (!i.value || !i.validity.valid && !i.validity.stepMismatch) return; if (i.hasAttribute("data-wn")) setWidth(el, +i.value); else setFig(el, { h:+i.value }); sized(); };
        i.onkeydown = e => { if (e.key === "Enter"){ e.preventDefault(); i.blur(); } };
        i.onblur = () => { i.value = i.hasAttribute("data-wn") ? widthOf(el) : pdfHeight(el); };
      });
      ctx.querySelectorAll("[data-img]").forEach(b => b.onclick = () => {
        const im = selected; if (!im) return; const a = b.dataset.img;
        if (a === "left" || a === "right") return place(im, a, true);
        if (a === "alt"){ const t = prompt("Describe the image for people who cannot see it:", im.alt || ""); if (t !== null) im.alt = t.slice(0, 200); }
        if (a === "del"){ im.remove(); select(null); }
        fire(); showCtx();
      });
    }

    wc();
    return {
      html(){
        const copy = doc.cloneNode(true);
        copy.querySelectorAll(".rte-sel").forEach(n => n.classList.remove("rte-sel"));
        copy.querySelectorAll("[contenteditable]").forEach(n => { n.removeAttribute("contenteditable"); n.removeAttribute("draggable"); });
        copy.querySelectorAll(FIGS).forEach(f => ["previousSibling", "nextSibling"].forEach(side => { let n; while (isBlank(n = near(f, side))) n.remove(); }));   // see prepFigures
        const out = clean(copy.innerHTML);
        return out === "<p><br></p>" ? "" : out;
      },
      onChange(fn){ changed = fn; },
      focus(){ doc.focus(); },
      destroy(){ document.removeEventListener("selectionchange", save); watch.disconnect(); }
    };
  }

  /* Small modal dialog. build(form) wires extra behaviour; ok(form) runs on submit. */
  function dialog(inner, ok, okLabel, build){
    const d = document.createElement("dialog");
    d.className = "rte-dialog";
    d.innerHTML = `<form method="dialog">${inner}<div class="row" style="justify-content:flex-end;margin-top:1rem">
      <button type="button" class="ghost" value="cancel">Cancel</button><button value="ok">${esc(okLabel || "OK")}</button></div></form>`;
    document.body.appendChild(d);
    const f = d.querySelector("form");
    if (build) build(f);
    f.querySelector('[value="cancel"]').onclick = () => d.close();
    // Close first: while a modal dialog is open the page behind it is inert, so the editor could not receive the insert.
    f.onsubmit = e => { e.preventDefault(); d.close(); ok(f); };
    d.addEventListener("close", () => d.remove());
    d.showModal();
  }

  return { clean, render, renderCharts, fromMarkdown, editor, dialog };
})();
