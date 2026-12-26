/* AUTOLAXY admin: challenges (admin.html#/challenges, editor #/challenge/:id). Server side: server/challenges.py.
   A challenge has a title, a short description and its questions, written per language (nothing is translated
   automatically); the time, the pass mark, the emoji and the colour are shared. Passing it gives its badge (js/badge.js),
   shown live on the right. Editors (right "challenges") write drafts and ask an admin to publish them (AXflow). */
window.AdminChallenges = (function(){
  const A = () => window.AXapp, T = (s, ...a) => A().t(s, ...a);
  const esc = s => A().esc(s);
  const $ = i => document.getElementById(i);
  const API = "/api/admin/challenges";
  const LANGS = [["en", "English", "🇬🇧"], ["es", "Español", "🇪🇸"], ["fr", "Français", "🇫🇷"], ["de", "Deutsch", "🇩🇪"]];
  const MAX = { title:80, desc:240, questions:50, gems:10000 }, GEMS = 25;   // also in server/challenges.py
  const ICONS = ["🏆", "🥇", "⚡", "🔋", "🔌", "🛰️", "📡", "🚗", "🏎️", "🚙", "⚙️", "🔧", "🧰", "🩺", "🧠", "🛡️", "🛞", "📟", "🚦", "🌡️", "💡", "📊", "🧭", "🔒", "🤖", "🎯", "🚀", "⭐"];
  const copyOf = o => JSON.parse(JSON.stringify(o));
  const blankQ = () => ({ q:"", options:["", "", "", ""], a:0, why:"" });
  const blankV = () => ({ title:"", desc:"", questions:[blankQ()] });
  const first = c => c.versions.en || Object.values(c.versions)[0] || blankV();
  const title = c => { const v = c.versions[window.I18N ? I18N.lang : "en"] || first(c); return v.title; };
  const ready = c => Object.values(c.versions).every(v => v.questions.length);   // can be published
  const fail = (el, e) => { el.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; };
  let all = [];
  const take = r => { all = r.challenges; return r; };

  /* ================================================================ list */
  async function list(){
    A().setTitle("Challenges");
    A().render(A().head("Challenges", "Timed quizzes of the Challenges page. Members who pass one earn its badge.") + `<div id="adm"><p class="muted">Loading…</p></div>`);
    const el = $("adm");
    try { take(await A().api("GET", API)); } catch(e){ return fail(el, e); }
    if (!el.isConnected) return;
    const act = async (method, url, body, msg) => {
      try { take(await A().api(method, url, body)); await A().loadApprovals(); draw(); if (msg) toast(T(msg)); } catch(e){ toast(T(e.message)); }
    };
    function draw(){
      const n = all.length, admin = A().isAdmin(), flow = window.AXflow;
      const asked = c => { const x = A().approval("challenge", c.id); return x && x.state === "pending"; };
      el.innerHTML = `
        <div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:1rem">
          <p class="muted" style="margin:0">Members see the published challenges in this order, in their language when you wrote that version (otherwise in English).</p>
          <a class="btn" href="#/challenge/new">＋ New challenge</a></div>
        <div class="al-bar" id="chFind"></div>
        <div class="card" style="padding:.4rem">${n ? `<div class="table-wrap"><table class="ch-table">
          <tr>${admin ? "<th>Order</th>" : ""}<th>Challenge</th><th>Languages</th><th>Questions</th><th>Time</th><th>Pass mark</th><th>Reward</th><th>Badges earned</th><th>Status</th><th></th></tr>
          ${all.map((c, i) => `<tr data-row>
            ${admin ? `<td style="white-space:nowrap"><button type="button" class="ghost small" data-mv="${i}" data-d="-1" ${i ? "" : "disabled"} aria-label="Move up">↑</button>
              <button type="button" class="ghost small" data-mv="${i}" data-d="1" ${i < n - 1 ? "" : "disabled"} aria-label="Move down">↓</button></td>` : ""}
            <td><div class="ch-cell">${AXBadge.medal(c)}<b translate="no">${esc(title(c))}</b></div></td>
            <td style="white-space:nowrap" translate="no">${LANGS.filter(([l]) => c.versions[l]).map(([l]) => `<span class="tag">${l.toUpperCase()}</span>`).join(" ")}</td>
            <td>${first(c).questions.length}</td><td style="white-space:nowrap">${c.minutes} min</td><td>${c.pass}%</td><td translate="no" style="white-space:nowrap">💎 ${c.gems}</td><td>${c.earned}</td>
            <td>${flow.tag("challenge", c.id, c.published)}</td>
            <td style="text-align:right;white-space:nowrap"><a class="btn ghost small" href="/#/challenge/${esc(c.id)}" target="_blank" rel="noopener">View ↗</a>
              <a class="btn small" href="#/challenge/${esc(c.id)}">${flow.canChange(c.published) ? "Edit" : "Open"}</a>
              ${admin ? `<button type="button" class="ghost small" data-pub="${esc(c.id)}">${c.published ? "Hide" : "Publish"}</button>`
                : !c.published && !asked(c) && ready(c) ? `<button type="button" class="small" data-ask="${esc(c.id)}">Ask to publish</button>` : ""}
              ${flow.canChange(c.published) ? `<button type="button" class="ghost small danger-text" data-del="${esc(c.id)}">Delete</button>` : ""}</td></tr>`).join("")}</table></div>`
          : `<p class="muted" style="padding:1rem">There is no challenge yet.</p>`}</div>`;
      const of = id => all.find(c => c.id === id);
      AXlist.finder($("chFind"), { key:"challenges", label:"Search the challenges", none:"No challenge matches these filters.", rows:[...el.querySelectorAll("[data-row]")], items:all,
        text:c => [c.id, ...Object.values(c.versions).map(v => v.title + " " + v.desc)].join(" "),
        menus:[{ id:"status", label:"Status", all:"Every status", options:[["on", "Published"], ["off", "Draft"]], is:(c, v) => !!c.published === (v === "on") },
          AXlist.language((c, l) => !!c.versions[l])] });
      el.querySelectorAll("[data-mv]").forEach(b => b.onclick = () => {
        const ids = all.map(c => c.id), i = +b.dataset.mv, j = i + +b.dataset.d;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        act("POST", API, { order:ids });
      });
      el.querySelectorAll("[data-pub]").forEach(b => b.onclick = () => {
        const c = of(b.dataset.pub);
        if (c.published && !confirm(T("Hide “{0}”? Members can no longer open it. They keep the badges they earned.", title(c)))) return;
        act("POST", API, { publish:{ id:c.id, published:!c.published } }, c.published ? "Challenge hidden" : "Challenge published");
      });
      el.querySelectorAll("[data-ask]").forEach(b => b.onclick = async () => { b.disabled = true; if (await flow.ask("challenge", b.dataset.ask)) draw(); else b.disabled = false; });
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
        const c = of(b.dataset.del);
        if (confirm(T("Delete the challenge “{0}”? This cannot be undone. Members keep the badges they earned.", title(c))))
          act("DELETE", API + "?id=" + encodeURIComponent(c.id), null, "Challenge deleted");
      });
    }
    draw();
  }

  /* ================================================================ editor */
  async function editor(id){
    A().setTitle("Challenge editor");
    A().render(`<p class="muted">Loading…</p>`);
    const at = location.hash;
    try { take(await A().api("GET", API)); } catch(e){ A().render(`<div class="notice bad">${esc(e.message)}</div>`); return; }
    if (location.hash !== at) return;
    // every question shows four answer fields
    const open = c => { c = copyOf(c); Object.values(c.versions).forEach(v => v.questions.forEach(q => { while (q.options.length < 4) q.options.push(""); })); return c; };
    let c, dirty = false, lang = "en";
    if (id === "new") c = { id:"", icon:"🏆", color:"teal", minutes:5, pass:70, gems:GEMS, published:false, versions:{ en:blankV() } };
    else {
      c = all.find(x => x.id === id);
      if (!c){ A().render(A().head("Challenge not found", `<a href="#/challenges">Back to the challenges</a>`)); return; }
      c = open(c);
      if (!c.versions.en) lang = Object.keys(c.versions)[0];
    }
    const flow = window.AXflow, admin = A().isAdmin(), mine = () => flow.canChange(c.published);
    const onLeave = e => { if (dirty){ e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", onLeave);
    const guard = () => A().setGuard(() => !dirty || confirm(T("You have unsaved changes. Leave without saving?"))); guard();
    A().setCleanup(() => window.removeEventListener("beforeunload", onLeave));

    A().render(`
      <div class="ce-top">
        <div><div class="crumbs"><a href="#/challenges">Challenges</a> › <span>Editor</span></div><h1 id="chTitle"></h1></div>
        <div class="ce-actions"><span id="chStatus" class="small"></span>
          <a class="btn ghost" id="chView" target="_blank" rel="noopener">View ↗</a>
          <button type="button" class="ghost" id="chSave">Save</button><button type="button" id="chPub"></button></div>
        <div id="ceMsg" class="small" role="status"></div>
        <div id="chAppr" class="appr-box"></div>
      </div>
      <div class="sm-grid">
        <section class="card" id="chMain" aria-label="Texts and questions"></section>
        <aside class="card" id="chSide" aria-label="Rules and badge"></aside>
      </div>`);
    const say = (t, cls = "") => { $("ceMsg").textContent = t; $("ceMsg").className = "small " + cls; };
    const touch = () => { dirty = true; status(); };
    const filled = v => !!v && !!(v.title.trim() || v.desc.trim() || v.questions.some(q => q.q.trim()));

    function status(){
      const v = first(c), req = c.id && A().approval("challenge", c.id), wait = !!req && req.state === "pending";
      const h = $("chTitle"); h.textContent = v.title ? `${c.icon} ${v.title}` : "New challenge"; v.title ? h.setAttribute("translate", "no") : h.removeAttribute("translate");
      $("chStatus").innerHTML = `${c.published ? `<span class="tag free">● Published</span>` : `<span class="tag">○ Draft</span>`}
        ${dirty ? `<span class="unsaved">Unsaved changes</span>` : `<span class="muted">All changes saved</span>`}`;
      $("chPub").textContent = admin ? (c.published ? "Hide" : wait ? "Approve and publish" : "Publish") : wait && !dirty ? "Waiting for approval" : req ? "Ask again" : "Ask to publish";
      $("chPub").className = c.published ? "ghost" : "";
      $("chPub").hidden = !admin && c.published;
      $("chPub").disabled = !admin && wait && !dirty;
      $("chSave").hidden = !mine();
      $("chAppr").innerHTML = flow.bar("challenge", c.id, c.published);
      flow.bindBar($("chAppr"), "challenge", c.id, status);
      $("chView").hidden = !c.id; $("chView").href = `/#/challenge/${c.id}`;
    }

    /* ---- left: title, description and questions, per language */
    function main(){
      const box = $("chMain"), v = c.versions[lang], name = I18N.t({ en:"English", es:"Spanish", fr:"French", de:"German" }[lang]);
      const tabs = `<div class="ce-langs" role="tablist" aria-label="Language">${LANGS.map(([l, n, flag]) =>
        `<button type="button" role="tab" aria-selected="${l === lang}" class="ce-lang ${l === lang ? "on" : ""} ${c.versions[l] ? "" : "missing"}" data-lang="${l}" translate="no">${flag} ${n} <span class="small">${c.versions[l] ? "✓" : "＋"}</span></button>`).join("")}</div>`;
      const bindTabs = () => box.querySelectorAll("[data-lang]").forEach(b => b.onclick = () => { lang = b.dataset.lang; main(); preview(); });
      if (!v){
        const have = LANGS.filter(([l]) => c.versions[l]);
        box.innerHTML = tabs + `<h2 class="sm-h">${esc(T("No version in this language yet: {0}", name))}</h2>
          <p class="muted">Members who use this language see the English version (or the first one). Nothing is translated automatically.</p>
          ${mine() ? `<div class="row">${have.map(([l, n]) => `<button type="button" data-from="${l}">${esc(T("Copy the {0} version to translate it", n))}</button>`).join("")}<button type="button" class="ghost" data-from="">Start an empty version</button></div>` : ""}`;
        bindTabs();
        box.querySelectorAll("[data-from]").forEach(b => b.onclick = () => { const from = b.dataset.from; c.versions[lang] = from ? copyOf(c.versions[from]) : blankV(); touch(); main(); preview(); });
        return;
      }
      box.innerHTML = tabs + `<fieldset class="ch-set" ${mine() ? "" : "disabled"}>
        ${Object.keys(c.versions).length > 1 ? `<div class="item-top"><b>${esc(name)}</b><button type="button" class="ghost small danger-text" id="chDelV">Delete this language version</button></div>` : ""}
        <label>Title<input id="chT" value="${esc(v.title)}" maxlength="${MAX.title}" ${c.id ? "" : "autofocus"}></label>
        <label><span>Short description</span> <span class="small muted">(optional, on the challenge's card)</span><textarea id="chD" rows="2" maxlength="${MAX.desc}">${esc(v.desc)}</textarea></label>
        <h2 class="sm-h">${esc(T("Questions ({0})", v.questions.length))}</h2>
        ${v.questions.map((q, k) => `<div class="sub-edit" data-q="${k}">
          <div class="row" style="justify-content:space-between"><b class="small">${esc(T("Question {0}", k + 1))}</b>
            <span class="row" style="gap:.3rem"><button type="button" class="ghost small" data-up="${k}" ${k ? "" : "disabled"} aria-label="Move up">↑</button>
              <button type="button" class="ghost small" data-down="${k}" ${k < v.questions.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button>
              <button type="button" class="ghost small danger-text" data-qdel="${k}">Remove</button></span></div>
          <label>Question<input data-f="q" value="${esc(q.q)}" maxlength="300"></label>
          <fieldset class="opts"><legend class="small">Answers: select the correct one</legend>
            ${q.options.map((o, oi) => `<div class="row" style="gap:.5rem;flex-wrap:nowrap"><input type="radio" name="cha-${k}" data-a="${oi}" ${q.a === oi ? "checked" : ""} aria-label="${esc(T("Answer {0} is correct", oi + 1))}">
              <input data-o="${oi}" value="${esc(o)}" maxlength="200" placeholder="${esc(T(oi > 1 ? "Answer {0} (optional)" : "Answer {0}", oi + 1))}"></div>`).join("")}</fieldset>
          <label><span>Explanation shown after answering</span> <span class="small muted">(optional)</span><input data-f="why" value="${esc(q.why)}" maxlength="300"></label></div>`).join("")}
        <div class="row"><button type="button" class="ghost" id="chAdd" ${v.questions.length >= MAX.questions ? "disabled" : ""}>＋ Add a question</button></div></fieldset>`;
      bindTabs();
      $("chT").oninput = e => { v.title = e.target.value; touch(); preview(); };
      $("chD").oninput = e => { v.desc = e.target.value; touch(); };
      box.querySelectorAll("[data-q]").forEach(d => {
        const q = v.questions[+d.dataset.q];
        d.querySelectorAll("[data-f]").forEach(i => i.oninput = () => { q[i.dataset.f] = i.value; touch(); });
        d.querySelectorAll("[data-o]").forEach(i => i.oninput = () => { q.options[+i.dataset.o] = i.value; touch(); });
        d.querySelectorAll("[data-a]").forEach(i => i.onchange = () => { q.a = +i.dataset.a; touch(); });
      });
      const swap = (i, j) => { [v.questions[i], v.questions[j]] = [v.questions[j], v.questions[i]]; touch(); main(); };
      box.querySelectorAll("[data-up]").forEach(b => b.onclick = () => swap(+b.dataset.up, +b.dataset.up - 1));
      box.querySelectorAll("[data-down]").forEach(b => b.onclick = () => swap(+b.dataset.down, +b.dataset.down + 1));
      box.querySelectorAll("[data-qdel]").forEach(b => b.onclick = () => {
        const q = v.questions[+b.dataset.qdel];
        if ((q.q.trim() || q.options.some(o => o.trim())) && !confirm(T("Remove this question?"))) return;
        v.questions.splice(+b.dataset.qdel, 1); touch(); main();
      });
      $("chAdd").onclick = () => { v.questions.push(blankQ()); touch(); main(); box.querySelector(`[data-q="${v.questions.length - 1}"] [data-f=q]`).focus(); };
      const dv = $("chDelV");
      if (dv) dv.onclick = () => {
        if (!confirm(T("Delete this language version with its questions?"))) return;
        delete c.versions[lang]; lang = c.versions.en ? "en" : Object.keys(c.versions)[0]; touch(); main(); preview();
      };
    }

    /* ---- right: time, pass mark, and the badge (emoji, colour, live picture) */
    function side(){
      const box = $("chSide");
      box.innerHTML = `<fieldset class="ch-set" ${mine() ? "" : "disabled"}><h2 class="sm-h">Rules</h2>
        <div class="ch-rules"><label>Time, in minutes<input type="number" id="chMin" min="1" max="120" value="${c.minutes}"></label>
          <label>Right answers needed, in %<input type="number" id="chPass" min="1" max="100" value="${c.pass}"></label></div>
        <h2 class="sm-h">Reward</h2>
        <label>Diamonds for passing the challenge<input type="number" id="chGems" min="1" max="${MAX.gems}" value="${c.gems}"></label>
        <p class="small muted">Each member gets them once, at the first pass. They have 3 attempts a day; the ranking counts the challenges completed, then the attempts, then the time.</p>
        <h2 class="sm-h">Badge</h2>
        <label class="ch-emo">Emoji<input id="chIcon" class="sm-icon" value="${esc(c.icon)}" maxlength="16"></label>
        <div class="sm-icons" role="group" aria-label="Pick an emoji">${ICONS.map(i => `<button type="button" class="ghost small" data-ic="${i}" aria-label="${i}">${i}</button>`).join("")}</div>
        <p class="ch-lbl">Colour</p>
        <div class="ch-colors" role="group" aria-label="Colour">${Object.entries(AXBadge.COLORS).map(([k, [a, b]]) => `<button type="button" data-col="${k}" style="background:linear-gradient(135deg,${a},${b})" aria-label="${AXBadge.NAMES[k]}" title="${AXBadge.NAMES[k]}"></button>`).join("")}</div></fieldset>
        <p class="ch-lbl">Preview</p>
        <div class="ch-prev" id="chPrev" role="img" aria-label="Preview of the badge"></div>
        <p class="small muted">Members download it or print it: a small card in portrait (A6, 105 × 148 mm).</p>`;
      const mark = () => { box.querySelectorAll("[data-ic]").forEach(b => { const on = b.dataset.ic === c.icon; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
        box.querySelectorAll("[data-col]").forEach(b => { const on = b.dataset.col === c.color; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }); };
      const look = () => { touch(); mark(); preview(); };
      const num = (el, k) => { el.oninput = () => { const n = parseInt(el.value, 10); if (n >= +el.min && n <= +el.max){ c[k] = n; touch(); } }; el.onchange = () => { el.value = c[k]; }; };   // out of range: the last good value
      num($("chMin"), "minutes"); num($("chPass"), "pass"); num($("chGems"), "gems");
      $("chIcon").oninput = e => { c.icon = e.target.value.trim() || "🏆"; look(); };
      box.querySelectorAll("[data-ic]").forEach(b => b.onclick = () => { c.icon = $("chIcon").value = b.dataset.ic; look(); });
      box.querySelectorAll("[data-col]").forEach(b => b.onclick = () => { c.color = b.dataset.col; look(); });
      mark();
    }
    let wait = 0, turn = 0;
    function preview(){   // the badge as a member gets it, a moment after the last change
      clearTimeout(wait);
      wait = setTimeout(async () => {
        const my = ++turn, v = c.versions[lang] || first(c);
        const cv = await AXBadge.draw({ icon:c.icon, color:c.color, title:v.title || T("New challenge"), name:"Alex Morgan",
          date:new Date().toLocaleDateString(I18N.locale(), { day:"numeric", month:"short", year:"numeric" }) }).catch(() => null);
        const box = $("chPrev"); if (cv && box && my === turn) box.replaceChildren(cv);
      }, 150);
    }

    async function save(publish){
      const btns = document.querySelectorAll(".ce-actions button"); btns.forEach(b => b.disabled = true); say("Saving…");
      let ok = false;
      try {
        // a language left empty is not kept; a question left empty either
        const versions = Object.fromEntries(Object.entries(c.versions).filter(([, v]) => filled(v)).map(([l, v]) =>
          [l, { ...v, questions:v.questions.filter(q => q.q.trim() || q.why.trim() || q.options.some(o => o.trim())) }]));
        const r = take(await A().api("POST", API, { challenge:{ ...c, versions, published:publish } }));
        c = open(r.challenge); dirty = false; ok = true;
        if (!c.versions[lang]) lang = c.versions.en ? "en" : Object.keys(c.versions)[0];
        history.replaceState(null, "", "#/challenge/" + c.id); guard();
        await A().loadApprovals();
        main(); side(); preview();
        say(c.published ? "Saved. Members see it on the Challenges page." : admin ? "Saved as a draft: only the team can open it." : "Saved as a draft.", "ok-text");
      } catch(e){ say(e.message, "bad-text"); }
      btns.forEach(b => b.disabled = false); status();
      return ok;
    }
    $("chSave").onclick = () => save(c.published);
    $("chPub").onclick = async () => {
      if (admin){ if (!c.published || confirm(T("Hide “{0}”? Members can no longer open it. They keep the badges they earned.", first(c).title))) save(!c.published); return; }
      if (await save(false) && await flow.ask("challenge", c.id)) status();   // an editor: save the draft, then ask an admin
    };
    main(); side(); status(); preview();
  }

  return { list, editor };
})();
