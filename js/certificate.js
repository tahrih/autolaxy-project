/* The course certificate, an A4 landscape page (297 × 210 mm), shared by the platform (#/certificate/:id) and the
   admin site (preview in the course editor, before publishing). Its sizes are in container units (cqw), so it looks
   the same on screen, at any width, and on paper (css/style.css, "certificate").
   The texts are in English; on the platform js/i18n.js translates them (the strings are in js/i18n-strings.js). */
window.AXCert = (function(){
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
  /* Long course titles get a smaller font so that they keep to two lines at most. */
  const fit = title => title.length > 95 ? "xl" : title.length > 60 ? "l" : "";

  /* d: {name, title, level, date (text), hours (the course's duration; none = not shown), id, link (or ""), lang,
     gold (the gold design, unlocked with Diamonds: only the colours differ, the certificate is the same)} */
  /* "has successfully completed the beginner course of <b>2.5 hours</b>": translated here, whole, because the bold part is
     not at the same place in every language (pages are drawn again when the language changes). */
  function done(d){
    const T = s => window.I18N ? I18N.t(s) : s, start = `has successfully completed the ${String(d.level || "").toLowerCase()} course`;
    if (!d.hours) return `<p class="cert-line">${esc(start)}</p>`;
    const h = +d.hours === 1 ? "1 hour" : Number(d.hours).toLocaleString(window.I18N ? I18N.locale() : "en") + " hours";
    return `<p class="cert-line" translate="no">${esc(T(`${start} of ${h}`)).replace(esc(T(h)), m => `<b>${m}</b>`)}</p>`;
  }
  function html(d){
    return `<div class="cert-wrap${d.gold ? " gold" : ""}"><article class="cert"${d.lang ? ` lang="${esc(d.lang)}"` : ""}><div class="cert-in">
      <div class="cert-head"><img src="/assets/favicon.png" alt="" class="cert-logo" draggable="false">
        <div><p class="cert-brand" translate="no">AUTOLAXY</p><p class="cert-motto">Your Automotive Universe</p></div></div>
      <p class="cert-kicker">CERTIFICATE OF COMPLETION</p>
      <div class="cert-body">
        <p class="cert-line">This certifies that</p>
        <p class="cert-name" translate="no">${esc(d.name)}</p>
        ${done(d)}
        <h1 class="cert-title ${fit(d.title || "")}" translate="no">${esc(d.title)}</h1>
        <p class="cert-line"><span>Completed on</span> <b translate="no">${esc(d.date)}</b></p>
      </div>
      <div class="cert-foot">
        <div class="cert-sign"><img src="/assets/signature.svg" alt="" class="cert-sig" draggable="false"><span class="cert-rule"></span><span translate="no">AUTOLAXY Academy</span></div>
        <div class="cert-seal" aria-hidden="true"><span>✓</span></div>
        <div class="cert-id"><p><span>Certificate ID</span> <b translate="no">${esc(d.id)}</b></p>
          ${d.link ? `<p><span>Check it at</span> <span translate="no">${esc(d.link)}</span></p>` : ""}</div>
      </div>
    </div></article></div>`;
  }

  /* Prints one certificate alone, in a new window (used by the admin preview). Returns false when the browser
     blocked the window. */
  function print(el){
    const w = window.open("", "_blank", "width=1120,height=820");
    if (!w) return false;
    const sheets = [...document.querySelectorAll('link[rel="stylesheet"]')].filter(l => !/admin\.css/.test(l.href)).map(l => `<link rel="stylesheet" href="${esc(l.href)}">`).join("");
    w.document.write(`<!DOCTYPE html><html lang="${esc(document.documentElement.lang || "en")}" data-theme="light"><head><meta charset="utf-8">
      <title>Certificate — AUTOLAXY</title>${sheets}<style>${PAGE}html,body{margin:0;background:#fff}body{display:block;min-height:0}</style></head>
      <body class="cert-alone">${el.outerHTML}</body></html>`);
    w.document.close();
    let done = false;
    const go = () => { if (done) return; done = true; w.focus(); w.print(); };
    w.addEventListener("afterprint", () => w.close());
    w.addEventListener("load", () => (w.document.fonts ? w.document.fonts.ready : Promise.resolve()).then(go));
    setTimeout(go, 2500);   // in case the load event came before we listened
    return true;
  }

  /* The name of the saved file: "Anna Smith - ADAS Systems - Certification" (without the characters files cannot have). */
  const fileName = (name, title, what = "Certification") => [name, title, what].map(x => String(x || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100).trim())
    .filter(Boolean).join(" - ");

  /* The certificate as a PDF file: one A4 landscape page, whatever the browser's print settings. The sheet is laid out
     off-screen at a fixed width, then drawn where the browser placed each piece: what css/style.css and the translations
     say stays the only source (a new kind of element in html() must be drawn here too). link: made clickable. */
  const SHEET = 1400, SCALE = 2.5;   // 3500 px wide: about 300 dots per inch on A4
  async function pdf(el, { title = "", link = "" } = {}){
    const copy = el.cloneNode(true), holder = document.createElement("div");
    holder.setAttribute("translate", "no"); holder.setAttribute("aria-hidden", "true");
    holder.style.cssText = "position:fixed;left:-9999px;top:0;width:" + SHEET + "px";
    copy.style.cssText = "width:" + SHEET + "px;max-width:none;margin:0"; holder.appendChild(copy); document.body.appendChild(holder);
    try {
      if (document.fonts) await document.fonts.ready;
      await Promise.all([...copy.querySelectorAll("img")].map(i => i.decode().catch(() => {})));
      const o = copy.getBoundingClientRect(), W = o.width, H = o.height, u = W / 100;   // u = 1cqw
      const at = r => ({ x:r.left - o.left, y:r.top - o.top, w:r.width, h:r.height }), q = s => copy.querySelector(s), box = s => at(q(s).getBoundingClientRect());
      const cv = document.createElement("canvas"); cv.width = Math.round(W * SCALE); cv.height = Math.round(H * SCALE);
      const x = cv.getContext("2d"); x.scale(SCALE, SCALE);
      // the white paper and the double frame (bw: the border's width, then the two inner shadows of .cert-in)
      x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
      const f = box(".cert-in"), frame = (from, to, color) => { const m = (from + to) / 2 * u; x.lineWidth = (to - from) * u; x.strokeStyle = color; x.strokeRect(f.x + m, f.y + m, f.w - 2 * m, f.h - 2 * m); };
      const [dark, mid, light] = copy.classList.contains("gold") ? ["#8A6414", "#C99A2E", "#F0CF78"] : ["#127A66", "#1DB89A", "#2fe0bd"];   // as css .cert-wrap.gold
      const bw = parseFloat(getComputedStyle(q(".cert-in")).borderTopWidth) / u;
      frame(0, bw, dark); frame(bw, bw + .6, "#FCFDFC"); frame(bw + .6, bw + .75, mid);
      // the seal
      const s = box(".cert-seal"), sx = s.x + s.w / 2, sy = s.y + s.h / 2, r = s.w / 2, disc = (rad, fill) => { x.beginPath(); x.arc(sx, sy, rad, 0, 7); x.fillStyle = fill; x.fill(); };
      const gx = s.x + s.w * .35, gy = s.y + s.h * .3, g = x.createRadialGradient(gx, gy, 0, gx, gy, Math.hypot(s.w * .65, s.h * .7));
      g.addColorStop(0, light); g.addColorStop(.7, dark); disc(r + .65 * u, mid); disc(r + .45 * u, "#FCFDFC"); disc(r, g);
      // pictures and lines
      copy.querySelectorAll("img").forEach(i => { if (!i.naturalWidth) return; const b = at(i.getBoundingClientRect()), c = parseFloat(getComputedStyle(i).borderTopLeftRadius) || 0;
        x.save(); if (c && x.roundRect){ x.beginPath(); x.roundRect(b.x, b.y, b.w, b.h, c); x.clip(); } x.drawImage(i, b.x, b.y, b.w, b.h); x.restore(); });
      x.fillStyle = "#1C232D";
      const rule = box(".cert-rule"), n = box(".cert-name"), nb = parseFloat(getComputedStyle(q(".cert-name")).borderBottomWidth);
      x.fillRect(rule.x, rule.y, rule.w, rule.h); x.fillRect(n.x, n.y + n.h - nb, n.w, nb);
      texts(copy, at, x);
      const a = [...copy.querySelectorAll(".cert-id span")].pop(), b = link && a ? at(a.getBoundingClientRect()) : null;
      const jpg = await new Promise((ok, no) => cv.toBlob(v => v ? ok(v) : no(new Error("The PDF could not be made.")), "image/jpeg", .93));
      return page(new Uint8Array(await jpg.arrayBuffer()), cv.width, cv.height, title, b && { url:link, l:b.x / W, t:b.y / H, r:(b.x + b.w) / W, b:(b.y + b.h) / H });
    } finally { holder.remove(); }
  }

  /* Draws every text where the browser put it: line by line, as wide as it is on the page (the canvas knows no condensed
     font-stretch and no negative letter-spacing), or letter by letter where the letters are spaced out. */
  function texts(root, at, x){
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let n = walk.nextNode(); n; n = walk.nextNode()){
      if (!n.data.trim()) continue;
      const cs = getComputedStyle(n.parentElement), spaced = parseFloat(cs.letterSpacing) > 0, runs = [];
      let i = 0, run = null;
      for (const ch of n.data){
        range.setStart(n, i); range.setEnd(n, i += ch.length);
        const k = [...range.getClientRects()].pop(); if (!k) continue;
        const b = at(k), space = /\s/.test(ch);
        if (space && !b.w) continue;                                   // the spaces of the source code
        if (!run || Math.abs(run.y - b.y) > 2 || (spaced && b.w)) runs.push(run = { s:"", x:b.x, y:b.y, h:b.h, r:b.x });
        run.s += space ? " " : ch; run.x = Math.min(run.x, b.x); if (!space) run.r = Math.max(run.r, b.x + b.w);
      }
      x.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; x.fillStyle = cs.color; x.textBaseline = "alphabetic";
      runs.forEach(v => {
        const t = v.s.trimEnd(); if (!t) return;
        x.direction = /[\u0590-\u08ff\ufb1d-\ufefc]/.test(t) ? "rtl" : "ltr"; x.textAlign = "left";
        const m = x.measureText(t);
        x.save(); x.translate(v.x, v.y + v.h / 2 + (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2);   // the line's box is centred on the font's
        if (!spaced && m.width) x.scale((v.r - v.x) / m.width, 1);
        x.fillText(t, 0, 0); x.restore();
      });
    }
  }

  /* A PDF of one picture filling a page: A4 landscape, or size [width, height] in points (js/badge.js). link: {url, l, t, r, b} as parts of the page. */
  function page(jpg, w, h, title, link, [PW, PH] = [841.89, 595.28]){
    const enc = new TextEncoder(), parts = [], at = []; let size = 0;
    const add = v => { const b = typeof v === "string" ? enc.encode(v) : v; parts.push(b); size += b.length; };
    const obj = (n, head, stream) => { at[n] = size; add(`${n} 0 obj\n${head}`); if (stream){ add("\nstream\n"); add(stream); add("\nendstream"); } add("\nendobj\n"); };
    const hex = v => "FEFF" + [...Array(v.length).keys()].map(i => v.charCodeAt(i).toString(16).padStart(4, "0")).join("");
    const draw = enc.encode(`q ${PW} 0 0 ${PH} 0 0 cm /P Do Q`), num = v => v.toFixed(2);
    add("%PDF-1.4\n");
    obj(1, "<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</DisplayDocTitle true>>>>");
    obj(2, "<</Type/Pages/Count 1/Kids[3 0 R]>>");
    obj(3, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PW} ${PH}]/Contents 4 0 R/Resources<</XObject<</P 5 0 R>>>>${link ? "/Annots[7 0 R]" : ""}>>`);
    obj(4, `<</Length ${draw.length}>>`, draw);
    obj(5, `<</Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>`, jpg);
    obj(6, `<</Title<${hex(title)}>/Creator(AUTOLAXY)>>`);
    if (link) obj(7, `<</Type/Annot/Subtype/Link/Border[0 0 0]/Rect[${num(link.l * PW)} ${num((1 - link.b) * PH)} ${num(link.r * PW)} ${num((1 - link.t) * PH)}]/A<</S/URI/URI(${encodeURI(link.url).replace(/[()\\]/g, "\\$&")})>>>>`);
    const xref = size;
    add(`xref\n0 ${at.length}\n0000000000 65535 f \n` + at.slice(1).map(v => String(v).padStart(10, "0") + " 00000 n \n").join(""));
    add(`trailer\n<</Size ${at.length}/Root 1 0 R/Info 6 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type:"application/pdf" });
  }

  /* The paper: A4 landscape, no margin (the certificate has its own white border). Put in the page only while a
     certificate is shown, so that other pages print as usual. */
  const PAGE = "@page{size:A4 landscape;margin:0}";
  return { html, print, pdf, page, fileName, PAGE };
})();
