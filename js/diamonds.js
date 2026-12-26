/* Diamonds in the browser (server/diamonds.py decides everything: the browser only says what was opened or answered).
   Shared by the platform, the news articles and the information pages:
   - AXDiamonds.set(me.diamonds, email): the balance and what is unlocked, from /api/me; starts the daily visit once a day;
   - balance(n): a newer balance from any answer; every change sends the event "ax-gems", also to the other open tabs;
   - open(what), claim(what): a lesson, quiz or article was opened, then finished. A reward that needs more time waits in a
     list (localStorage ax_gemq:<e-mail>) and is asked for again by itself, also on the next page or visit;
   - show(got): the notes that say what was earned; spent(n, name): what was spent;
   - checkBox(box, article, me): the knowledge check under a news article (js/pages.js).
   The page #/diamonds, the dashboard box and the rewarded ads are in js/diamonds-page.js. */
window.AXDiamonds = (function(){
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
  const T = (s, ...a) => (window.I18N ? I18N.t(s) : s).replace(/\{(\d)\}/g, (m, i) => a[i]);
  const num = n => Number(n || 0).toLocaleString(window.I18N ? I18N.locale() : "en");
  /* A cut diamond: one colour (currentColor), its facets lighter and darker. */
  const gem = (cls = "") => `<svg class="gem ${cls}" viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><path opacity=".78" d="M6.5 3.5 2 9.2h5.8z"/><path opacity=".5" d="M6.5 3.5h5.5L7.8 9.2z"/>`
    + `<path opacity=".95" d="M12 3.5 7.8 9.2h8.4z"/><path opacity=".6" d="M12 3.5h5.5l-1.3 5.7z"/><path opacity=".82" d="M17.5 3.5 22 9.2h-5.8z"/><path opacity=".6" d="M2 9.2h5.8L12 21z"/><path d="M7.8 9.2h8.4L12 21z"/><path opacity=".7" d="M22 9.2h-5.8L12 21z"/></g></svg>`;
  const KIND = { daily:"Daily visit", start:"Course started", streak:"Streak bonus", lesson:"Lesson completed", quiz:"Quiz passed", course:"Course completed", news:"Article read and understood",
    post:"Useful post in the community", reply:"Thoughtful answer", answer:"Accepted answer", votes:"Upvotes from other members", weekly:"Weekly challenge", challenge:"Challenge passed", achievement:"Achievement",
    ad:"Rewarded ad", admin:"From the AUTOLAXY team", take:"Correction by the AUTOLAXY team", buy:"Unlocked", use:"CV analysis", back:"Reward taken back" };
  /* A text of an admin (store item, challenge…) in the visitor's language, else in English. */
  const loc = (x, key = "title") => ((x.texts || {})[window.I18N ? I18N.lang : "en"] || {})[key] || x[key] || "";

  let d = null, email = "", timer = 0, busy = false;
  const on = () => !!(d && d.on && email);
  const api = async (path, body) => {
    const r = await fetch("/api/diamonds" + path, { method:body ? "POST" : "GET", credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", ...(body ? { "Content-Type":"application/json" } : {}) }, body:body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok){ const e = new Error(j.error || "Server error " + r.status); e.status = r.status; e.data = j; throw e; }
    if (body && typeof j.balance === "number") balance(j.balance);
    return j;
  };

  /* ---- the balance, the same in every open tab */
  const channel = "BroadcastChannel" in window ? new BroadcastChannel("ax-gems") : null;
  const changed = () => window.dispatchEvent(new CustomEvent("ax-gems", { detail:{ balance:d ? d.balance : null } }));
  function balance(n, quiet){
    if (!d || typeof n !== "number" || n === d.balance) return;
    d.balance = n; changed();
    if (channel && !quiet) channel.postMessage({ email, balance:n });
  }
  if (channel) channel.onmessage = e => { if (e.data && e.data.email === email) balance(e.data.balance, true); };

  function set(data, who){
    who = who || "";
    if (data === undefined && who === email) return;   // an answer without Diamonds (they did not change)
    const same = who === email;
    d = data || null; email = who;
    changed();
    if (!on()) return;
    if (!same || d.day !== today()) visit();
    later(1500);
  }
  const today = () => new Date().toISOString().slice(0, 10);   // UTC, as on the server
  async function visit(){   // the first page of the day
    if (d.day === today()) return;
    d.day = today();
    try { const r = await api("/checkin", {}); show(r.got, r.streak > 1 ? T("{0} days in a row", r.streak) : ""); } catch(e){}
  }

  /* ---- what was done, until its reward is given */
  const KEY = () => "ax_gemq:" + email;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY())) || []; } catch(e){ return []; } };
  const save = l => { try { l.length ? localStorage.setItem(KEY(), JSON.stringify(l.slice(-40))) : localStorage.removeItem(KEY()); } catch(e){} };
  const idOf = w => [w.kind, w.course || w.id, w.key || ""].join(":");
  const drop = w => save(load().filter(x => idOf(x) !== idOf(w)));
  const later = ms => { clearTimeout(timer); timer = setTimeout(work, Math.max(200, ms)); };
  const open = w => on() ? api("/open", w).then(r => { show(r.got || []); return r; }).catch(() => null) : Promise.resolve(null);
  /* Finished: the reward is asked for now, or as soon as the time it needs has passed. */
  function claim(w){
    if (!on()) return;
    save([...load().filter(x => idOf(x) !== idOf(w)), { ...w, at:Date.now() }]);
    later(0);
  }
  async function work(){
    if (busy || !on()) return;
    const w = load()[0]; if (!w) return;
    if (Date.now() - w.at > 7 * 86400000){ drop(w); return later(0); }
    busy = true;
    let next = 300;
    const who = email, done = () => { if (email === who) drop(w); };
    try {
      const o = await api("/open", { kind:w.kind, course:w.course, lang:w.lang, key:w.key });   // how long is left (asking too early would look like cheating)
      show(o.got || []);
      if (o.done) done();
      else if (o.wait > 0) next = o.wait * 1000 + 500;
      else {
        const r = await api("/claim", { kind:w.kind, course:w.course, lang:w.lang, key:w.key, picks:w.picks });
        if (r.wait) next = r.wait * 1000 + 500;
        else { done(); show(r.got); }
      }
    } catch(e){
      if (e.status === 429) next = 60000;
      else if (e.status >= 400 && e.status < 500) done();
      else next = 30000;   // offline, or the server restarts
    }
    busy = false;
    if (load().length) later(next);
  }

  /* ---- the notes at the corner of the screen */
  function note(html, cls, ms){
    let box = document.getElementById("gemNotes");
    if (!box){ box = document.createElement("div"); box.id = "gemNotes"; box.className = "gm-notes no-print"; box.setAttribute("role", "status"); document.body.appendChild(box); }
    const el = document.createElement("div"); el.className = "gm-note " + cls; el.setAttribute("translate", "no"); el.innerHTML = html;
    box.appendChild(el);
    while (box.children.length > 4) box.firstChild.remove();
    const away = () => { el.classList.add("out"); setTimeout(() => el.remove(), 350); };
    el.onclick = away; setTimeout(away, ms);
  }
  const SPARKS = `<span class="gm-sparks" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>`;
  function show(got, extra = ""){
    (got || []).filter(Boolean).forEach((g, i) => setTimeout(() => {
      const big = g.kind === "weekly" || g.kind === "challenge" || g.kind === "achievement";
      if (!g.amount && !big){   // a limit: said once a day
        try { if (localStorage.getItem("ax_gemlim") === today()) return; localStorage.setItem("ax_gemlim", today()); } catch(e){}
        return note(`<span class="gm-nic">${gem()}</span><span class="gm-ntx"><b>${esc(T("Diamond limit reached"))}</b><span>${esc(T("You earned as much as you can for now. Your progress still counts."))}</span></span>`, "limit", 6000);
      }
      const name = g.kind === "streak" ? T("{0} days in a row", g.text) : g.text;
      note(`<span class="gm-nic">${gem()}${SPARKS}</span><span class="gm-ntx">${g.amount ? `<b class="gm-plus">+${num(g.amount)}</b>` : ""}<b>${esc(T(KIND[g.kind] || "Diamonds"))}</b>${name || (g.kind === "daily" && extra) ? `<span>${esc(name || extra)}</span>` : ""}</span>`, big ? "win" : "plus", big ? 7000 : 4500);
    }, i * 450));
    if ((got || []).some(g => g && g.amount) && window.AXNotify) setTimeout(AXNotify.refresh, 800);
  }
  const spent = (n, name, what = "Unlocked") => note(`<span class="gm-nic">${gem()}</span><span class="gm-ntx"><b class="gm-minus">−${num(n)}</b><b>${esc(T(what))}</b><span>${esc(name)}</span></span>`, "minus", 5000);

  /* ---- the knowledge check under a news article: every answer right once = the reward (members; the server knows the answers) */
  async function checkBox(box, article, me){
    const member = !!(me && me.user && (me.registered || me.admin)), id = article.dataset.id;
    let a = null; try { a = (await (await fetch("/api/news/" + encodeURIComponent(id))).json()).article; } catch(e){ return; }
    if (!a || !(a.quiz || []).length || (member && !on())) return;
    const lang = a.lang || "en", head = sub => `<div class="gm-chh"><span class="gm-chi">${gem()}</span><div><h2 id="gmChH">Check your knowledge</h2><p>${sub}</p></div></div>`;
    box.hidden = false;
    if (!member){
      box.innerHTML = head("Members answer a few questions about the article and earn Diamonds.") + `<p><a class="btn" href="/#/${me && me.user ? "profile" : "get-started"}">Log in or create a free account</a></p>`;
      return;
    }
    const o = await open({ kind:"news", id }) || {}, sum = o.done ? `<span>You already answered this one.</span>`
      : o.full ? `<span>You reached your limit of Diamonds for articles for now. You can still test yourself.</span>` : `<span>${esc(T("Answer every question correctly to earn {0} Diamonds.", o.amount || 0))}</span>`;
    const form = document.createElement("form");
    form.innerHTML = a.quiz.map((q, i) => `<fieldset class="quiz-q"><legend translate="no" lang="${esc(lang)}"><b>${i + 1}. ${esc(q.q)}</b></legend>${q.options.map((x, j) =>
      `<label><input type="radio" name="gc${i}" value="${j}" required> <span translate="no" lang="${esc(lang)}">${esc(x)}</span></label>`).join("")}<div class="explain" hidden translate="no" lang="${esc(lang)}"></div></fieldset>`).join("")
      + `<div class="row"><button>Check my answers</button><span class="small" role="status"></span></div>`;
    box.innerHTML = head(sum);
    if (o.done) return;
    box.appendChild(form);
    const btn = form.querySelector("button"), msg = form.querySelector("[role=status]");
    let ready = Date.now() + (o.wait || 0) * 1000, clock = 0;
    const wait = text => { clearInterval(clock);
      const tick = () => { const s = Math.ceil((ready - Date.now()) / 1000); btn.disabled = s > 0; if (s <= 0){ clearInterval(clock); msg.textContent = ""; } else msg.textContent = T(text, s); };
      clock = setInterval(tick, 1000); tick(); };
    if (o.wait) wait("Take your time to read: the check opens in {0} s.");
    form.onsubmit = async e => {
      e.preventDefault(); btn.disabled = true;
      const picks = a.quiz.map((_, i) => +form.elements["gc" + i].value);
      try {
        const r = await api("/claim", { kind:"news", id, picks });
        if (r.wait){ ready = Date.now() + r.wait * 1000; return wait(r.tries ? "Three tries used: look at the article again. New tries in {0} s." : "Take your time to read: the check opens in {0} s."); }
        if (r.pass === false){ btn.disabled = false; msg.className = "small bad-text"; msg.textContent = T("{0} of {1} answers are right. Look at the article again.", r.right, r.of); if (!r.left){ ready = Date.now() + 120000; wait("Three tries used: look at the article again. New tries in {0} s."); } return; }
        form.querySelectorAll("input").forEach(x => { x.disabled = true; });
        form.querySelectorAll("fieldset").forEach((f, i) => { f.classList.add("right"); const w = (r.why || [])[i]; if (w){ const x = f.querySelector(".explain"); x.hidden = false; x.textContent = "✓ " + w; } });
        btn.remove(); msg.className = "small ok-text"; msg.textContent = T("All answers are right. Well done!");
        show(r.got);
      } catch(err){ btn.disabled = false; msg.className = "small bad-text"; msg.textContent = T(err.message); }
    };
  }

  return { set, balance, on, get:() => d, api, open, claim, show, spent, checkBox, gem, num, loc, KIND, T, esc, today };
})();
