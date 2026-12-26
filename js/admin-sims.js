/* AUTOLAXY admin: simulators (admin.html#/sims, editor #/sim/:id). Server side: server/sims.py.
   A simulator is made of HTML files, one per language (English, Spanish, French, German), uploaded here and downloadable.
   Its name, short description (cards) and introduction (above the simulator) are written per language too; then come
   the emoji, the address (made from the English name), Free or Premium access, a picture and the height.
   The files run in a sandboxed frame inside the simulator's page (js/sim-frame.js: height, language, theme, badges). */
window.AdminSims = (function(){
  const A = () => window.AXapp;
  const esc = s => A().esc(s);
  const $ = i => document.getElementById(i);
  const LANGS = [["en", "English", "🇬🇧"], ["es", "Español", "🇪🇸"], ["fr", "Français", "🇫🇷"], ["de", "Deutsch", "🇩🇪"]];
  const NAME = { en:"English", es:"Spanish", fr:"French", de:"German" };
  const MAX = { title:80, desc:240, intro:600 };   // also in server/sims.py
  const ICONS = ["🧪", "🚗", "🏎️", "🚙", "🚚", "⚙️", "🔧", "🔌", "🔋", "⚡", "🛰️", "📡", "🩺", "🔗", "🧩", "🛡️", "🏗️", "🛞", "📟", "🧠",
    "🚦", "🛣️", "🌡️", "⛽", "💡", "🎛️", "📊", "🧭", "🔒", "🤖"];
  const SANDBOX = "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock";   // as in js/app.js and server.py
  const LOOKS_HTML = /<\s*(!doctype|html|head|body|div|main|section|canvas|svg|script|style|p|h1|h2|table|form|button)\b/i;   // as HTML_HINT in server/sims.py
  const size = n => n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(1) + " MB";
  const day = t => t ? new Date(t * (t > 1e11 ? 1 : 1000)).toLocaleDateString("en-GB", { day:"numeric", month:"short", year:"numeric" }) : "—";
  const copyOf = o => JSON.parse(JSON.stringify(o));
  const slug = t => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "");
  let maxHtml = 10 * 1024 * 1024;

  async function load(){ return take(await A().api("GET", "/api/admin/sims")); }
  function take(r){ AX.sims = r.sims; maxHtml = r.maxHtml || maxHtml; return r; }
  const fail = (el, e) => { el.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; };

  /* The script of the simulator frames, put at the top of <head>: same rule as page() in server/sims.py. */
  function inject(text, lang, theme){
    const tag = `<script src="/js/sim-frame.js" data-lang="${lang}" data-theme="${theme}"></` + `script>`;
    for (const rx of [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i]){
      const m = rx.exec(text);
      if (m) return text.slice(0, m.index + m[0].length) + tag + text.slice(m.index + m[0].length);
    }
    return tag + text;
  }
  function download(text, name){
    const url = URL.createObjectURL(new Blob([text], { type:"text/html" })), a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /* The HTML files of every simulator, as they were uploaded: <address>/<address>.<language>.html in one ZIP file. */
  async function zipAll(sims, button){
    const want = sims.flatMap(s => s.langs.map(l => ({ s, l }))), files = [], label = button.textContent;
    button.disabled = true;
    try {
      for (let i = 0; i < want.length; i += 6){   // a few at a time
        button.textContent = A().t("Preparing… {0} of {1}", i, want.length);
        files.push(...await Promise.all(want.slice(i, i + 6).map(async ({ s, l }) => {
          const r = await fetch(`/api/admin/sims?raw=${encodeURIComponent(s.id)}&lang=${l}`, { credentials:"same-origin" });
          if (!r.ok) throw new Error(A().t("The file of “{0}” could not be read. Please try again.", s.title));
          return { name:`autolaxy-simulators/${s.id}/${s.id}.${l}.html`, data:new Uint8Array(await r.arrayBuffer()) };
        })));
      }
      AXlist.save(await AXlist.zip(files), "autolaxy-simulators.zip");
    } catch(e){ toast(e.message); }
    button.disabled = false; button.textContent = label;
  }

  /* ================================================================ list */
  async function list(){
    A().setTitle("Simulators");
    A().render(A().head("Simulators", "The simulators of the Simulators page. Each one is an HTML file per language that you upload, change and download here.") + `<div id="adm"><p class="muted">Loading…</p></div>`);
    const el = $("adm");
    let data;
    try { data = await load(); } catch(e){ return fail(el, e); }
    const act = async (method, url, body, msg) => {
      try { data = take(await A().api(method, url, body)); draw(); if (msg) toast(msg); } catch(e){ toast(e.message); }
    };
    function draw(){
      const sims = data.sims, n = sims.length;
      const admin = A().isAdmin(), flow = window.AXflow;   // an editor: hidden ones only, and asks an admin to publish (AXflow)
      const shown = s => s.published || !A().approval("sim", s.id) ? (s.published ? `<span class="tag free">● Published</span>` : `<span class="tag">○ Hidden</span>`) : flow.tag("sim", s.id, false);
      const asked = s => { const x = A().approval("sim", s.id); return x && x.state === "pending"; };
      el.innerHTML = `
        <div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:1rem">
          <p class="muted" style="margin:0">Visitors see the published simulators in this order, in their language when there is a file for it (otherwise in English).</p>
          <div class="row">${sims.some(s => s.langs.length) ? `<button type="button" class="ghost" id="smZip">⬇ Download all (ZIP)</button>` : ""}<a class="btn" href="#/sim/new">＋ New simulator</a></div>
        </div>
        <div class="al-bar" id="smFind"></div>
        <div class="card" style="padding:.4rem">${n ? `<div class="table-wrap"><table>
          <tr>${admin ? "<th>Order</th>" : ""}<th>Simulator</th><th>HTML files</th><th>Access</th><th>Status</th><th>Updated</th><th></th></tr>
          ${sims.map((s, i) => `<tr data-row>
            ${admin ? `<td style="white-space:nowrap"><button type="button" class="ghost small" data-mv="${i}" data-d="-1" ${i ? "" : "disabled"} aria-label="Move up">↑</button>
              <button type="button" class="ghost small" data-mv="${i}" data-d="1" ${i < n - 1 ? "" : "disabled"} aria-label="Move down">↓</button></td>` : ""}
            <td><b translate="no">${esc(s.icon)} ${esc(s.title)}</b><div class="small muted mono">#/sim/${esc(s.id)}</div></td>
            <td style="white-space:nowrap">${LANGS.map(([l]) => s.files[l] ? `<span class="tag" title="${NAME[l]} file, ${size(s.files[l].size)}">${l.toUpperCase()}</span>` : `<span class="tag sm-none" title="No ${NAME[l]} file">${l.toUpperCase()}</span>`).join(" ")}</td>
            <td><span>${s.free ? "Free" : "Premium"}</span>${s.free ? "" : `<div class="small muted" translate="no">💎 ${s.gems || AX.gemPrices.sim}</div>`}</td>
            <td>${shown(s)}</td>
            <td class="small">${day(s.updated)}</td>
            <td style="text-align:right;white-space:nowrap"><a class="btn ghost small" href="/#/sim/${esc(s.id)}" target="_blank" rel="noopener">View ↗</a>
              <a class="btn small" href="#/sim/${esc(s.id)}">${flow.canChange(s.published) ? "Edit" : "Open"}</a>
              ${admin ? `<button type="button" class="ghost small" data-pub="${esc(s.id)}">${s.published ? "Hide" : "Publish"}</button>`
                : !s.published && !asked(s) && s.langs.length ? `<button type="button" class="small" data-ask="${esc(s.id)}">Ask to publish</button>` : ""}
              ${flow.canChange(s.published) ? `<button type="button" class="ghost small danger-text" data-del="${esc(s.id)}">Delete</button>` : ""}</td></tr>`).join("")}</table></div>`
          : `<p class="muted" style="padding:1rem">There is no simulator. <a href="#/sim/new">Add one</a>.</p>`}</div>
        ${data.originals.length && admin ? `<div class="card" style="margin-top:1rem"><h3 style="margin-top:0">Original simulators</h3>
          <p class="small muted">The simulators AUTOLAXY started with, that you deleted. Add one again, with its files in the four languages, at the end of the list.</p>
          <div class="row"><select id="smRestore" aria-label="Original simulator to add again">${data.originals.map(r => `<option value="${esc(r.id)}">${esc(r.icon)} ${esc(r.title)}</option>`).join("")}</select>
            <button type="button" id="smRestoreBtn">Add it again</button></div></div>` : ""}`;
      AXlist.finder($("smFind"), { key:"sims", label:"Search the simulators", none:"No simulator matches these filters.", rows:[...el.querySelectorAll("[data-row]")], items:sims,
        text:s => [s.title, s.id, s.desc, ...Object.values(s.texts || {}).map(t => t.title)].join(" "),
        menus:[{ id:"access", label:"Access", all:"Free and Premium", options:[["free", "Free"], ["premium", "Premium"]], is:(s, v) => !!s.free === (v === "free") },
          { id:"status", label:"Status", all:"Every status", options:[["on", "Published"], ["off", "Hidden"]], is:(s, v) => !!s.published === (v === "on") },
          AXlist.language((s, l) => !!s.files[l])] });
      if ($("smZip")) $("smZip").onclick = e => zipAll(sims, e.currentTarget);
      el.querySelectorAll("[data-mv]").forEach(b => b.onclick = () => {
        const ids = sims.map(s => s.id), i = +b.dataset.mv, j = i + +b.dataset.d;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        act("POST", "/api/admin/sims", { order:ids });
      });
      el.querySelectorAll("[data-pub]").forEach(b => b.onclick = async () => {
        const s = sims.find(x => x.id === b.dataset.pub);
        if (s.published){ if (confirm(`Hide “${s.title}”? Visitors can no longer open it.`)) act("POST", "/api/admin/sims", { publish:{ id:s.id, published:false } }, "Simulator hidden"); return; }
        const ans = s.langs.length ? await AdminCommunity.askAnnounce({ kind:"sim", event:"new", name:s.title, desc:s.desc, told:null, publishing:true }) : "no";
        if (!ans) return;
        await act("POST", "/api/admin/sims", { publish:{ id:s.id, published:true } }, "Simulator published");
        if (ans === "yes") try { await A().api("POST", "/api/admin/sims", { announce:{ id:s.id, event:"new" } }); toast("Announced in News & Announcements"); } catch(e){ toast(e.message); }
      });
      el.querySelectorAll("[data-ask]").forEach(b => b.onclick = async () => { b.disabled = true; if (await flow.ask("sim", b.dataset.ask)) draw(); else b.disabled = false; });
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
        const s = sims.find(x => x.id === b.dataset.del);
        if (!confirm(`Delete the simulator “${s.title}” and the HTML files you uploaded for it? This cannot be undone. Download the files first if you want to keep them.`)) return;
        act("DELETE", "/api/admin/sims?id=" + encodeURIComponent(s.id), null, "Simulator deleted");
      });
      const rb = $("smRestoreBtn");
      if (rb) rb.onclick = () => act("POST", "/api/admin/sims", { restore:$("smRestore").value }, "Simulator added");
    }
    draw();
  }

  /* ================================================================ editor */
  async function editor(id){
    A().setTitle("Simulator editor");
    A().render(`<p class="muted">Loading…</p>`);
    try { await load(); } catch(e){ A().render(`<div class="notice bad">${esc(e.message)}</div>`); return; }
    let origId = id === "new" ? "" : id, s;
    if (!origId) s = { id:"", icon:"🧪", title:"", desc:"", intro:"", texts:{}, free:true, gems:0, published:false, height:0, image:"", files:{} };
    else {
      s = AX.sims.find(x => x.id === id);
      if (!s){ A().render(A().head("Simulator not found", `<a href="#/sims">Back to the simulators</a>`)); return; }
      s = copyOf(s);
    }
    let lang = "en", dirty = false, idTouched = !!origId, preview = false;
    let pending = {};          // lang -> {html, name}: new files, uploaded with the next save
    const drop = new Set();    // languages whose file is removed with the next save
    const onLeave = e => { if (dirty){ e.preventDefault(); e.returnValue = ""; } };
    const onMsg = e => {   // the preview frame tells its height (js/sim-frame.js)
      const f = $("smFrame"), d = f && e.source === f.contentWindow && e.data;
      if (d && d.autolaxy === "height" && !(s.height > 0)) f.style.height = Math.min(Math.max(Math.round(+d.height) || 0, 150), 6000) + "px";
    };
    window.addEventListener("beforeunload", onLeave);
    window.addEventListener("message", onMsg);
    const guard = () => A().setGuard(() => !dirty || confirm("You have unsaved changes. Leave without saving?")); guard();
    A().setCleanup(() => { window.removeEventListener("beforeunload", onLeave); window.removeEventListener("message", onMsg); });

    A().render(`
      <div class="ce-top">
        <div><div class="crumbs"><a href="#/sims">Simulators</a> › Editor</div><h1 id="smTitle"></h1></div>
        <div class="ce-actions"><span id="smStatus" class="small"></span>
          <a class="btn ghost" id="smView" target="_blank" rel="noopener">View ↗</a>
          <button type="button" class="ghost" id="smSave">Save</button><button type="button" id="smPub"></button></div>
        <div id="ceMsg" class="small" role="status"></div>
        <div id="smAppr" class="appr-box"></div>
      </div>
      <div class="sm-grid">
        <section class="card" id="smMain" aria-label="Name, texts and HTML file"></section>
        <aside class="card" id="smSide" aria-label="Emoji, address and access"></aside>
        <section class="sm-wide" id="smPrevBox" aria-label="Preview"></section>
      </div>`);

    const touch = () => { dirty = true; status(); };
    const say = (t, cls = "") => { $("ceMsg").textContent = t; $("ceMsg").className = "small " + cls; };
    const hasFile = l => !!pending[l] || (!!s.files[l] && !drop.has(l));
    const hasText = l => l === "en" ? !!s.title : !!s.texts[l];
    function status(){
      $("smTitle").textContent = s.title ? `${s.icon} ${s.title}` : "New simulator";
      $("smStatus").innerHTML = `${s.published ? `<span class="tag free">● Published</span>` : `<span class="tag">○ Hidden</span>`}
        ${dirty ? `<span class="unsaved">Unsaved changes</span>` : `<span class="muted">All changes saved</span>`}`;
      const admin = A().isAdmin(), flow = window.AXflow, req = origId && A().approval("sim", origId);
      // an editor never publishes: "Ask to publish" (saves first); a published simulator is not theirs to change
      $("smPub").textContent = admin ? (s.published ? "Hide" : req && req.state === "pending" ? "Approve and publish" : "Publish")
        : req && req.state === "pending" && !dirty ? "Waiting for approval" : req ? "Ask again" : "Ask to publish";
      $("smPub").className = s.published ? "ghost" : "";
      $("smPub").hidden = !admin && s.published;
      $("smPub").disabled = !admin && !!req && req.state === "pending" && !dirty;
      $("smSave").hidden = !flow.canChange(s.published);
      $("smAppr").innerHTML = flow.bar("sim", origId, s.published);
      flow.bindBar($("smAppr"), "sim", origId, status);
      $("smView").hidden = !origId; $("smView").href = `/#/sim/${origId}`;
    }
    const setId = v => { s.id = v; const a = $("smId"), b = $("smIdShow"); if (a) a.value = v; if (b) b.textContent = v || "…"; };

    /* ---- left: name, texts and the HTML file, per language */
    function main(){
      const box = $("smMain"), en = lang === "en", t = en ? s : (s.texts[lang] || { title:"", desc:"", intro:"" }), name = NAME[lang];
      const ph = k => en ? "" : ` placeholder="${esc(s[k])}"`;
      const f = s.files[lang], p = pending[lang];
      const fileLine = p ? `New file: <b>${esc(p.name)}</b> (${size(new Blob([p.html]).size)}). It is uploaded when you save.`
        : f && drop.has(lang) ? `The ${name} file is removed when you save.`
        : f ? `${f.original ? "Original file" : "Uploaded on " + day(f.v)} (${size(f.size)}).`
        : `No ${name} file yet.${en ? "" : " Visitors who use " + name + " get the English file."}`;
      box.innerHTML = `
        <div class="ce-langs" role="tablist" aria-label="Language">${LANGS.map(([l, n, flag]) =>
          `<button type="button" role="tab" aria-selected="${l === lang}" class="ce-lang ${l === lang ? "on" : ""} ${hasText(l) || hasFile(l) ? "" : "missing"}" data-lang="${l}">${flag} ${n}
            <span class="small" title="${hasFile(l) ? "Has an HTML file" : "No HTML file"}">${hasFile(l) ? "✓" : "＋"}</span></button>`).join("")}</div>
        <h2 class="sm-h">${en ? "Name and texts" : `${name} name and texts`}</h2>
        ${en ? "" : `<p class="small muted" style="margin:-.4rem 0 .6rem">Leave a field empty to show the English text (in grey).</p>`}
        <label>Name of the simulator<input id="smT" value="${esc(t.title)}" maxlength="${MAX.title}"${ph("title")} ${en && !origId ? "autofocus" : ""}></label>
        <label>Short description <span class="small muted">(on the cards, up to ${MAX.desc} characters)</span><textarea id="smD" rows="2" maxlength="${MAX.desc}"${ph("desc")}>${esc(t.desc)}</textarea></label>
        <label>Introduction <span class="small muted">(above the simulator: what to try, up to ${MAX.intro} characters)</span><textarea id="smI" rows="3" maxlength="${MAX.intro}"${ph("intro")}>${esc(t.intro)}</textarea></label>
        <h2 class="sm-h" style="margin-top:1.2rem">${name} HTML file</h2>
        <div class="sm-file"><p style="margin:0 0 .6rem">${fileLine}</p>
          <input type="file" id="smFile" accept=".html,.htm,text/html" hidden>
          <div class="row">
            <button type="button" ${hasFile(lang) ? `class="ghost"` : ""} id="smFileBtn">${hasFile(lang) ? "Replace the file" : "Choose an HTML file"}</button>
            ${!en && !hasFile(lang) && hasFile("en") ? `<button type="button" class="ghost" id="smCopy">Start from the English file</button>` : ""}
            ${hasFile(lang) ? `<button type="button" class="ghost" id="smDl">⬇ Download</button>
              <button type="button" class="ghost" id="smPrevBtn" aria-expanded="${preview}">${preview ? "Close the preview" : "👁 Preview"}</button>
              <button type="button" class="ghost danger-text" id="smRm">Remove</button>` : ""}
            ${f && drop.has(lang) ? `<button type="button" class="ghost" id="smKeep">Keep it</button>` : ""}
          </div></div>`;
      box.querySelectorAll("[data-lang]").forEach(b => b.onclick = () => { lang = b.dataset.lang; main(); drawPreview(); });
      const set = (k, v) => {
        if (en) s[k] = v;
        else {
          const x = s.texts[lang] = s.texts[lang] || { title:"", desc:"", intro:"" }; x[k] = v;
          if (!x.title && !x.desc && !x.intro) delete s.texts[lang];
        }
        touch();
      };
      $("smT").oninput = e => { set("title", e.target.value); if (en && !idTouched) setId(slug(e.target.value)); };
      $("smD").oninput = e => set("desc", e.target.value);
      $("smI").oninput = e => set("intro", e.target.value);
      const file = $("smFile");
      $("smFileBtn").onclick = () => file.click();
      file.onchange = async () => {
        const fl = file.files[0]; if (!fl) return;
        if (fl.size > maxHtml) return say(`An HTML file can be at most ${size(maxHtml)}.`, "bad-text");
        const text = await fl.text();
        if (!LOOKS_HTML.test(text.slice(0, 200000))) return say("This file does not look like an HTML page.", "bad-text");
        pending[lang] = { html:text, name:fl.name }; drop.delete(lang);
        if (en && !s.title){   // a new simulator takes the title of the page (the file is only parsed, nothing in it runs)
          const tt = (new DOMParser().parseFromString(text, "text/html").title || "").trim().slice(0, MAX.title);
          if (tt){ s.title = tt; if (!idTouched) setId(slug(tt)); }
        }
        say(""); preview = true; touch(); main(); drawPreview();
      };
      const cp = $("smCopy");
      if (cp) cp.onclick = async () => {
        try {
          const html = pending.en ? pending.en.html : await (async () => {
            const r = await fetch(`/api/admin/sims?raw=${encodeURIComponent(origId)}&lang=en`, { credentials:"same-origin" });
            if (!r.ok) throw new Error("Could not read the English file."); return r.text(); })();
          pending[lang] = { html, name:`copy of the English file` }; preview = true; touch(); main(); drawPreview();
          say(`Download it, translate its texts, then upload it here as the ${name} file. Until then it is the same as the English one.`, "ok-text");
        } catch(e){ say(e.message, "bad-text"); }
      };
      const dl = $("smDl");
      if (dl) dl.onclick = () => {
        const fname = `${s.id || "simulator"}.${lang}.html`;
        if (p) return download(p.html, fname);
        const a = document.createElement("a"); a.href = `/api/admin/sims?raw=${encodeURIComponent(origId)}&lang=${lang}`; a.download = fname; a.click();
      };
      const pb = $("smPrevBtn"); if (pb) pb.onclick = () => { preview = !preview; main(); drawPreview(); };
      const rm = $("smRm");
      if (rm) rm.onclick = () => {
        if (!confirm(`Remove the ${name} file?${en ? " Visitors then get another language's file." : " Visitors who use " + name + " then get the English file."}`)) return;
        if (pending[lang]) delete pending[lang];
        if (s.files[lang]) drop.add(lang);
        preview = false; touch(); main(); drawPreview();
      };
      const kp = $("smKeep"); if (kp) kp.onclick = () => { drop.delete(lang); touch(); main(); };
    }

    /* ---- right: emoji, address, access, picture, height */
    function side(){
      const box = $("smSide");
      box.innerHTML = `<h2 class="sm-h">Emoji</h2>
        <div class="sm-iconrow"><span class="sm-icon-now" aria-hidden="true">${esc(s.icon)}</span>
          <label style="margin:0">Any emoji<input id="smIcon" class="sm-icon" value="${esc(s.icon)}" maxlength="16"></label></div>
        <div class="sm-icons" role="group" aria-label="Pick an emoji">${ICONS.map(i => `<button type="button" class="ghost small ${i === s.icon ? "on" : ""}" data-ic="${i}" aria-label="${i}" aria-pressed="${i === s.icon}">${i}</button>`).join("")}</div>
        <h2 class="sm-h">Address</h2>
        <input id="smId" value="${esc(s.id)}" maxlength="40" placeholder="made from the name" aria-label="Address">
        <p class="small muted" style="margin:.3rem 0 0">/#/sim/<span id="smIdShow">${esc(s.id) || "…"}</span>${origId ? "<br>Changing it breaks links that people saved." : ""}</p>
        <fieldset class="sm-radios"><legend>Access</legend>
          <label class="check"><input type="radio" name="smFree" value="1" ${s.free ? "checked" : ""}> Free: everyone</label>
          <label class="check"><input type="radio" name="smFree" value="0" ${s.free ? "" : "checked"}> Premium: unlocked with Diamonds, or open with full access</label>
          <label id="smGemsL" ${s.free ? "hidden" : ""}><span>Price in Diamonds</span><input type="number" id="smGems" min="1" max="100000" step="1" value="${s.gems || ""}" placeholder="${AX.gemPrices.sim}">
            <span class="small muted">${esc(A().t("Members unlock the simulator for good with this many Diamonds. Empty: the standard price, {0}.", AX.gemPrices.sim))}</span></label></fieldset>
        <fieldset class="sm-radios"><legend>Height on the page</legend>
          <label class="check"><input type="radio" name="smH" value="auto" ${s.height > 0 ? "" : "checked"}> Fits its content</label>
          <label class="check"><input type="radio" name="smH" value="fixed" ${s.height > 0 ? "checked" : ""}> Fixed:
            <input type="number" id="smHpx" min="200" max="3000" step="10" value="${s.height > 0 ? s.height : 700}" style="width:6rem" aria-label="Height in pixels"> px</label>
          <p class="small muted" style="margin:0">Fixed: for a page that fills the window (height: 100vh).</p></fieldset>
        <h2 class="sm-h">Picture <span class="small muted">(optional)</span></h2>
        <div class="ce-thumb" style="margin-top:0"><div class="ce-thumb-box">${s.image ? `<img src="${esc(s.image)}" alt="Picture">` : "No picture"}</div>
          <div><p class="small muted" style="margin:0 0 .5rem">At the top of the simulator's card. A wide picture (16:9) looks best.</p>
            <input type="file" id="smImg" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
            <div class="row"><button type="button" class="ghost small" id="smImgBtn">${s.image ? "Change" : "Choose a picture"}</button>
              ${s.image ? `<button type="button" class="ghost small danger-text" id="smImgDel">Remove</button>` : ""}<span class="small" id="smImgMsg" role="status"></span></div></div></div>`;
      const pickIcon = v => { s.icon = v; touch(); box.querySelector(".sm-icon-now").textContent = v;
        box.querySelectorAll("[data-ic]").forEach(b => { const on = b.dataset.ic === v; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }); };
      $("smIcon").oninput = e => pickIcon(e.target.value.trim());
      box.querySelectorAll("[data-ic]").forEach(b => b.onclick = () => { $("smIcon").value = b.dataset.ic; pickIcon(b.dataset.ic); });
      $("smId").oninput = e => { idTouched = true; s.id = e.target.value.trim().toLowerCase(); $("smIdShow").textContent = s.id || "…"; touch(); };
      box.querySelectorAll("[name=smFree]").forEach(r => r.onchange = () => { s.free = r.value === "1"; $("smGemsL").hidden = s.free; touch(); });
      $("smGems").oninput = e => { s.gems = +e.target.value || 0; touch(); };
      const hpx = $("smHpx");
      const setH = () => { s.height = box.querySelector("[name=smH]:checked").value === "fixed" ? Math.max(200, Math.min(3000, +hpx.value || 700)) : 0; touch(); drawPreview(); };
      box.querySelectorAll("[name=smH]").forEach(r => r.onchange = setH);
      hpx.onchange = () => { box.querySelector("[name=smH][value=fixed]").checked = true; setH(); };
      const file = $("smImg");
      $("smImgBtn").onclick = () => file.click();
      file.onchange = async () => {
        const f = file.files[0]; if (!f) return;
        const msg = $("smImgMsg");
        if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)){ msg.textContent = "Choose a PNG, JPEG, GIF or WebP picture."; msg.className = "small bad-text"; return; }
        msg.textContent = "Uploading…"; msg.className = "small";
        try { s.image = await A().upload(f); touch(); side(); } catch(err){ msg.textContent = err.message; msg.className = "small bad-text"; }
      };
      const del = $("smImgDel"); if (del) del.onclick = () => { s.image = ""; touch(); side(); };
    }

    /* ---- below: the preview of the language open on the left, and how to make a file */
    function drawPreview(){
      const box = $("smPrevBox"), theme = AXTheme.get();
      const show = preview && hasFile(lang);
      box.innerHTML = `${show ? `<p class="small muted" style="margin:0 0 .4rem">Preview of the ${NAME[lang]} file${pending[lang] ? " (not saved yet)" : ""}, as visitors see it in the ${theme} theme:</p>
          <iframe class="sm-embed" id="smFrame" title="Preview of the simulator" sandbox="${SANDBOX}" style="height:${s.height > 0 ? s.height : 600}px"></iframe>` : ""}
        <details class="card sm-help"><summary>How to make a simulator file</summary>
          <ul>
            <li><b>One HTML file per language</b>, with its CSS and JavaScript inside it, up to ${size(maxHtml)}. Start from the <a href="/assets/simulator-starter.html" download="simulator-starter.html">starter file</a>, or download the file of another simulator and change it.</li>
            <li><b>Pictures</b>: use https:// addresses, or upload a picture here and paste its address into your file:
              <input type="file" id="smAsset" accept="image/png,image/jpeg,image/gif,image/webp" hidden> <button type="button" class="ghost small" id="smAssetBtn">Upload a picture</button> <span class="small mono" id="smAssetUrl"></span></li>
            <li><b>It is shown inside the simulator's page</b>, without a frame: give it a transparent background, or the platform's (<span class="mono">html[data-ax-theme="light"]</span> in CSS for the light theme).</li>
            <li><b>It runs in a sandbox</b>: it cannot use the visitor's account or the platform's data. localStorage works but is forgotten when the page closes. Links to other sites must open in a new tab (<span class="mono">target="_blank"</span>).</li>
            <li><b>From the platform</b>: <span class="mono">window.AUTOLAXY.lang</span> (en, es, fr, de), <span class="mono">AUTOLAXY.theme</span> (dark, light), <span class="mono">AUTOLAXY.on(fn)</span> when the theme changes, <span class="mono">AUTOLAXY.flag(name)</span> for the badges.</li>
          </ul></details>`;
      const af = $("smAsset");
      $("smAssetBtn").onclick = () => af.click();
      af.onchange = async () => {
        const f = af.files[0], out = $("smAssetUrl"); if (!f) return;
        out.textContent = "Uploading…";
        try { const url = await A().upload(f); out.textContent = url; navigator.clipboard && navigator.clipboard.writeText(url).then(() => toast("Address copied")).catch(() => {}); }
        catch(err){ out.textContent = err.message; }
      };
      if (!show) return;
      const fr = $("smFrame");
      if (pending[lang]) fr.srcdoc = inject(pending[lang].html, lang, theme);
      else fr.src = `/sims/${encodeURIComponent(origId)}.html?v=${s.files[lang].v}&file=${lang}&lang=${lang}&theme=${theme}`;
    }

    async function save(publish){
      if (publish && !["en", "es", "fr", "de"].some(hasFile)) return say("Upload an HTML file (at least the English one) before publishing.", "bad-text");
      // published, or changed while published: announce it in News & Announcements? (server: community.announce)
      const wasLive = !!(s.published && origId && Object.keys(s.files || {}).length);
      let announce = null;
      if (publish && A().isAdmin() && (!wasLive || dirty || Object.keys(pending).length || drop.size)){
        const ans = await AdminCommunity.askAnnounce({ kind:"sim", event:wasLive ? "update" : "new", name:s.title, desc:s.desc, told:null, publishing:!s.published });
        if (!ans) return say("Not saved.");
        if (ans === "yes") announce = wasLive ? "update" : "new";
      }
      const btns = document.querySelectorAll(".ce-actions button"); btns.forEach(b => b.disabled = true); say("Saving…");
      try {
        const post = body => A().api("POST", "/api/admin/sims", body);
        const { files, ...meta } = s;
        let r = await post({ sim:{ ...meta, published:publish }, originalId:origId });
        const sid = s.id.trim().toLowerCase();
        origId = sid; idTouched = true;
        history.replaceState(null, "", "#/sim/" + sid); guard();
        for (const l of drop){ r = await post({ file:{ id:sid, lang:l, html:null } }); drop.delete(l); }
        for (const [l, p] of Object.entries(pending)){
          say(`Uploading the ${NAME[l]} file…`);
          r = await post({ file:{ id:sid, lang:l, html:p.html } }); delete pending[l];
        }
        take(r);
        s = copyOf(r.sims.find(x => x.id === sid)); dirty = false;
        await A().loadApprovals();
        if (announce) await post({ announce:{ id:sid, event:announce } });
        draw(); say((s.published ? "Saved. Visitors see it on the Simulators page." : A().isAdmin() ? "Saved. The simulator is hidden: only admins can open it." : "Saved as a draft.")
          + (announce ? " Announced in News & Announcements." : ""), "ok-text");
      } catch(e){ say(e.message, "bad-text"); }
      btns.forEach(b => b.disabled = false);
    }
    function draw(){ main(); side(); drawPreview(); status(); }
    $("smSave").onclick = () => save(s.published);
    $("smPub").onclick = async () => {
      if (!A().isAdmin()){   // an editor: save the draft, then ask an admin to publish it
        if (!["en", "es", "fr", "de"].some(hasFile)) return say("Upload an HTML file (at least the English one) first.", "bad-text");
        await save(false);
        if (!dirty && origId && await window.AXflow.ask("sim", origId)) status();
        return;
      }
      if (!s.published || confirm("Hide this simulator? Visitors can no longer open it.")) save(!s.published);
    };
    draw();
  }

  return { list, editor };
})();
