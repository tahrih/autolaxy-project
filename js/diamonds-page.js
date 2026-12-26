/* The page "Rewards & Diamonds" (#/diamonds?tab=overview|earn|challenges|store|board|badges|history), the Diamonds box of the
   dashboard, the leaderboard of the challenges page, the window that unlocks an item of the store, and the optional rewarded ads.
   Data: GET /api/diamonds (server/diamonds.py overview); the balance itself is in js/diamonds.js.
   x: what js/app.js lends to the page {render, head, setTitle, still (is this page still open?), track, reload (after an unlock)}. */
window.AXGems = (function(){
  const D = AXDiamonds, { gem, num, loc, T, esc, KIND } = D;
  const TABS = [["overview", "Overview"], ["earn", "Earn"], ["challenges", "Weekly challenges"], ["store", "Store"], ["board", "Leaderboard"], ["badges", "Badges"], ["history", "History"]];
  const day = t => new Date(t * 1000).toLocaleDateString(I18N.locale(), { day:"numeric", month:"short", year:"numeric" });
  const hour = t => new Date(t * 1000).toLocaleTimeString(I18N.locale(), { hour:"2-digit", minute:"2-digit" });
  /* "in 3 days", "in 5 hours" */
  const until = t => { const s = t - Date.now() / 1000, f = new Intl.RelativeTimeFormat(I18N.locale(), { numeric:"always" });
    return s >= 86400 ? f.format(Math.round(s / 86400), "day") : s >= 3600 ? f.format(Math.round(s / 3600), "hour") : f.format(Math.max(1, Math.round(s / 60)), "minute"); };
  const own = s => `<span translate="no">${esc(s)}</span>`;           // a text of an admin
  const amount = (n, sign = "") => `<span class="gm-n">${gem()}<b>${sign}${num(Math.abs(n))}</b></span>`;
  const bar = (n, of) => `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${of}" aria-valuenow="${Math.min(n, of)}"><span style="width:${of ? Math.min(100, Math.round(n / of * 100)) : 0}%"></span></div>`;
  const EMO = { daily:"📅", start:"🚀", streak:"🔥", lesson:"📘", quiz:"🧠", course:"🎓", news:"📰", post:"✍️", reply:"💬", answer:"✅", votes:"👍", weekly:"🏁", challenge:"🏆", achievement:"🏅", ad:"🎬", admin:"🛠️", take:"🛠️", buy:"🔓", use:"📄", back:"↩️" };
  const HREF = { start:"#/academy", lesson:"#/academy", quiz:"#/academy", course:"#/academy", news:"#/news", post:"#/community", reply:"#/community", answer:"#/community", votes:"#/community" };
  const HOW = {
    daily: () => T("Visit AUTOLAXY once a day."),
    start: () => T("Open the first lesson of a course. Once per course; the next course pays when you have finished this one."),
    lesson: () => T("Study a lesson to its end. The reward comes once the time it takes to read it has passed."),
    quiz: () => T("Pass the quiz of a chapter with 70% or more."),
    course: () => T("Finish a course and receive its certificate."),
    news: () => T("Read an article and answer all its questions correctly."),
    post: r => T("Write a post of at least {0} characters that other members find useful (upvotes needed: {1}).", r.postChars, r.postVotes),
    reply: r => T("Write a thoughtful answer of at least {0} characters in a discussion.", r.replyChars),
    answer: () => T("The author of a question accepts your answer."),
    votes: r => T("{0} members upvote the same post or answer of yours.", r.votes)
  };
  let data = null, x = null, tab = "overview", reload = () => {};

  /* ---------- parts used on several tabs ---------- */
  const streak = o => { const s = o.streak, nx = s.next;
    return `<div class="gm-streak"><div class="gm-flame${s.n ? "" : " off"}"><span aria-hidden="true">🔥</span><b>${num(s.n)}</b></div>
      <div class="gm-st"><b>${esc(s.n === 1 ? T("1 day in a row") : T("{0} days in a row", s.n))}</b>
        <span class="small muted">${esc(nx ? T("Next bonus: +{0} after {1} days", nx.amount, nx.days) : T("You reached every streak bonus. Keep going!"))}</span>
        ${nx ? bar(s.n, nx.days) : ""}<span class="small muted">${esc(T("Best: {0}", s.best))}</span></div></div>`; };
  const goal = (g, extra = "") => `<div class="gm-goal${g.done ? " done" : ""}"><span class="gm-md">${AXBadge.medal(g)}</span>
      <div class="gm-gt"><h3>${own(loc(g))}</h3><p class="small">${own(loc(g, "desc"))}</p>${bar(g.n, g.target)}
        <p class="small muted gm-gl"><span>${g.done ? `<b class="ok-text">✓ ${esc(T("Completed"))}</b>` : `<b translate="no">${g.n} / ${g.target}</b>`}</span><span>${amount(g.reward, "+")}</span></p>${extra}</div></div>`;
  /* A transaction: its name comes from the item it belongs to when it is still there (in the visitor's language). */
  const nameOf = (o, t) => { const [k, a, b] = String(t.r || "").split(":"), at = (l, id) => { const i = (l || []).find(y => y.id === id); return i ? loc(i) : ""; };
    return t.k === "streak" ? T("{0} days in a row", t.x) : (k === "store" ? at(o.store, a) : k === "weekly" ? at([...o.weekly, ...o.weekBadges], b) : k === "ach" ? at(o.achievements, a) : "") || t.x || ""; };
  const txRow = (o, t) => { const n = nameOf(o, t);
    return `<li><span class="gm-ti" aria-hidden="true">${EMO[t.k] || "💎"}</span><span class="gm-tt"><b>${esc(T(KIND[t.k] || "Diamonds"))}</b>${n ? `<span class="small muted" translate="no">${esc(n)}</span>` : ""}</span>
      <span class="gm-ta ${t.n > 0 ? "plus" : "minus"}" translate="no">${t.n > 0 ? "+" : "−"}${num(Math.abs(t.n))}</span><time class="small muted" translate="no" title="${esc(day(t.t) + " " + hour(t.t))}">${esc(day(t.t))}</time></li>`; };
  const empty = (text, href, label) => `<div class="gm-empty">${gem()}<p>${esc(T(text))}</p>${href ? `<a class="btn" href="${href}">${esc(T(label))}</a>` : ""}</div>`;
  const doable = l => l.filter(g => g.possible || g.done || g.at);
  /* A reward the member can still get today. */
  const free = (o, r) => r.today < r.day && r.inWeek < r.week && (["daily", "course"].includes(r.kind) || (o.caps.today < o.caps.day && o.caps.inWeek < o.caps.week));

  /* ---------- the tabs ---------- */
  const V = {
    overview(o){
      const wk = doable(o.weekly).filter(g => !g.done).slice(0, 2), rw = o.rewards.filter(r => r.kind !== "daily" && free(o, r)).slice(0, 4);
      const going = AX.courses.filter(c => c.chapters && Store.percent(c) > 0 && !(Store.prog(c.id) || {}).certifiedAt).sort((a, b) => Store.percent(b) - Store.percent(a)).slice(0, 3);
      return `<div class="gm-two">
        <section class="card"><div class="item-top"><h2>Weekly challenges</h2><button type="button" class="linklike small" data-tab="challenges">See all</button></div>
          ${wk.map(g => goal(g)).join("") || `<p class="small muted">You completed this week’s challenges. New ones start on Monday.</p>`}</section>
        <section class="card"><div class="item-top"><h2>Available rewards</h2><button type="button" class="linklike small" data-tab="earn">See all</button></div>
          <ul class="gm-rw">${rw.map(r => `<li><span aria-hidden="true">${EMO[r.kind]}</span><a href="${HREF[r.kind]}">${esc(T(KIND[r.kind]))}</a>${amount(r.amount, "+")}</li>`).join("") || `<li class="muted small">You reached today’s limit. Come back tomorrow.</li>`}</ul></section>
        <section class="card"><h2>Learning progress</h2>${going.map(c => { const p = Math.round(Store.percent(c) * 100); return `<div class="gm-lp"><a href="#/course/${esc(c.id)}" translate="no">${esc(c.title)}</a><span class="small muted" translate="no">${p}%</span>${bar(p, 100)}</div>`; }).join("")
            || `<p class="small">No course in progress.</p><p><a class="btn small" href="#/academy">Browse the Academy</a></p>`}</section>
        <section class="card"><div class="item-top"><h2>Latest transactions</h2><button type="button" class="linklike small" data-tab="history">See all</button></div>
          ${o.history.length ? `<ul class="gm-tx">${o.history.slice(0, 5).map(t => txRow(o, t)).join("")}</ul>` : `<p class="small muted">Nothing yet. Complete a lesson to earn your first Diamonds.</p>`}</section></div>`;
    },
    earn(o){
      const nNews = (AX.news || []).filter(n => n.check).length, c = o.caps;
      return `<div class="gm-caps card"><div><span>Today</span> <b translate="no">${num(c.today)} / ${num(c.day)}</b>${bar(c.today, c.day)}</div><div><span>This week</span> <b translate="no">${num(c.inWeek)} / ${num(c.week)}</b>${bar(c.inWeek, c.week)}</div>
          <p class="small muted">Lessons, quizzes, articles and community rewards count towards these limits. What you do above a limit still counts for your progress, but earns no Diamonds.</p></div>
        <div class="gm-earn">${o.rewards.map(r => `<div class="card gm-er"><span class="gm-ei" aria-hidden="true">${EMO[r.kind]}</span><div><h3>${esc(T(KIND[r.kind]))}</h3><p class="small">${esc(HOW[r.kind](o.rules))}</p>
            ${r.kind === "news" ? `<p class="small muted">${nNews ? esc(nNews === 1 ? T("1 article has questions.") : T("{0} articles have questions.", nNews)) : "No article has questions at the moment."}</p>` : ""}
            <p class="small muted">${r.kind === "daily" ? (o.streak.today ? `<b class="ok-text">✓ ${esc(T("Received today"))}</b>` : "") : esc(T("Today: {0} / {1}", Math.min(r.today, r.day), r.day)) + " · " + esc(T("this week: {0} / {1}", Math.min(r.inWeek, r.week), r.week))}</p></div>
          <div class="gm-ea">${amount(r.amount, "+")}${HREF[r.kind] ? `<a class="btn ghost small" href="${HREF[r.kind]}">Go</a>` : ""}</div></div>`).join("")}${(l => l.length ? `<div class="card gm-er"><span class="gm-ei" aria-hidden="true">🏆</span><div><h3>${esc(T(KIND.challenge))}</h3>
            <p class="small">Pass a challenge. Each one pays once, the number shown on its card.</p></div><div class="gm-ea">${amount(Math.max(...l.map(c => c.gems)), "+")}<a class="btn ghost small" href="#/challenges">Go</a></div></div>` : "")((AX.challenges || []).filter(c => c.published))}</div>
        <section class="card gm-steps"><h2>Daily streak</h2><p class="small">Come back every day: each step pays its bonus once per streak. A missed day starts a new streak.</p>
          <ol>${o.streak.steps.map(s => `<li class="${o.streak.n >= s.days ? "on" : ""}"><b>${esc(T("{0} days", s.days))}</b>${amount(s.amount, "+")}</li>`).join("")}</ol></section>
        <details class="card gm-know" id="gmRules"><summary><b>Good to know</b></summary><ul class="small">
          <li>Diamonds are virtual points of AUTOLAXY. They have no cash value, cannot be sold, given to someone else or paid out.</li>
          <li>Each lesson, quiz, course and article pays once only. Opening it again pays nothing more.</li>
          <li>Days change at midnight UTC, and a week starts on Monday.</li>
          <li>Posts that are copied, removed or only written to collect Diamonds lose their reward. Accounts that cheat can be paused.</li>
          <li>Seeing or clicking the ordinary ads of the site never gives Diamonds.</li></ul></details>
        ${o.ad ? `<section class="card gm-ad"><div><h2>Optional: rewarded ad</h2><p class="small">${esc(T("You can choose to see an ad and receive {0} Diamonds. You never need it: everything on AUTOLAXY works without it.", o.ad.amount))}</p>
          <p class="small muted">${esc(T("Left for now: {0}", o.ad.left))}</p></div><button type="button" class="ghost" id="gmAd" ${o.ad.left ? "" : "disabled"}>See what it involves</button></section>` : ""}`;
    },
    challenges(o){
      const l = doable(o.weekly);
      return `<p class="muted">${esc(T("New week {0}. Each challenge pays once a week.", until(o.weekEnds)))}</p>
        ${l.length ? `<div class="gm-goals">${l.map(g => `<div class="card">${goal(g, g.badge ? `<p class="small muted">${esc(g.won ? T("Badge won {0} times", g.won) : T("Gives a badge too"))}</p>` : "")}</div>`).join("")}</div>` : empty("There is no weekly challenge at the moment.")}
        <p class="small"><span>Looking for the timed quizzes?</span> <a href="#/challenges">See the challenges</a></p>`;
    },
    store(o){
      const btn = i => i.state === "owned" ? go(i) : i.state === "included" ? `<span class="gm-inc">✓ <span>Included in your access</span></span>` : i.state === "empty" ? `<span class="small muted">Nothing in it yet. Come back soon.</span>`
        : i.state === "open" ? `<button type="button" data-buy="${esc(i.id)}">🔓 <span>Unlock</span></button>`
        : `<div class="gm-short">${bar(o.balance, i.price)}<span class="small muted">${esc(T("{0} more to go", num(i.price - o.balance)))}</span></div>`;
      const go = i => { const h = i.kind === "sim" ? "#/sim/" + i.ref : i.kind === "course" ? "#/course/" + i.ref : i.kind === "cv" ? "#/ai?tab=cv" : i.kind === "cert" ? "#/profile" : "";
        return h ? `<a class="btn" href="${esc(h)}">Open</a>` : `<button type="button" data-res>Open</button>`; };
      const card = i => `<article class="card gm-item is-${i.state}"><div class="gm-ii"><span aria-hidden="true">${esc(i.icon)}</span>
            <span class="gm-lock ${i.state === "owned" || i.state === "included" ? "on" : ""}">${i.state === "owned" ? `✓ <span>Unlocked</span>` : i.state === "included" ? `✓ <span>Open</span>` : `🔒 <span>Locked</span>`}</span></div>
          <h3>${own(loc(i))}</h3><p class="small gm-id">${own(loc(i, "desc"))}</p>
          ${i.content && i.content.length ? `<ul class="gm-in small">${i.content.slice(0, 4).map(c => `<li translate="no"><span aria-hidden="true">${esc(c.icon)}</span> ${esc(c.title)}</li>`).join("")}${i.content.length > 4 ? `<li class="muted">${esc(T("and {0} more", i.content.length - 4))}</li>` : ""}</ul>` : "<div></div>"}
          <p class="gm-price">${amount(i.price)}<span class="small muted">${esc(i.state === "owned" ? (i.until ? T("Until {0}", day(i.until)) : i.at ? T("Since {0}", day(i.at)) : "") : i.days ? T("for {0} days", i.days) : T("for good"))}</span></p>
          <div class="gm-ib">${btn(i)}</div></article>`;
      const groups = [["Premium courses", i => i.kind === "course"], ["Premium simulators", i => i.kind === "sim"], ["More to unlock", i => !["course", "sim"].includes(i.kind)]]
        .map(([t, f]) => [t, o.store.filter(f)]).filter(g => g[1].length);
      const items = groups.map(([t, l]) => `<section class="gm-sec"><h2>${t}</h2><div class="gm-store">${l.map(card).join("")}</div></section>`).join("");
      const res = o.resources.length ? `<section class="gm-res" id="gmRes"><h2>Premium Learning Resources</h2><ul>${o.resources.map(r => `<li class="card"><span aria-hidden="true">${esc(r.icon)}</span><div><b>${own(loc(r))}</b><p class="small">${own(loc(r, "desc"))}</p></div>
          ${r.url ? `<a class="btn small" href="${esc(r.url)}" target="_blank" rel="noopener">Open the PDF</a>` : `<span class="gm-lock">🔒 <span>Locked</span></span>`}</li>`).join("")}</ul></section>` : "";
      return (items || empty("The store is empty at the moment.")) + res
        + `<p class="small muted">The Diamonds are taken at once, and an unlock cannot be undone. Learning, free courses, certificates and the community never need Diamonds.</p>`;
    },
    board: o => o.board ? `<div class="gm-bh"><div class="seg" role="group" aria-label="Period"><button type="button" class="on" data-p="week">This week</button><button type="button" data-p="month">This month</button></div>
        <label class="small gm-show"><input type="checkbox" id="gmShow" ${o.hidden ? "" : "checked"}> <span>Show me on the leaderboard</span></label></div>
        <div class="card" id="gmBoard" aria-live="polite"><p class="muted small">Loading…</p></div>
        <p class="small muted">Members see your username and your picture. Gifts from the team and rewarded ads do not count.</p>` : empty("The leaderboard is switched off at the moment."),
    badges(o){
      const l = doable(o.achievements), won = Store.get().earned || [];
      return `<section><h2>Achievements</h2><div class="gm-goals">${l.map(g => `<div class="card gm-ach${g.at ? "" : " off"}">${goal({ ...g, done:!!g.at }, g.at ? `<p class="small muted">${esc(T("Earned on {0}", day(g.at)))}</p>` : "")}</div>`).join("") || empty("There is no achievement at the moment.")}</div></section>
        ${o.weekBadges.length ? `<section class="section"><h2>Weekly badges</h2><div class="gm-wb">${o.weekBadges.map(g => `<div class="gm-w1"><span class="gm-md">${AXBadge.medal(g)}</span><b>${own(loc(g))}</b><span class="small muted" translate="no">×${g.won}</span></div>`).join("")}</div></section>` : ""}
        <section class="section"><h2>Challenge badges</h2>${won.length ? `<div class="gm-wb">${won.map(b => `<a class="gm-w1" href="#/badge/${esc(b.id)}"><span class="gm-md">${AXBadge.medal(b)}</span><b translate="no">${esc((b.titles || {})[I18N.lang] || (b.titles || {}).en || Object.values(b.titles || {})[0] || "")}</b></a>`).join("")}</div>`
          : `<p class="small"><span>Pass a challenge to earn its badge.</span> <a href="#/challenges">See the challenges</a></p>`}</section>`;
    },
    history: o => o.history.length ? `<div class="card"><ul class="gm-tx full" id="gmTx">${o.history.map(t => txRow(o, t)).join("")}</ul>${o.more ? `<button type="button" class="ghost" id="gmMore">Show more</button>` : ""}</div>`
      : empty("Nothing yet. Complete a lesson to earn your first Diamonds.", "#/academy", "Go to the Academy")
  };

  /* ---------- the page ---------- */
  function page(ctx){
    x = ctx;
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    tab = TABS.some(t => t[0] === q.get("tab")) ? q.get("tab") : "overview";
    x.setTitle("Rewards & Diamonds");
    x.render(`<div class="gm no-reserve">` + x.head("Rewards & Diamonds", "Learn, take part and earn Diamonds. Use them to unlock Premium features.") + `<div id="gmPage"><p class="sim-load" role="status">Loading…</p></div></div>`);
    if (!D.get()) return fail("Diamonds are not available at the moment.");
    load();
  }
  const fail = text => { const p = document.getElementById("gmPage"); if (p) p.innerHTML = `<div class="notice">${esc(T(text))}</div>`; };
  async function load(){
    const me = x;
    try { data = await D.api(""); } catch(e){ if (me.still()) fail(e.status ? e.message : "The Diamonds could not be loaded. Check your connection."); return; }
    if (!me.still()) return;
    D.balance(data.balance); draw();
  }
  function hero(o){
    return `<section class="gm-hero" data-theme="dark"><div class="gm-hb"><span class="gm-big">${gem()}</span><div><p>Your balance</p><p class="gm-bal"><b id="gmBal" translate="no">${num(o.balance)}</b> <span>Diamonds</span></p></div></div>
      <dl><div><dt>Total earned</dt><dd translate="no">${num(o.earned)}</dd></div><div><dt>Total spent</dt><dd translate="no">${num(o.spent)}</dd></div></dl>${streak(o)}</section>`;
  }
  function draw(){
    const p = document.getElementById("gmPage"), o = data; if (!p) return;
    p.innerHTML = `${o.on ? "" : `<div class="notice">Diamonds are switched off at the moment. What you unlocked stays open.</div>`}${o.frozen ? `<div class="notice bad"><b>Your Diamonds are paused by an admin.</b> <span>Until this is cleared up you cannot earn or use Diamonds. Please contact us.</span></div>` : ""}
      ${hero(o)}<div class="tabs gm-tabs" role="tablist" aria-label="Rewards & Diamonds">${TABS.map(([k, l]) => `<button type="button" role="tab" id="gmt-${k}" aria-controls="gmTab" data-tab="${k}" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}" class="${k === tab ? "on" : ""}">${l}</button>`).join("")}</div>
      <div id="gmTab" role="tabpanel"></div>`;
    const t = [...p.querySelectorAll(".gm-tabs [role=tab]")], bar = t[0].parentNode, cur = t.find(b => b.dataset.tab === tab);
    bar.scrollLeft = Math.max(0, cur.offsetLeft - bar.offsetLeft - 40);   // phones: the open tab in view
    t.forEach((b, i) => { b.onkeydown = e => { const d = { ArrowRight:1, ArrowLeft:-1 }[e.key]; if (d){ e.preventDefault(); const n = t[(i + d + t.length) % t.length]; pick(n.dataset.tab); n.focus(); } }; });
    show();
  }
  function pick(k){
    tab = k;
    history.replaceState(null, "", "#/diamonds" + (k === "overview" ? "" : "?tab=" + k));
    document.querySelectorAll(".gm-tabs [role=tab]").forEach(b => { const on = b.dataset.tab === k; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; if (on) b.scrollIntoView({ block:"nearest", inline:"nearest" }); });
    show();
  }
  function show(){
    const box = document.getElementById("gmTab"), page = document.getElementById("gmPage"); if (!box) return;
    box.setAttribute("aria-labelledby", "gmt-" + tab); box.innerHTML = V[tab](data);
    page.querySelectorAll("[data-tab]").forEach(b => { b.onclick = () => pick(b.dataset.tab); });
    box.querySelectorAll("[data-buy]").forEach(b => { b.onclick = () => unlock(data.store.find(i => i.id === b.dataset.buy)); });
    const by = id => document.getElementById(id), rs = box.querySelector("[data-res]");
    if (rs) rs.onclick = () => { const r = by("gmRes"); if (r) r.scrollIntoView({ behavior:"smooth" }); };
    if (by("gmAd")) by("gmAd").onclick = () => adDialog(data.ad);
    if (by("gmMore")) by("gmMore").onclick = async e => {
      e.target.disabled = true;
      try { const r = await D.api("/history?after=" + encodeURIComponent(data.history[data.history.length - 1].id)); data.history.push(...r.items); data.more = r.more && r.items.length > 0; if (tab === "history") show(); }
      catch(err){ e.target.disabled = false; toast(I18N.t(err.message)); } };
    if (by("gmBoard")){
      board(by("gmBoard"), "week");
      box.querySelectorAll("[data-p]").forEach(b => { b.onclick = () => { box.querySelectorAll("[data-p]").forEach(y => y.classList.toggle("on", y === b)); board(by("gmBoard"), b.dataset.p); }; });
      by("gmShow").onchange = async e => { const on = e.target.checked; try { await D.api("/hide", { on:!on }); data.hidden = !on; board(by("gmBoard"), box.querySelector("[data-p].on").dataset.p); } catch(err){ e.target.checked = !on; toast(I18N.t(err.message)); } };
    }
  }
  /* The balance changed while the page is open (a reward arrived, another tab): the numbers follow. */
  let wait = 0;
  window.addEventListener("ax-gems", () => {
    if (!document.getElementById("gmPage") && !document.getElementById("gmBox")) return;
    const now = (D.get() || {}).balance, b = document.getElementById("gmBal");
    if (typeof now !== "number" || !data || now === data.balance) return;
    if (b) count(b, data.balance, now);
    data.balance = now; clearTimeout(wait);
    wait = setTimeout(() => { if (document.getElementById("gmPage") && x.still()) load(); }, 900);
  });
  function count(el, a, z){
    if (matchMedia("(prefers-reduced-motion:reduce)").matches){ el.textContent = num(z); return; }
    const t0 = performance.now(), step = t => { const k = Math.min(1, (t - t0) / 700); el.textContent = num(Math.round(a + (z - a) * (1 - (1 - k) ** 3))); if (k < 1 && el.isConnected) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  /* ---------- the leaderboard (also on the challenges page) ---------- */
  async function board(el, period, max = 50){
    let r; try { r = await D.api("/board?p=" + period); } catch(e){ el.innerHTML = `<p class="small muted">The leaderboard could not be loaded.</p>`; return; }
    if (!el.isConnected) return;
    const face = y => y.picture ? `<img src="${esc(y.picture)}" alt="" width="28" height="28" loading="lazy" referrerpolicy="no-referrer">` : `<span aria-hidden="true">${esc(y.name.charAt(0).toUpperCase())}</span>`;
    const row = y => `<tr class="${y.me ? "me" : ""}"><td translate="no">${["🥇", "🥈", "🥉"][y.rank - 1] || y.rank || "–"}</td><td><a class="gm-who" href="#/member/${esc(y.h)}"><span class="gm-face">${face(y)}</span><span translate="no">@${esc(y.name)}</span></a>${y.me ? ` <span class="small muted">(you)</span>` : ""}</td><td>${amount(y.n)}</td></tr>`;
    const list = r.rows.slice(0, max), me = r.me && !list.some(y => y.me) ? r.me : null;
    el.innerHTML = list.length || me ? `<table class="lb gm-lb"><thead><tr><th>#</th><th>Member</th><th>Earned</th></tr></thead><tbody>${list.map(row).join("")}${me ? row(me) : ""}</tbody></table>
        <p class="small muted">${esc(T("Starts again {0}.", until(r.ends)))}</p>` : `<p class="small">Nobody earned Diamonds in this period yet. Be the first!</p>`;
  }

  /* ---------- the box on the dashboard ---------- */
  async function box(el, still){
    let o; try { o = data = await D.api(""); } catch(e){ el.hidden = true; return; }
    if (!still() || !el.isConnected) return;
    if (!o.on){ el.hidden = true; return; }
    D.balance(o.balance);
    const wk = doable(o.weekly).filter(g => !g.done)[0], rw = o.rewards.filter(r => r.kind !== "daily" && free(o, r)).slice(0, 3);
    el.innerHTML = hero(o) + `<div class="gm-dash">
        <div class="card"><h3>Available rewards</h3><ul class="gm-rw">${rw.map(r => `<li><span aria-hidden="true">${EMO[r.kind]}</span><a href="${HREF[r.kind]}">${esc(T(KIND[r.kind]))}</a>${amount(r.amount, "+")}</li>`).join("") || `<li class="muted small">You reached today’s limit. Come back tomorrow.</li>`}</ul></div>
        <div class="card"><h3>This week’s challenge</h3>${wk ? goal(wk) : `<p class="small muted">You completed this week’s challenges. New ones start on Monday.</p>`}</div>
        <div class="card"><h3>Latest transactions</h3>${o.history.length ? `<ul class="gm-tx">${o.history.slice(0, 3).map(t => txRow(o, t)).join("")}</ul>` : `<p class="small muted">Nothing yet. Complete a lesson to earn your first Diamonds.</p>`}</div></div>
      <p class="row gm-links"><a class="btn small" href="#/diamonds?tab=store">Open the store</a><a class="btn ghost small" href="#/diamonds">Rewards & Diamonds</a></p>`;
  }

  /* ---------- unlocking an item ---------- */
  function dialog(html, label){
    const d = document.createElement("dialog"); d.className = "cm-dialog gm-dialog no-reserve"; d.setAttribute("aria-label", T(label)); d.innerHTML = html;
    document.body.appendChild(d); d.addEventListener("close", () => d.remove()); d.showModal();
    d.querySelectorAll("[data-close]").forEach(b => { b.onclick = () => d.close(); });
    return d;
  }
  function unlock(i, has = data && data.balance){
    if (!i) return;
    const here = location.hash;
    if (i.state === "short"){
      dialog(`<span class="gm-di" aria-hidden="true">${esc(i.icon)}</span><h2>${esc(T("Not enough Diamonds yet"))}</h2><p><b>${own(loc(i))}</b></p>
        <table><tr><td>Your balance</td><td>${amount(has)}</td></tr><tr><td>Price</td><td>${amount(i.price)}</td></tr></table>${bar(has, i.price)}<p class="small muted">${esc(T("{0} more to go", num(i.price - has)))}</p>
        <div class="row"><button type="button" class="ghost" data-close>Close</button><a class="btn" href="#/diamonds?tab=earn" data-close>See how to earn</a></div>`, "Not enough Diamonds yet"); return;
    }
    if (i.state !== "open") return;
    const d = dialog(`<span class="gm-di" aria-hidden="true">${esc(i.icon)}</span><h2>${esc(T("Unlock this with Diamonds?"))}</h2><p><b>${own(loc(i))}</b></p>
      <table><tr><td>Your balance</td><td>${amount(has)}</td></tr><tr><td>Price</td><td class="gm-minus">${amount(i.price, "−")}</td></tr><tr class="sum"><td>Afterwards</td><td>${amount(has - i.price)}</td></tr></table>
      <p class="small muted">${esc(i.days ? T("It stays open for {0} days.", i.days) : T("It stays open for good."))} <span>An unlock cannot be undone.</span></p><p class="small bad-text" role="alert"></p>
      <div class="row"><button type="button" class="ghost" data-close>Cancel</button><button type="button" id="gmYes">🔓 <span>Unlock now</span></button></div>`, "Unlock this with Diamonds?");
    const yes = d.querySelector("#gmYes"), out = d.querySelector("[role=alert]");
    yes.onclick = async () => {
      yes.disabled = true; out.textContent = "";
      try {
        const r = await D.api("/unlock", { item:i.id });
        D.set(r.diamonds, Store.account().user.email); d.close();
        D.spent(i.price, loc(i)); AXVisit.track("gem_unlock", { id:i.id });
        await reload();   // a Premium course's text comes from the server only now
        if (location.hash === here) dispatchEvent(new HashChangeEvent("hashchange"));
      } catch(e){ yes.disabled = false; out.textContent = T(e.status ? e.message : "No connection. Please try again."); }
    };
  }
  /* Not enough for something that is paid at each use */
  const tooFew = (icon, name, price, has) => dialog(`<span class="gm-di" aria-hidden="true">${icon}</span><h2>${esc(T("Not enough Diamonds yet"))}</h2><p><b>${esc(T(name))}</b></p>
    <table><tr><td>Your balance</td><td>${amount(has)}</td></tr><tr><td>Price</td><td>${amount(price)}</td></tr></table>${bar(has, price)}<p class="small muted">${esc(T("{0} more to go", num(price - has)))}</p>
    <div class="row"><button type="button" class="ghost" data-close>Close</button><a class="btn" href="#/diamonds?tab=earn" data-close>See how to earn</a></div>`, "Not enough Diamonds yet");
  /* A button for the places where a member meets a lock (a Premium course or simulator, the CV evaluation): it shows the price and opens
     the window to unlock it. "" when it is not for sale. */
  const offer = (kind, id = "cv", lead) => { const n = D.on() && ((D.get().offers || {})[kind] || {})[id]; return n ? `<button type="button" class="${lead ? "" : "ghost "}gm-offer" data-gem-buy="${esc(kind === "cv" ? id : kind + ":" + id)}"><span>Unlock with Diamonds</span> ${amount(n)}</button>` : ""; };
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-gem-buy]"); if (!b || b.disabled) return;
    b.disabled = true;
    try { const o = await D.api(""), i = o.store.find(y => y.id === b.dataset.gemBuy); D.balance(o.balance); if (b.isConnected && i) unlock(i, o.balance); }
    catch(err){ toast(I18N.t(err.status ? err.message : "No connection. Please try again.")); }
    b.disabled = false;
  });

  /* ---------- rewarded ads (optional) ----------
     Only Google's own formats for rewards, as Google describes them: AdSense's rewarded unit (support.google.com/adsense/answer/15405199) and
     Ad Manager's rewarded ads for the web (developers.google.com/publisher-tag/samples/display-rewarded-ad). The member learns what the
     ad gives before anything of Google is loaded, says yes, and can close it. The ordinary ads never give anything. */
  const script = src => new Promise((ok, no) => {
    const old = [...document.scripts].find(s => s.src === src); if (old && old.dataset.ok) return ok();
    const s = document.createElement("script"); s.async = true; s.src = src; s.crossOrigin = "anonymous";
    s.onload = () => { s.dataset.ok = "1"; ok(); }; s.onerror = () => { s.remove(); no(new Error("blocked")); }; document.head.appendChild(s);
  });
  const PROVIDER = {
    async adsense(s){
      await script("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(s.client));
      return new Promise(ok => {
        let over = false; const late = setTimeout(() => { over = true; ok("none"); }, 15000);
        (window.adsbygoogle = window.adsbygoogle || []).push({ params:{ google_ad_client:s.client, google_ad_slot:s.unit, google_ad_format:"rewarded", ...(s.test ? { google_adtest:"on" } : {}),
          google_ad_loaded_callback: ad => {
            if (over){ if (ad && ad.disposeAd) ad.disposeAd(); return; }
            clearTimeout(late); if (!ad) return ok("none");
            ad.show(r => ok(r && r.status === "viewed" ? "viewed" : r && r.status === "dismissed" ? "dismissed" : "none"));
          } } });
      });
    },
    async gam(s){
      await script("https://securepubads.g.doubleclick.net/tag/js/gpt.js");
      const g = window.googletag = window.googletag || { cmd:[] };
      return new Promise(ok => g.cmd.push(() => {
        const slot = g.defineOutOfPageSlot(s.unit, g.enums.OutOfPageFormat.REWARDED);
        if (!slot) return ok("none");   // this browser or page does not support it
        let given = false; const ads = g.pubads(), list = [], end = r => { clearTimeout(late); list.forEach(([e, f]) => ads.removeEventListener(e, f)); g.destroySlots([slot]); ok(r); };
        const late = setTimeout(() => end("none"), 15000), on = (e, f) => { const h = ev => { if (ev.slot === slot) f(ev); }; list.push([e, h]); ads.addEventListener(e, h); };
        slot.addService(ads);
        on("rewardedSlotReady", ev => { clearTimeout(late); ev.makeRewardedVisible(); });
        on("rewardedSlotGranted", () => { given = true; });
        on("rewardedSlotClosed", () => end(given ? "viewed" : "dismissed"));
        on("slotRenderEnded", ev => { if (ev.isEmpty) end("none"); });
        g.enableServices(); g.display(slot);
      }));
    }
  };
  function adDialog(ad){
    const d = dialog(`<h2>See an ad for a reward?</h2><p>${esc(T("If you see the ad to its end, you receive {0} Diamonds.", ad.amount))}</p>
      <ul class="small"><li>You can close the ad at any time. Then you receive nothing, and nothing else changes.</li><li>The ad comes from Google, which may use cookies or similar data to choose and measure it.</li>
        <li>Diamonds have no cash value and only work on AUTOLAXY.</li></ul><p class="small" role="status"></p>
      <div class="row"><button type="button" class="ghost" data-close>No, thanks</button><button type="button" class="ghost" id="gmAdYes">Yes, show the ad</button></div>`, "See an ad for a reward?");
    const yes = d.querySelector("#gmAdYes"), out = d.querySelector("[role=status]");
    yes.onclick = async () => {
      yes.disabled = true; out.textContent = T("Loading the ad…");
      let s; try { s = await D.api("/ad/start", {}); } catch(e){ out.textContent = T(e.message); return; }
      let r = "none"; try { d.close(); r = await PROVIDER[s.provider](s); } catch(e){}
      try { const a = await D.api("/ad/done", { id:s.id, result:r }); D.show(a.got);
        if (r === "none") toast(I18N.t("No ad is available right now. Nothing was counted.")); else if (r === "dismissed" || a.refused) toast(I18N.t("The ad was closed before its end: no Diamonds this time.")); }
      catch(e){ toast(I18N.t(e.message)); }
      if (x.still()) load();
    };
  }

  /* ---------- the ordinary ads on the news page: apart from Diamonds, never paid (settings: /api/config ads) ---------- */
  function newsAd(ads){
    if (!ads || !ads.list) return "";
    setTimeout(async () => {
      const box = document.querySelector(".ad-box"), ins = box && box.querySelector("ins"); if (!ins) return;
      try { await script("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(ads.client)); if (ins.isConnected) (window.adsbygoogle = window.adsbygoogle || []).push({}); }
      catch(e){ box.remove(); }   // blocked: no empty frame
    });
    return `<aside class="ad-box" aria-label="Advertisement"><span>Advertisement</span><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(ads.client)}" data-ad-slot="${esc(ads.list)}" data-ad-format="auto" data-full-width-responsive="true"></ins></aside>`;
  }

  /* f: loads the courses and the account again, so that what was just unlocked is there (js/app.js) */
  return { init:f => { reload = f; }, page, box, board, offer, tooFew, amount, newsAd };
})();
