/* Admin: the job listings (admin.html#/jobs). They come by themselves from job services (server/jobs.py): the admin pastes the
   keys, chooses countries and searches, and can hide a listing. The keys never come back to the browser, only their end. */
window.AdminJobs = (() => {
  const T = (s, ...a) => AXapp.t(s).replace(/\{(\d)\}/g, (m, i) => a[i]);
  const SITE = c => "https://" + ({ us:"", gb:"uk." }[c] ?? c + ".") + "jooble.org/api/about";
  const SUB = "Real listings that arrive by themselves from job services. Paste your keys, choose the countries and the searches: the Jobs page of the platform is then updated about twice a day.";

  async function page(){
    const { esc, api, head } = AXapp;
    const here = () => location.hash.startsWith("#/jobs");
    const land = c => { try { return new Intl.DisplayNames([I18N.lang], { type:"region" }).of(c.toUpperCase()); } catch(e){ return c.toUpperCase(); } };
    const when = t => new Date(t * 1000).toLocaleString(I18N.locale(), { dateStyle:"medium", timeStyle:"short" });
    AXapp.setTitle("Jobs");
    AXapp.render(head("Jobs", SUB) + `<div class="card"><p class="muted">Loading…</p></div>`);
    let d;
    try { d = await api("GET", "/api/admin/jobs"); } catch(e){ if (here()) AXapp.render(head("Jobs", SUB) + `<div class="notice bad">${esc(T(e.message))}</div>`); return; }
    if (!here()) return;
    const s = d.set, sorted = l => [...l].sort((a, b) => land(a).localeCompare(land(b)));
    const run = k => { const r = d.runs[k]; return !r ? "" : r.error ? `<p class="notice bad small">${esc(r.error.replace(/^(?:([A-Z]{2}): )?(.*)$/, (m, c, x) => (c ? land(c) + ": " : "") + T(x)))}</p>`
      : `<p class="small ok-text">✓ ${esc(T("Last update: {0}", when(r.t)))}</p>`; };
    const joo = j => `<div class="jb-row"><select data-jc aria-label="Country" translate="no">${sorted(d.countries.jooble).map(c => `<option value="${c}" ${c === j.country ? "selected" : ""}>${esc(land(c))}</option>`).join("")}</select>
        <input data-jk autocomplete="off" spellcheck="false" maxlength="80" aria-label="Jooble key" placeholder="${esc(j.key ? T("Saved, ends in {0}", j.key) : T("Paste the key"))}">
        <a class="small" data-jl target="_blank" rel="noopener" href="${SITE(j.country)}">Get this key ↗</a><button type="button" class="ghost small del" data-jx>Remove</button></div>`;
    AXapp.render(head("Jobs", SUB) + `
      ${d.ready ? "" : `<div class="notice"><b>To start, add one key.</b> <span>Adzuna is the best first choice: one free key for 19 countries.</span></div>`}
      <form id="jbForm" class="jb-cols">
        <section class="card"><h2>Adzuna</h2>
          <label class="jb-check"><input type="checkbox" id="azOn" ${s.adzuna.on ? "checked" : ""}> Use this service</label>
          <ol class="small jb-steps"><li><a href="https://developer.adzuna.com/signup" target="_blank" rel="noopener">Create a free account at Adzuna ↗</a></li><li>Copy the Application ID and the Application Key from your account.</li><li>Paste them here and save.</li></ol>
          <div class="jb-two"><label>Application ID<input id="azId" autocomplete="off" spellcheck="false" maxlength="80" placeholder="${esc(s.adzuna.id ? T("Saved, ends in {0}", s.adzuna.id) : "")}"></label>
          <label>Application Key<input id="azKey" autocomplete="off" spellcheck="false" maxlength="80" placeholder="${esc(s.adzuna.key ? T("Saved, ends in {0}", s.adzuna.key) : "")}"></label></div>
          ${s.adzuna.key ? `<label class="jb-check small"><input type="checkbox" id="azForget"> Delete the saved key and its listings</label>` : ""}
          <fieldset class="jb-lands"><legend>Countries</legend>${sorted(d.countries.adzuna).map(c => `<label><input type="checkbox" data-az="${c}" ${s.adzuna.countries.includes(c) ? "checked" : ""}> <span translate="no">${esc(land(c))}</span></label>`).join("")}</fieldset>
          <p class="small muted">Free while everyone can see the listings without an account and each one shows the Adzuna link: the platform does both.</p>${run("adzuna")}</section>
        <div><section class="card"><h2>Jooble</h2>
          <p class="small">For countries Adzuna does not have, such as Morocco. Each country needs its own free key, sent to you by e-mail.</p>
          <div id="joList">${s.jooble.map(joo).join("")}</div><button type="button" class="ghost small" id="joAdd">+ Add a country</button>${run("jooble")}</section>
        <section class="card"><h2>Arbeitnow</h2>
          <label class="jb-check"><input type="checkbox" id="arOn" ${s.arbeitnow ? "checked" : ""}> Use this service</label>
          <p class="small">No key needed. Few automotive listings, mostly in Germany.</p>
          <p class="small muted">Arbeitnow asks sites used for business to agree a monthly fee with them first.</p>${run("arbeitnow")}</section></div>
        <section class="card jb-wide"><h2>What to look for</h2>
          <div class="jb-two"><label>Searches, one per line<textarea id="jbTerms" rows="9" translate="no">${esc(s.terms.join("\n"))}</textarea></label>
          <label>Hide listings with these words in the title, one per line<textarea id="jbSkip" rows="9" translate="no">${esc(s.skip.join("\n"))}</textarea></label></div>
          <p class="small muted"><span>At most 12 searches.</span> <span>A country code first keeps a search to that country, for example “fr: ingénieur automobile”.</span></p>
          <label class="jb-days">Listings disappear after this many days<input type="number" id="jbDays" min="3" max="90" value="${s.days}"></label>
          ${d.rounds > 1 ? `<p class="small muted">${esc(T("With these countries and searches, the whole list is renewed every {0} updates.", d.rounds))}</p>` : ""}</section>
        <div class="jb-wide jb-bar"><button id="jbSave">Save and update now</button><button type="button" class="ghost" id="jbRun" ${d.ready && s.on ? "" : "disabled"}>Update now</button>
          <label class="jb-check"><input type="checkbox" id="jbOn" ${s.on ? "checked" : ""}> Show the listings on the platform</label><span class="small muted" id="jbState" role="status"></span></div>
      </form>
      <h2>Listings</h2><div id="jbFind" class="al-bar"></div>
      ${d.jobs.length ? `<div class="card table-wrap"><table><thead><tr><th>Job</th><th>Country</th><th>Service</th><th>Published</th><th></th></tr></thead><tbody>${d.jobs.map(j => `<tr data-job>
        <td><a href="${esc(j.url)}" target="_blank" rel="noopener nofollow" translate="no"><b>${esc(j.title)}</b></a><br><span class="small muted" translate="no">${esc([j.company, j.city].filter(Boolean).join(" · "))}</span></td>
        <td translate="no">${j.country ? esc(land(j.country)) : "–"}</td><td translate="no">${esc(j.src[0].toUpperCase() + j.src.slice(1))}</td><td translate="no" style="white-space:nowrap">${new Date(j.date * 1000).toLocaleDateString(I18N.locale())}</td>
        <td style="text-align:right"><button type="button" class="ghost small" data-hide="${esc(j.id)}" aria-pressed="${j.hidden}">${j.hidden ? "Show" : "Hide"}</button></td></tr>`).join("")}</tbody></table></div>`
        : `<p class="muted">${d.ready ? "No listing found yet." : "The listings appear here after the first update."}</p>`}`);

    const $ = id => document.getElementById(id), state = $("jbState"), form = $("jbForm");
    if (d.jobs.length) AXlist.finder($("jbFind"), { key:"jobs", label:T("Search the listings"), none:T("No listing matches."), rows:[...document.querySelectorAll("[data-job]")], items:d.jobs,
      text:j => [j.title, j.company, j.city].join(" "), menus:[
        { id:"country", label:T("Country"), all:T("All countries"), options:sorted([...new Set(d.jobs.map(j => j.country).filter(Boolean))]).map(c => [c, land(c), true]), is:(j, v) => j.country === v },
        { id:"src", label:T("Service"), all:T("All services"), options:[...new Set(d.jobs.map(j => j.src))].map(x => [x, x[0].toUpperCase() + x.slice(1), true]), is:(j, v) => j.src === v },
        { id:"shown", label:T("Shown"), all:T("Shown and hidden"), options:[["hid", T("Hidden only")]], is:j => j.hidden }] });
    let dirty = false;
    const touch = () => { dirty = true; state.textContent = T("Not saved yet"); };
    form.addEventListener("input", touch);
    AXapp.setGuard(() => !dirty || confirm(T("Leave without saving your changes?")));
    const bindJ = row => { const c = row.querySelector("[data-jc]");
      c.onchange = () => { row.querySelector("[data-jl]").href = SITE(c.value); const k = row.querySelector("[data-jk]"), old = s.jooble.find(j => j.country === c.value); k.placeholder = old ? T("Saved, ends in {0}", old.key) : T("Paste the key"); };
      row.querySelector("[data-jx]").onclick = () => { row.remove(); touch(); }; };
    document.querySelectorAll(".jb-row").forEach(bindJ);
    $("joAdd").onclick = () => {
      const used = [...document.querySelectorAll("[data-jc]")].map(x => x.value), next = ["ma", ...sorted(d.countries.jooble)].find(c => !used.includes(c));
      $("joList").insertAdjacentHTML("beforeend", joo({ country:next, key:"" })); const row = $("joList").lastElementChild; bindJ(row); row.querySelector("[data-jk]").focus(); touch();
    };
    const update = async () => {
      state.textContent = T("Asking the job services… this can take up to a minute.");
      const r = await api("POST", "/api/admin/jobs", { run:true });
      if (here() && !r.ran) alert(T("The services were asked a moment ago. Try again in a minute."));
    };
    const busy = on => form.querySelectorAll("button").forEach(b => b.disabled = on);
    form.onsubmit = async e => {
      e.preventDefault(); busy(true); state.textContent = T("Saving…");
      const lines = id => $(id).value.split("\n"), forget = $("azForget");
      try {
        const r = await api("POST", "/api/admin/jobs", { set:{ on:$("jbOn").checked, arbeitnow:$("arOn").checked, days:+$("jbDays").value, terms:lines("jbTerms"), skip:lines("jbSkip"),
          adzuna:{ on:$("azOn").checked, id:$("azId").value, key:$("azKey").value, forget:!!(forget && forget.checked), countries:[...document.querySelectorAll("[data-az]:checked")].map(x => x.dataset.az) },
          jooble:[...document.querySelectorAll(".jb-row")].map(x => ({ country:x.querySelector("[data-jc]").value, key:x.querySelector("[data-jk]").value })) } });
        dirty = false;
        if (r.ready && r.set.on) await update();
        if (here()) page();
      } catch(err){ if (here()){ busy(false); state.textContent = T(err.message); } }
    };
    $("jbRun").onclick = async () => { if (dirty && !confirm(T("Leave without saving your changes?"))) return; busy(true); try { await update(); dirty = false; if (here()) page(); } catch(err){ if (here()){ busy(false); state.textContent = T(err.message); } } };
    document.querySelectorAll("[data-hide]").forEach(b => b.onclick = async () => {
      const j = d.jobs.find(x => x.id === b.dataset.hide); b.disabled = true;
      try { await api("POST", "/api/admin/jobs", { hide:j.id, on:!j.hidden }); j.hidden = !j.hidden; b.textContent = T(j.hidden ? "Show" : "Hide"); b.setAttribute("aria-pressed", j.hidden); } catch(err){ alert(T(err.message)); }
      b.disabled = false;
    });
  }
  return { page };
})();
