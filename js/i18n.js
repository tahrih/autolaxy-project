/* Interface languages for the platform and the admin site: English, Spanish, French, German.
   The pages are written in English; this translates what they display, using the table in js/i18n-strings.js
   (window.AX_TR: "English text" -> [Spanish, French, German]; "{0}" marks a variable part). The admin site adds its
   own texts from js/i18n-admin.js and sets <html data-i18n-noreserve> (no reserved heights).
   A MutationObserver translates everything that appears on the page, including updates by the simulators.
   Not translated: anything inside [translate="no"], .rich (lesson content), editable areas and form values.
   Course content is not translated here: admins write each language version of a course themselves. */
(function(){
  const LANGS = [["en", "English"], ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"]];
  const CODES = LANGS.map(l => l[0]);
  const LOCALES = { en:"en-GB", es:"es-ES", fr:"fr-FR", de:"de-DE" };
  const KEY = "ax_lang";
  const ATTRS = ["placeholder", "title", "aria-label", "alt"];
  // .msg / .report hold AI answers; .rich holds lesson content
  const SKIP = "script,style,textarea,code,pre,[translate=no],.rich,.msg:not(.ui),.report,[contenteditable],[contenteditable] *";

  function initial(){
    try { const s = localStorage.getItem(KEY); if (CODES.includes(s)) return s; } catch(e){}
    const nav = (navigator.language || "en").slice(0, 2).toLowerCase();
    return CODES.includes(nav) ? nav : "en";
  }
  let lang = initial();

  // ---- lookup: exact strings, then patterns with {0}, {1}…
  let exact = null, patterns = null;
  const norm = s => s.replace(/\s+/g, " ").trim();
  function build(){
    exact = new Map(); patterns = [];
    const tr = window.AX_TR || {};
    for (const k of Object.keys(tr)){
      if (/\{\d\}/.test(k)){
        const re = new RegExp("^" + k.split(/(\{\d\})/).map(p => /^\{\d\}$/.test(p) ? "(.+?)" : p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("") + "$");
        const order = (k.match(/\{\d\}/g) || []).map(x => +x[1]);
        patterns.push({ re, order, tr:tr[k], len:k.replace(/\{\d\}/g, "").length });
      } else exact.set(norm(k), tr[k]);
    }
    patterns.sort((a, b) => b.len - a.len);
  }
  function lookup(core){
    if (!exact) build();
    const i = CODES.indexOf(lang) - 1;
    const hit = exact.get(core);
    if (hit) return hit[i] || null;
    for (const p of patterns){
      const m = core.match(p.re);
      if (m){
        const t = p.tr[i]; if (!t) return null;
        const vals = {}; p.order.forEach((n, j) => vals[n] = m[j + 1]);
        return t.replace(/\{(\d)\}/g, (_, n) => { const v = vals[+n] ?? ""; return lookup(v) || v; });
      }
    }
    return null;
  }
  /* Translate a whole string (keeps its leading/trailing spaces). */
  function tr(s){
    if (lang === "en" || !s || !/[A-Za-z]/.test(s)) return s;
    const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const out = lookup(norm(m[2]));
    return out == null ? s : m[1] + out + m[3];
  }

  // ---- the page
  const origText = new WeakMap(), lastText = new WeakMap(), origAttr = new WeakMap();
  const skipped = el => !!(el && el.closest && el.closest(SKIP));
  function doText(n){
    if (skipped(n.parentElement)) return;
    const cur = n.data;
    const orig = lastText.has(n) && lastText.get(n) === cur ? origText.get(n) : cur;
    const out = tr(orig);
    origText.set(n, orig); lastText.set(n, out);
    // an <option> without a value uses its text as value: keep the English value so the page code still works
    const p = n.parentElement;
    if (out !== orig && p && p.tagName === "OPTION" && !p.hasAttribute("value")) p.setAttribute("value", norm(orig));
    if (out !== cur) n.data = out;
  }
  function doAttrs(el){
    if (skipped(el)) return;
    let o = origAttr.get(el); if (!o){ o = {}; origAttr.set(el, o); }
    for (const a of ATTRS){
      if (!el.hasAttribute(a)) continue;
      const cur = el.getAttribute(a);
      if (!o[a] || o[a].out !== cur) o[a] = { orig:cur };
      const out = tr(o[a].orig); o[a].out = out;
      if (out !== cur) el.setAttribute(a, out);
    }
  }
  function walk(root){
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 || skipped(root)) return;
    doAttrs(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? doText(n) : doAttrs(n);
  }
  // class / hidden / open changes show or hide parts of a page (tabs, panels): heights are reserved again
  const LAYOUT_ATTRS = ["class", "hidden", "open"];
  const OBSERVE = { childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:[...ATTRS, ...LAYOUT_ATTRS] };
  const inPage = t => t.closest && t.closest("#app, .sitefoot") && !t.closest(".sim-panel") && !t.closest(SKIP);
  const obs = new MutationObserver(list => {
    let pageChanged = false;
    for (const m of list){
      if (m.type === "characterData") doText(m.target);
      else if (m.type === "attributes"){
        if (LAYOUT_ATTRS.includes(m.attributeName)){ if (inPage(m.target)) pageChanged = true; }
        else doAttrs(m.target);
      }
      else {
        m.addedNodes.forEach(walk);
        // new content in the page (not the simulators' live updates): reserve heights again
        if (inPage(m.target)) pageChanged = true;
      }
    }
    if (pageChanged) reserve();   // runs before the browser paints, so the page never shows a jump
  });

  /* ---- same layout in every language
     Each block of text gets the height of its tallest translation (min-height), so switching language
     changes only the words: titles, paragraphs, cards and the page keep the same size and position. */
  const BLOCK_ROOTS = "#app, .sitefoot";
  /* Every box around the text, up to the page: a longer word can also make a row of tags or buttons wrap. */
  function blocksOf(n, root, out){
    if (n.parentElement && n.parentElement.closest("select, datalist")) return;   // dropdown options are not laid out
    for (let el = n.parentElement; el && el !== root; el = el.parentElement){
      if (out.has(el)) continue;
      const d = getComputedStyle(el).display;
      if (d !== "inline" && d !== "contents" && d !== "none" && (d === "table" || !d.startsWith("table"))) out.set(el, 0);
    }
  }
  /* Small framed things (buttons, labels) keep their own height, an empty line in them looks broken: the boxes around them
     keep the room. */
  const TIGHT = "button,.btn,.tag,.pill,.badge,.skill-chip,.seg,.cm-chip,.h-eyebrow";
  function reserveIn(root){
    // (a table ignores min-height: its height works as a minimum instead)
    const prop = el => el.tagName === "TABLE" ? "height" : "minHeight";
    root.querySelectorAll("[data-ax-minh]").forEach(el => { el.style[prop(el)] = el.dataset.axMinh === "-" ? "" : el.dataset.axMinh; el.removeAttribute("data-ax-minh"); if (el.dataset.axPack){ el.style.alignContent = ""; delete el.dataset.axPack; } });
    const items = [], blocks = new Map();
    // (the certificate is translated but keeps its own fixed A4 shape: no reserved heights inside it; .no-reserve:
    // parts that line themselves up, e.g. the plans of the Pricing page)
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: n => n.nodeType === 1 ? (n.matches(SKIP + ",.cert-wrap,.no-reserve") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT });
    for (let n = w.nextNode(); n; n = w.nextNode()){
      if (!/[A-Za-z]/.test(n.data)) continue;
      const orig = lastText.get(n) === n.data && origText.has(n) ? origText.get(n) : n.data;
      if (!n.parentElement || !n.parentElement.getClientRects().length) continue;   // not displayed
      items.push({ n, orig, cur:n.data }); blocksOf(n, root, blocks);
    }
    if (!items.length) return;
    const saved = lang;
    for (const l of CODES){
      lang = l; items.forEach(x => { x.n.data = tr(x.orig); });
      blocks.forEach((h, el) => { const hh = el.getBoundingClientRect().height; if (hh > h) blocks.set(el, hh); });
    }
    lang = saved; items.forEach(x => { x.n.data = x.cur; });
    blocks.forEach((h, el) => { if (el.closest(TIGHT)) return; const p = prop(el); el.dataset.axMinh = el.style[p] || "-"; el.style[p] = Math.ceil(h) + "px";
      // a row that wraps would share the reserved height among its lines: the buttons and labels in it would be stretched
      const c = getComputedStyle(el); if (c.display.endsWith("flex") && c.flexWrap === "wrap" && c.alignContent === "normal"){ el.style.alignContent = "flex-start"; el.dataset.axPack = "1"; } });
  }
  function reserve(){
    if (!window.AX_TR || document.readyState === "loading") return;   // loaded in <head>: DOMContentLoaded asks again
    if (document.documentElement.hasAttribute("data-i18n-noreserve")) return;   // the admin site: editors and long tables, no reserved heights
    obs.disconnect();
    try { document.querySelectorAll(BLOCK_ROOTS).forEach(reserveIn); }
    finally { obs.takeRecords(); obs.observe(document.body, OBSERVE); }
  }
  let reserveTimer = null;
  function queueReserve(){ clearTimeout(reserveTimer); reserveTimer = setTimeout(() => requestAnimationFrame(reserve), 60); }
  window.addEventListener("resize", queueReserve);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueReserve);

  /* The language pickers (top bar #langSel, footer [data-lang-sel]): a button with the language code that opens a
     list (listbox: arrows, Home/End, Enter or Space to choose, Escape to close). Drawn again after each change. */
  const GLOBE = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.2"/><path d="M2.8 12h18.4M12 2.8c2.6 2.6 3.8 5.7 3.8 9.2s-1.2 6.6-3.8 9.2c-2.6-2.6-3.8-5.7-3.8-9.2S9.4 5.4 12 2.8z"/></svg>';
  const CHEV = '<svg class="ax-ic chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  let pickers = 0;
  function fillPicker(){
    const word = tr("Language");
    document.querySelectorAll("#langSel, [data-lang-sel]").forEach(box => {
      const refocus = box.contains(document.activeElement), id = box.dataset.lid || (box.dataset.lid = "langList" + (++pickers));
      box.setAttribute("translate", "no");
      box.innerHTML = `<button type="button" class="lang-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}"
          aria-label="${word}: ${LANGS.find(l => l[0] === lang)[1]}" title="${word}">${GLOBE}<span>${lang.toUpperCase()}</span>${CHEV}</button>
        <ul class="lang-list" id="${id}" role="listbox" aria-label="${word}" tabindex="-1" hidden>${LANGS.map(([c, n]) =>
          `<li role="option" id="${id}-${c}" data-c="${c}" lang="${c}" aria-selected="${c === lang}">${n}<b>${c.toUpperCase()}</b></li>`).join("")}</ul>`;
      const btn = box.querySelector("button"), list = box.querySelector("ul"), items = [...list.children];
      let at = 0;
      const mark = i => { at = (i + items.length) % items.length; items.forEach((li, k) => li.classList.toggle("on", k === at)); list.setAttribute("aria-activedescendant", items[at].id); };
      const open = () => { list.hidden = false; btn.setAttribute("aria-expanded", "true"); mark(CODES.indexOf(lang)); list.focus(); };
      const close = back => { list.hidden = true; btn.setAttribute("aria-expanded", "false"); if (back) btn.focus(); };
      // the platform redraws its page for the new language and focuses it (js/app.js route): keep the focus here
      const pick = c => { close(true); I18N.set(c); box.querySelector(".lang-btn").focus(); };
      btn.onclick = () => list.hidden ? open() : close();
      btn.onkeydown = e => { if (e.key === "ArrowDown" || e.key === "ArrowUp"){ e.preventDefault(); open(); } };
      list.onkeydown = e => {
        const k = e.key;
        if (k === "ArrowDown" || k === "ArrowUp" || k === "Home" || k === "End"){
          e.preventDefault(); mark(k === "Home" ? 0 : k === "End" ? items.length - 1 : at + (k === "ArrowDown" ? 1 : -1));
        } else if (k === "Enter" || k === " "){ e.preventDefault(); pick(items[at].dataset.c); }
        else if (k === "Escape"){ e.preventDefault(); close(true); }
        else if (k === "Tab") close();
      };
      items.forEach((li, k) => { li.onclick = () => pick(li.dataset.c); li.onmousemove = () => { if (at !== k) mark(k); }; });
      list.addEventListener("focusout", e => { if (!box.contains(e.relatedTarget)) close(); });   // a click elsewhere closes it
      if (refocus) btn.focus();
    });
    // links to the information pages carry their title in every language: {"en":"About us","es":…}
    document.querySelectorAll("[data-l]").forEach(a => { const t = JSON.parse(a.dataset.l); a.textContent = t[lang] || t.en || Object.values(t)[0]; });
  }

  window.I18N = {
    langs: LANGS,
    get lang(){ return lang; },
    name: c => (LANGS.find(l => l[0] === c) || [c, c])[1],
    locale: () => LOCALES[lang],
    t(s, ...args){ let out = tr(s); args.forEach((a, i) => out = out.split("{" + i + "}").join(a)); return out; },
    set(l, quiet){
      if (!CODES.includes(l) || l === lang) return;
      lang = l;
      try { localStorage.setItem(KEY, l); } catch(e){}
      document.documentElement.lang = l;
      fillPicker(); walk(document.body);
      if (!quiet) window.dispatchEvent(new CustomEvent("ax-lang", { detail:l }));
    },
    translatePage: () => walk(document.body),
    // the top bar, translated as soon as it is read (the script at the end of <header>, index.html), before it is shown
    early(root){ if (!root) return; fillPicker(); walk(root); },
    // keep every language at the same layout (called again shortly after a page opens, for parts drawn later)
    reserve: () => queueReserve()
  };

  document.documentElement.lang = lang;
  document.addEventListener("DOMContentLoaded", () => {
    fillPicker(); walk(document.body);
    obs.observe(document.body, OBSERVE);
    queueReserve();
  });
})();
