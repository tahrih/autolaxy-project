/* Admin site: the dashboard (admin.html#/dashboard?tab=overview|likes|people), from GET /api/admin/stats
   (server/insights.py). It answers three questions: how the platform grows, which of its parts people like or leave aside,
   and who the members are. Names of courses, articles… are escaped and not translated; charts: js/admin-viz.js. */
window.AdminDashboard = (function(){
  const A = () => window.AXapp, V = window.AXviz, U = () => Admin.util;
  const esc = s => A().esc(s), T = (s, ...a) => A().t(s, ...a), num = n => U().num(n);
  const PERIODS = [[1, "1 day"], [7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "12 months"], ["custom", "Custom…"]];
  const TABS = [["overview", "Overview"], ["likes", "What they like"], ["people", "Who they are"]];
  // the parts of the platform (ids: server/insights.py FEATURES): icon, name, what counts as really using it
  const FEATURES = {
    courses:["🎓", "Courses", "finished a lesson or a quiz"], sims:["🖥️", "Simulators", "ran a simulator"],
    challenges:["🏆", "Challenges", "finished a challenge"], community:["🌍", "Community", "read or wrote a discussion"],
    diamonds:["💎", "Rewards & Diamonds", "unlocked something with Diamonds"], news:["📰", "News", "read or shared an article"], ai:["🤖", "AI Assistant", "asked a question"], cv:["📄", "CV analyser", "analysed a CV"],
    road:["🗺️", "Career roadmap", "opened a roadmap"], jobs:["💼", "Jobs", "searched for or opened a job"], pricing:["💳", "Pricing", "wanted Premium or used a coupon"] };
  const fname = id => T(FEATURES[id][1]);
  const ITEMS = [["course", "Courses"], ["sim", "Simulators"], ["challenge", "Challenges"], ["news", "News"], ["space", "Communities"], ["thread", "Discussions"]];
  const DIMS = [["role", "Role"], ["level", "Level"], ["country", "Country"], ["lang", "Language"], ["method", "Sign-up method"]];
  const METHODS = { google:"Google", github:"GitHub", email:"E-mail", linkedin:"LinkedIn" };
  const NETS = { linkedin:"LinkedIn", x:"X", facebook:"Facebook", whatsapp:"WhatsApp", email:"E-mail", copy:"Link copied", more:"Device share menu" };
  const ENOUGH = 10;   // fewer visitors than this: the numbers are shown, but nothing is called a favourite or a failure
  let range = 30, custom = { from:"", to:"" }, team = false, kind = "course", dim = "role", last = null, lastAt = 0;   // kept while the admin site is open

  const tabNow = () => { const t = new URLSearchParams(location.hash.split("?")[1] || "").get("tab"); return TABS.some(x => x[0] === t) ? t : "overview"; };
  const seg = (name, list, on, attr) => `<div class="seg" role="group" aria-label="${name}">${list.map(([v, t]) => `<button type="button" class="${v === on ? "on" : ""}" data-${attr}="${v}" aria-pressed="${v === on}">${t}</button>`).join("")}</div>`;
  const mark = (box, attr, b) => box.querySelectorAll(`[data-${attr}]`).forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
  const groupName = (d, k) => !k ? T("Not filled in") : d === "country" ? U().country(k) : d === "lang" ? U().langIn(k) : d === "method" ? METHODS[k] || k : T(k);

  async function page(){
    const tab = tabNow();
    A().setTitle("Dashboard");
    if (!document.getElementById("dbBody")){
      A().render(A().head("Dashboard", "How the platform grows, what people like, and who they are.") + `<div id="adm">
        <div class="db-bar"><div class="db-when"><div id="dbPeriod"></div><span class="small muted" id="dbSpan" translate="no"></span></div>
          <label class="check small"><input type="checkbox" id="dbTeam"> <span>Count the team's visits too</span></label></div>
        <form class="db-custom" id="dbCustom" hidden><label>First day<input type="date" id="dbFrom" required></label><label>Last day<input type="date" id="dbTo" required></label>
          <button class="small">Show</button> <span class="small bad-text" id="dbErr" role="alert"></span></form>
        <nav class="admin-tabs" aria-label="Dashboard pages" id="dbTabs"></nav><div id="dbBody"><p class="muted">Loading…</p></div></div>`);
    }
    const box = document.getElementById("dbBody"), tb = document.getElementById("dbTeam");
    const bar = () => {
      document.getElementById("dbPeriod").innerHTML = seg("Period", PERIODS, range, "r");
      document.querySelectorAll("#dbPeriod [data-r]").forEach(b => b.onclick = () => { 
        const own = b.dataset.r === "custom"; mark(document.getElementById("dbPeriod"), "r", b); form.hidden = !own;
        if (own) form.querySelector("input").focus(); else { range = +b.dataset.r; load(); }   // own dates: "Show" loads them
      });
    };
    const form = document.getElementById("dbCustom"), from = document.getElementById("dbFrom"), to = document.getElementById("dbTo"), err = document.getElementById("dbErr");
    const iso = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10), today = iso(new Date());
    from.max = to.max = today; from.value = custom.from || iso(new Date(Date.now() - 29 * 864e5)); to.value = custom.to || today;
    form.onsubmit = e => {
      e.preventDefault(); err.textContent = "";
      if (from.value > to.value){ err.textContent = T("The first day must be before the last day."); return; }
      custom = { from:from.value, to:to.value }; range = "custom"; load();
    };
    form.hidden = range !== "custom";
    bar();
    document.getElementById("dbTabs").innerHTML = TABS.map(([id, t]) => `<a href="#/dashboard${id === "overview" ? "" : "?tab=" + id}"${id === tab ? ' class="on" aria-current="page"' : ""}>${t}</a>`).join("");
    tb.checked = team; tb.onchange = () => { team = tb.checked; load(); };
    let stop = null, gone = false, turn = 0;
    const now = () => last && (range === "custom" ? last.from === custom.from && last.to === custom.to : !last.from && last.days === range) && last.team === team;
    const draw = () => { document.getElementById("dbSpan").textContent = spanText(last); if (stop) stop(); box.classList.remove("db-busy"); stop = V.keepDrawn(({ overview, likes, people })[tab](box, last) || []); V.bindTips(box); };
    async function load(){
      const my = ++turn;
      box.classList.add("db-busy");   // the numbers on the page stay, dimmed, until the new ones arrive
      try {
        const d = await A().api("GET", `/api/admin/stats?${range === "custom" ? `from=${custom.from}&to=${custom.to}` : "days=" + range}&tz=${-new Date().getTimezoneOffset()}${team ? "&team=1" : ""}`);
        if (gone || my !== turn) return;
        last = d; lastAt = Date.now(); draw();
      } catch(e){ if (!gone && my === turn){ box.classList.remove("db-busy"); box.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; } }
    }
    A().setCleanup(() => { gone = true; if (stop) stop(); });
    if (now()){ draw(); if (Date.now() - lastAt < 60000) return; }   // another tab: the same numbers
    await load();
  }

  // "20 Nov – 19 Dec 2026": the days that are counted
  const spanText = d => { const f = new Intl.DateTimeFormat(U().loc(), { day:"numeric", month:"short", year:"numeric" }), [a, b] = d.span.map(x => new Date(x + "T00:00")); return +a === +b ? f.format(a) : f.formatRange(a, b); };
  const few = d => d.totals.people < ENOUGH ? `<div class="notice small">${esc(T(d.totals.people === 1 ? "Only {0} visitor in this period: read these numbers with care." : "Only {0} visitors in this period: read these numbers with care.", num(d.totals.people)))}</div>` : "";

  /* ================================================================ overview */
  function waiting(d){
    const w = d.waiting, say = (n, one, more) => esc(T(n === 1 ? one : more, num(n)));
    const list = [[d.plans.orders, "#/plans", "💳", "{0} payment to check", "{0} payments to check"],
      [d.plans.soon, "#/plans?show=soon", "⏳", "{0} plan or access ends within 15 days", "{0} plans or accesses end within 15 days"],
      [w.approvals, "#/approvals", "✅", "{0} item to approve", "{0} items to approve"],
      [w.reports, "#/community?tab=reports", "🚩", "{0} report to answer", "{0} reports to answer"],
      [w.queue, "#/community?tab=queue", "🔎", "{0} post to check", "{0} posts to check"],
      [w.proposals, "#/community?tab=spaces", "🌍", "{0} proposed community", "{0} proposed communities"],
      [w.messages, "#/messages", "✉️", "{0} unread message", "{0} unread messages"]].filter(x => x[0]);
    return list.length ? `<section class="db-todo" aria-labelledby="dbTodo"><b id="dbTodo">Waiting for you</b>${list.map(([n, href, icon, one, more]) =>
      `<a href="${href}"><span aria-hidden="true">${icon}</span> <span>${say(n, one, more)}</span></a>`).join("")}</section>` : "";
  }

  // opened, but hardly used (not the prices: there, few take the next step everywhere)
  const idle = x => x.id !== "pricing" && x.able >= 5 && x.used / x.able < .3;
  const siteName = k => ({ linkedin:"LinkedIn", youtube:"YouTube", tiktok:"TikTok", github:"GitHub", whatsapp:"WhatsApp", duckduckgo:"DuckDuckGo" })[k] || (k.includes(".") ? k : k.charAt(0).toUpperCase() + k.slice(1));

  /* Plain sentences made from the numbers, each with where to act on it. Nothing is concluded from a handful of visitors. */
  function findings(d){
    const t = d.totals, out = [], add = (icon, text, href, go) => out.push({ icon, text, href, go }), LIKES = "#/dashboard?tab=likes", PEOPLE = "#/dashboard?tab=people";
    const f = d.features.slice().sort((a, b) => b.people - a.people), sure = t.people >= ENOUGH;
    if (sure && f[0].people) add("💚", T("What people like most: {0}. {1} of the visitors opened it.", fname(f[0].id), V.pct(f[0].people, t.people)), LIKES, "See what they like");
    const lazy = f.filter(x => idle(x)).sort((a, b) => b.able - a.able)[0];
    if (lazy) add("👀", lazy.used / lazy.able < .05 ? T("Many open this part, but almost nobody goes further: {0}. Make the first step easier.", fname(lazy.id))
      : T("Many open this part, but only {1} really use it: {0}. Make the first step easier.", fname(lazy.id), V.pct(lazy.used, lazy.able)), LIKES, "See the details");
    const price = f.find(x => x.id === "pricing"), want = (d.chosen.month || 0) + (d.chosen.life || 0);
    if (price && price.people >= 3 && want) add("💳", T("People who looked at the prices: {0}. Who wanted to pay for Premium: {1}.", num(price.people), num(want)), "#/plans", "See the plans");
    const none = f.filter(x => !x.people && !(x.late && d.since));
    if (sure && none.length) add("💤", none.length === 1 ? T("Nobody opened {0} in this period.", fname(none[0].id)) : T("Nobody opened these in this period: {0}.", none.map(x => fname(x.id)).join(", ")), LIKES, "See the details");
    const shut = f.filter(x => !x.public && x.guests >= 5).sort((a, b) => b.guests - a.guests)[0];
    if (shut) add("🔒", T("{0} visitors without an account tried to open this part: {1}. A good reason to invite them to sign up.", num(shut.guests), fname(shut.id)), LIKES, "See the details");
    const role = d.segments.role[0], land = d.segments.country[0];
    if (t.members >= 5 && role && role.key && land && land.key) add("👥", T("The largest group of members: {0} ({1}). The first country: {2} ({3}).", T(role.key), V.pct(role.count, t.members), U().country(land.key), V.pct(land.count, t.members)), PEOPLE, "See who they are");
    const miss = d.missing[0];
    if (miss) add("🔍", T(miss.count === 1 ? "Someone searched for “{0}” and found nothing." : "People searched {1} times for “{0}” and found nothing.", miss.key, num(miss.count)), LIKES, "See the searches");
    const src = d.sources.find(x => x.key);
    if (src && src.count >= 3) add("🧭", T("{0} brings the most visitors from outside: {1}.", siteName(src.key), num(src.count)), PEOPLE, "See where they come from");
    const left = d.items.course.filter(x => !x.people).length + d.items.sim.filter(x => !x.people).length;
    if (sure && left) add("📦", T(left === 1 ? "{0} course or simulator was opened by nobody." : "{0} courses and simulators were opened by nobody.", num(left)), LIKES, "See which ones");
    const peak = best(d.hours)[0];
    if (sure && peak) add("🕒", T("The busiest time is {0}: publish and post just before.", slot(peak)), PEOPLE, "See the week");
    if (t.members >= 5 && t.quiet) add("💌", T(t.quiet === 1 ? "{0} member has not come back for 30 days." : "{0} members have not come back for 30 days.", num(t.quiet)), "#/users?show=quiet", "See the list");
    return out.slice(0, 6);
  }

  const short = (s, opt) => new Date(s.length > 10 ? s : s + "T00:00").toLocaleDateString(U().loc(), opt || { day:"numeric", month:"short" });
  // days until the last one (a plan ends at the end of its last day, UTC): 0 = today
  const dayLeft = until => Math.max(0, Math.floor(until / 86400) - Math.floor(Date.now() / 864e5));
  const left = n => !n ? T("ends today") : T(n === 1 ? "{0} day left" : "{0} days left", num(n));

  function overview(box, d){
    const t = d.totals, p = d.plans, known = t.prevPeople > 0, vs = known ? d.days === 1 ? T("vs the day before") : T("vs the {0} days before", num(d.days)) : "";
    const cmp = (a, b, more) => [V.delta(a, b, known), more || vs ? `<span>${esc(more || vs)}</span>` : ""].filter(Boolean).join(" · ");
    const found = findings(d), j = d.journey, byHour = d.unit === "hour", clock = r => new Date(r.date).toLocaleTimeString(U().loc(), { hour:"2-digit", minute:"2-digit" });
    const full = r => short(r.date, { day:"numeric", month:"short", year:"numeric" }) + (byHour ? ", " + clock(r) : "");
    const CHARTS = [["people", "Visitors", "line", "{0} visitors"], ["joined", "New members", "cols", "{0} new members"],
      ["members", "Active members", "cols", "{0} active members"], ["lessons", "Lessons and quizzes", "cols", "{0} lessons and quizzes"]];
    const steps = [["joined", "Joined"], ["opened", "Opened a part of the platform"], ["learned", "Finished a lesson or a quiz"], ["certified", "Earned a certificate"], ["plan", "Have a plan or free access"]];
    box.innerHTML = `${waiting(d)}${few(d)}
      <div class="db-tiles">
        ${V.tile("Visitors", num(t.people), cmp(t.people, t.prevPeople))}
        ${V.tile("New members", num(t.joined), cmp(t.joined, t.prevJoined, t.people ? T("{0} of the visitors", V.pct(t.joined, t.people)) : ""))}
        ${V.tile("Active members", num(t.active), cmp(t.active, t.prevActive, T(t.members === 1 ? "of {0} member" : "of {0} members", num(t.members))))}
        ${V.tile("Lessons and quizzes", num(t.lessons), cmp(t.lessons, t.prevLessons))}
        ${V.tile("Certificates", num(t.certs), `<span>earned in this period</span>`)}
        ${V.tile("Paying members", num(p.paying), `<span>${esc(T("{0} with free access", num(p.coupon + p.list + p.gifts)))}</span>`, "#/plans")}
      </div>
      <div class="db-two">
        <section class="card"><h2>What stands out</h2>${found.length ? `<ul class="db-find">${found.map(x => `<li><span aria-hidden="true">${x.icon}</span><div><p translate="no">${esc(x.text)}</p><a href="${x.href}">${x.go}</a></div></li>`).join("")}</ul>`
          : `<p class="muted">Not enough visits yet. As soon as people use the platform, this box says in plain words what they like, what they leave aside and what to do about it.</p>`}</section>
        <section class="card"><div class="item-top"><h2>Plans and access</h2><a class="btn ghost small" href="#/plans">Open</a></div>
          <dl class="db-dl"><div><dt>Paying</dt><dd>${num(p.paying)}</dd></div><div><dt>Free plans</dt><dd>${num(p.gifts)}</dd></div><div><dt>Coupons</dt><dd>${num(p.coupon)}</dd></div><div><dt>Full access</dt><dd>${num(p.list)}</dd></div></dl>
          <h3>Ends within 15 days</h3>${p.ending.length ? `<ul class="db-end">${p.ending.map(r => `<li><a href="#/plans?show=soon" translate="no">${esc(r.name || r.email)}</a>
            <span class="tag ${dayLeft(r.until) <= 5 ? "bad" : "warn"}">⏳ <span>${esc(left(dayLeft(r.until)))}</span></span></li>`).join("")}</ul>${p.soon > p.ending.length ? `<a class="small" href="#/plans?show=soon">${esc(T("See all {0}", num(p.soon)))}</a>` : ""}`
            : `<p class="small muted">No plan or access ends in the next 15 days.</p>`}
        </section>
      </div>
      <section class="card viz-card"><h2>Growth</h2>
        <div class="db-charts">${CHARTS.map(([k, name]) => `<figure class="db-fig db-${k}"><figcaption>${name}</figcaption><div data-chart="${k}"></div></figure>`).join("")}</div>
        <details class="small"><summary>Show as a table</summary><div class="table-wrap"><table><tr><th>Date</th>${CHARTS.map(c => `<th class="num">${c[1]}</th>`).join("")}</tr>
          ${d.series.slice().reverse().map(r => `<tr><td>${esc(full(r))}</td>${CHARTS.map(c => `<td class="num">${num(r[c[0]])}</td>`).join("")}</tr>`).join("")}</table></div></details></section>
      <section class="card viz-card"><h2>The path of the new members</h2>
        <p class="small muted db-note">How far the members who joined in this period went.</p>
        ${j.joined ? `<ol class="db-path">${steps.map(([k, name]) => `<li><span class="bar-label">${name}</span>
          <span class="bar-track"><span class="bar" style="width:calc((100% - 6.5rem) * ${(j[k] / j.joined).toFixed(3)})"></span><span class="bar-val">${num(j[k])} <span class="muted">(${V.pct(j[k], j.joined)})</span></span></span></li>`).join("")}</ol>` : `<p class="muted small">Nobody joined in this period.</p>`}</section>
      ${d.leftOut ? `<p class="small muted">${esc(T("{0} page views of the team (admins and editors) are left out.", num(d.leftOut)))}</p>` : ""}
      <p class="small muted">Visitors are counted by a random browser ID. No IP addresses are stored.</p>`;
    const when = r => short(r.date, { weekday:d.unit === "week" ? undefined : "short", day:"numeric", month:"short", year:d.days > 120 ? "numeric" : undefined }) + (byHour ? ", " + clock(r) : "");
    return CHARTS.map(([k, name, type, unit]) => V.timeChart(box.querySelector(`[data-chart="${k}"]`), d.series.map(r => ({ v:r[k], label:byHour ? clock(r) : short(r.date, d.days > 365 ? { day:"numeric", month:"short", year:"numeric" } : undefined),
      tip:`<b translate="no">${esc(d.unit === "week" ? T("Week of {0}", when(r)) : when(r))}</b><br><span translate="no">${esc(T(unit, num(r[k])))}</span>` })), { type, height:k === "people" ? 220 : 130, name:T(name) }));
  }

  /* ================================================================ what they like */
  // [tag class, icon, text]: what the numbers say about a part of the platform (i: its rank)
  function verdict(x, i, d){
    const t = d.totals.people;
    if (t < ENOUGH) return null;
    if (!x.people) return x.late && d.since ? ["", "◌", "Counted from now on"] : ["bad", "💤", "Nobody came"];
    if (idle(x)) return ["warn", "👀", "Opened, hardly used"];
    if (i < 3 && x.people / t >= .1) return ["free", "★", "Favourite"];
    if (x.people / t < .05) return ["warn", "▼", "Little visited"];
    return ["", "●", "Average"];
  }
  function likes(box, d){
    const t = d.totals, known = t.prevPeople > 0, f = d.features.slice().sort((a, b) => b.people - a.people || b.views - a.views), top = Math.max(1, f[0].people);
    const ACT = { course:"Learned", sim:"Ran it", challenge:"Finished it" };
    const EXTRA = { course:[["Finished", x => num(x.done)], ["Saved", x => num(x.saved)], ["Rating", x => x.rating ? `★ ${x.rating.avg.toLocaleString(U().loc(), { minimumFractionDigits:1 })}` : "—"]],
      news:[["Shares", x => num(x.shares)]], space:[["Members", x => x.members == null ? T("everyone") : num(x.members)]] };
    const items = () => {
      const list = d.items[kind], shown = list.filter(x => x.people), none = list.filter(x => !x.people), m = Math.max(1, ...shown.map(x => x.people)), act = ACT[kind], extra = EXTRA[kind] || [];
      const name = x => `${x.icon ? `<span aria-hidden="true">${esc(x.icon)}</span> ` : ""}<span translate="no">${esc(x.name)}</span>${x.premium ? ` <span class="tag premium">Premium</span>` : ""}`;
      return `${shown.length ? `<div class="table-wrap"><table class="db-table"><tr><th>Name</th><th class="db-wide">People</th><th>Change</th>${act ? `<th class="num">${act}</th>` : ""}${extra.map(e => `<th class="num">${e[0]}</th>`).join("")}</tr>
        ${shown.slice(0, 25).map(x => `<tr><td>${name(x)}</td><td>${V.cellBar(x.people, m)}</td><td class="small">${V.delta(x.people, x.prev, known) || "—"}</td>${act ? `<td class="num">${num(x.acted)}</td>` : ""}${extra.map(e => `<td class="num">${esc(e[1](x))}</td>`).join("")}</tr>`).join("")}</table></div>` : `<p class="muted">Nobody opened anything here in this period.</p>`}
        ${kind === "news" && d.since ? `<p class="small muted">${esc(T("The readers of the articles are counted since {0}.", U().day(d.since)))}</p>` : ""}
        ${none.length ? `<details class="db-none"${shown.length ? "" : " open"}><summary>${esc(T("Opened by nobody in this period: {0}", num(none.length)))}</summary><ul>${none.map(x => `<li>${name(x)}</li>`).join("")}</ul></details>` : ""}`;
    };
    const roleName = id => { const r = AX.roles.find(r => r.id === id); return r ? r.title : id; };
    const one = (n, s, p) => T(n === 1 ? s : p, num(n));
    // the boxes that only some platforms fill: shown when there is something in them
    const more = [["Best job matches of the CVs", d.cv.map(r => ({ label:T(r.key), count:r.count, own:true })), { unit:"{0} CVs", sub:"The first result of the CV analyser." }],
      ["Job searches by field", d.specs.map(r => ({ label:r.key, count:r.count })), { unit:"{0} searches" }],
      ["Job searches by country", d.jobCountries.map(r => ({ label:U().country(r.key), count:r.count, own:true })), { unit:"{0} searches" }],
      ["News articles shared", d.shares.map(r => ({ label:r.title || r.key, count:r.count, own:true })), { unit:"{0} shares" }],
      ["Shared on", d.nets.map(r => ({ label:NETS[r.key] || r.key, count:r.count })), { unit:"{0} shares" }]], nothing = more.filter(x => !x[1].length);
    box.innerHTML = `${few(d)}
      <section class="card"><div class="item-top"><h2>The parts of the platform, from the most to the least visited</h2><button type="button" class="ghost small" id="dbCsvF">Download (CSV)</button></div>
        <p class="small muted db-note">People: how many opened it. Really used: how many of them did something there, such as finishing a lesson. Came back: opened it on two days or more.</p>
        <div class="table-wrap"><table class="db-table db-feat"><tr><th>Part</th><th class="db-wide">People</th><th>Change</th><th class="num">Really used</th><th class="num">Came back</th><th></th></tr>
        ${f.map((x, i) => { const [ic, n, use] = FEATURES[x.id], v = verdict(x, i, d); return `<tr tabindex="0" data-tip="${esc(`<b>${n}</b><br><span>${esc(T("{0} of the visitors", V.pct(x.people, t.people)))}</span><br><span>${esc(one(x.guests, "{0} visitor without an account", "{0} visitors without an account"))}</span><br><span>${esc(T("{0} page views and actions", num(x.views)))}</span>`)}">
          <td><span aria-hidden="true">${ic}</span> <b>${n}</b><div class="small muted">${use}</div></td><td>${V.cellBar(x.people, top)}</td><td class="small">${V.delta(x.people, x.prev, known) || "—"}</td>
          <td class="num">${x.able ? V.pct(x.used, x.able) : "—"}</td><td class="num">${x.people ? V.pct(x.back, x.people) : "—"}</td><td>${v ? `<span class="tag ${v[0]}">${v[1]} <span>${v[2]}</span></span>` : ""}</td></tr>`; }).join("")}</table></div>
        <p class="small muted">Visitors without an account only see the log-in page in the parts for members: they are counted as interested, not as users.</p></section>
      <section class="card"><h2>What they open</h2><div class="db-segs">${seg("Content", ITEMS, kind, "k")}</div><div id="dbItems">${items()}</div></section>
      <div class="grid two">
        ${V.bars("Course subjects", d.topics.map(r => ({ label:T(r.key), count:r.count, own:true, sub:one(r.courses, "{0} course", "{0} courses") })), { unit:"{0} people", sub:"People who opened a course of the subject.", empty:"No published course yet." })}
        <section class="card viz-card"><h3>What people search for</h3><p class="small muted db-note">Words typed in the search. Nothing found: an idea for a new course or article.</p>
          ${d.words.length ? `<table class="db-words"><tr><th>Words</th><th class="num">Searches</th><th></th></tr>${d.words.map(w => `<tr><td translate="no">${esc(w.key)}</td><td class="num">${num(w.count)}</td><td>${w.none >= w.count / 2 ? `<span class="tag bad">∅ <span>nothing found</span></span>` : ""}</td></tr>`).join("")}</table>` : `<p class="muted small">No search yet. Searches are counted from now on.</p>`}</section>
        ${V.bars("Career goals", d.goals.map(r => ({ label:T(roleName(r.key)), count:r.count, own:true })), { unit:"{0} members", sub:"The roadmap the members chose." })}
        ${more.filter(x => x[1].length).map(x => V.bars(...x)).join("")}
      </div>${nothing.length ? `<p class="small muted">${esc(T("Nothing in this period for: {0}.", nothing.map(x => T(x[0])).join(" · ")))}</p>` : ""}`;
    box.querySelectorAll("[data-k]").forEach(b => b.onclick = () => { kind = b.dataset.k; mark(box, "k", b); box.querySelector("#dbItems").innerHTML = items(); });
    box.querySelector("#dbCsvF").onclick = () => V.csv("features", [["Part", "People", "People before", "Really used", "Came back", "Without an account", "Page views and actions"].map(x => T(x)),
      ...f.map(x => [fname(x.id), x.people, x.prev, x.used, x.back, x.guests, x.views])]);
  }

  /* ================================================================ who they are */
  // the three busiest hours of the week: [day 0-6 (Monday first), hour, people]
  const best = hours => hours.flatMap((r, i) => r.map((v, h) => [i, h, v])).filter(x => x[2] > 1).sort((a, b) => b[2] - a[2]).slice(0, 3);
  const dayName = (i, style) => new Date(Date.UTC(2024, 0, 1 + i)).toLocaleDateString(U().loc(), { weekday:style, timeZone:"UTC" });   // 1 January 2024: a Monday
  const hour = h => new Date(Date.UTC(2024, 0, 1, h % 24)).toLocaleTimeString(U().loc(), { hour:"2-digit", minute:"2-digit", timeZone:"UTC" });
  const slot = ([i, h]) => `${dayName(i, "long")} ${hour(h)}–${hour(h + 1)}`;

  function people(box, d){
    const t = d.totals, DEV = { computer:["💻", "Computer"], phone:["📱", "Phone"], tablet:["📲", "Tablet"] };
    const group = () => {
      const rows = d.segments[dim], top = Math.max(1, ...rows.map(r => r.count)), shown = rows.slice(0, 12), cols = d.features;
      const rate = (a, r) => `${V.pct(a, r.count)} <span class="muted small">(${num(a)})</span>`;
      return `<div class="table-wrap"><table class="db-table"><tr><th>Group</th><th class="db-wide">Members</th><th class="num">Joined</th><th class="num">Active</th><th class="num">Learning</th><th class="num">Certified</th><th class="num">With a plan</th></tr>
        ${shown.map(r => `<tr><td translate="no"><b>${esc(groupName(dim, r.key))}</b></td><td>${V.cellBar(r.count, top)}</td><td class="num">${num(r.new)}</td><td class="num">${rate(r.active, r)}</td><td class="num">${rate(r.learning, r)}</td><td class="num">${num(r.certified)}</td><td class="num">${num(r.plan)}</td></tr>`).join("")}</table></div>
        ${rows.length > shown.length ? `<p class="small muted">${esc(T("{0} more in the CSV file.", num(rows.length - shown.length)))}</p>` : ""}
        <h3>What each group likes</h3><p class="small muted db-note">Share of the group's members who opened each part in this period. The stronger the colour, the more.</p>
        <div class="table-wrap"><table class="db-heat"><tr><td></td>${cols.map(c => `<th scope="col"><span aria-hidden="true">${FEATURES[c.id][0]}</span><span>${FEATURES[c.id][1]}</span></th>`).join("")}</tr>
        ${shown.slice(0, 8).map(r => `<tr><th scope="row" translate="no">${esc(groupName(dim, r.key))}</th>${cols.map(c => { const n = r.uses[c.id]; return `<td style="--h:${(n / r.count).toFixed(2)}" data-tip="${esc(`<b translate="no">${esc(groupName(dim, r.key))}</b><br><span>${FEATURES[c.id][1]}</span><br><span>${esc(T("{0} of {1} members", num(n), num(r.count)))}</span>`)}">${n ? V.pct(n, r.count) : "·"}</td>`; }).join("")}</tr>`).join("")}</table></div>`;
    };
    const peak = Math.max(1, ...d.hours.flat()), busy = best(d.hours), total = d.devices.reduce((n, x) => n + x.count, 0);
    const from = (list, first) => `<table class="db-words"><tr><th>${first}</th><th class="num">Visitors</th><th class="num">Signed up</th></tr>${list.map(r => `<tr>${r.key ? `<td translate="no">${esc(first === "Site" ? siteName(r.key) : r.key)}</td>` : `<td>Direct (typed or saved address)</td>`}<td class="num">${num(r.count)}</td><td class="num">${num(r.joined)}</td></tr>`).join("")}</table>`;
    box.innerHTML = `${few(d)}
      <section class="card"><div class="item-top"><h2>${esc(T(t.members === 1 ? "{0} member" : "{0} members", num(t.members)))}</h2><button type="button" class="ghost small" id="dbCsvG">Download (CSV)</button></div>
        <p class="small muted db-note">From the profile they filled in when they signed up. Active: came in this period. Learning: finished a lesson or a quiz.</p>
        ${t.members ? `<div class="db-segs">${seg("Group the members by", DIMS, dim, "d")}</div><div id="dbGroups">${group()}</div>` : `<p class="muted">No members yet.</p>`}</section>
      <div class="grid two">
        <section class="card"><h3>Where visitors come from</h3>${d.sources.length ? from(d.sources, "Site") : `<p class="muted small">No visit yet. Where visitors come from is counted from now on.</p>`}</section>
        <section class="card"><h3>Your campaigns</h3>${d.campaigns.length ? from(d.campaigns, "Campaign") : `<p class="muted small">No visit from a campaign yet.</p>`}
          <p class="small muted">To follow an advert or a post, add this to your site's address in its link, with your own words:</p><p class="mono small db-utm" translate="no">/?utm_source=linkedin&amp;utm_campaign=summer</p></section>
        <section class="card"><h3>Computer or phone</h3>${!total ? `<p class="muted small">No visit yet. Computers and phones are counted from now on.</p>` : `<dl class="db-dl">${d.devices.map(x => `<div><dt><span aria-hidden="true">${(DEV[x.key] || DEV.computer)[0]}</span> <span>${(DEV[x.key] || ["", esc(x.key)])[1]}</span></dt><dd>${V.pct(x.count, total)}</dd></div>`).join("")}</dl>`}
          <h3>Members who stopped coming</h3><dl class="db-dl"><div><dt>Not seen for 30 days</dt><dd>${num(t.quiet)}</dd></div><div><dt>Of all the members</dt><dd>${V.pct(t.quiet, t.members)}</dd></div></dl>
          ${t.quiet ? `<a class="btn ghost small" href="#/users?show=quiet">See the list</a>` : ""}</section>
      </div>
      <section class="card"><h2>When they come</h2>${busy.length ? `<p class="small muted db-note">${esc(T("The busiest hours: {0}.", busy.map(slot).join(" · ")))}</p>` : `<p class="small muted db-note">Not enough visits yet to see the busiest hours.</p>`}
        <div class="table-wrap"><table class="db-week"><tr><td></td>${Array.from({ length:24 }, (_, h) => `<th scope="col">${h % 3 ? "" : h}</th>`).join("")}</tr>
        ${d.hours.map((r, i) => `<tr><th scope="row" translate="no">${esc(dayName(i, "short"))}</th>${r.map((v, h) => `<td style="--h:${(v / peak).toFixed(2)}" data-tip="${esc(`<b translate="no">${esc(slot([i, h]))}</b><br><span>${esc(one(v))}</span>`)}"><span class="sr-only">${num(v)}</span></td>`).join("")}</tr>`).join("")}</table></div>
        <p class="small muted">In your local time. One visit: one person within one hour.</p></section>`;
    box.querySelectorAll("[data-d]").forEach(b => b.onclick = () => { dim = b.dataset.d; mark(box, "d", b);
      const g = box.querySelector("#dbGroups"); g.innerHTML = group(); V.bindTips(g); });
    box.querySelector("#dbCsvG").onclick = () => V.csv("members-by-group", [["Grouped by", "Group", "Members", "Joined", "Active", "Learning", "Certified", "With a plan"].map(x => T(x)).concat(d.features.map(x => fname(x.id))),
      ...DIMS.flatMap(([k, n]) => d.segments[k].map(r => [T(n), groupName(k, r.key), r.count, r.new, r.active, r.learning, r.certified, r.plan, ...d.features.map(x => r.uses[x.id])]))]);
  }
  const one = v => T(v === 1 ? "{0} visit" : "{0} visits", num(v));

  return { page, dayLeft, left };
})();
