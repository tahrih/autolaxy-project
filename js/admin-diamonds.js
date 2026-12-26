/* Admin site: Rewards & Diamonds (admin.html#/diamonds?tab=overview|rewards|store|weekly|achievements|resources|members|tx|suspicious|ads|audit),
   from /api/admin/diamonds (server/diamonds.py). Admins only: the server refuses everybody else. The settings are changed in a copy
   (cfg) by the fields with data-p (their place in it) and saved one part at a time; every change is kept in the audit list. */
window.AdminDiamonds = (function(){
  const A = () => window.AXapp, V = window.AXviz, U = () => Admin.util, G = window.AXDiamonds;
  const esc = s => A().esc(s), T = (s, ...a) => A().t(s, ...a), num = n => U().num(n);
  const URL_ = "/api/admin/diamonds", get = q => A().api("GET", URL_ + "?" + q), post = b => A().api("POST", URL_, b);
  const TABS = [["overview", "Overview"], ["rewards", "Rewards & limits"], ["store", "Store"], ["weekly", "Weekly challenges"], ["achievements", "Achievements"], ["resources", "Learning resources"],
    ["members", "Members"], ["tx", "Transactions"], ["suspicious", "Suspicious activity"], ["ads", "Ads"], ["audit", "Audit list"]];
  const LANGS = [["es", "Spanish"], ["fr", "French"], ["de", "German"]];
  const FLAG = { fast:"Asked for rewards too early", cap:"Reached the limits on many days", pair:"The same members reward each other", copy:"Posted copied texts", guess:"Many failed answers" };
  const RULE = { start:"once per course, the next one after finishing it", lesson:"the lesson was open long enough", quiz:"70% or more, checked by the server", course:"with its certificate", news:"every answer right", post:"with upvotes from others", reply:"one per discussion", answer:"by the author of the question", votes:"from several members", daily:"first visit of the day" };
  const METRIC = { lessons:"Lessons completed", quizzes:"Quizzes passed", courses:"Courses completed", news:"Articles read and understood", community:"Useful posts and answers", days:"Days visited", streak:"Days in a row", earned:"Diamonds earned in all" };
  const SELLS = { sim:"Simulators", cv:"AI CV evaluation", course:"Courses", resource:"Learning resources", cert:"Gold certificate design" };
  const WHAT = { settings:"Settings changed", credit:"Diamonds given", debit:"Diamonds taken", freeze:"Wallet paused", unfreeze:"Wallet active again", reviewed:"Checked: nothing wrong" };
  const when = t => U().when ? U().when(t) : new Date(t * 1000).toLocaleString(U().loc());
  const gems = (n, sign = "") => `<span class="gm-n" translate="no">${G.gem()}<b>${sign}${num(n)}</b></span>`;
  const signed = n => `<b class="gm-ta ${n > 0 ? "plus" : "minus"}" translate="no">${n > 0 ? "+" : "−"}${num(Math.abs(n))}</b>`;
  const isoDay = t => new Date(t).toISOString().slice(0, 10);
  let cfg = null, saved = "", meta = null, tab = "overview", el = null, stop = null, openItem = "";
  const at = p => p.split(".").reduce((o, k) => o == null ? o : o[k], cfg);
  const put = (p, v) => { const ks = p.split("."), k = ks.pop(); ks.reduce((o, x) => o[x] = o[x] || {}, cfg)[k] = v; };
  // itemPrices: the own price of each Premium course and simulator ("" = the standard price); it is kept with the course or simulator
  const take = r => { meta = r; cfg = JSON.parse(JSON.stringify(r.config)); cfg.itemPrices = {}; ["course", "sim"].forEach(k => r.things[k].forEach(x => { cfg.itemPrices[k + ":" + x.id] = x.own || ""; })); saved = JSON.stringify(cfg); };
  // the name of what was unlocked ("course:<id>", "sim:<id>", or an item of the store)
  const itemName = id => { const [k, x] = id.split(":"), i = x ? (meta.things[k] || []).find(y => y.id === x) : cfg.store.find(y => y.id === id); return i ? i.title : x || id; };
  const dirty = () => !!cfg && JSON.stringify(cfg) !== saved;

  /* ---------- fields: data-p says where the value goes */
  const field = (p, label, attrs = "", hint = "") => `<label><span>${label}</span><input data-p="${p}" value="${esc(at(p) ?? "")}" ${attrs}>${hint ? `<span class="small muted">${hint}</span>` : ""}</label>`;
  const nfield = (p, label, min = 0, max = 100000, hint = "") => field(p, label, `type="number" data-n min="${min}" max="${max}" step="1" required`, hint);
  const cell = (p, label, max = 10000) => `<input class="dm-num" type="number" data-n data-p="${p}" min="0" max="${max}" step="1" value="${at(p)}" aria-label="${esc(label)}">`;
  const check = (p, label, hint = "") => `<label class="check dm-check"><input type="checkbox" data-p="${p}" ${at(p) ? "checked" : ""}> <span>${label}</span>${hint ? `<span class="small muted">${hint}</span>` : ""}</label>`;
  const select = (p, label, list) => `<label><span>${label}</span><select data-p="${p}">${list.map(([v, t]) => `<option value="${esc(v)}" ${String(at(p) ?? "") === v ? "selected" : ""}>${esc(T(t))}</option>`).join("")}</select></label>`;
  const saveBar = () => `<div class="dm-save"><button type="button" id="dmSave">Save</button><span class="small muted" id="dmState" role="status"></span></div>`;
  const texts = p => `<details class="dm-tr"><summary class="small">Translations</summary>${LANGS.map(([l, n]) => `<div class="form-grid">${field(`${p}.texts.${l}.title`, T("Name in {0}", T(n)), 'maxlength="80"')}${field(`${p}.texts.${l}.desc`, T("Description in {0}", T(n)), 'maxlength="300"')}</div>`).join("")}<p class="small muted">Empty: members who use that language see the English text.</p></details>`;

  /* ---------- a list whose items open to be edited (store, challenges, achievements, resources) */
  function items(key, line, body, blank, addLabel){
    const l = cfg[key];
    return `<div class="dm-list">${l.map((x, i) => { const p = `${key}.${i}`; return `<details class="card dm-item" data-item="${esc(x.id || "new" + i)}" ${openItem === key + i ? "open" : ""}>
        <summary><span class="dm-ic" aria-hidden="true">${esc(x.icon)}</span><span class="dm-t"><b translate="no">${esc(x.title || "…")}</b><span class="small muted">${line(x)}</span></span>
          <span class="tag ${x.on ? "free" : ""}">${x.on ? "On" : "Off"}</span></summary>
        <div class="item-top"><div>${check(`${p}.on`, "Switched on")}</div><span class="item-act"><button type="button" class="ghost small" data-mv="${key}:${i}:-1" ${i ? "" : "disabled"} aria-label="Move up">↑</button><button type="button" class="ghost small" data-mv="${key}:${i}:1" ${i < l.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button>
          <button type="button" class="ghost small del" data-rm="${key}:${i}">Delete</button></span></div>
        <div class="form-grid">${field(`${p}.title`, "Name", 'maxlength="80" required')}${field(`${p}.icon`, "Emoji", 'maxlength="16"')}</div>${field(`${p}.desc`, "Description", 'maxlength="300"')}
        ${body(x, p, i)}${texts(p)}</details>`; }).join("") || `<p class="muted">Nothing here yet.</p>`}</div>
      <p><button type="button" class="ghost" data-add="${key}">＋ ${addLabel}</button></p>` + (items.blank[key] = blank, saveBar());
  }
  items.blank = {};
  const goalBody = weekly => (x, p) => `<div class="form-grid">${select(`${p}.metric`, "What counts", meta.metrics.filter(m => !weekly || !["streak", "earned"].includes(m)).map(m => [m, METRIC[m]]))}${nfield(`${p}.target`, "How many", 1)}${nfield(`${p}.reward`, "Diamonds", 0, 10000)}
        ${select(`${p}.color`, "Colour of the badge", meta.colors.map(c => [c, (AXBadge.NAMES || {})[c] || c]))}</div>
      ${["lessons", "quizzes", "courses"].includes(x.metric) ? field(`${p}.match`, "Only courses about", 'maxlength="300"', "Words separated by commas, found in the title, category or skills of a course. Empty: every course.") : ""}
      ${weekly ? check(`${p}.badge`, "Gives a badge too") : ""}<div class="dm-md" aria-hidden="true">${AXBadge.medal(x)}</div>`;
  const goalLine = x => esc(T("{0}: {1} · {2} Diamonds", T(METRIC[x.metric]), num(x.target), num(x.reward)));

  /* ---------- the tabs */
  const VIEW = {
    async overview(box){
      const s = await get("view=stats"), kinds = Object.entries(s.kinds).sort((a, b) => Math.abs(b[1].sum) - Math.abs(a[1].sum));
      box.innerHTML = `${cfg.on ? "" : `<div class="notice bad"><b>Diamonds are switched off.</b> <span>Members earn and spend nothing. Switch them on in “Rewards & limits”.</span></div>`}
        <div class="db-tiles">${V.tile("In the wallets", num(s.balance), `<span>${esc(T("{0} members have a wallet", num(s.wallets)))}</span>`)}${V.tile("Earned in all", num(s.earned), "<span>since the start</span>")}
          ${V.tile("Spent in all", num(s.spent), "<span>in the store</span>")}${V.tile("Suspicious", num(s.suspicious), `<span>${esc(T("{0} paused", num(s.frozen)))}</span>`)}</div>
        <section class="card viz-card"><h2>Given per day, last 30 days</h2><div id="dmC1"></div></section>
        <div class="grid two"><section class="card"><h3>Where they came from and went, last 30 days</h3>${kinds.length ? `<div class="table-wrap"><table><tr><th>Reason</th><th class="num">Times</th><th class="num">Diamonds</th></tr>${kinds.map(([k, x]) => `<tr><td>${esc(T(G.KIND[k] || k))}</td><td class="num">${num(x.n)}</td><td class="num">${signed(x.sum)}</td></tr>`).join("")}</table></div>` : `<p class="muted">Nothing yet.</p>`}</section>
          <section class="card"><h3>Unlocked, last 30 days</h3>${Object.keys(s.items).length ? `<div class="table-wrap"><table><tr><th>Item</th><th class="num">Times</th></tr>${Object.entries(s.items).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<tr><td translate="no">${esc(itemName(k))}</td><td class="num">${num(n)}</td></tr>`).join("")}</table></div>` : `<p class="muted">Nobody unlocked anything yet.</p>`}</section></div>`;
      const d = x => new Date(x.day + "T12:00:00Z").toLocaleDateString(U().loc(), { day:"numeric", month:"short" });
      stop = V.keepDrawn([V.timeChart(box.querySelector("#dmC1"), s.days.map(x => ({ v:x.given, label:d(x), tip:`<b translate="no">${esc(d(x))}</b><br>${esc(T("{0} given, {1} spent, {2} members", num(x.given), num(x.spent), num(x.people)))}` })), { type:"cols", height:200, name:T("Given per day, last 30 days") })]);
    },
    rewards(box){
      box.innerHTML = `<section class="card"><h2>General</h2>${check("on", "Diamonds are switched on", "Off: nobody earns or spends; balances and unlocks stay.")}${check("board", "Show the leaderboard")}
</section>
        <section class="card"><h2>Rewards</h2><div class="table-wrap"><table class="dm-rw"><tr><th>Reward</th><th>On</th><th>Diamonds</th><th>Times per day</th><th>Times per week</th></tr>
          ${Object.keys(cfg.rewards).map(k => { const n = T(G.KIND[k]); return `<tr><td><b>${esc(n)}</b><br><span class="small muted">${RULE[k] || ""}</span></td><td><input type="checkbox" data-p="rewards.${k}.on" ${cfg.rewards[k].on ? "checked" : ""} aria-label="${esc(n)}"></td><td>${cell(`rewards.${k}.amount`, n + ": " + T("Diamonds"))}</td>
            <td>${k === "daily" ? "1" : cell(`rewards.${k}.day`, n + ": " + T("Times per day"), 1000)}</td><td>${k === "daily" ? "7" : cell(`rewards.${k}.week`, n + ": " + T("Times per week"), 5000)}</td></tr>`; }).join("")}</table></div>
          <p class="small muted">Weekly challenges and achievements have their own amounts, in their tabs.</p></section>
        <section class="card"><h2>Limits for each member</h2><div class="form-grid">${nfield("caps.day", "Most Diamonds per day")}${nfield("caps.week", "Most Diamonds per week")}</div><p class="small muted">For lessons, quizzes, articles and the community together. Daily visits, courses, challenges and achievements come on top.</p></section>
        <section class="card"><h2>Daily streak</h2><div id="dmSt">${cfg.streaks.map((s, i) => `<div class="row dm-st">${nfield(`streaks.${i}.days`, "Days in a row", 2, 3650)}${nfield(`streaks.${i}.amount`, "Diamonds", 1, 10000)}<button type="button" class="ghost small del" data-rm="streaks:${i}">Delete</button></div>`).join("")}</div>
          <p><button type="button" class="ghost" data-add="streaks">＋ Add a step</button></p></section>
        <section class="card"><h2>Protection against abuse</h2><div class="form-grid">${nfield("rules.readMin", "Shortest reading time (seconds)", 0, 600)}${nfield("rules.readMax", "Longest reading time asked (seconds)", 0, 1800, "In between, the time follows the length of the lesson.")}
          ${nfield("rules.courseLessons", "Lessons of a course really studied (%)", 0, 100, "Needed for the reward of a course with an exam.")}${nfield("rules.postChars", "Shortest post (characters)", 0, 5000)}${nfield("rules.postVotes", "Upvotes a post needs", 0, 20)}${nfield("rules.replyChars", "Shortest answer (characters)", 0, 3000)}
          ${nfield("rules.votes", "Upvotes for the upvote reward", 1, 100)}${nfield("rules.voterDays", "Age of an account whose vote counts (days)", 0, 365)}${nfield("rules.pairWeek", "Rewards per week through the same member", 1, 100)}</div></section>` + saveBar();
    },
    store(box){
      const row = (k, x) => `<tr><td><b translate="no">${esc(x.icon)} ${esc(x.title)}</b></td><td><span>${k === "course" ? "Course" : "Simulator"}</span></td><td><input class="dm-num" type="number" data-n data-p="itemPrices.${esc(k + ":" + x.id)}" min="1" max="100000" step="1" value="${cfg.itemPrices[k + ":" + x.id]}" placeholder="${cfg.prices[k]}" aria-label="${esc(x.title + ": " + T("Price in Diamonds"))}"></td>
          <td style="text-align:right"><a class="btn ghost small" href="#/${k}/${encodeURIComponent(x.id)}">Edit</a></td></tr>`;
      const rows = [...meta.things.course.map(x => row("course", x)), ...meta.things.sim.map(x => row("sim", x))].join("");
      box.innerHTML = `<section class="card"><h2>Premium courses and simulators</h2><p class="muted small">Every published Premium course and simulator is in the store by itself. Give each one its price here or in its editor; empty = the standard price. Members keep what they unlocked, also when the price changes.</p>
          <div class="form-grid">${nfield("prices.course", "Standard price of a Premium course", 1)}${nfield("prices.sim", "Standard price of a Premium simulator", 1)}${nfield("prices.cv", "Price of each CV analysis", 0, 100000, "0 = free")}</div>
          ${rows ? `<div class="table-wrap"><table class="dm-rw"><tr><th>Name</th><th>Kind</th><th>Price in Diamonds</th><th></th></tr>${rows}</table></div>` : `<p class="muted">No Premium course or simulator is published yet.</p>`}</section>
        <h2>More to unlock</h2>` + items("store", x => `<span>${SELLS[x.kind]}</span> · ${gems(x.price)}`, (x, p) => `
        <div class="form-grid">${select(`${p}.kind`, "What it unlocks", meta.kinds.map(k => [k, SELLS[k]]))}${nfield(`${p}.price`, "Price in Diamonds", 1)}${nfield(`${p}.days`, "Open for (days)", 0, 3650, "0 = for good")}</div>
        ${x.kind === "resource" ? `<p class="small muted">Opens every file of the tab “Learning resources”.</p>` : ""}`,
        () => ({ on:false, kind:"resource", price:100, days:0, icon:"🔓", title:"", desc:"", texts:{} }), "Add an item");
    },
    weekly(box){ box.innerHTML = `<p class="muted small">New every Monday (UTC). Each one pays once a week.</p>` + items("weekly", goalLine, goalBody(true), () => ({ on:false, metric:"lessons", match:"", target:3, reward:50, badge:true, icon:"🏁", color:"teal", title:"", desc:"", texts:{} }), "Add a weekly challenge"); },
    achievements(box){ box.innerHTML = `<p class="muted small">Earned once, kept for good. Members see only those that the platform has enough content for.</p>` + items("achievements", goalLine, goalBody(false), () => ({ on:false, metric:"lessons", match:"", target:5, reward:25, icon:"🏅", color:"amber", title:"", desc:"", texts:{} }), "Add an achievement"); },
    resources(box){
      box.innerHTML = `<p class="muted small">PDF files for members who unlocked the learning resources or have Premium.</p><p class="small muted">A file has an address that is hard to guess, but whoever has the address can open it.</p>`
        + items("resources", x => x.url ? "PDF" : "No file yet", (x, p, i) => `<div class="row"><input type="file" accept="application/pdf" data-pdf="${i}" hidden><button type="button" class="ghost small" data-pick="${i}">${x.url ? "Replace the PDF" : "Upload the PDF"}</button>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">Open the file ↗</a>` : ""}<span class="small" role="status"></span></div>`,
          () => ({ on:true, icon:"📄", title:"", desc:"", texts:{}, url:"" }), "Add a resource");
    },
    async members(box){
      const ws = (await get("view=wallets")).wallets; let q = "";
      box.innerHTML = `<section class="card"><div class="row pl-tools"><input type="search" id="dmQ" placeholder="Search a name or an e-mail" aria-label="Search the members"><button type="button" class="ghost small" id="dmCsv">Download (CSV)</button></div><div id="dmL"></div></section>`;
      const list = () => ws.filter(w => [w.name, w.username, w.email].join(" ").toLowerCase().includes(q));
      const draw = () => { box.querySelector("#dmL").innerHTML = table(list().slice(0, 200)) + (list().length > 200 ? `<p class="small muted">Only the first 200 are shown. Use the search.</p>` : ""); bindMembers(box); };
      box.querySelector("#dmQ").oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
      box.querySelector("#dmCsv").onclick = () => V.csv("diamonds", [["Name", "Username", "E-mail", "Balance", "Earned", "Spent", "This week"].map(x => T(x)), ...list().map(w => [w.name, w.username, w.email, w.b, w.te, w.ts, w.week])]);
      draw();
    },
    async suspicious(box){
      const ws = (await get("view=suspicious")).wallets;
      box.innerHTML = `<p class="muted small">Signs of the last 14 days, not a proof. Look at the transactions, then pause the wallet or mark it as checked. A paused wallet earns and spends nothing; what is unlocked stays.</p><section class="card">${ws.length ? table(ws, true) : `<p class="muted">Nothing suspicious at the moment.</p>`}</section>`;
      bindMembers(box);
    },
    async tx(box){
      const today = isoDay(Date.now());
      box.innerHTML = `<section class="card"><form class="row dm-f" id="dmF"><label>First day<input type="date" name="from" value="${isoDay(Date.now() - 6 * 864e5)}" max="${today}" required></label><label>Last day<input type="date" name="to" value="${today}" max="${today}" required></label>
          <label>Reason<select name="kind"><option value="">All</option>${Object.entries(G.KIND).map(([k, n]) => `<option value="${k}">${esc(T(n))}</option>`).join("")}</select></label><label>E-mail address<input name="email" type="search" autocomplete="off"></label><button>Show</button></form><div id="dmL" aria-live="polite"></div></section>`;
      const f = box.querySelector("#dmF"), out = box.querySelector("#dmL");
      const load = async () => { try {
        const r = await get("view=tx&" + new URLSearchParams(new FormData(f)));
        out.innerHTML = `<p class="small"><span>${esc(T("{0} transactions: {1} given, {2} taken or spent", num(r.n), num(r.given), num(r.taken)))}</span>${r.n > r.rows.length ? ` · <span>${esc(T("the newest {0} are shown", num(r.rows.length)))}</span>` : ""} <button type="button" class="linklike small" id="dmCsv">Download (CSV)</button></p>${r.rows.length ? txTable(r.rows, true) : `<p class="muted">No transaction in these days.</p>`}`;
        out.querySelector("#dmCsv").onclick = () => V.csv("diamond-transactions", [["ID", "Date", "Member", "Reason", "About", "Diamonds", "Balance after"].map(x => T(x)), ...r.rows.map(x => [x.id, new Date(x.t * 1000).toISOString(), x.who, T(G.KIND[x.k] || x.k), x.x, x.n, x.b])]);
        bindMembers(out);
      } catch(e){ out.innerHTML = `<p class="bad-text">${esc(T(e.message))}</p>`; } };
      f.onsubmit = e => { e.preventDefault(); load(); }; await load();
    },
    ads(box){
      const r = cfg.ads.rewarded;
      box.innerHTML = `<div class="notice small"><b>Two separate things.</b> <span>Ordinary AdSense ads never give Diamonds and never mention them: Google closes accounts that pay people to look at or click ads. Only Google’s own rewarded format may give a reward.</span></div>
        <section class="card"><h2>Ordinary ads (AdSense)</h2>${check("ads.standard.on", "Show ads on the news pages")}<div class="form-grid">${field("ads.standard.client", "Publisher ID", 'placeholder="ca-pub-1234567890123456" maxlength="40"')}
          ${field("ads.standard.list", "Ad unit below the news list", 'inputmode="numeric" maxlength="20" placeholder="1234567890"')}${field("ads.standard.article", "Ad unit below an article", 'inputmode="numeric" maxlength="20" placeholder="1234567890"')}</div>
          <p class="small muted">Only the news pages show them. An article with questions that pay Diamonds shows no ad, so that the two never meet. The publisher ID also fills /ads.txt by itself.</p><p class="small muted">Leave “Auto ads” off in your AdSense account: they would put ads on other pages too, also next to Diamonds.</p></section>
        <section class="card"><h2>Rewarded ads (optional)</h2>${select("ads.rewarded.provider", "Google product", [["none", "Off"], ["adsense", "AdSense: rewarded ad unit (beta)"], ["gam", "Google Ad Manager: rewarded ads for web"]])}
          ${r.provider === "none" ? "" : `<div class="form-grid">${field("ads.rewarded.unit", r.provider === "gam" ? "Ad unit path" : "Rewarded ad unit (slot)", `maxlength="200" placeholder="${r.provider === "gam" ? "/1234567/rewarded" : "1234567890"}"`)}${nfield("ads.rewarded.amount", "Diamonds per ad", 1, 1000)}${nfield("ads.rewarded.day", "Times per day", 1, 20)}${nfield("ads.rewarded.week", "Times per week", 1, 100)}</div>
          ${check("ads.rewarded.test", "Test ads (AdSense)", "For checking the set-up: Google counts nothing.")}`}
          <ul class="small muted"><li>Google must have approved your account for this product first.</li><li>Members choose it themselves, are told the reward before, and can close the ad. Nothing on the platform needs it.</li><li>Visitors from Europe need a consent message that Google accepts: set it up under “Privacy & messaging” in your Google account.</li>
            <li>The end of an ad is reported by the browser, so keep the amount and the limits low.</li></ul></section>` + saveBar();
    },
    async audit(box){
      const log = (await get("view=audit")).log;
      box.innerHTML = `<p class="muted small">Everything the admins changed here. It cannot be edited.</p><section class="card">${log.length ? `<div class="table-wrap"><table><tr><th>When</th><th>Admin</th><th>What</th><th>Member</th><th>Details</th></tr>${log.map(x => `<tr><td class="small">${esc(when(x.t))}</td><td class="small" translate="no">${esc(x.by)}</td><td>${WHAT[x.what] || esc(x.what)}</td><td class="small" translate="no">${esc(x.who)}</td><td class="small dm-aud" translate="no">${esc(x.text)}</td></tr>`).join("")}</table></div>` : `<p class="muted">Nothing yet.</p>`}</section>`;
    }
  };

  /* ---------- members */
  const flags = f => Object.keys(f || {}).map(k => `<span class="tag warn">${FLAG[k] || k}</span>`).join(" ");
  const table = (ws, why) => ws.length ? `<div class="table-wrap"><table class="db-table"><tr><th>Member</th><th class="num">Balance</th><th class="num">Earned</th><th class="num">Spent</th><th class="num">This week</th>${why ? "<th>Signs</th>" : ""}<th></th></tr>${ws.map(w => `<tr><td><b translate="no">${esc(w.name || "—")}</b>${w.username ? ` <span class="small muted" translate="no">@${esc(w.username)}</span>` : ""}<div class="small muted" translate="no">${esc(w.email)}</div>${w.fz ? `<span class="tag bad">Paused</span>` : ""}${w.staff ? ` <span class="tag">Admin</span>` : ""}${!why && Object.keys(w.fl).length ? ` <span class="tag warn">Suspicious</span>` : ""}</td>
        <td class="num">${gems(w.b)}</td><td class="num">${num(w.te)}</td><td class="num">${num(w.ts)}</td><td class="num">${num(w.week)}</td>${why ? `<td>${flags(w.fl)}</td>` : ""}<td style="text-align:right"><button type="button" class="ghost small" data-who="${esc(w.email)}">Open</button></td></tr>`).join("")}</table></div>` : `<p class="muted">Nobody matches the search.</p>`;
  const txTable = (rows, who) => `<div class="table-wrap"><table><tr><th>When</th>${who ? "<th>Member</th>" : ""}<th>Reason</th><th>About</th><th class="num">Diamonds</th><th class="num">Balance after</th></tr>${rows.map(x => `<tr title="${esc(x.id)}"><td class="small">${esc(when(x.t))}</td>${who ? `<td class="small">${x.who ? `<button type="button" class="linklike small" data-who="${esc(x.who)}" translate="no">${esc(x.who)}</button>` : "deleted account"}</td>` : ""}<td>${esc(T(G.KIND[x.k] || x.k))}</td><td class="small" translate="no">${esc(x.x)}</td><td class="num">${signed(x.n)}</td><td class="num">${num(x.b)}</td></tr>`).join("")}</table></div>`;
  const bindMembers = box => box.querySelectorAll("[data-who]").forEach(b => { b.onclick = () => wallet(b.dataset.who); });

  /* One wallet: balance, history, give or take, pause. */
  async function wallet(email){
    let w; try { w = await get("view=member&email=" + encodeURIComponent(email)); } catch(e){ toast(T(e.message)); return; }
    const d = document.createElement("dialog"); d.className = "cm-dialog dm-dialog"; d.setAttribute("aria-labelledby", "dmdH"); document.body.appendChild(d);
    let changed = false; d.addEventListener("close", () => { d.remove(); if (changed && el && el.isConnected && !dirty()) show(); });
    const act = async (b, msg) => { try { w = await post(b); changed = true; draw(); toast(T(msg)); counts(); } catch(e){ d.querySelector("[role=alert]").textContent = T(e.message); } };
    const draw = () => {
      const un = Object.entries(w.unlocks);
      d.innerHTML = `<div class="item-top"><h2 id="dmdH" translate="no">${esc(w.name || w.email)}</h2><button type="button" class="ghost small" data-x>Close</button></div>
        <p class="small muted"><span translate="no">${w.username ? "@" + esc(w.username) + " · " : ""}${esc(w.email)}</span></p>
        <div class="dm-sum"><div>${gems(w.b)}<span class="small muted">Balance</span></div><div><b>${num(w.te)}</b><span class="small muted">Earned</span></div><div><b>${num(w.ts)}</b><span class="small muted">Spent</span></div><div><b>${num(w.streak.n)}</b><span class="small muted">Days in a row</span></div></div>
        <p class="small">${w.ok ? `<span class="ok-text">✓ <span>The balance matches the ledger.</span></span>` : `<b class="bad-text">${esc(T("The ledger says {0}: please look into it.", num(w.ledger)))}</b>`}</p>
        ${Object.keys(w.flags).length ? `<p>${flags(w.flags)} <button type="button" class="ghost small" data-ok>Mark as checked</button></p>` : ""}
        ${w.fz ? `<div class="notice bad small"><b>Paused</b> <span translate="no">${esc(when(w.fz.t))} · ${esc(w.fz.why)}</span></div>` : ""}
        <form class="card dm-adj"><h3>Give or take Diamonds</h3><div class="form-grid"><label>Diamonds<input name="n" type="number" step="1" required placeholder="50"><span class="small muted">With a minus: they are taken.</span></label><label>Reason<input name="why" required minlength="3" maxlength="140"><span class="small muted">The member sees it.</span></label></div><button>Save</button></form>
        <p class="small bad-text" role="alert"></p>
        ${un.length ? `<h3>Unlocked</h3><ul class="small">${un.map(([k, u]) => `<li><span translate="no">${esc(itemName(k))}</span> · ${esc(U().day(u.t))}${u.until ? ` · ${esc(T("until {0}", U().day(u.until)))}` : ""}</li>`).join("")}</ul>` : ""}
        <h3>Latest transactions</h3>${w.tx.length ? txTable(w.tx) : `<p class="muted small">Nothing yet.</p>`}
        <p>${w.fz ? `<button type="button" class="ghost" data-fz="0">Let the wallet work again</button>` : `<button type="button" class="ghost danger-text" data-fz="1">Pause this wallet…</button>`}</p>`;
      d.querySelector("[data-x]").onclick = () => d.close();
      const ok = d.querySelector("[data-ok]"); if (ok) ok.onclick = () => act({ reviewed:email }, "Marked as checked");
      d.querySelector("[data-fz]").onclick = e => { const on = e.target.dataset.fz === "1", why = on ? prompt(T("Why? Only admins see the reason.")) : ""; if (why !== null) act({ freeze:{ email, on, reason:why } }, on ? "The wallet is paused" : "The wallet works again"); };
      d.querySelector("form").onsubmit = e => { e.preventDefault(); const f = e.target.elements, n = Math.trunc(+f.n.value); if (confirm(T(n < 0 ? "Take {0} Diamonds from {1}?" : "Give {0} Diamonds to {1}?", num(Math.abs(n)), email))) act({ adjust:{ email, amount:n, reason:f.why.value.trim() } }, "Saved"); };
    };
    draw(); d.showModal();
  }

  /* ---------- the page */
  const SAVES = { rewards:["general", "rewards", "streaks"], store:["prices", "itemPrices", "store"], weekly:["weekly"], achievements:["achievements"], resources:["resources"], ads:["ads"] };
  const value = s => s === "general" ? { on:cfg.on, board:cfg.board, caps:cfg.caps, rules:cfg.rules } : cfg[s];
  const state = () => { const s = document.getElementById("dmState"); if (s) s.textContent = T(dirty() ? "Unsaved changes" : "Saved"); };
  async function save(e){
    const b = e.currentTarget, bad = [...el.querySelectorAll("[data-p]")].find(x => !x.checkValidity());
    if (bad){ const x = bad.closest("details.dm-item"); if (x) x.open = true; bad.reportValidity(); return; }
    b.disabled = true;
    const old = JSON.parse(saved);
    try {
      let r = null;
      for (const s of SAVES[tab]){ const v = value(s), was = s === "general" ? { on:old.on, board:old.board, caps:old.caps, rules:old.rules } : old[s]; if (JSON.stringify(v) !== JSON.stringify(was)) r = await post({ save:s, value:s === "itemPrices" ? Object.fromEntries(Object.entries(v).filter(([k, n]) => n !== was[k])) : v }); }
      if (r) take(r); toast(T("Saved")); show();
    } catch(err){ toast(T(err.message)); b.disabled = false; }
  }
  function bind(){
    el.querySelectorAll("[data-p]").forEach(i => { const f = () => { put(i.dataset.p, i.type === "checkbox" ? i.checked : i.hasAttribute("data-n") ? (i.value === "" ? "" : +i.value) : i.value); state(); };
      i.oninput = f; if (/\.(metric|kind|provider)$/.test(i.dataset.p)) i.onchange = () => { f(); again(); }; });
    el.querySelectorAll("details.dm-item").forEach((x, i) => { x.addEventListener("toggle", () => { if (x.open) openItem = tab + i; else if (openItem === tab + i) openItem = ""; }); });
    el.querySelectorAll("[data-mv]").forEach(b => { b.onclick = () => { const [k, i, d] = b.dataset.mv.split(":"), l = cfg[k], [x] = l.splice(+i, 1); l.splice(+i + +d, 0, x); openItem = k + (+i + +d); again(); }; });
    el.querySelectorAll("[data-rm]").forEach(b => { b.onclick = () => { const [k, i] = b.dataset.rm.split(":"); if (k !== "streaks" && !confirm(T("Delete “{0}”? It is gone once you save.", cfg[k][i].title || "…"))) return; cfg[k].splice(+i, 1); openItem = ""; again(); }; });
    el.querySelectorAll("[data-add]").forEach(b => { b.onclick = () => { const k = b.dataset.add; cfg[k].push(k === "streaks" ? { days:(cfg.streaks.length ? cfg.streaks[cfg.streaks.length - 1].days : 0) + 7, amount:10 } : { id:"", ...items.blank[k]() }); if (k !== "streaks") openItem = k + (cfg[k].length - 1); again(); const f = el.querySelector(`details[open] [data-p$=".title"]`); if (f) f.focus(); }; });
    el.querySelectorAll("[data-pick]").forEach(b => { b.onclick = () => el.querySelector(`[data-pdf="${b.dataset.pick}"]`).click(); });
    el.querySelectorAll("[data-pdf]").forEach(i => { i.onchange = async () => { const f = i.files[0], m = i.parentNode.querySelector("[role=status]"); if (!f) return; m.textContent = T("Uploading…"); try { put(`resources.${i.dataset.pdf}.url`, await A().upload(f)); again(); } catch(e){ m.textContent = T(e.message); m.className = "small bad-text"; } }; });
    const s = el.querySelector("#dmSave"); if (s) s.onclick = save; state();
  }
  const again = () => { VIEW[tab](el); bind(); };
  const counts = () => get("counts=1").then(r => dispatchEvent(new CustomEvent("ax-gem-counts", { detail:r.suspicious }))).catch(() => {});
  async function show(){
    if (stop){ stop(); stop = null; }
    const box = el; try { await VIEW[tab](box); if (box.isConnected) bind(); } catch(e){ if (box.isConnected) box.innerHTML = `<div class="notice bad">${esc(T(e.message))}</div>`; }
  }
  async function page(){
    const q = new URLSearchParams(location.hash.split("?")[1] || "").get("tab"); tab = TABS.some(t => t[0] === q) ? q : "overview"; openItem = "";
    A().setTitle("Rewards & Diamonds");
    A().render(A().head("Rewards & Diamonds", "What members earn, what they unlock with it, and how it is used.") + `<div id="adm"><nav class="admin-tabs dm-tabs" aria-label="Rewards & Diamonds">${TABS.map(([k, n]) => `<a href="#/diamonds${k === "overview" ? "" : "?tab=" + k}" class="${k === tab ? "on" : ""}" ${k === tab ? 'aria-current="page"' : ""}>${n}</a>`).join("")}</nav><div id="dmBox"><p class="muted">Loading…</p></div></div>`);
    el = document.getElementById("dmBox"); const box = el;
    A().setCleanup(() => { if (stop) stop(); stop = null; cfg = null; });
    A().setGuard(() => !dirty() || confirm(T("Leave without saving your changes?")));
    try { take(await get("view=config")); } catch(e){ box.innerHTML = `<div class="notice bad">${esc(T(e.message))}</div>`; return; }
    if (box.isConnected) show();
  }
  // another language: the texts are drawn again from the working copy, so nothing typed is lost
  addEventListener("ax-lang", () => { if (cfg && el && el.isConnected) SAVES[tab] ? again() : show(); });
  return { page };
})();
