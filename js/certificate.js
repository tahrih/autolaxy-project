/* The course certificate, an A4 landscape page (297 × 210 mm), shared by the platform (#/certificate/:id) and the
   admin site (preview in the course editor, before publishing). Its sizes are in container units (cqw), so it looks
   the same on screen, at any width, and on paper (css/style.css, "certificate").
   The texts are in English; on the platform js/i18n.js translates them (the strings are in js/i18n-strings.js). */
window.AXCert = (function(){
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
  /* Long course titles get a smaller font so that they keep to two lines at most. */
  const fit = title => title.length > 95 ? "xl" : title.length > 60 ? "l" : "";

  /* d: {name, title, level, score (0–100 or null), date (text), id, link (or ""), lang} */
  function html(d){
    return `<div class="cert-wrap"><article class="cert"${d.lang ? ` lang="${esc(d.lang)}"` : ""}><div class="cert-in">
      <div class="cert-head"><img src="/assets/logo.jpg" alt="" class="cert-logo">
        <div><p class="cert-brand" translate="no">AUTOLAXY</p><p class="cert-motto">Your Automotive Universe</p></div></div>
      <p class="cert-kicker">CERTIFICATE OF COMPLETION</p>
      <div class="cert-body">
        <p class="cert-line">This certifies that</p>
        <p class="cert-name" translate="no">${esc(d.name)}</p>
        <p class="cert-line">has successfully completed the ${esc(String(d.level || "").toLowerCase())} course</p>
        <h1 class="cert-title ${fit(d.title || "")}" translate="no">${esc(d.title)}</h1>
        <p class="cert-line">${d.score != null ? `with a final exam score of <b>${esc(d.score)}%</b> on` : "on"} ${esc(d.date)}.</p>
      </div>
      <div class="cert-foot">
        <div class="cert-sign"><span class="cert-rule"></span><span translate="no">AUTOLAXY Academy</span></div>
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

  /* The paper: A4 landscape, no margin (the certificate has its own white border). Put in the page only while a
     certificate is shown, so that other pages print as usual. */
  const PAGE = "@page{size:A4 landscape;margin:0}";
  return { html, print, PAGE };
})();
