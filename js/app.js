/* AUTOLAXY single-page app: hash router + page renderers. */
(function(){
  const app = document.getElementById("app");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const st = () => Store.get();
  const course = id => AX.courses.find(c => c.id === id);
  const fmtDate = d => new Date(d + "T00:00:00").toLocaleDateString(I18N.locale(), { day:"numeric", month:"short", year:"numeric" });
  const today = () => new Date().toISOString().slice(0,10);
  let cleanup = null;

  window.toast = msg => {
    const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600);
  };

  /* ---------- router ---------- */
  const routes = [
    [/^\/?$/, home], [/^\/academy$/, academy], [/^\/course\/([\w-]+)$/, coursePage],
    [/^\/lesson\/([\w-]+)\/(\d+)\/(\d+)$/, lessonPage], [/^\/quiz\/([\w-]+)\/(\d+)(?:\/(\d+))?$/, quizPage],
    [/^\/exam\/([\w-]+)$/, examPage], [/^\/certificate\/([\w-]+)$/, certificatePage],
    [/^\/news$/, newsPage], [/^\/article\/([\w-]+)$/, id => location.replace("/news/" + id)],   // articles have their own pages (server/news.py)
    [/^\/simulators$/, simulatorsPage], [/^\/sim\/([\w-]+)$/, simPage],
    [/^\/community$/, communityPage], [/^\/community\/new$/, composePage], [/^\/space\/([\w-]+)$/, spacePage],
    [/^\/thread\/([\w-]+)$/, threadPage], [/^\/member\/(\w+)$/, memberPage],
    [/^\/ai$/, aiPage], [/^\/jobs$/, jobsPage], [/^\/diamonds$/, () => AXGems.page(gemPage())], [/^\/challenges$/, challengesPage], [/^\/challenge\/([\w-]+)$/, challengePage], [/^\/badge\/([\w-]+)$/, badgePage],
    [/^\/auth$/, authLinkPage], [/^\/confirm$/, confirmPage], [/^\/get-started$/, profilePage], [/^\/forgot$/, forgotPage], [/^\/reset$/, resetPage],
    [/^\/pricing$/, pricingPage], [/^\/profile$/, profilePage], [/^\/dashboard$/, dashboardPage], [/^\/settings$/, settingsPage], [/^\/help$/, helpPage],
    [/^\/search$/, searchPage], [/^\/verify(?:\/([\w-]+))?$/, verifyPage],
    [/^\/admin(\/.*)?$/, () => { location.replace("/admin.html"); }]
  ];

  /* ---------- server API ---------- */
  // the Pricing page and every link to it are hidden while nothing is sold (SELLING in server/plans.py)
  const selling = () => !!serverCfg.offers;
  let serverCfg = { google:false, github:false, email:false, offline:false };
  let oauthBack = null;   // the return from Google/GitHub through Supabase (?code= or ?error=), finished by authLinkPage
  async function api(method, url, body){
    const r = await fetch(url, { method, credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", ...(body ? { "Content-Type":"application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok){ const e = new Error(j.error || ("Server error " + r.status)); e.status = r.status; e.data = j; throw e; }
    return j;
  }
  async function refreshAccount(){
    try {
      const [me, cfg] = await Promise.all([api("GET", "/api/me"), api("GET", "/api/config")]);
      serverCfg = cfg; await useMe(me);
      if (cfg.supabase && (oauthBack = AXSupa.takeReturn())) history.replaceState(null, "", location.pathname + "#/auth");
    } catch(e){
      // Opened without the AUTOLAXY server (e.g. a plain static server): sign-in is unavailable.
      serverCfg = { google:false, github:false, email:false, offline:true }; Store.useAccount(null);
    }
    await Promise.all([loadCourses(), loadNews(), loadSims()]);
  }

  /* Switch to the signed-in account (null: guest), with its progress saved on the server and the language saved with it:
     the language a member chose follows them to any browser and comes back when they log in again. */
  let lastMe = null;   // the last /api/me answer: its user carries what the Get started form sent (first, last, username)
  async function useMe(me){
    lastMe = me;
    await Store.useAccount(me);
    const l = me && me.profile && me.profile.lang;
    if (l && !urlLang && l !== I18N.lang) I18N.set(l, true);   // quiet: the caller loads the courses and draws the page
  }

  /* News articles (written in the admin site, sent by automation tools or imported from feeds): the published
     ones, newest first, without their text. Each article has its own page, /news/<id> (server/news.py). */
  async function loadNews(){
    try { const r = await api("GET", "/api/news"); AX.news = r.articles || []; AX.newsHome = r.homeCount || 3; } catch(e){ AX.news = []; }
  }
  /* Simulators, in the order the admin chose (server/sims.py): HTML files, one per language, uploaded in the admin site
     and shown in a sandboxed frame inside the page (simPage). Admins also get the hidden ones. */
  async function loadSims(){
    try { AX.sims = (await api("GET", "/api/sims")).sims || []; } catch(e){ AX.sims = []; }
  }
  const liveSims = () => (AX.sims || []).filter(s => s.published);
  /* A simulator's texts in the visitor's language, else in English (written by the admin: not translated again).
     key: title, desc, intro. html = escaped for a page. */
  const simText = (s, key, html = true) => {
    const t = ((s.texts || {})[I18N.lang] || {})[key] || s[key] || "";
    return !html ? t : t ? `<span translate="no">${esc(t)}</span>` : "";
  };
  /* English articles are for every visitor; an article in another language only for visitors using it. */
  const newsFor = () => (AX.news || []).filter(n => n.lang === "en" || n.lang === I18N.lang || !n.lang);

  /* Courses created in the admin area: published ones for everyone, drafts too for admins.
     A course has one version per language the admin wrote (versions.en, versions.es, …); nothing is machine-translated.
     Every course is listed: in the visitor's language when it has that version, otherwise in English (a course without
     English: the version the learner used, else its first one). The progress is shared by the versions (Store.pkey). */
  async function loadCourses(){
    let list = [], home = null, count = 6;
    const challenges = loadChallenges();   // together: both are for members, so both are read again after a log-in or sign-out
    try {
      const r = await api("GET", Store.canEdit("courses") ? "/api/admin/courses" : "/api/courses");   // admins and course editors: drafts too
      list = r.courses; home = Array.isArray(r.home) ? r.home : null; count = r.homeCount || 6; AX.popular = r.popular || [];
    } catch(e){ /* offline: no courses */ }
    AX.allCourses = list;
    AX.homeCourses = home;    // the courses the admin picked for the home page, in order; null = never picked
    AX.homeCount = count;     // how many courses the home page shows (1 to 8, chosen by the admin)
    await challenges;
    localizeCourses();
    list.forEach(c => { if (!AX.categories.includes(c.category)) AX.categories.push(c.category); });
  }
  const versionsOf = c => c.versions || { en:{ title:c.title, desc:c.desc, chapters:c.chapters } };
  function localizeCourses(){
    AX.courses = (AX.allCourses || []).map(c => {
      const vs = versionsOf(c), p = Store.prog(c.id) || {};
      const lang = vs[I18N.lang] ? I18N.lang : vs.en ? "en" : vs[p.lang] ? p.lang : Object.keys(vs)[0];
      const v = vs[lang], { versions, ...shared } = c;
      return { ...shared, title:v.title, bio:v.bio || "", desc:v.desc || "", chapters:v.chapters, exam:v.exam || [], lang, langs:Object.keys(vs) };
    });
  }
  /* The course in another language than the learner's: "not available" page. */
  function otherLanguageCourse(id){
    const raw = (AX.allCourses || []).find(c => c.id === id); if (!raw || course(id)) return false;
    const vs = versionsOf(raw), langs = Object.keys(vs), v = vs[langs[0]];
    setTitle(v.title);
    render(head(`${esc(raw.icon)} <span translate="no">${esc(v.title)}</span>`, "", `<a href="#/academy">Academy</a>`) + `
      <div class="card" style="max-width:40rem"><h3>This course is not available in your language</h3>
        <p>It exists in: <b translate="no">${langs.map(l => esc(I18N.name(l))).join(", ")}</b>.</p>
        <div class="row">${langs.map(l => `<button type="button" class="ghost" data-lang="${l}"><span>Switch to</span> <span translate="no">${esc(I18N.name(l))}</span></button>`).join("")}
          <a class="btn ghost" href="#/academy">Back to the Academy</a></div></div>`);
    app.querySelectorAll("[data-lang]").forEach(b => b.onclick = () => I18N.set(b.dataset.lang));
    return true;
  }
  /* Language changed: courses, dates and every page are re-rendered in the new language. */
  window.addEventListener("ax-lang", () => {
    localizeCourses(); localizeChallenges(); route();
    if (st().user) api("POST", "/api/profile", { lang:I18N.lang }).catch(() => {});
  });
  // ?lang=xx in the address (the admin's Preview uses it) switches the language
  const urlLang = new URLSearchParams(location.hash.split("?")[1] || "").get("lang");
  if (urlLang) I18N.set(urlLang, true);

  /* Usage statistics for the admin dashboard (js/visit.js): a random visitor ID, no IP stored. */
  function track(e, p){ if (!serverCfg.offline) AXVisit.track(e, p); }

  /* Older plain-text lessons use a small markdown subset (see js/richtext.js). */
  const md = s => AXRich.fromMarkdown(s);

  /* Pages that wait for the server check this number: if the visitor moved on meanwhile, they draw nothing. */
  let seq = 0;
  const still = n => n === seq;
  // progress synced from another device: refresh the points in the top bar
  window.addEventListener("ax-state", () => updateChip());

  function route(){
    if (cleanup){ try { cleanup(); } catch(e){} cleanup = null; }
    pagesSeen++; seq++;
    const path = (location.hash.replace(/^#/, "") || "/").split("?")[0];
    track("page_view", { path, ...(serverCfg.offline ? {} : AXVisit.entry()) });   // the first page of a visit also says where it came from
    const hit = routes.find(([re]) => re.test(path));
    const args = hit ? path.match(hit[0]).slice(1) : [];
    app.classList.toggle("wide", /^\/(course|lesson|quiz|exam)\//.test(path));   // course content uses more of the screen
    if (hit && !isMember() && !GUEST_PAGES.test(path)) membersOnly();
    else {
      if (!AUTH_PAGES.test(path)) sessionStorage.removeItem(NEXT);   // went elsewhere: no page waits for the log-in
      (hit ? hit[1] : notFound)(...args);
    }
    document.querySelectorAll(".mainnav a").forEach(a => {
      const seg = a.getAttribute("href").slice(2);
      a.classList.toggle("active", path.startsWith("/" + seg) || (seg === "academy" && /^\/(course|lesson|quiz|exam|certificate)/.test(path))
        || (seg === "simulators" && path.startsWith("/sim/")) || (seg === "news" && path.startsWith("/article")) || (seg === "community" && /^\/(thread|space|member)\//.test(path))
        || (seg === "challenges" && /^\/(challenge|badge)/.test(path)));
    });
    document.getElementById("mainNav").classList.remove("open");
    document.getElementById("menuBtn").setAttribute("aria-expanded", "false");
    updateChip();
    setTimeout(I18N.reserve, 350);   // simulators draw some parts after the page opens
    window.scrollTo(0, 0);
    app.focus({ preventScroll:true });
  }
  window.addEventListener("hashchange", route);
  /* Visitors who are not members (signed out, or the account not created yet) see the home page, the news, the pricing,
     the certificate check and the pages to log in; the server refuses them the rest too (server.py registered()).
     Any other page shows the log-in box, and the page they wanted opens once they are members (NEXT, takeNext). */
  const GUEST_PAGES = /^\/(?:|news|jobs|pricing|verify(?:\/[\w-]+)?|article\/[\w-]+|auth|confirm|get-started|forgot|reset|profile|dashboard|settings|help|admin(?:\/.*)?)$/;
  const AUTH_PAGES = /^\/(?:profile|get-started|forgot|reset|auth|confirm)$/;
  const NEXT = "ax_next";
  const isMember = () => { const u = st().user; return !!(u && (u.role || Store.isAdmin())); };
  function membersOnly(){
    sessionStorage.setItem(NEXT, location.hash);
    if (st().user) return profilePage();   // signed in, account not created yet: that step first
    setTitle("Log in"); signInPage(true);
  }
  function takeNext(){
    const n = sessionStorage.getItem(NEXT) || ""; sessionStorage.removeItem(NEXT);
    return /^#\/[\w\-/?=&%.]*$/.test(n) ? n : "";
  }
  /* The AUTOLAXY logo (top bar and footer) on the home page: the address does not change, so it reloads the home page
     itself: back to the top at once, then the account, courses, news and simulators fetched again and the page drawn anew. */
  let homeReload = null;
  document.addEventListener("click", e => {
    const a = e.target.closest && e.target.closest("a.brand");
    if (!a || curPath() !== "/" || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    window.scrollTo({ top:0, behavior:"smooth" });
    if (!homeReload) homeReload = refreshAccount().then(() => { if (curPath() === "/") route(); }).finally(() => { homeReload = null; });
  });
  /* Top menu: one line when every label fits, otherwise behind the ☰ button. Checked on resize and whenever
     the labels change (language switch, profile chip), so long translations never wrap the bar onto two lines. */
  const topbar = document.querySelector(".topbar");
  function fitNav(){
    const nav = document.getElementById("mainNav"), inner = topbar.querySelector(".topbar-inner");
    const wasOpen = nav.classList.contains("open");
    topbar.classList.remove("compact");
    if (nav.scrollWidth > nav.clientWidth + 1 || inner.scrollWidth > inner.clientWidth + 1) topbar.classList.add("compact");
    else if (wasOpen){ nav.classList.remove("open"); document.getElementById("menuBtn").setAttribute("aria-expanded", "false"); }
  }
  let fitQueued = false;
  const queueFit = () => { if (fitQueued) return; fitQueued = true; requestAnimationFrame(() => { fitQueued = false; fitNav(); }); };
  window.addEventListener("resize", queueFit);
  window.addEventListener("ax-lang", queueFit);
  new MutationObserver(queueFit).observe(topbar, { subtree:true, childList:true, characterData:true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueFit);
  document.getElementById("menuBtn").onclick = e => {
    const nav = document.getElementById("mainNav"), open = !nav.classList.contains("open");
    nav.classList.toggle("open", open); e.target.setAttribute("aria-expanded", String(open));
  };

  /* The account button of the top bar and its menu (Profile, Dashboard, Settings, Help, Sign out: js/usermenu.js). */
  function updateChip(){
    const u = st().user;
    AXUserMenu.set(u ? { name:u.name, email:u.email, picture:u.picture, points:st().points, full:Store.hasFullAccess(), admin:Store.isAdmin(), staff:Store.isStaff(), member:isMember(),
      paid: paidPlan() } : null);
    if (window.AXNotify) AXNotify.refresh();   // the bell: shown and filled for members (js/notify.js)
    confirmBar();
  }
  async function signOut(){
    try { await api("POST", "/auth/logout"); } catch(e){}
    chatHistory = []; Store.useAccount(null); await loadCourses(); updateChip();
    if (location.hash === "#/" || location.hash === "") route(); else location.hash = "#/";
    toast("You are signed out.");
  }
  AXUserMenu.onSignOut(signOut);
  function setTitle(t){ document.title = t ? `${I18N.t(t)} — AUTOLAXY` : `AUTOLAXY — ${I18N.t("Your Automotive Universe")}`; }
  /* Back arrow at the top left of every page except home: returns to the previous page of the platform,
     or, when the page was opened directly (link, bookmark), to its parent page. */
  let pagesSeen = 0;
  const curPath = () => (location.hash.replace(/^#/, "") || "/").split("?")[0];
  function parentOf(path){
    let m;
    if ((m = path.match(/^\/(?:lesson|quiz|exam|certificate)\/([\w-]+)/))) return "#/course/" + m[1];
    if (/^\/course\//.test(path)) return "#/academy";
    if (/^\/article\//.test(path)) return "#/news";
    if (/^\/sim\//.test(path)) return "#/simulators";
    if (/^\/(thread|space|member|community)\//.test(path)) return "#/community";
    if (/^\/(challenge|badge)\//.test(path)) return "#/challenges";
    if (/^\/verify\//.test(path)) return "#/verify";
    return "#/";
  }
  function goBack(){
    if (pagesSeen > 1 && history.length > 1) history.back();
    else location.hash = parentOf(curPath());
  }
  const backBtn = () => curPath() === "/" ? "" :
    `<button type="button" class="back-btn no-print" id="backBtn" title="Back to the previous page" aria-label="Back to the previous page">←</button>`;
  function render(html){
    app.innerHTML = backBtn() + html;
    const b = document.getElementById("backBtn"); if (b) b.onclick = goBack;
  }
  function head(title, sub, crumbs){
    return `<div class="page-head">${crumbs ? `<div class="crumbs">${crumbs}</div>` : ""}<h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>`;
  }
  function needUser(what){
    return `<div class="notice"><a href="#/profile">Log in or create a free account</a> to ${what}.</div>`;
  }
  function notFound(){ setTitle("Not found"); render(head("Page not found", `<a href="#/">Back to the home page</a>`)); }

  /* ---------- Diamonds (js/diamonds.js, js/diamonds-page.js; the server decides every reward: server/diamonds.py) ---------- */
  // what the page #/diamonds needs from here; reload: after an unlock, the courses come with their text and the account knows it
  // a Premium course or simulator the member has not unlocked: what it costs in Diamonds (set in its editor, server/diamonds.py price)
  const accessTag = (x, premium, mine) => `<span class="tag ${premium ? "premium" : "free"}">${premium ? "Premium" : "Free"}</span>${premium && !mine && x.gems ? `<span class="tag gm-tag" translate="no" title="${esc(I18N.t("Price in Diamonds"))}">${AXDiamonds.gem()}${x.gems.toLocaleString(I18N.locale())}</span>` : ""}`;
  const gemPage = () => { const my = seq; return { render, head, setTitle, track, still:() => still(my), reload:() => loadCourses() }; };
  AXGems.init(() => loadCourses());
  // the rewards in an answer of the server (a post, a vote, a certificate): the balance and the notes
  const gems = r => { if (r && r.got){ AXDiamonds.balance(r.balance); AXDiamonds.show(r.got); } };
  /* A lesson or quiz is opened: the time it takes counts from now, and a line says what it earns (nothing when it was done before). */
  function gemHint(what, text){
    const el = document.getElementById("gemHint"), c = course(what.course);
    if (!st().user || !c || c.published === false) return;
    AXDiamonds.open(what).then(o => {
      if (!o || o.done || !el || !el.isConnected) return;
      el.hidden = false;
      el.innerHTML = AXDiamonds.gem() + `<span translate="no">${esc(I18N.t(o.full ? "You reached your limit of Diamonds for now. Completed another day, this still earns its Diamonds." : text).replace("{0}", o.amount))}</span>`;
    });
  }

  /* ---------- home ---------- */
  function home(){
    setTitle("");
    const u = st().user;
    // 4-column grid, every row full: the two main areas are wide and highlighted; "span2" tiles are wide only
    const sections = [
      ["🎓","Automotive Academy","#/academy","Structured courses from beginner to advanced, with quizzes, exams and certificates.", "wide"],
      ["🖥️","Simulators","#/simulators","Build CAN messages, talk UDS to an ECU and plan EV range — no hardware needed.", "wide"],
      ["🤖","AI Career Assistant","#/ai","Ask technical questions, analyse your CV and get a personal learning roadmap.", "span2"],
      ["💼","Jobs & Careers","#/jobs","Automotive roles worldwide, matched to the skills you have learned."],
      ["📰","News & Trends","#/news","Electric vehicles, ADAS, software-defined vehicles and regulations, explained."],
      ["🌍","Community","#/community","Ask questions, share projects and earn reputation points.", "span2"],
      ["🏆","Challenges","#/challenges","Monthly competitions, leaderboards and digital badges.", "span2"]
    ];
    const steps = [
      ["📘","Learn","Follow structured courses with lessons and quizzes, at your own pace."],
      ["🧪","Practise","Try what you learned in simulators that run in your browser: CAN, EV, diagnostics, ADAS and more."],
      ["🚀","Get certified & hired","Earn a certificate anyone can check, then find the roles that need your new skills."]
    ];
    const stats = [[liveSims().length, "Simulators"], [AX.roles.length, "Career roadmaps"], [Object.keys(AX.levels).length, "Learning levels"], [4, "Languages"]];
    const inProgress = AX.courses.filter(c => Store.percent(c) > 0 && !(Store.prog(c.id)||{}).certifiedAt);
    // as many courses as the admin chose (AX.homeCount): first the ones they picked, in their order, then the newest
    // published ones
    const picked = (AX.homeCourses || []).map(id => course(id)).filter(c => c && c.published), ids = new Set(picked.map(c => c.id));
    const featured = [...picked, ...AX.courses.filter(c => c.published && !ids.has(c.id)).sort((a, b) => (b.created || 0) - (a.created || 0))]
      .slice(0, AX.homeCount || 6);
    const news = newsFor().slice(0, AX.newsHome || 3);
    // the cards of a home section in rows (css .h-row): up to 6 in rows of 3, 4 and 7-8 in rows of 4 (6 = 3+3, 7 = 4+3,
    // 8 = 4+4; same rule as the admin's preview, homeRows in js/admin.js)
    const four = n => n === 4 || n >= 7 ? " c4" : "";
    const day = d => new Date(d + "T12:00:00").toLocaleDateString(I18N.locale(), { day:"numeric", month:"short", year:"numeric" });
    render(`
<section class="h-hero">
  <div class="h-hero-text">
    <p class="h-eyebrow"><span aria-hidden="true">🚗</span> <span>Automotive learning &amp; career platform</span></p>
    <h1>Your automotive universe.</h1>
    <p class="slogan">Learn. Simulate. Innovate. Drive Your Career.</p>
    <p class="lede">AUTOLAXY helps enthusiasts, students, graduates and professionals discover the automotive industry, build real skills and find their next role — anywhere in the world.</p>
    <div class="row h-cta">
      ${u ? `<a class="btn big" href="#/academy">Continue learning</a>` : `<a class="btn big" href="#/get-started">Sign up — it's free</a>`}
      ${liveSims().some(s => s.id === "can") ? `<a class="btn ghost big" href="#/sim/can">Try the CAN simulator</a>` : `<a class="btn ghost big" href="#/simulators">Simulators</a>`}
    </div>
    <ul class="h-trust">
      <li><span aria-hidden="true">✓</span> <span>Free to start</span></li>
      <li><span aria-hidden="true">✓</span> <span>No hardware needed</span></li>
      <li><span aria-hidden="true">✓</span> <span>Certificates anyone can check</span></li>
    </ul>
  </div>
  <div class="h-visual" aria-hidden="true">
    <div class="h-glow"></div>
    <img src="assets/logo.jpg" alt="" width="360" height="360">
    <div class="h-float f1"><span class="h-fi">🕹️</span><div><b>Hands-on simulators</b><small>No hardware needed</small></div></div>
    <div class="h-float f2"><span class="h-fi">📈</span><div><b>Course progress</b><span class="progress"><span style="width:72%"></span></span></div></div>
    <div class="h-float f3"><span class="h-fi">🎓</span><div><b>Certificate earned</b><small>Anyone can check it</small></div></div>
    <div class="h-float f4"><span class="h-fi">🧭</span><div><b>Career roadmaps</b><small>Jobs and industry news</small></div></div>
  </div>
</section>

<section class="h-stats" aria-label="AUTOLAXY in numbers">
  ${stats.map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join("")}
</section>

${u && inProgress.length ? `<section class="section">
  <div class="h-head row"><h2>Continue where you left off</h2>
    <div class="sl-nav" hidden><span class="sl-pos small muted" aria-live="polite"></span>
      <button type="button" class="ghost sl-btn" data-sl="-1" aria-label="Previous courses" title="Previous courses"><svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>
      <button type="button" class="ghost sl-btn" data-sl="1" aria-label="Next courses" title="Next courses"><svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button></div></div>
  <div class="h-slider h-courses${four(featured.length)}" id="contSl" tabindex="0" role="region" aria-label="Continue where you left off">${inProgress.map(c => courseCard(c)).join("")}</div>
</section>` : ""}

${featured.length ? `<section class="section">
  <div class="h-head row"><div><p class="h-kicker">Academy</p><h2>Featured courses</h2></div><a class="h-more" href="#/academy">See all courses →</a></div>
  <div class="h-row h-courses${four(featured.length)}">${featured.map(c => courseCard(c)).join("")}</div>
</section>` : ""}

<section class="section">
  <div class="h-head"><p class="h-kicker">How it works</p><h2>From curious to career-ready in three steps</h2></div>
  <ol class="h-steps">
    ${steps.map(([i, t, d], n) => `<li><span class="h-num">${n + 1}</span><span class="h-si" aria-hidden="true">${i}</span><h3>${t}</h3><p>${d}</p></li>`).join("")}
  </ol>
</section>

<section class="section">
  <div class="h-head"><p class="h-kicker">Explore</p><h2>Everything in one platform</h2></div>
  <div class="h-bento">
    ${sections.map(([i, t, h, d, w]) => `<a class="h-tile ${w || ""}" href="${h}"><span class="h-ti" aria-hidden="true">${i}</span><h3>${t}</h3><p>${d}</p><span class="h-go" aria-hidden="true">→</span></a>`).join("")}
  </div>
</section>

<section class="section">
  <div class="h-head row"><div><p class="h-kicker">Hands-on</p><h2>Learn by doing</h2></div><a class="h-more" href="#/simulators">See all simulators →</a></div>
  <div class="h-sims">
    ${liveSims().slice(0, 8).map(s => `<a class="h-sim" href="#/sim/${esc(s.id)}"><span class="h-si" aria-hidden="true">${esc(s.icon)}</span><span class="h-sim-t">${simText(s, "title")}</span><span class="h-sim-a">${accessTag(s, !s.free, Store.hasSim(s))}</span></a>`).join("")}
  </div>
</section>

<section class="section">
  <div class="h-head"><p class="h-kicker">For every level</p><h2>Three learning levels</h2></div>
  <div class="h-levels">${Object.entries(AX.levels).map(([k, v]) => `<a class="h-level ${k.toLowerCase()}" href="#/academy?level=${k}"><span class="tag ${k.toLowerCase()}">${k}</span><p>${v}</p><span class="small">${(n => n === 1 ? "1 course" : n + " courses")(AX.courses.filter(c => c.level === k).length)}</span></a>`).join("")}</div>
</section>

${news.length ? `<section class="section">
  <div class="h-head row"><div><p class="h-kicker">Industry news</p><h2>Latest from the automotive world</h2></div><a class="h-more" href="#/news">All news →</a></div>
  <div class="h-row h-news${four(news.length)}">${news.map(a => `<a class="h-tile${a.image ? " has-img" : ""}" href="/news/${esc(a.id)}">${a.image ? `<img class="h-nimg" src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}<span class="h-cat">${esc(a.cat)}</span><h3 translate="no" lang="${esc(a.lang || "en")}">${esc(a.title)}</h3><span class="small muted">${day(a.date)}</span></a>`).join("")}</div>
</section>` : ""}

<section class="h-final">
  ${u ? `<h2>Keep your career moving</h2><p>Pick up a course, try a new simulator or ask the AI assistant about your next step.</p><div class="row"><a class="btn big" href="#/academy">Go to the Academy</a><a class="btn ghost big" href="#/ai">Ask the AI assistant</a></div>`
      : `<h2>Ready to start your automotive career?</h2><p>Create your free account in a minute: your progress, points and certificates follow you on every device.</p><div class="row"><a class="btn big" href="#/get-started">Sign up — it's free</a><a class="btn ghost big" href="#/academy">Browse the Academy</a></div>`}
</section>`);
    slider(document.getElementById("contSl"));
  }
  /* "Continue where you left off": the courses in one row as wide as the featured courses' (3 or 4 cards), the others
     reached by sliding it (touch, trackpad, arrow keys once focused) or with its ‹ › buttons; "1–3 of 5" says where it is.
     The buttons only show when there are more courses than fit. */
  function slider(sl){
    if (!sl) return;
    const nav = sl.parentElement.querySelector(".sl-nav"), pos = nav.querySelector(".sl-pos"), cards = [...sl.children];
    const [prev, next] = nav.querySelectorAll("[data-sl]");
    let queued = false;
    const update = () => {
      queued = false;
      const over = sl.scrollWidth > sl.clientWidth + 2;
      nav.hidden = !over;
      if (!over) return;
      const left = sl.scrollLeft, right = left + sl.clientWidth;
      const seen = cards.map((c, i) => c.offsetLeft + c.offsetWidth / 2 >= left && c.offsetLeft + c.offsetWidth / 2 <= right ? i : -1).filter(i => i >= 0);
      prev.disabled = left <= 2; next.disabled = right >= sl.scrollWidth - 2;
      if (seen.length) pos.textContent = I18N.t("{0}–{1} of {2}", seen[0] + 1, seen[seen.length - 1] + 1, cards.length);
    };
    const queue = () => { if (!queued){ queued = true; requestAnimationFrame(update); } };
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    nav.querySelectorAll("[data-sl]").forEach(b => b.onclick = () => sl.scrollBy({ left: +b.dataset.sl * sl.clientWidth, behavior: still ? "auto" : "smooth" }));
    sl.addEventListener("scroll", queue, { passive:true });
    const ro = new ResizeObserver(queue); ro.observe(sl);
    cleanup = () => ro.disconnect();
    update();
  }

  /* ---------- academy ---------- */
  const stars = n => "★★★★★".slice(0, Math.round(n)) + "☆☆☆☆☆".slice(0, 5 - Math.round(n));
  /* The heart of a course, for signed-in learners: a small round button on its card, one with text on its page. */
  function favBtn(c, withText){
    if (!st().user) return "";
    const on = Store.bookmarked(c.id), label = on ? "Remove from favorites" : "Save to favorites";
    return withText ? `<button type="button" class="fav-wide ghost" data-fav="${c.id}" data-wide="1" aria-pressed="${on}">${on ? "♥ In your favorites" : "♡ Save to favorites"}</button>`
      : `<button type="button" class="fav" data-fav="${c.id}" aria-pressed="${on}" aria-label="${label}" title="${label}">${on ? "♥" : "♡"}</button>`;
  }
  app.addEventListener("click", e => {
    const f = e.target.closest("[data-fav]"), d = e.target.closest("[data-pdf]");
    if (f){
      const c = course(f.dataset.fav); if (!c) return;
      toast(Store.toggleBookmark(c.id) ? "Added to your favorites" : "Removed from your favorites");
      const box = f.parentElement;   // the same course can be on the page twice (the list and the recommended ones)
      app.querySelectorAll(`[data-fav="${c.id}"]`).forEach(x => { x.outerHTML = favBtn(c, x.dataset.wide); }); box.querySelector("[data-fav]").focus();
    }
    if (d) notesDownload(d.dataset.pdf, d);
  });
  const thumb = c => c.image ? `<img class="c-thumb" src="${esc(c.image)}" alt="" loading="lazy">` : "";
  /* A course card that says which skills it has in common with the learner or the course; list: from Store.recommend, or
     Store.suggest, which also says why (its titles and skills are not to be translated: the text is put together here). */
  const recCards = (list, cols = "") => `<div class="grid ${cols}">${list.map(x => courseCard(x.c, x.common, x.why)).join("")}</div>`;
  const skillSet = skills => new Map(skills.map(s => [s.toLowerCase(), 1]));
  /* Reviews of a course, always shown: stars and count, or "No reviews yet." */
  const ratingLine = c => c.rating && c.rating.count
    ? `<span class="c-stars" aria-hidden="true">${stars(c.rating.avg)}</span> <b>${c.rating.avg.toLocaleString(I18N.locale())}</b> <span class="muted">(${c.rating.count === 1 ? "1 review" : `${c.rating.count} reviews`})</span>`
    : `<span class="muted">No reviews yet.</span>`;
  /* Progress, always shown, also once the course is finished: the bar stays full with "Certified". */
  const progressLine = c => {
    const cert = (Store.prog(c.id) || {}).certifiedAt, pct = cert ? 100 : Math.round(Store.percent(c)*100);
    return `<div class="progress${cert ? " full" : ""}"><span style="width:${pct}%"></span></div>
      <p class="small c-prog-t">${cert ? `<span>${pct}% complete</span> · <span class="ok-text">✓ Certified</span>` : pct ? `<span>${pct}% complete</span>` : `<span class="muted">Not started</span>`}</p>`;
  };
  /* A course shown in another language than the visitor's (it has no version in theirs): its language. */
  const langTag = c => c.lang && c.lang !== I18N.lang ? `<span class="tag lang-tag" translate="no" title="${esc(I18N.name(c.lang))}">${c.lang.toUpperCase()}</span>` : "";
  function courseCard(c, common, why){
    const shared = Array.isArray(common) ? skillSet(common) : null;   // recommended cards: the skills in common stand out
    return `<div class="course-box"><a class="card" href="#/course/${c.id}">
      ${!Store.hasCourse(c) ? `<span class="lock" title="Premium">🔒</span>` : ""}
      ${c.image ? thumb(c) : `<span class="icon">${esc(c.icon)}</span>`}<h3 title="${esc(c.title)}">${esc(c.title)}</h3>
      <div class="tags">${c.custom && !c.published ? `<span class="tag" style="color:var(--amber)">Draft</span>` : ""}<span class="tag ${c.level.toLowerCase()}">${c.level}</span>${accessTag(c, c.premium, Store.hasCourse(c))}<span class="tag">${c.hours} h</span>${c.chapters ? "" : `<span class="tag">Outline</span>`}${langTag(c)}</div>
      ${why ? `<p class="rec-why" translate="no">${esc(I18N.t(...why))}</p>` : ""}
      ${c.bio ? `<p class="c-bio" translate="no">${esc(c.bio)}</p>` : ""}
      <div class="c-meta">
        <p class="small c-rate">${ratingLine(c)}</p>
        ${c.skills.length ? `<p class="c-skills">${c.skills.map(s => shared && shared.has(s.toLowerCase())
          ? `<span class="skill-chip common" title="In common with your interests">✓ ${esc(s)}</span>` : `<span class="skill-chip">${esc(s)}</span>`).join("")}</p>` : ""}
        ${c.chapters ? `<div class="c-prog">${progressLine(c)}</div>` : ""}
      </div>
    </a>${favBtn(c)}</div>`;
  }

  /* #/academy?page=N&cat=&level=&price=&q=: 3 courses a row, ACADEMY_PER_PAGE a page. Page and filters live in the
     address, so links, Back and reloading keep them. */
  const ACADEMY_PER_PAGE = 12;
  const academyHref = (f, page) => {
    const q = new URLSearchParams();
    ["cat", "level", "price"].forEach(k => { if (f[k]) q.set(k, f[k]); });
    if (f.text) q.set("q", f.text);
    if (page > 1) q.set("page", page);
    return "#/academy" + (q.toString() ? "?" + q.toString().replace(/\+/g, "%20") : "");   // %20: takeNext refuses "+"
  };
  function academy(){
    setTitle("Academy");
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    const f = { cat:q.get("cat")||"", level:q.get("level")||"", price:q.get("price")||"", text:q.get("q")||"" };
    let page = parseInt(q.get("page"), 10) || 1;
    if (!AX.courses.length){
      render(head("Automotive Academy", "The heart of the platform: structured courses with lessons, quizzes and a certificate.") +
        `<div class="card"><h3>New courses are on the way</h3><p class="muted">No course is published yet. Come back soon, or try the <a href="#/simulators">simulators</a> meanwhile.</p></div>`);
      return;
    }
    const rec = st().user ? Store.suggest(3) : [];   // below the list of courses, whatever the filters
    render(head("Automotive Academy", "The heart of the platform: structured courses with lessons, quizzes and a certificate.") + `
      <div class="filters">
        <input id="fText" placeholder="Search courses" aria-label="Search courses">
        <select id="fCat" aria-label="Category"><option value="">All categories</option>${AX.categories.map(c=>`<option>${esc(c)}</option>`).join("")}</select>
        <select id="fLevel" aria-label="Level"><option value="">All levels</option>${Object.keys(AX.levels).map(l=>`<option>${l}</option>`).join("")}</select>
        <select id="fPrice" aria-label="Price"><option value="">Free and Premium</option><option value="free">Free</option><option value="premium">Premium</option></select>
      </div>
      <div class="grid c3" id="list"></div><div id="acPager"></div>
      ${rec.length ? `<section class="section rec ac-rec"><h2>Recommended for you</h2>
        <p class="small muted">Chosen from your courses, your skills, your career goal, jobs and what members study now.</p>${recCards(rec, "c3")}
        ${st().roadmap || (st().user.skills || []).length ? "" : `<p class="small"><a href="#/ai?tab=road">Choose your career goal</a> · <a href="#/ai?tab=cv">Analyse your CV</a> · <span class="muted">for suggestions that fit you better</span></p>`}</section>` : ""}`);
    const draw = () => {
      const list = AX.courses.filter(c => (!f.cat || c.category === f.cat) && (!f.level || c.level === f.level)
        && (!f.price || (f.price === "premium") === c.premium)
        && (!f.text || (c.title + c.bio + c.desc + c.category + c.skills.join(" ")).toLowerCase().includes(f.text.toLowerCase())));
      const pages = Math.max(1, Math.ceil(list.length / ACADEMY_PER_PAGE));
      page = Math.min(pages, Math.max(1, page));
      const shown = list.slice((page - 1) * ACADEMY_PER_PAGE, page * ACADEMY_PER_PAGE);
      document.getElementById("list").innerHTML = shown.length ? shown.map(c => courseCard(c)).join("") : `<p class="muted">No course matches these filters.</p>`;
      document.getElementById("acPager").innerHTML = pager("Course pages", n => academyHref(f, n), page, pages);
    };
    const bind = (id, key) => { const el = document.getElementById(id); el.value = f[key]; f[key] = el.value;   // an unknown value in the address = no filter
      el.oninput = () => { f[key] = el.value; page = 1; history.replaceState(null, "", academyHref(f, 1)); draw(); }; };   // the results start on page 1
    bind("fText","text"); bind("fCat","cat"); bind("fLevel","level"); bind("fPrice","price");
    draw();
  }

  /* Two reasons can close a chapter: the course is Premium, or a chapter before it is not finished yet. */
  function canOpenChapter(c, ci){ return Store.hasCourse(c) || ci === 0; }
  const chapterOpen = (c, ci) => canOpenChapter(c, ci) && Store.chapterOpen(c, ci);
  const lessonOpen = (c, ci, li) => canOpenChapter(c, ci) && Store.lessonOpen(c, ci, li);
  const allChaptersDone = c => c.chapters.every((_, ci) => Store.chapterDone(c, ci));
  /* The final exam: the questions the admin wrote for it, else those of all quizzes. Each keeps where it comes from
     (chapter, quiz, number; chapter -1 = the admin's exam): the server grades the exam with it. */
  const examQuestions = c => c.exam && c.exam.length ? c.exam.map((q, k) => ({ ...q, ref:{ c:-1, q:0, k } }))
    : (c.chapters || []).flatMap((ch, ci) => Store.quizzesOf(ch).flatMap((qz, qi) => qz.questions.map((q, k) => ({ ...q, ref:{ c:ci, q:qi, k } }))));

  /* The box at the top of a course: what comes next, and one big button that goes there. */
  function courseHero(c, p, allDone, hasExam){
    const steps = c.chapters.flatMap((ch, ci) => [...ch.lessons.map((l, li) => ({ ci, href:`#/lesson/${c.id}/${ci}/${li}`, name:l.title, done:!!p.lessons[ci+"-"+li] })),
      ...Store.quizzesOf(ch).map((qz, qi) => ({ ci, quiz:qi + 1, href:`#/quiz/${c.id}/${ci}/${qi}`, name:qz.title, done:passed(p, ci, qi) }))]);
    const box = (small, big, btn) => `<div class="course-hero"><div class="ch-t"><p class="small">${small}</p><p class="ch-b">${big}</p></div>${btn}</div>`;
    const go = (href, text) => `<a class="btn big" href="${href}">${text} <span aria-hidden="true">›</span></a>`;
    if (p.certifiedAt) return box("Well done!", "You finished this course.", go(`#/certificate/${c.id}`, "View certificate"));
    if (!steps.length) return "";
    if (allDone && mustConfirm() && Store.hasCourse(c)) return box("One step before your certificate", "Confirm your name", go(confirmHref(), "Confirm my name"));
    if (allDone) return hasExam ? box("Last step", "Final exam", go(`#/exam/${c.id}`, "Start the exam"))
      : !Store.hasCourse(c) ? "" : box("You completed every lesson.", "Your certificate is ready.", `<button type="button" class="big" id="getCertTop">Get my certificate</button>`);
    const n = steps.filter(s => s.done).length, href = nextStep(c), s = steps.find(x => x.href === href); if (!s) return "";
    if (!canOpenChapter(c, s.ci)) return box("You finished the free preview.", "The next chapters are Premium.", `<span class="row">${AXGems.offer("course", c.id, true)}${selling() ? go("#/pricing", "Open everything") : ""}</span>`);
    const name = s.name ? `<span translate="no">${esc(s.name)}</span>` : `Quiz ${s.quiz}`;
    return box(n ? `<span>${s.quiz ? "Next quiz" : "Next lesson"}</span> · <span>${n} of ${steps.length} done</span>` : `<span>${s.quiz ? "First quiz" : "First lesson"}</span>`, name, go(href, n || Store.percent(c) ? "Continue" : "Start the course"));
  }

  /* The certificate of a course without exam (every lesson done). */
  async function takeCertificate(c, buttons){
    const p = Store.courseProgress(c.id), busy = on => buttons.forEach(b => { if (b) b.disabled = on; });
    busy(true);
    // signed-in members get their certificate from the server, with an ID anyone can check
    if (st().user && !serverCfg.offline){
      try { await Store.flush(); const r = await api("POST", "/api/certificate", { course:c.id, lang:c.lang }); gems(r.gems); if (r.certificate){ p.cert = r.certificate.id; p.certifiedAt = p.certifiedAt || r.certificate.date; } }
      catch(err){ busy(false); toast(err.message); return; }
    }
    if (!p.certifiedAt){ p.certifiedAt = today(); p.exam = null; track("exam_pass", { course:c.id }); }
    Store.save();
    doneDialog(c, () => { location.hash = "#/certificate/" + c.id; });   // they asked for the certificate: it opens in any case
  }

  /* A course was just finished: a window asks for a review (not now is fine: the certificate page offers it again), then
     offers the certificate. done(): called when the window closes without opening the certificate. */
  async function doneDialog(c, done){
    if (window.AXNotify) AXNotify.refresh();   // the bell says it too (datastore._tell_certificate)
    const my = seq, ask = await canReview(c);
    if (!still(my)) return;
    const d = document.createElement("dialog"), cert = `#/certificate/${c.id}`; let to = "";
    d.className = "cm-dialog done-dialog"; d.setAttribute("aria-labelledby", "ddH");
    const draw = (icon, title, inner) => { d.innerHTML = `<button type="button" class="ghost dd-x" aria-label="${esc(I18N.t("Close"))}" title="${esc(I18N.t("Close"))}">×</button>
        <div class="dd-ic" aria-hidden="true">${icon}</div><h2 id="ddH">${title}</h2>${inner}`; d.querySelector(".dd-x").onclick = () => d.close(); };
    const last = posted => {
      draw("🎓", "Your certificate is ready.", `<p class="dd-course" translate="no">${esc(c.title)}</p>
        <p>${posted ? "Thank you for your review!" : ask ? "You can review this course later, from your certificate." : "Congratulations, you finished this course."}</p>
        <div class="dd-btns"><button type="button" class="ghost" data-no>Close</button><button type="button" data-cert>View your certificate</button></div>`);
      d.querySelector("[data-no]").onclick = () => d.close();
      const b = d.querySelector("[data-cert]"); b.onclick = () => { to = cert; d.close(); }; b.focus();
    };
    if (ask){
      draw("🎉", "You finished the course!", `<p class="dd-course" translate="no">${esc(c.title)}</p><p>Did you like it? Your review helps other learners.</p>${reviewFields("dd")}`);
      bindReview(d.querySelector("form"), c, () => last(true));
      d.querySelector("[data-later]").onclick = () => last(false);
    } else last(false);
    document.body.appendChild(d);
    const left = () => { to = location.hash; d.close(); };   // another page was opened (Back): the window goes with it
    window.addEventListener("hashchange", left);
    d.addEventListener("close", () => { window.removeEventListener("hashchange", left); d.remove();
      if (to === location.hash) return;
      if (to) location.hash = to; else if (done) done(); });
    d.showModal();
  }
  /* The review alone, from the certificate page. */
  function reviewDialog(c, after){
    const d = document.createElement("dialog"); d.className = "cm-dialog done-dialog"; d.setAttribute("aria-labelledby", "ddH");
    d.innerHTML = `<h2 id="ddH">Review this course</h2><p class="dd-course" translate="no">${esc(c.title)}</p>${reviewFields("dd")}`;
    bindReview(d.querySelector("form"), c, () => { d.close(); toast("Thank you for your review!"); after(); });
    d.querySelector("[data-later]").onclick = () => d.close();
    const left = () => d.close(); window.addEventListener("hashchange", left);
    d.addEventListener("close", () => { window.removeEventListener("hashchange", left); d.remove(); });
    document.body.appendChild(d); d.showModal();
  }
  /* A member who has not reviewed the course yet (false when the reviews cannot be read). */
  async function canReview(c){
    if (!st().user || Store.readOnly() || serverCfg.offline) return false;
    try { return !(await api("GET", "/api/reviews?course=" + encodeURIComponent(c.id))).reviews.some(r => r.mine); } catch(e){ return false; }
  }
  const reviewFields = k => `<form><p class="small" id="${k}L" style="margin:0">Your rating</p>
      <div class="stars-in" role="radiogroup" aria-labelledby="${k}L">${[5,4,3,2,1].map(n => `<input type="radio" name="${k}S" id="${k}S${n}" value="${n}" required><label for="${k}S${n}" title="${n} / 5" aria-label="${n} / 5">★</label>`).join("")}</div>
      <label for="${k}T">Your review (optional)</label><textarea id="${k}T" maxlength="1000" rows="3"></textarea>
      <div class="dd-btns"><button type="button" class="ghost" data-later>Later</button><button>Post my review</button></div></form>`;
  function bindReview(f, c, posted){
    f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector("button:not([type])"); b.disabled = true;
      try { await Store.flush(); await api("POST", "/api/reviews", { course:c.id, stars:+f.querySelector(".stars-in :checked").value, text:f.querySelector("textarea").value, lang:c.lang }); posted(); }
      catch(err){ b.disabled = false; toast(err.message); }
    };
  }

  /* Every chapter done, no certificate yet: the invitation to the final exam (or to take the certificate), shown on the
     page of the lesson or quiz that finished the course, so nobody has to go back to the course page. "" otherwise. */
  function finishBox(c){
    if (Store.courseProgress(c.id).certifiedAt || !allChaptersDone(c) || !Store.hasCourse(c)) return "";
    const n = examQuestions(c).length, exam = `#/exam/${c.id}`, name = mustConfirm();
    const a = n ? Store.attempts(Store.courseProgress(c.id), "exam") : null;
    const btn = name ? `<a class="btn big" href="${confirmHref(n ? exam : "#/course/" + c.id)}">Confirm my name</a>`
      : n ? `<a class="btn big" href="${exam}"><span>Start the exam</span> <span aria-hidden="true">›</span></a>`
      : `<button type="button" class="big" data-getcert>Get my certificate</button>`;
    return `<section class="finish-box" tabindex="-1"><span class="fb-ic" aria-hidden="true">🎓</span>
      <div class="fb-t"><h2>${n ? "Ready for the final exam?" : "Your certificate is ready."}</h2>
        <p>${n ? name ? "You finished every chapter. Confirm your name to take the exam: it is printed on your certificate." : "You finished every chapter. Score 70% or more to earn your certificate."
          : name ? "Confirm your name to get it: it is printed on your certificate." : "You completed every lesson."}</p>
        ${n ? `<p class="small muted"><span>${n === 1 ? "1 question" : n + " questions"}</span>${a.left ? ` · <span>${leftText(a.left)}</span>` : ""}</p>` : ""}</div>${btn}</section>`;
  }
  function bindFinish(c, show){
    const box = app.querySelector(".finish-box"); if (!box) return;
    const b = box.querySelector("[data-getcert]"); if (b) b.onclick = () => takeCertificate(c, [b]);
    if (show){ box.scrollIntoView({ block:"center" }); box.focus({ preventScroll:true }); }
  }

  const courseTab = {};   // the tab open on each course page (content, about, reviews), kept while the site is open
  function coursePage(id){
    const c = course(id); if (!c) return otherLanguageCourse(id) || notFound();
    setTitle(c.title);
    track("course_open", { course:id });
    const p = Store.courseProgress(id);
    const allDone = c.chapters && allChaptersDone(c), hasExam = examQuestions(c).length > 0;
    let body;
    if (!c.chapters){
      body = `<div class="notice">This course is in production. Here is the planned outline. Meanwhile, ask the <a href="#/ai">AI Learning Assistant</a> about any of these topics.</div>
        <div class="card"><h3>Planned chapters</h3><ol>${c.outline.map(o => `<li>${esc(o)}</li>`).join("")}</ol></div>`;
    } else {
      const next = nextStep(c);
      /* A lesson or quiz: the whole row is the link, with its state on the left and what a click does on the right. */
      const row = (href, title, { can, done, score, open }) => {
        const now = can && href === next && !allDone;
        const word = !can ? (open ? "Locked" : "") : done ? "Review" : score !== undefined ? "Try again" : "Start";      // a closed chapter says it once, in its title
        const inner = `<span class="step-ic" aria-hidden="true">${!can ? "🔒" : done ? "✓" : "▶"}</span><span class="step-t">${title}</span>
          ${score !== undefined ? `<span class="${done ? "done-mark" : "muted small"}">${Math.round(score*100)}%</span>` : ""}
          ${word ? `<span class="step-go"><span>${word}</span>${can ? `<span aria-hidden="true">›</span>` : ""}</span>` : ""}`;
        return `<li class="step ${!can ? "shut" : done ? "done" : ""} ${now ? "now" : ""}">${can ? `<a href="${href}" ${now ? `aria-current="step"` : ""}>${inner}</a>`
          : `<div ${open ? `title="Opens when the one before is finished"` : ""}>${inner}</div>`}</li>`;
      };
      body = c.chapters.map((ch, ci) => {
        const open = chapterOpen(c, ci), wait = canOpenChapter(c, ci) && !open;   // wait: closed until the chapter before is finished
        return `<div class="card chapter ${open ? "" : "closed"}"><h3>Chapter ${ci+1}: <span translate="no">${esc(ch.title)}</span> ${open ? "" : "🔒"}</h3>
          ${wait ? `<p class="small muted">Finish chapter ${ci} to open this chapter.</p>` : ""}
          <ol>${ch.lessons.map((l, li) => row(`#/lesson/${id}/${ci}/${li}`, `<span translate="no">${esc(l.title)}</span>`,
              { open, can:open && Store.lessonOpen(c, ci, li), done:!!p.lessons[ci+"-"+li] })).join("")}
            ${Store.quizzesOf(ch).map((qz, qi) => { const score = p.quizzes[Store.quizKey(ci, qi)];
              return row(`#/quiz/${id}/${ci}/${qi}`, `<span aria-hidden="true">📝</span> ${qz.title ? `<span translate="no">${esc(qz.title)}</span>` : `<span>Quiz ${qi + 1}</span>`}`,
                { open, can:open && Store.quizOpen(c, ci, qi), done:score >= 0.7, score }); }).join("")}
          </ol></div>`;
      }).join("") + (hasExam ? `
        <div class="card"><h3>🎓 Final examination</h3>
          ${p.certifiedAt ? `<p>${p.exam != null ? `Passed with ${Math.round(p.exam*100)}%.` : "Course completed."}</p><a class="btn" href="#/certificate/${id}">View certificate</a>`
            : allDone && mustConfirm() ? `<p>You finished every chapter. Confirm your name to take the exam: it is printed on your certificate.</p><a class="btn" href="${confirmHref()}">Confirm my name</a>`
            : allDone ? `<p>You finished every chapter. Score 70% or more to earn your certificate.</p><a class="btn" href="#/exam/${id}">Start the exam</a>`
            : `<p class="muted">Finish every chapter to open the exam.</p>`}
        </div>` : `
        <div class="card"><h3>🎓 Certificate</h3>
          ${p.certifiedAt ? `<p>Course completed.</p><a class="btn" href="#/certificate/${id}">View certificate</a>`
            : allDone ? `<p>You completed every lesson.</p>${!Store.hasCourse(c) ? AXGems.offer("course", c.id, true) || (selling() ? `<a class="btn" href="#/pricing">See the prices</a>` : "")
              : mustConfirm() ? `<p class="small">Confirm your name to get it: it is printed on your certificate.</p><a class="btn" href="${confirmHref()}">Confirm my name</a>` : `<button id="getCert">Get my certificate</button>`}`
            : `<p class="muted">Complete every lesson to earn your certificate.</p>`}
        </div>`);
    }
    const related = Store.recommend(skillSet(c.skills), { not:id, level:c.level, max:3 });
    /* Layout: on the left the title, bio, key facts and the next step, then three tabs (content, about, reviews);
       on the right a short card with the thumbnail, the learner's progress and the skills. */
    const count = (n, one, many) => n === 1 ? one : many.replace("{0}", n);
    const nLessons = c.chapters ? c.chapters.reduce((n, ch) => n + ch.lessons.length, 0) : 0;
    const nQuizzes = c.chapters ? c.chapters.reduce((n, ch) => n + Store.quizzesOf(ch).length, 0) : 0;
    const facts = [
      `<span class="tag ${c.level.toLowerCase()}">${c.level}</span>`, accessTag(c, c.premium, Store.hasCourse(c)),
      `<span class="c-fact">⏱ <span>${count(c.hours, "1 hour", "{0} hours")}</span></span>`,
      ...(c.chapters ? [`<span class="c-fact">📚 <span>${count(c.chapters.length, "1 chapter", "{0} chapters")}</span> · <span>${count(nLessons, "1 lesson", "{0} lessons")}</span>${nQuizzes ? ` · <span>${count(nQuizzes, "1 quiz", "{0} quizzes")}</span>` : ""}</span>`] : []),
      ...(c.chapters && hasExam ? [`<span class="c-fact">🎓 <span>Final exam and certificate</span></span>`] : c.chapters ? [`<span class="c-fact">🎓 <span>Certificate</span></span>`] : [])
    ].join("");
    const reviews = c.chapters && !serverCfg.offline;
    const aboutTab = `
      ${c.desc ? `<div class="c-desc" translate="no">${c.desc.split(/\n\s*\n/).map(t => `<p>${esc(t.trim()).replace(/\n/g, "<br>")}</p>`).join("")}</div>` : ""}
      <div class="c-about-grid">
        ${c.skills.length ? `<div><h3>Skills you build</h3><div class="c-skills">${c.skills.map(s => `<span class="skill-chip">${esc(s)}</span>`).join("")}</div></div>` : ""}
        <div><h3>Level</h3><p><span class="tag ${c.level.toLowerCase()}">${c.level}</span> <span class="small">${AX.levels[c.level]}</span></p></div>
        ${!serverCfg.jobs || !c.skills.length ? "" : `<div><h3>Jobs that use them</h3><p class="small"><a href="#/jobs?q=${encodeURIComponent(c.skills[0])}">See jobs</a></p></div>`}
        ${c.chapters ? `<div><h3>How it works</h3><p class="small"><span>Lessons, quizzes and chapters open one after the other.</span> <span>Finish a chapter and pass its quizzes to earn 5 points.</span>${hasExam ? ` <span>Pass the final exam to earn 15 points.</span>` : ""}</p></div>` : ""}
      </div>`;
    const tabs = [["content", "Course content", `
        ${!Store.hasCourse(c) && c.chapters ? `<div class="notice"><span>Premium course: chapter 1 is a free preview. Unlock it to open every chapter and earn the certificate.</span> <span class="row gm-ask">${AXGems.offer("course", c.id, true)}${selling() ? `<a href="#/pricing">Open everything instead</a>` : ""}</span></div>` : ""}
        ${c.lang !== I18N.lang ? `<div class="notice small"><span>This course is not available in your language yet. It is shown in:</span>
          <b translate="no">${esc(I18N.name(c.lang))}</b>. <button type="button" class="ghost small" data-lang="${c.lang}"><span>Switch to</span> <span translate="no">${esc(I18N.name(c.lang))}</span></button></div>` : ""}
        ${c.custom && !c.published ? `<div class="notice small">Draft: everything is open so that you can check it. Once the course is published, each lesson, quiz and chapter opens when the one before it is finished.</div>` : ""}${body}`],
      ["about", "About", aboutTab],
      ...(reviews ? [["reviews", `Reviews${c.rating && c.rating.count ? ` <span class="c-count">${c.rating.count}</span>` : ""}`, `<div class="card" id="reviews"><p class="muted small">Loading…</p></div>`]] : [])];
    const tab = courseTab[id] && tabs.some(t => t[0] === courseTab[id]) ? courseTab[id] : "content";
    render(`
      <div class="split c-page">
        <div class="c-main">
          <div class="page-head c-head">
            <div class="crumbs"><a href="#/academy">Academy</a> › ${esc(c.category)}</div>
            <h1>${esc(c.icon)} <span translate="no">${esc(c.title)}</span></h1>
            ${c.bio ? `<p class="c-lede" translate="no">${esc(c.bio)}</p>` : ""}
            <div class="c-facts">${facts}<span class="c-rate">${reviews ? `<button type="button" class="c-rate-link" id="toReviews" title="Go to the reviews">${ratingLine(c)}</button>` : ratingLine(c)}</span></div>
          </div>
          ${c.chapters ? courseHero(c, p, allDone, hasExam) : ""}
          <div class="c-tabs" role="tablist" aria-label="Course">${tabs.map(([k, label]) =>
            `<button type="button" role="tab" id="ctab-${k}" aria-controls="cpanel-${k}" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}">${label}</button>`).join("")}</div>
          ${tabs.map(([k, , html]) => `<div class="c-panel" role="tabpanel" id="cpanel-${k}" aria-labelledby="ctab-${k}" ${k === tab ? "" : "hidden"}>${html}</div>`).join("")}
        </div>
        <aside class="card sidebar c-side">${thumb(c) || `<div class="c-side-icon" aria-hidden="true">${esc(c.icon)}</div>`}
          ${c.chapters ? `<h3>Your progress</h3>${progressLine(c)}` : ""}
          ${favBtn(c, true)}
          ${c.skills.length ? `<h3>Skills you build</h3><div class="c-skills">${c.skills.map(s => `<span class="skill-chip">${esc(s)}</span>`).join("")}</div>` : ""}
        </aside>
      </div>
      ${related.length ? `<section class="section rec"><h2>${p.certifiedAt ? "What to learn next" : "More courses with these skills"}</h2>${recCards(related)}</section>` : ""}`);
    // the tabs: click or arrow keys; the open tab is remembered for this course while the site is open
    const tabBtns = [...app.querySelectorAll(".c-tabs [role=tab]")];
    const show = (k, focus) => { courseTab[id] = k;
      tabBtns.forEach(b => { const on = b.id === "ctab-" + k; b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
      app.querySelectorAll(".c-panel").forEach(pn => pn.hidden = pn.id !== "cpanel-" + k); };
    tabBtns.forEach((b, i) => {
      b.onclick = () => show(b.id.slice(5));
      b.onkeydown = e => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (e.key === "Home" || e.key === "End"){ e.preventDefault(); show(tabBtns[e.key === "Home" ? 0 : tabBtns.length - 1].id.slice(5), true); }
        if (d){ e.preventDefault(); show(tabBtns[(i + d + tabBtns.length) % tabBtns.length].id.slice(5), true); } };
    });
    const gc = document.getElementById("getCert"), top = document.getElementById("getCertTop");
    if (top) top.onclick = () => gc && gc.click();
    if (gc) gc.onclick = () => takeCertificate(c, [gc, top]);
    if (document.getElementById("reviews")) loadReviews(c);
    app.querySelectorAll(".notice [data-lang]").forEach(b => b.onclick = () => I18N.set(b.dataset.lang));
    const tr = document.getElementById("toReviews");   // the rating in the sidebar scrolls to the reviews (a #link would change the page)
    if (tr) tr.onclick = () => { show("reviews"); const t = document.getElementById("ctab-reviews"); if (t){ t.scrollIntoView({ behavior:"smooth", block:"center" }); t.focus({ preventScroll:true }); } };
  }

  /* ---------- ratings & reviews (members who finished the course can review it) ---------- */
  async function loadReviews(c){
    const my = seq, box = () => document.getElementById("reviews");
    let list;
    try { list = (await api("GET", "/api/reviews?course=" + encodeURIComponent(c.id))).reviews; }
    catch(e){   // no reviews to show: the tab goes too, and the course content opens
      if (!still(my) || !box()) return;
      const t = document.getElementById("ctab-reviews"), pn = document.getElementById("cpanel-reviews");
      if (t && t.getAttribute("aria-selected") === "true") document.getElementById("ctab-content").click();
      if (t) t.remove(); if (pn) pn.remove(); else box().remove();
      return;
    }
    if (still(my) && box()) drawReviews(c, list);
  }
  /* Stars filled to any share (4.4 = the fifth one partly). */
  const starBar = n => `<span class="rv-stars" style="--p:${n * 20}%" role="img" aria-label="${n.toLocaleString(I18N.locale(), { maximumFractionDigits:1 })} / 5">★★★★★</span>`;
  const THUMB = `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.9 14 10h5.8a2 2 0 0 1 1.9 2.6l-2.3 8a2 2 0 0 1-1.9 1.4H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.8a2 2 0 0 0 1.8-1.1L12 2a3.1 3.1 0 0 1 3 3.9Z"/></svg>`;
  // "today", "3 days ago", "2 months ago", in the visitor's language (d: YYYY-MM-DD)
  const daysAgo = d => {
    const n = Math.max(0, Math.floor((Date.now() - Date.parse(d + "T00:00:00Z")) / 864e5)), [k, u] = n < 7 ? [n, "day"] : n < 30 ? [Math.floor(n / 7), "week"] : n < 365 ? [Math.floor(n / 30), "month"] : [Math.floor(n / 365), "year"];
    return new Intl.RelativeTimeFormat(I18N.locale(), { numeric:u === "day" ? "auto" : "always" }).format(-k, u);
  };
  /* The reviews tab: the average and how the ratings are spread (a bar filters the list), the form (one review per
     member, which cannot be changed, only deleted: then the form comes back), then the reviews with a search and a filter.
     The member's own review is listed first. */
  const REVIEWS_STEP = 10;
  function drawReviews(c, list){
    const el = document.getElementById("reviews"), mine = list.find(r => r.mine), n = list.length, logged = !!st().user && !Store.readOnly();
    const done = Object.keys(st().progress).some(k => (k === c.id || k.startsWith(c.id + "@")) && st().progress[k].certifiedAt);
    const avg = n ? list.reduce((a, r) => a + r.stars, 0) / n : 0, q = { text:"", star:0, shown:REVIEWS_STEP };
    const form = !st().user ? "" : Store.readOnly() ? `<p class="small muted">${esc(I18N.t("Your account can only read: you can learn, but not post, comment, like or review."))}</p>`
      : !done ? `<p class="small muted">Finish the course to rate it.</p>`
      : mine ? "" : `
      <form id="rvF" class="review-form">
        <p class="small" id="rvL" style="margin:0 0 .2rem">Your rating</p>
        <div class="stars-in" role="radiogroup" aria-labelledby="rvL">
          ${[5,4,3,2,1].map(k => `<input type="radio" name="rvS" id="rvS${k}" value="${k}" required><label for="rvS${k}" title="${k} / 5" aria-label="${k} / 5">★</label>`).join("")}</div>
        <label for="rvT">Your review (optional)</label><textarea id="rvT" maxlength="1000" rows="3"></textarea>
        <button style="margin-top:.6rem">Post my review</button></form>`;
    const bar = k => { const has = list.filter(r => r.stars === k).length, p = Math.round(has * 100 / n);
      return `<button type="button" class="rv-bar" data-star="${k}" aria-pressed="false" ${has ? "" : "disabled"} aria-label="${k === 1 ? `1 star: ${p}% of the reviews` : `${k} stars: ${p}% of the reviews`}">
        <span class="rv-track" aria-hidden="true"><i style="width:${has * 100 / n}%"></i></span><span class="rv-stars" style="--p:${k * 20}%" aria-hidden="true">★★★★★</span><span class="rv-pct" aria-hidden="true">${p}%</span></button>`; };
    el.innerHTML = `<h2 class="rv-h">Student feedback</h2>
      ${n ? `<div class="rv-sum"><div class="rv-avg"><b>${avg.toLocaleString(I18N.locale(), { minimumFractionDigits:1, maximumFractionDigits:1 })}</b>${starBar(avg)}<span>Course rating</span><span class="small muted">${n === 1 ? "1 review" : `${n} reviews`}</span></div>
        <div class="rv-bars" role="group" aria-label="Filter ratings">${[5,4,3,2,1].map(bar).join("")}</div></div>` : `<p class="muted small">No reviews yet.</p>`}
      ${form}
      ${n ? `<h2 class="rv-h">Reviews</h2>
        <div class="rv-tools"><label>Search reviews<span class="rv-find"><svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg><input type="search" id="rvQ" placeholder="Search reviews" maxlength="80"></span></label>
          <label>Filter ratings<select id="rvStar"><option value="0">All ratings</option>${[5,4,3,2,1].map(k => `<option value="${k}">${k === 1 ? "1 star" : `${k} stars`}</option>`).join("")}</select></label></div>
        <div id="rvList"></div>` : ""}`;
    // after a review was posted or deleted: the rating at the top of the page and the number on the tab follow
    const changed = rs => {
      const rating = { avg:rs.length ? Math.round(rs.reduce((a, r) => a + r.stars, 0) / rs.length * 10) / 10 : 0, count:rs.length };
      [c, AX.courses.find(x => x.id === c.id), (AX.allCourses || []).find(x => x.id === c.id)].forEach(x => { if (x) x.rating = rating; });
      const top = document.getElementById("toReviews"), tab = document.getElementById("ctab-reviews"), num = tab && tab.querySelector(".c-count");
      if (top) top.innerHTML = ratingLine(c);
      if (num) num.remove(); if (tab && rs.length) tab.insertAdjacentHTML("beforeend", ` <span class="c-count">${rs.length}</span>`);
      drawReviews(c, rs);
    };
    const f = document.getElementById("rvF");
    if (f) f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector("button"); b.disabled = true;
      try { changed((await api("POST", "/api/reviews", { course:c.id, stars:+f.querySelector("[name=rvS]:checked").value, text:f.rvT.value, lang:c.lang })).reviews); toast("Thank you for your review!"); }
      catch(err){ b.disabled = false; toast(err.message); }
    };
    if (!n) return;
    const item = r => {
      const ini = r.name.split(/[\s._]+/).filter(Boolean), first = w => [...(w || "")][0] || "";
      return `<article class="rv" data-id="${esc(r.id)}"><span class="cm-av big" style="--h:${hue(r.name)}" aria-hidden="true">${esc((first(ini[0]) + (ini.length > 1 ? first(ini.at(-1)) : "")).toUpperCase() || "?")}</span>
        <div class="rv-in"><div class="item-top rv-top no-reserve"><h3><span translate="no">${esc(r.name)}</span>${r.mine ? ` <span class="tag">Your review</span>` : ""}</h3>
            ${r.mine || Store.isAdmin() ? `<button type="button" class="ghost small del" data-rdel>Delete</button>` : ""}</div>
          <p class="rv-when">${starBar(r.stars)} <time class="muted small" datetime="${esc(r.date)}" title="${esc(fmtDate(r.date))}" translate="no">${esc(daysAgo(r.date))}</time></p>
          ${r.text ? `<p class="rv-text" translate="no">${esc(r.text)}</p>` : ""}
          ${r.mine ? (r.up ? `<p class="small muted">${r.up === 1 ? "1 member found it helpful" : `${r.up} members found it helpful`}</p>` : "") : logged ? `<p class="small muted rv-ask">Was this review helpful?</p>` : ""}
          ${!r.mine && logged ? `<div class="rv-act">
            <button type="button" class="rv-th" data-vote="1" aria-pressed="${r.vote === 1}" aria-label="Helpful" title="Helpful">${THUMB}${r.up ? `<span>${r.up}</span>` : ""}</button>
            <button type="button" class="rv-th down" data-vote="-1" aria-pressed="${r.vote === -1}" aria-label="Not helpful" title="Not helpful">${THUMB}</button>
            ${r.reported ? `<span class="small muted">Reported</span>` : `<button type="button" class="linklike rv-rep" data-rep>Report</button>`}</div>` : ""}</div></article>`;
    };
    const box = document.getElementById("rvList"), sel = document.getElementById("rvStar"), norm = t => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const of = b => list.find(r => r.id === b.closest("[data-id]").dataset.id);
    const same = rs => { list = rs; rows(); };   // a vote or a report: the search and the filter stay as they are
    function rows(){
      const hit = (mine ? [list.find(r => r.mine), ...list.filter(r => !r.mine)] : list).filter(r => r && (!q.star || r.stars === q.star) && (!q.text || norm(r.name + " " + r.text).includes(norm(q.text))));
      box.innerHTML = hit.slice(0, q.shown).map(item).join("") + (hit.length ? "" : `<p class="muted">No review matches.</p>`)
        + (hit.length > q.shown ? `<button type="button" class="ghost rv-more">${`Show more (${hit.length - q.shown})`}</button>` : "");
      el.querySelectorAll(".rv-bar").forEach(b => b.setAttribute("aria-pressed", +b.dataset.star === q.star)); sel.value = q.star;
      const more = box.querySelector(".rv-more"); if (more) more.onclick = () => { const at = q.shown; q.shown += REVIEWS_STEP; rows(); const x = box.children[at]; if (x){ x.tabIndex = -1; x.focus({ preventScroll:true }); } };
      box.querySelectorAll("[data-vote]").forEach(b => b.onclick = async () => {
        const r = of(b), v = +b.dataset.vote; b.disabled = true;
        try { same((await api("POST", "/api/reviews/vote", { course:c.id, id:r.id, vote:r.vote === v ? 0 : v })).reviews);
          const back = box.querySelector(`[data-id="${CSS.escape(r.id)}"] [data-vote="${v}"]`); if (back) back.focus({ preventScroll:true }); }
        catch(err){ b.disabled = false; toast(err.message); }
      });
      box.querySelectorAll("[data-rep]").forEach(b => b.onclick = () => { const r = of(b);
        reportWindow("Report this review", async (reason, note) => same((await api("POST", "/api/reviews/report", { course:c.id, id:r.id, reason, note })).reviews)); });
      box.querySelectorAll("[data-rdel]").forEach(b => b.onclick = async () => {
        const r = of(b);
        if (!confirm(I18N.t(r.mine ? "Delete your review? You can then write another one." : "Delete this review?"))) return;
        try { changed((await api("DELETE", `/api/reviews?course=${encodeURIComponent(c.id)}&id=${encodeURIComponent(r.id)}`)).reviews); }
        catch(err){ toast(err.message); }
      });
    }
    const pick = k => { q.star = k; q.shown = REVIEWS_STEP; rows(); };
    el.querySelectorAll(".rv-bar").forEach(b => b.onclick = () => pick(q.star === +b.dataset.star ? 0 : +b.dataset.star));
    sel.onchange = () => pick(+sel.value);
    document.getElementById("rvQ").oninput = e => { q.text = e.target.value.trim(); q.shown = REVIEWS_STEP; rows(); };
    rows();
  }
  /* A chapter has its lessons, then any number of quizzes (none is fine). */
  const passed = (p, ci, qi) => (p.quizzes[Store.quizKey(ci, qi)] || 0) >= 0.7;
  /* The first lesson or quiz the learner still has to do. */
  function nextStep(c){
    const p = Store.courseProgress(c.id), ci = c.chapters.findIndex((_, i) => !Store.chapterDone(c, i));
    if (ci < 0) return `#/course/${c.id}`;
    const li = c.chapters[ci].lessons.findIndex((_, i) => !p.lessons[ci+"-"+i]);
    return li >= 0 ? `#/lesson/${c.id}/${ci}/${li}` : `#/quiz/${c.id}/${ci}/${Store.quizzesOf(c.chapters[ci]).findIndex((_, qi) => !passed(p, ci, qi))}`;
  }
  /* Start of chapter ci (its first lesson, else its first quiz), or the course page. Still closed: the step that is missing. */
  function chapterStart(c, ci){
    const ch = c.chapters[ci];
    if (!ch || !canOpenChapter(c, ci)) return `#/course/${c.id}`;
    if (!Store.chapterOpen(c, ci)) return nextStep(c);
    return ch.lessons.length ? `#/lesson/${c.id}/${ci}/0` : Store.quizzesOf(ch).length ? `#/quiz/${c.id}/${ci}/0` : `#/course/${c.id}`;
  }
  /* Where "continue" goes after the last lesson of chapter ci, or after quiz qi of it. */
  /* The step before a lesson or quiz, in course order (each chapter: its lessons, then its quizzes); on the first step of
     a chapter, the last one of the chapter before. null on the very first step. It is always open: what comes before an
     open step was done. */
  function prevStep(c, ci, kind, i){
    const steps = c.chapters.flatMap((ch, k) => [
      ...ch.lessons.map((l, li) => ({ ci:k, kind:"lesson", i:li, href:`#/lesson/${c.id}/${k}/${li}`, title:l.title })),
      ...Store.quizzesOf(ch).map((qz, qi) => ({ ci:k, kind:"quiz", i:qi, href:`#/quiz/${c.id}/${k}/${qi}`, title:qz.title || `Quiz ${qi + 1}` }))]);
    const at = steps.findIndex(s => s.ci === ci && s.kind === kind && s.i === i);
    return at > 0 ? steps[at - 1] : null;
  }
  /* "← Previous" with the title of that lesson or quiz (written by the admin: not translated). */
  const prevLink = s => s ? `<a class="btn ghost prev-step" href="${s.href}" title="${esc(s.title)}"><span aria-hidden="true">←</span> <span>Previous</span>
      <span class="prev-t" translate="no">${s.kind === "quiz" ? "📝 " : ""}${esc(s.title)}</span></a>` : "";
  function afterChapter(c, ci){ return afterQuiz(c, ci, -1); }
  function afterQuiz(c, ci, qi){
    if (qi + 1 < Store.quizzesOf(c.chapters[ci]).length) return Store.quizOpen(c, ci, qi + 1) ? `#/quiz/${c.id}/${ci}/${qi + 1}` : nextStep(c);
    return chapterStart(c, ci + 1);
  }
  /* Lesson content comes from admins: always cleaned by AXRich before display. */
  function lessonHtml(c, l){
    if (l.html) return AXRich.clean(l.html);
    return md(l.body);
  }

  let saveNote = null;   // writes down at once what was just typed in the notes of the open lesson
  function lessonPage(id, ci, li){
    const c = course(id); ci = +ci; li = +li;
    const ch = c && c.chapters && c.chapters[ci], l = ch && ch.lessons[li];
    if (!l) return otherLanguageCourse(id) || notFound();
    if (!canOpenChapter(c, ci)) return lockedPage(c);
    if (!Store.lessonOpen(c, ci, li)) return closedPage(c);
    setTitle(l.title);
    const p = Store.courseProgress(id), key = ci + "-" + li, nkey = Store.lessonKey(id, ci, li);
    const next = () => li + 1 >= ch.lessons.length ? afterChapter(c, ci) : Store.lessonOpen(c, ci, li + 1) ? `#/lesson/${id}/${ci}/${li+1}` : nextStep(c);
    render(head(esc(l.title), "", `<a href="#/academy">Academy</a> › <a href="#/course/${id}">${esc(c.title)}</a> › Chapter ${ci+1}`) + `
      <article class="lesson-body rich" id="lessonBody">${lessonHtml(c, l)}</article>
      <div class="step-nav">${prevLink(prevStep(c, ci, "lesson", li))}
        <button id="done">${p.lessons[key] ? "✓ Completed — next" : "Mark complete and continue"}</button></div>
      <p class="gm-hint" id="gemHint" hidden></p>
      <div id="finish"></div>
      <div class="row" style="margin-top:.8rem">
        <a class="btn ghost" href="#/course/${id}">Back to course</a>
        <a class="btn ghost" href="#/ai?ask=${encodeURIComponent("Explain in more detail: " + l.title)}">🤖 Ask the AI about this</a>
        ${st().user ? `<button type="button" class="ghost" id="bmk" aria-pressed="false"></button>` : ""}
      </div>
      ${st().user ? `<details class="card notes-box" id="notesBox" ${Store.note(nkey) ? "open" : ""}>
        <summary><b>📝 My notes</b> <span class="small muted">Only you can see them.</span></summary>
        <div class="note-tools"><p class="small muted" id="noteS" aria-live="polite"></p>
          <button type="button" class="ghost small note-del" id="noteDel" data-ndel="${esc(nkey)}" ${Store.note(nkey).trim() ? "" : "hidden"}><span aria-hidden="true">🗑</span> <span>Delete this note</span></button></div>
        <textarea id="noteT" rows="6" maxlength="5000" aria-label="My notes" placeholder="Write down what you want to remember…">${esc(Store.note(nkey))}</textarea>
        <div id="noteAll"></div></details>` : ""}`);
    AXRich.render(document.getElementById("lessonBody"));
    const bmk = document.getElementById("bmk");
    if (bmk){
      const folderOpen = () => !!document.querySelector("#noteAll details[open]");
      const show = () => { const on = Store.bookmarked(nkey); bmk.textContent = on ? "★ Bookmarked" : "☆ Bookmark"; bmk.setAttribute("aria-pressed", String(on));
        document.getElementById("noteAll").innerHTML = noteFolders(id).map(f => folderHtml(f, folderOpen())).join(""); };
      bmk.onclick = () => { toast(Store.toggleBookmark(nkey) ? "Lesson bookmarked" : "Bookmark removed"); show(); };
      show();
      const ta = document.getElementById("noteT"), msg = document.getElementById("noteS"); let nt;
      const del = document.getElementById("noteDel");
      saveNote = () => { clearTimeout(nt); if (ta.value !== Store.note(nkey)){ Store.setNote(nkey, ta.value); msg.textContent = I18N.t("Saved"); show(); } del.hidden = !ta.value.trim(); };
      ta.oninput = () => { clearTimeout(nt); msg.textContent = ""; del.hidden = !ta.value.trim(); nt = setTimeout(saveNote, 600); };
      // a note deleted here or in the list below: the text box follows when it was this lesson's note
      refreshNotes = k => { if (k === nkey){ clearTimeout(nt); ta.value = ""; del.hidden = true; msg.textContent = ""; } show(); };
      cleanup = () => { saveNote(); saveNote = null; refreshNotes = null; };
    }
    const done = document.getElementById("done"), what = { kind:"lesson", course:id, lang:c.lang, key };
    if (!p.lessons[key]) gemHint(what, "Complete this lesson to earn {0} Diamonds.");
    // the course is finished: the exam is offered here, in place of the button that would leave for the course page
    const finish = just => {
      const box = p.lessons[key] && (just || next() === `#/course/${id}`) ? finishBox(c) : "";
      if (!box) return false;
      done.hidden = true; document.getElementById("finish").innerHTML = box; bindFinish(c, just);
      if (just && window.AXNotify) Store.flush().then(AXNotify.refresh).catch(() => {});   // a course without exam: the bell says it is completed
      return true;
    };
    finish(false);
    done.onclick = () => {
      const first = !p.lessons[key];
      if (first){ p.lessons[key] = true; Store.rewardChapter(c, ci); track("lesson_done", { course:id }); if (c.published !== false) AXDiamonds.claim(what); }
      Store.save(); if (!(first && finish(true))) location.hash = next();
    };
  }

  function lockedPage(c){
    setTitle("Premium");
    render(head("🔒 Premium content", `This part of “${esc(c.title)}” is included in Premium.`) + `<div class="row">${AXGems.offer("course", c.id, true)}${selling() ? `<a class="btn ghost" href="#/pricing">Open everything</a>` : ""}<a class="btn ghost" href="#/course/${c.id}">Back to course</a></div>`);
  }

  function closedPage(c){
    setTitle("Still locked");
    render(head("🔒 This part is still locked", "Lessons, quizzes and chapters open one after the other. Finish the one before first.", `<a href="#/course/${c.id}">${esc(c.title)}</a>`)
      + `<a class="btn" href="${nextStep(c)}">Continue where you left off</a> <a class="btn ghost" href="#/course/${c.id}">Back to course</a>`);
  }

  /* a copy in random order (Fisher–Yates) */
  function shuffled(list){
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /* Generic quiz renderer. onDone(score 0..1). The answers of each question are shown in a new random order
     every time; each radio keeps the answer's original index as its value, so grading is unchanged. */
  /* blind: the browser does not know the right answers (challenges); markAnswers shows them when the server has answered. */
  function quizForm(questions, onDone, submitLabel, blind){
    const name = "q" + Math.random().toString(36).slice(2,7);
    const html = `<form id="${name}">${questions.map((q, i) => `
      <fieldset class="quiz-q" data-i="${i}" style="border:1px solid var(--line)"><legend translate="no"><b>${i+1}. ${esc(q.q)}</b></legend>
      ${shuffled(q.options.map((o, j) => [o, j])).map(([o, j]) => `<label><input type="radio" name="${name}-${i}" value="${j}" required> <span translate="no">${esc(o)}</span></label>`).join("")}
      <div class="explain" hidden></div></fieldset>`).join("")}
      <button>${submitLabel || "Submit answers"}</button></form>`;
    setTimeout(() => {
      const form = document.getElementById(name);
      form.onsubmit = e => {
        e.preventDefault();
        let right = 0;
        if (blind) form.querySelectorAll("input").forEach(x => x.disabled = true);
        else questions.forEach((q, i) => {
          const fs = form.querySelector(`[data-i="${i}"]`), sel = form.querySelector(`input[name="${name}-${i}"]:checked`), v = sel ? +sel.value : -1;
          const ok = v === q.a; if (ok) right++;
          fs.classList.add(ok ? "right" : "wrong");
          const ex = fs.querySelector(".explain"); ex.hidden = false;
          ex.innerHTML = (ok ? "✓ Correct. " : `✗ The answer is “<span translate="no">${esc(q.options[q.a])}</span>”. `) + `<span translate="no">${esc(q.why || "")}</span>`;
          fs.querySelectorAll("input").forEach(x => x.disabled = true);
        });
        form.querySelector("button").remove();
        const choices = questions.map((q, i) => { const sel = form.querySelector(`input[name="${name}-${i}"]:checked`); return sel ? +sel.value : -1; });
        onDone(right / questions.length, form, choices);
      };
    });
    return html;
  }

  /* r: the server's answer {marks: right or wrong, answers (once passed): [{a, why}]} */
  function markAnswers(form, questions, r){
    questions.forEach((q, i) => {
      const fs = form.querySelector(`[data-i="${i}"]`), ok = r.marks[i], x = (r.answers || [])[i], ex = fs.querySelector(".explain");
      fs.classList.add(ok ? "right" : "wrong"); ex.hidden = false;
      ex.innerHTML = (ok ? "✓ Correct. " : x ? `✗ The answer is “<span translate="no">${esc(q.options[x.a])}</span>”. ` : `<span>✗ Not correct.</span> `) + (x ? `<span translate="no">${esc(x.why)}</span>` : "");
    });
  }

  /* ---------- attempts at a quiz or at the final exam (rules: Store.attempts) ----------
     A learner can leave a quiz or the exam at any time to look at the lessons: that uses no attempt. */
  const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
  /* Counts down in el until `until` (ms), then calls done. Stops by itself once el has left the page. */
  function countdown(el, until, done){
    const iv = setInterval(tick, 1000);
    function tick(){
      if (!document.body.contains(el)) return clearInterval(iv);
      const left = until - Date.now();
      if (left <= 0){ clearInterval(iv); done(); } else el.textContent = mmss(left);
    }
    tick();
  }
  /* The bar above a quiz or the exam: a way out, and which attempt this is (a: Store.attempts, null once passed). */
  const attemptBar = (back, leave, a, prev = "") => `<div class="att-bar">
      <a class="btn ghost small" href="${back}"><span aria-hidden="true">←</span> <span>${leave}</span></a>${prev}
      <span class="small muted">${a ? `<b class="att-n">${`Attempt {0} of {1}`.replace("{0}", a.used + 1).replace("{1}", Store.TRIES)}</b> · ` : ""}<span>Leaving before you submit does not use an attempt.</span></span>
    </div>`;
  const leftText = n => n === 1 ? "1 attempt left" : `{0} attempts left`.replace("{0}", n);
  /* Every attempt used: what to do meanwhile, and the time left. */
  const lockNotice = (what, until) => `<div class="notice bad att-lock" role="status">
      <b>${what === "exam" ? "You used your 3 attempts at the exam." : "You used your 3 attempts at this quiz."}</b>
      <span>Review the lessons, then try again in</span> <b class="att-cd" translate="no">${mmss(until - Date.now())}</b></div>`;
  /* The lessons of a chapter, to look at again during a quiz (all are open: a quiz opens once they are done). */
  const reviewLessons = (c, ci) => `<details class="card att-review"><summary><b>📖 <span>Review the lessons of this chapter</span></b></summary>
      <ul>${c.chapters[ci].lessons.map((l, li) => `<li><a href="#/lesson/${c.id}/${ci}/${li}" translate="no">${esc(l.title)}</a></li>`).join("")}</ul></details>`;

  /* A submitted quiz, shown again: every question with the learner's answer, right or wrong, and the explanation. */
  function quizReview(questions, picks){
    return `<div class="quiz-review">${questions.map((q, i) => { const v = picks[i], ok = v === q.a;
      return `<fieldset class="quiz-q ${ok ? "right" : "wrong"}" disabled><legend translate="no"><b>${i+1}. ${esc(q.q)}</b></legend>
        ${q.options.map((o, j) => `<label class="${j === q.a ? "is-answer" : ""}"><input type="radio" ${j === v ? "checked" : ""} disabled> <span translate="no">${esc(o)}</span></label>`).join("")}
        <div class="explain">${ok ? "✓ Correct. " : v < 0 ? `✗ <span>Not answered.</span> <span>The answer is</span> “<span translate="no">${esc(q.options[q.a])}</span>”. ` : `✗ The answer is “<span translate="no">${esc(q.options[q.a])}</span>”. `}<span translate="no">${esc(q.why || "")}</span></div>
      </fieldset>`; }).join("")}</div>`;
  }
  /* "1. 40% · 13 Dec 2026, 10:02": the learner's attempts at a quiz, newest last. */
  const attemptLog = log => log && log.length ? `<details class="att-log"><summary class="small"><span>Your attempts</span> (${log.length})</summary><ol>${log.map(e =>
      `<li><b class="${e.s >= 0.7 ? "ok-text" : ""}">${Math.round(e.s * 100)}%</b> <span class="muted small" translate="no">· ${new Date(e.t).toLocaleString(I18N.locale(), { day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" })}</span></li>`).join("")}</ol></details>` : "";

  function quizPage(id, ci, qi, fresh){
    const c = course(id); ci = +ci; qi = +(qi || 0);
    const ch = c && c.chapters && c.chapters[ci], qz = ch && Store.quizzesOf(ch)[qi];
    if (!qz) return otherLanguageCourse(id) || notFound();
    if (!canOpenChapter(c, ci)) return lockedPage(c);
    if (!Store.quizOpen(c, ci, qi)) return closedPage(c);
    const name = qz.title || "Quiz " + (qi + 1), key = Store.quizKey(ci, qi);
    setTitle("Quiz: " + name);
    const p = Store.courseProgress(id), wasPassed = (p.quizzes[key] || 0) >= 0.7;
    const a = Store.attempts(p, key);
    const top = head(`📝 ${esc(name)}`, "Score 70% or more to pass this quiz.", `<a href="#/academy">Academy</a> › <a href="#/course/${id}">${esc(c.title)}</a> › Chapter ${ci+1}`);
    // a new attempt: questions and answers in a new order. After a passing attempt it starts over: 3 new attempts.
    const again = resetFirst => { if (resetFirst) Store.resetAttempts(p, key); quizPage(id, ci, qi, true); scrollTo(0, 0); };
    const prev = prevLink(prevStep(c, ci, "quiz", qi)).replace('class="btn ghost prev-step"', 'class="btn ghost small prev-step"');
    const next = afterQuiz(c, ci, qi), more = next !== `#/course/${id}`;
    // the answers of the last attempt, kept until the next one (only while the quiz has the same number of questions)
    const saved = (p.answers || {})[key], hasSaved = saved && saved.picks && saved.picks.length === qz.questions.length;
    if (hasSaved && (!fresh || !a.left)){
      const ok = saved.score >= 0.7, locked = !a.left;
      render(top + `<div class="att-bar"><a class="btn ghost small" href="#/course/${id}"><span aria-hidden="true">←</span> <span>Back to course</span></a>${prev}</div>
        <div class="card att-last">
          <p class="att-last-h"><span>Your last attempt</span>: <b class="${ok ? "ok-text" : "bad-text"}">${Math.round(saved.score * 100)}%</b>
            — <span>${ok ? "Quiz passed!" : wasPassed ? "Below 70% this time." : "Not passed yet."}</span>${p.quizzes[key] > saved.score ? ` <span class="small muted">(<span>best</span> ${Math.round(p.quizzes[key] * 100)}%)</span>` : ""}</p>
          ${locked ? lockNotice("quiz", a.until) : ""}
          <div class="row">${wasPassed && more ? `<a class="btn" href="${next}">Continue</a>` : ""}
            <button type="button" class="${wasPassed ? "ghost " : ""}quiz-retry" ${locked ? "disabled" : ""}>Retry</button>
            <span class="small muted">${ok ? "You start again with 3 attempts." : a.left ? leftText(a.left) : ""}</span></div>
          ${attemptLog(saved.log)}
        </div>
        ${wasPassed && !more ? finishBox(c) : ""}
        ${reviewLessons(c, ci)}
        <h2 class="att-review-h">Your answers</h2>${quizReview(qz.questions, saved.picks)}`);
      bindFinish(c, false);
      const btn = app.querySelector(".quiz-retry");
      btn.onclick = () => again(ok);
      if (locked) countdown(app.querySelector(".att-cd"), a.until, () => { btn.disabled = false; const n = app.querySelector(".att-lock"); if (n) n.remove(); });
      return;
    }
    if (!a.left){
      render(top + lockNotice("quiz", a.until) + `<div class="row"><a class="btn ghost" href="#/course/${id}">Back to course</a>${prev}</div>` + reviewLessons(c, ci));
      return countdown(app.querySelector(".att-cd"), a.until, () => again(false));
    }
    const order = shuffled(qz.questions.map((_, i) => i));   // the questions in a new order; answers are saved by their place in the quiz
    const what = { kind:"quiz", course:id, lang:c.lang, key };
    if (!wasPassed) setTimeout(() => gemHint(what, "Pass this quiz to earn {0} Diamonds."));
    render(top + attemptBar(`#/course/${id}`, "Leave the quiz", a, prev) + `<p class="gm-hint" id="gemHint" hidden></p>` + reviewLessons(c, ci) +
      `<div>${quizForm(order.map(i => qz.questions[i]), (score, form, choices) => {
        const best = Math.max(score, p.quizzes[key] || 0), firstPass = score >= 0.7 && !wasPassed;
        p.quizzes[key] = best; track("quiz", { course:id, score:Math.round(score*100) });
        const picks = qz.questions.map(() => -1); order.forEach((i, k) => { picks[i] = choices[k]; });
        const t = Date.now();
        p.answers = p.answers || {};
        const before = p.answers[key] || {};
        p.answers[key] = { t, score, picks, log:[...(before.log || []), { t, s:score }].slice(-20), since:before.since || 0 };
        if (score < 0.7) Store.failAttempt(p, key); else Store.save();   // a retake after a pass counts too (from its reset)
        if (firstPass){ Store.rewardChapter(c, ci); if (c.published !== false) AXDiamonds.claim({ ...what, picks }); }
        const now = score >= 0.7 ? null : Store.attempts(p, key);
        const next = afterQuiz(c, ci, qi), more = next !== `#/course/${id}`;   // after the result: passing may open the next step
        const finish = score >= 0.7 && (firstPass || !more) ? finishBox(c) : "";   // the last step of the course: on to the exam
        form.insertAdjacentHTML("beforeend", `<div class="notice ${score>=0.7?'ok':'bad'}"><b>${Math.round(score*100)}%</b> — ${score>=0.7?'Quiz passed!':'Not quite. Review the lessons and try again.'}</div>
          ${now && !now.left ? lockNotice("quiz", now.until) : ""}
          ${finish}
          <div class="row">${score >= 0.7 && more && !finish ? `<a class="btn" href="${next}">Continue</a>` : ""}
          <a class="btn ghost" href="#/course/${id}">Back to course</a>
          <button type="button" class="ghost quiz-retry" ${now && !now.left ? "disabled" : ""}>Retry</button>
          <span class="small muted">${!now ? "You start again with 3 attempts." : now.left ? leftText(now.left) : ""}</span></div>`);
        bindFinish(c, true);
        const btn = form.querySelector(".quiz-retry");
        btn.onclick = () => again(!now);   // passed: the retry starts a new round of attempts
        if (now && !now.left) countdown(form.querySelector(".att-cd"), now.until, () => { btn.disabled = false; form.querySelector(".att-lock").remove(); });
      })}</div>`);
  }

  function examPage(id){
    const c = course(id); if (!c || !c.chapters) return otherLanguageCourse(id) || notFound();
    if (!Store.hasCourse(c)) return lockedPage(c);
    const p = Store.courseProgress(id);
    const qs = examQuestions(c).sort(() => Math.random() - .5);
    if (!qs.length || !allChaptersDone(c)){ location.hash = "#/course/" + id; return; }
    setTitle("Exam: " + c.title);
    const a = p.certifiedAt ? null : Store.attempts(p, "exam");   // once passed, no limit
    const top = head(`Final exam — ${esc(c.title)}`, `${qs.length} questions. 70% to pass.`, `<a href="#/course/${id}">${esc(c.title)}</a>`);
    if (mustConfirm()){   // the server issues no certificate before the account is confirmed (no attempt is used meanwhile)
      render(top + confirmBox("The final exam gives your certificate, which shows your confirmed name.") + `<div class="row"><a class="btn ghost" href="#/course/${id}">Back to course</a></div>`);
      return;
    }
    const again = () => { examPage(id); scrollTo(0, 0); };   // a new attempt: questions and answers in a new order
    const locked = until => {
      render(top + lockNotice("exam", until) + `<div class="row"><a class="btn ghost" href="#/course/${id}">Review the course</a></div>`);
      countdown(app.querySelector(".att-cd"), until, again);
    };
    if (a && !a.left) return locked(a.until);
    render(top + attemptBar(`#/course/${id}`, "Leave the exam", a) +
      (st().user ? "" : needUser("receive a certificate with your name")) +
      `<div>${quizForm(qs, async (score, form, choices) => {
        let pass = score >= 0.7, cert = null, fromServer = false;
        // signed-in members: the server checks the answers, counts the attempts and issues the certificate with an ID anyone can verify
        if (st().user && !serverCfg.offline){
          try {
            const r = await api("POST", "/api/certificate", { course:id, lang:c.lang, answers:qs.map((q, i) => ({ ...q.ref, a:choices[i] })) });
            score = r.score; pass = r.pass; cert = r.certificate; fromServer = true; gems(r.gems);
            if (Array.isArray(r.tries)) Store.failAttempt(p, "exam", r.tries);   // the server's times of the failed attempts
          } catch(err){
            if (err.status === 429 && err.data && Array.isArray(err.data.tries)){   // every attempt already used (e.g. on another device)
              Store.failAttempt(p, "exam", err.data.tries);
              const w = Store.attempts(p, "exam");
              return locked(w.left ? Date.now() + (err.data.wait || 0) * 1000 : w.until);
            }
            toast(err.message);
          }
        }
        if (!fromServer && !pass && !p.certifiedAt) Store.failAttempt(p, "exam");
        const first = pass && !p.certifiedAt, my = seq;
        if (first){ p.certifiedAt = cert ? cert.date : today(); p.exam = score; Store.addPoints(15, "exam passed"); track("exam_pass", { course:id }); }
        else if (pass) p.exam = Math.max(p.exam||0, score);
        if (cert) p.cert = cert.id;
        Store.save();
        const now = pass || !a ? null : Store.attempts(p, "exam");   // a is null when the course was already certified
        form.insertAdjacentHTML("beforeend", `<div class="notice ${pass?'ok':'bad'}"><b>${Math.round(score*100)}%</b> — ${pass ? "Congratulations, you passed!" : "Not passed this time. Review and try again."}</div>
          ${now && !now.left ? lockNotice("exam", now.until) : ""}
          ${pass ? `<a class="btn" href="#/certificate/${id}">View your certificate</a>` : `<div class="row"><a class="btn ghost" href="#/course/${id}">Back to course</a>
            <button type="button" class="ghost exam-retry" ${now && !now.left ? "disabled" : ""}>Retry</button>
            ${now && now.left ? `<span class="small muted">${leftText(now.left)}</span>` : ""}</div>`}`);
        if (first && still(my)) doneDialog(c);
        const btn = form.querySelector(".exam-retry");
        if (btn) btn.onclick = again;
        if (btn && now && !now.left) countdown(form.querySelector(".att-cd"), now.until, () => { btn.disabled = false; form.querySelector(".att-lock").remove(); });
      }, "Submit exam")}</div>`);
  }

  function certificatePage(id){
    const c = course(id), p = Store.prog(id);
    if (!c || !p || !p.certifiedAt) return otherLanguageCourse(id) || notFound();
    setTitle("Certificate");
    // a certificate shows the member's confirmed name: none for visitors, none before the account is confirmed
    // (one the server issued earlier stays valid)
    if (!st().user){
      render(head("Certificate", "", `<a href="#/course/${id}">${esc(c.title)}</a>`) + `<div class="notice"><span>Log in and confirm your name to receive your certificate: it shows your name and an ID anyone can check.</span>
        <a href="#/profile">Log in</a></div>`);
      return;
    }
    if (!p.cert && mustConfirm()){
      render(head("Certificate", "", `<a href="#/course/${id}">${esc(c.title)}</a>`) + confirmBox("Your certificate shows your confirmed name."));
      return;
    }
    const name = st().user.name;
    const certId = p.cert || "AX-" + id.toUpperCase().slice(0,4) + "-" + p.certifiedAt.replace(/-/g,"");
    const link = p.cert ? location.origin + "/#/verify/" + p.cert : "";
    const hasExam = examQuestions(c).length > 0;
    // A4 landscape when printed (js/certificate.js); the <style> leaves with the page, so other pages print as usual
    render(`<style>${AXCert.PAGE}</style>` + AXCert.html({ name, title:c.title, level:c.level,
        date:fmtDate(p.certifiedAt), hours:c.hours, id:certId, link, lang:c.lang || I18N.lang, gold:Store.unlocked("cert") }) + `
    <div class="row no-print" style="justify-content:center"><button type="button" id="cPdf">Download PDF</button><button type="button" class="ghost" onclick="print()">🖨 Print</button>
      <button type="button" class="ghost" id="cRev" hidden>★ <span>Review this course</span></button>
      ${link ? `<button type="button" class="ghost" id="copyLink">🔗 Copy the check link</button>` : ""}<a class="btn ghost" href="#/profile">My profile</a></div>
    ${!link && st().user && !serverCfg.offline ? `<div class="notice small no-print" style="max-width:40rem;margin:1rem auto">This certificate has no check link yet.
      ${hasExam ? `<a href="#/exam/${id}">Take the final exam again</a> to get one.` : `<button type="button" class="ghost small" id="getLink">Get a check link</button>`}</div>` : ""}`);
    const file = AXCert.fileName(name, c.title), my = seq;
    document.title = file;   // the name the browser suggests when the certificate is saved from its print window
    const dl = document.getElementById("cPdf");
    dl.onclick = async () => {
      dl.disabled = true;
      try { download(await AXCert.pdf(app.querySelector(".cert-wrap"), { title:file, link }), file + ".pdf"); }
      catch(err){ toast("The PDF could not be made. Use Print instead."); }
      finally { dl.disabled = false; }
    };
    const rv = document.getElementById("cRev");
    canReview(c).then(ok => { if (ok && still(my)){ rv.hidden = false; rv.onclick = () => reviewDialog(c, () => { rv.hidden = true; }); } });
    const cl = document.getElementById("copyLink");
    if (cl) cl.onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch(e){ prompt("Copy this link:", link); } };
    const gl = document.getElementById("getLink");
    if (gl) gl.onclick = async () => {
      try { const r = await api("POST", "/api/certificate", { course:id, lang:c.lang }); gems(r.gems); p.cert = r.certificate.id; Store.save(); certificatePage(id); }
      catch(err){ toast(err.message); }
    };
  }

  /* ---------- certificate check (public: employers open the link printed on a certificate) ---------- */
  function verifyPage(id){
    setTitle("Check a certificate");
    render(head("Check a certificate", "Enter the ID printed on an AUTOLAXY certificate to confirm it is genuine.") + `
      <form class="card row" id="vF" style="max-width:34rem">
        <input id="vId" required maxlength="20" placeholder="AX-XXXX-XXXX" aria-label="Certificate ID" value="${esc(id || "")}" style="flex:1;min-width:10rem;text-transform:uppercase">
        <button>Check</button></form>
      <div id="vOut" style="max-width:34rem;margin-top:1rem"></div>`);
    document.getElementById("vF").onsubmit = e => {
      e.preventDefault(); const v = document.getElementById("vId").value.trim().toUpperCase();
      if (v) location.hash = "#/verify/" + encodeURIComponent(v);
    };
    if (!id) return;
    const out = document.getElementById("vOut"), my = seq;
    out.innerHTML = `<p class="muted">Checking…</p>`;
    fetch("/api/verify/" + encodeURIComponent(id), { credentials:"same-origin" }).then(async r => {
      const j = await r.json().catch(() => ({}));
      if (!still(my)) return;
      const c = j.certificate;
      if (c) out.innerHTML = `<div class="notice ok" style="margin-top:0"><b>✓ This certificate is genuine.</b></div>
        <div class="card"><p class="small muted">Certificate ID <span class="mono" translate="no">${esc(c.id)}</span></p>
          <p style="font-size:1.25rem;margin:.3rem 0"><b translate="no">${esc(c.name)}</b></p><p>completed the course</p>
          <h3 translate="no">${esc(c.title)}</h3>
          <div class="tags"><span class="tag ${esc(String(c.level).toLowerCase())}">${esc(c.level)}</span><span class="tag">${c.hours} h</span></div>
          <p class="small">Issued ${fmtDate(c.date)}</p></div>`;
      else out.innerHTML = `<div class="notice bad" style="margin-top:0">${r.status === 429 ? esc(j.error) : "<b>No certificate has this ID.</b> Check the spelling, or ask the holder for the link."}</div>`;
    }).catch(() => { if (still(my)) out.innerHTML = `<div class="notice bad">Could not reach the server.</div>`; });
  }

  /* ---------- news ---------- */
  /* A news card, linking to the article's own page (/news/<id>, made by server/news.py for search engines).
     Titles and summaries come from admins, tools and feeds: escaped, and never machine-translated. */
  /* Each category has its colour (cc0…cc4 in style.css: label, filter, picture placeholder), from words in its name,
     otherwise from the sum of its characters. Same rule as _cc in server/news.py. */
  const NEWS_CC = [[/software|sdv|cyber|code|digital|connect/, 0], [/adas|autonom|driver|driving|sensor|lidar|radar/, 1],
    [/regulat|law|rule|standard|safety|norm|homolog/, 2], [/electric|ev\b|batter|charg|energy|hydrogen/, 3], [/industry|business|market|supply|manufactur/, 4]];
  const newsCC = cat => { const c = String(cat || "").toLowerCase(), hit = NEWS_CC.find(([re]) => re.test(c));
    return "cc" + (hit ? hit[1] : [...c].reduce((s, x) => s + x.codePointAt(0), 0) % 5); };
  const newsCover = n => n.image ? `<img class="nw-img" src="${esc(n.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<div class="nw-img nw-ph" aria-hidden="true"></div>`;
  const newsCat = n => `<span class="nw-cat">${esc(n.cat)}</span>`;
  const newsMeta = n => `<span class="nw-meta"><span>${fmtDate(n.date)}</span><span>${n.mins || 1} min read</span>${n.sample ? `<span class="tag">Sample</span>` : ""}</span>`;
  const newsText = (n, tag, summary) => `${newsCat(n)}<${tag} class="nw-hl" translate="no" lang="${esc(n.lang || "en")}">${esc(n.title)}</${tag}>
    ${summary ? `<p class="nw-sum" translate="no" lang="${esc(n.lang || "en")}">${esc(n.summary)}</p>` : ""}${newsMeta(n)}`;
  /* kind: "lead" (page 1, large), "side" (headline only, next to the lead) or "" (the grid) */
  function newsCard(n, kind = ""){
    const link = `class="nw-story ${kind ? "nw-" + kind : ""} ${newsCC(n.cat)}" href="/news/${esc(n.id)}"`;
    if (kind === "side") return `<a ${link}>${newsText(n, "h3", false)}</a>`;
    if (kind === "lead") return `<a ${link}>${newsCover(n)}<div class="nw-txt">${newsText(n, "h2", true)}</div></a>`;
    return `<a ${link}>${newsCover(n)}${newsText(n, "h3", true)}</a>`;
  }

  /* #/news?page=N&cat=C: NEWS_PER_PAGE articles a page (on page 1 the first one is the large lead card).
     Page and category live in the address, so links, Back and reloading keep them. */
  const NEWS_PER_PAGE = 12, NEWS_FIRST_PAGE = 13;   // 3 cards a row: page 1 = lead + 3 headlines + 9, the others 12
  const newsHref = (cat, page) => {
    const q = new URLSearchParams();
    if (cat) q.set("cat", cat);
    if (page > 1) q.set("page", page);
    return "#/news" + (q.toString() ? "?" + q : "");
  };
  /* Page numbers to show: the first, the last and two around the current one; null = "…". */
  function pageNumbers(page, pages){
    const keep = new Set([1, pages, page - 1, page, page + 1].filter(n => n >= 1 && n <= pages)), out = [];
    [...keep].sort((a, b) => a - b).forEach((n, i, all) => { if (i && n - all[i - 1] > 1) out.push(null); out.push(n); });
    return out;
  }
  /* ← Previous 1 2 … 9 Next → under the news and the courses; href(n) = the address of page n. */
  function pager(label, href, page, pages){
    if (pages < 2) return "";
    const link = (n, html) => `<a class="pg${n === page ? " on" : ""}" href="${esc(href(n))}"${n === page ? ` aria-current="page"` : ""}>${html}</a>`;
    return `<nav class="pager" aria-label="${esc(I18N.t(label))}">
      ${page > 1 ? link(page - 1, `<span aria-hidden="true">←</span> <span>Previous</span>`) : ""}
      ${pageNumbers(page, pages).map(n => n === null ? `<span class="pg gap" aria-hidden="true">…</span>` : link(n, n)).join("")}
      ${page < pages ? link(page + 1, `<span>Next</span> <span aria-hidden="true">→</span>`) : ""}
    </nav>`;
  }

  function newsPage(){
    setTitle("News");
    const list = newsFor(), cats = [...new Set(list.map(n => n.cat))];
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    const cat = cats.includes(q.get("cat")) ? q.get("cat") : "";
    const items = list.filter(n => !cat || n.cat === cat), pages = 1 + Math.max(0, Math.ceil((items.length - NEWS_FIRST_PAGE) / NEWS_PER_PAGE));
    const page = Math.min(pages, Math.max(1, parseInt(q.get("page"), 10) || 1));
    const from = page === 1 ? 0 : NEWS_FIRST_PAGE + (page - 2) * NEWS_PER_PAGE;
    const shown = items.slice(from, from + (page === 1 ? NEWS_FIRST_PAGE : NEWS_PER_PAGE));
    // Page 1: the lead story with the next three headlines beside it, then the grid. Other pages: the grid only.
    const grid = list => list.length ? `<div class="nw-grid">${list.map(n => newsCard(n)).join("")}</div>` : "";
    const side = page === 1 ? shown.slice(1, 4) : [];
    const cards = !shown.length ? "" : page === 1 ? `<div class="nw-front${side.length ? "" : " solo"}">${newsCard(shown[0], "lead")}
        ${side.length ? `<div class="nw-side">${side.map(n => newsCard(n, "side")).join("")}</div>` : ""}</div>` + grid(shown.slice(4))
      : grid(shown);
    render(`<div class="nw-list">` + head("Automotive News & Trends", "Electric vehicles, autonomous driving, ADAS, software and regulations.") + `
      ${cats.length > 1 ? `<nav class="nw-tabs" aria-label="Categories">${["", ...cats].map(c =>
        `<a class="${c ? newsCC(c) : "cc-all"}${c === cat ? " on" : ""}" href="${esc(newsHref(c, 1))}"${c === cat ? ` aria-current="page"` : ""}>${c ? esc(c) : "All"}</a>`).join("")}</nav>` : ""}
      <div id="list">${!items.length ? `<p class="nw-empty">No news yet. Come back soon.</p>`
        : cards + pager("News pages", n => newsHref(cat, n), page, pages)}</div>${items.length ? AXGems.newsAd(serverCfg.ads) : ""}</div>`);
  }

  function aiError(err){
    return `<div class="notice bad">Could not reach the local AI (Ollama). Make sure Ollama is running on this computer and a model is installed, e.g. <span class="mono">ollama pull qwen3.5:0.8b</span>. <span class="small muted">(${esc(err.message)})</span></div>`;
  }

  /* ---------- simulators ---------- */
  /* Edited in the admin site (admin.html#/sims, server/sims.py). The file runs in a sandboxed frame without a box of its
     own: js/sim-frame.js tells its height (unless the admin set one) and the badges it gives (SIM_FLAGS, js/store.js). */
  const SIM_FLAGS = ["canFault", "evRun", "diagClear", "gatewayDone", "archFeature", "fusaAll", "adasRun", "autosarGen"];
  const simTags = s => `${accessTag(s, !s.free, Store.hasSim(s))}${!s.free && Store.hasSim(s) && !Store.isPremium() ? ` <span class="tag ok">Unlocked</span>` : ""}${s.published ? "" : ` <span class="tag">Hidden</span>`}`;
  function simulatorsPage(){
    setTitle("Simulators");
    const list = AX.sims || [];
    render(head("Automotive Simulators", "Instead of only watching videos, interact with automotive systems — without expensive equipment.") + (list.length
      ? `<div class="grid">${list.map(s => `<a class="card sim-card ${s.image ? "has-img" : ""}" href="#/sim/${esc(s.id)}">
          ${s.image ? `<img class="sim-card-img" src="${esc(s.image)}" alt="" loading="lazy">` : ""}
          <span class="icon" aria-hidden="true">${esc(s.icon)}</span><h3>${simText(s, "title")}</h3><div class="tags">${simTags(s)}</div><p>${simText(s, "desc")}</p></a>`).join("")}</div>`
      : `<div class="card"><p class="muted">No simulator is available yet. Come back soon.</p></div>`));
  }
  function simPage(id){
    const s = (AX.sims || []).find(x => x.id === id);
    if (!s) return notFound();
    setTitle(simText(s, "title", false));
    const title = `<span aria-hidden="true">${esc(s.icon)}</span> ${simText(s, "title")}`, crumbs = `<a href="#/simulators">Simulators</a>`;
    const intro = simText(s, "intro") || simText(s, "desc");
    if (!Store.hasSim(s)){
      render(head(title, simText(s, "desc"), crumbs) + `<div class="notice"><span>This is a Premium simulator. Unlock it to use it as often as you like.</span></div><div class="row">${AXGems.offer("sim", s.id, true)}${selling() ? `<a class="btn ghost" href="#/pricing">Open everything</a>` : ""}</div>`);
      return;
    }
    // Premium files are checked by the server too: it needs the account
    if (!s.free && !st().user){
      render(head(title, intro, crumbs) + `<div class="notice"><span>The Premium simulators need an account.</span> <a href="#/profile">Log in</a></div>`);
      return;
    }
    if (!(s.langs || []).length){
      render(head(title, intro, crumbs) + `<div class="notice">This simulator has no file yet.</div>`);
      return;
    }
    // the title and the simulator appear together, when the simulator is ready (js/sim-frame.js); until then, a loading sign
    render(`<div class="sim-page wait" id="simBox" aria-busy="true"><p class="sim-load" role="status">Loading…</p><div class="sim-in">` + head(title, intro, crumbs) + (s.published ? "" : `<div class="notice small">This simulator is hidden: only admins can open it.</div>`) +
      `<iframe class="sim-embed" id="simFrame" title="${esc(simText(s, "title", false))}" sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock"
        referrerpolicy="same-origin" style="height:${s.height > 0 ? s.height : 600}px"></iframe></div></div>`);
    const frame = document.getElementById("simFrame"), my = seq;
    let late = 0;
    const show = () => {
      clearTimeout(late); const box = document.getElementById("simBox");
      if (!still(my) || !box || !box.classList.contains("wait")) return;
      box.classList.remove("wait"); box.removeAttribute("aria-busy"); box.querySelector(".sim-load").remove();
    };
    const onMsg = e => {
      const d = e.source === frame.contentWindow && e.data;
      if (!d) return;
      if (d.autolaxy === "height" && !(s.height > 0)){ const h = Math.round(+d.height); if (h > 0) frame.style.height = Math.min(Math.max(h, 150), 6000) + "px"; }
      if (d.autolaxy === "ready") show();
      if (d.autolaxy === "flag" && SIM_FLAGS.includes(d.name) && !st().flags[d.name]){ st().flags[d.name] = true; Store.save(); }
    };
    const onTheme = () => { if (frame.contentWindow) frame.contentWindow.postMessage({ autolaxy:"theme", theme:AXTheme.get() }, "*"); };
    addEventListener("message", onMsg); addEventListener("ax-theme", onTheme);
    cleanup = () => { clearTimeout(late); removeEventListener("message", onMsg); removeEventListener("ax-theme", onTheme); };
    (s.free ? Promise.resolve() : Store.flush().catch(() => {})).then(() => {
      if (!still(my)) return;
      frame.src = `${s.src}&lang=${encodeURIComponent(I18N.lang)}&theme=${AXTheme.get()}`;
      frame.onload = show;              // a page without the script: an error, "log in"
      late = setTimeout(show, 4000);    // a very slow file: the page is shown anyway, the simulator follows
      track("sim_open", { sim:id });
    });
  }

  /* ---------- community ---------- */
  /* Communities that members join, posts (questions, discussions, news, resources, projects) and their answers, votes,
     follows, reports, and the review of posts with links (server/community.py). Admins moderate in admin.html#/community. */
  const CM_KINDS = [["question", "❓", "Question"], ["discussion", "💬", "Discussion"], ["news", "📰", "News & updates"],
    ["resource", "📎", "Resource"], ["project", "🚀", "Project"], ["announcement", "📣", "Announcement"]];
  const cmKind = k => CM_KINDS.find(x => x[0] === k) || CM_KINDS[1];
  const CM_REASONS = [["offensive", "Offensive or hateful language"], ["spam", "Spam or advertising"], ["harassment", "Harassment or a personal attack"],
    ["misinformation", "False or dangerous information"], ["offtopic", "Off-topic"], ["other", "Something else"]];
  const CM_RULES = ["Be respectful: no insults, hate speech or personal attacks.", "Stay on topic: vehicles, engineering, learning and careers.",
    "No advertising or spam. Posts with links are checked by an admin before they are shown.", "Share knowledge you can stand behind, and name your sources.",
    "Never post personal data, yours or anyone else's.", "Report posts that break these rules: an admin will look at them."];
  const CM_LEVELS = [[0, "Newcomer"], [20, "Contributor"], [100, "Expert"], [300, "Mentor"]];   // as community.LEVELS
  // links in a text: the same rule as community.LINK_RE (a post with one waits for an admin)
  const CM_TLDS = "com|net|org|io|co|info|biz|me|ly|gg|xyz|app|dev|site|online|shop|store|link|click|top|live|pro|club|ru|cn|de|fr|es|it|nl|pl|uk|us|eu|tk|ml|ga|cf|in|tv|cc|ws|to|so|ai|ma|dz|tn|eg|sa|ae|tr|br|mx|ar|ca|au|jp|kr";
  const CM_LINK = new RegExp(`(?:https?://|www\\.)[^\\s<>"']+|(?<![\\w@.-])(?:[a-z0-9-]{1,63}\\.)+(?:${CM_TLDS})(?![\\w-])|[\\w.+-]+@(?:[a-z0-9-]{1,63}\\.)+(?:${CM_TLDS})(?![\\w-])`, "gi");
  let cmData = null;   // the last overview (communities, my standing, rules)
  const cmLoad = () => api("GET", "/api/community").then(r => (cmData = r));
  const cmSpace = id => (cmData && cmData.spaces.find(s => s.id === id)) || null;
  const spaceText = (s, k) => { const l = I18N.lang, v = l !== "en" && s.texts && s.texts[l] && s.texts[l][k]; return v || s[k]; };
  const spaceName = s => s ? `<span translate="no">${esc(spaceText(s, "name"))}</span>` : "";
  const agoT = t => {
    const s = Date.now() / 1000 - t, rtf = new Intl.RelativeTimeFormat(I18N.locale(), { numeric:"auto" });
    for (const [u, n] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]])
      if (s >= n) return rtf.format(-Math.floor(s / n), u);
    return rtf.format(0, "second");
  };
  const when = t => `<time datetime="${new Date(t * 1000).toISOString()}" title="${esc(new Date(t * 1000).toLocaleString(I18N.locale()))}">${esc(agoT(t))}</time>`;
  const hue = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const avatar = (name, key, big) => `<span class="cm-av${big ? " big" : ""}" style="--h:${hue(key || name)}" aria-hidden="true">${esc((String(name || "?").trim()[0] || "?").toUpperCase())}</span>`;
  /* the author: a member's username (a link to their page) with their level; the staff (admins, editors) sign as the
     AUTOLAXY team, without a name; a member may post as an anonymous member (server/community.py _actor). Admins also
     get realName, to moderate. */
  const who = (p, withAv = true) => {
    const av = !withAv ? "" : p.team ? `<span class="cm-av team" aria-hidden="true"><img src="/assets/favicon.png" alt="" width="18" height="18"></span>`
      : p.anon ? `<span class="cm-av anon" aria-hidden="true">?</span>` : avatar(p.author, p.ah);
    const name = p.team ? `<b class="cm-team">AUTOLAXY team</b>` : p.anon ? `<b class="cm-anon">Anonymous member</b>`
      : p.ah ? `<a href="#/member/${esc(p.ah)}" translate="no">${esc(p.author)}</a>` : `<b translate="no">${esc(p.author)}</b>`;
    return `<span class="cm-who${p.team ? " team" : ""}">${av}${name}${p.realName ? `<span class="small muted cm-real" translate="no" title="${esc(I18N.t("Only the admins see who wrote it."))}">(${esc(p.realName)})</span>` : ""}
      ${p.team || p.anon ? "" : p.level ? `<span class="cm-badge lv-${esc(p.level.toLowerCase())}" title="${esc(I18N.t("{0} reputation points").replace("{0}", p.rep))}">${esc(p.level)}</span>` : ""}</span>`;
  };
  const statusTag = p => p.status === "pending" ? `<span class="tag cm-pending">⏳ Waiting for review</span>` : p.status === "removed" ? `<span class="tag cm-removed">Removed by an admin</span>` : "";

  /* A post's text: paragraphs, **bold**, `code`, ```code blocks``` and links (https://… and www.…). Posts with links
     are only shown to everyone after an admin approved them; the links get rel="nofollow ugc". */
  function postHtml(text){
    const parts = String(text || "").split(/```[^\n]*\n?([\s\S]*?)(?:```|$)/);
    return parts.map((part, i) => {
      if (i % 2) return part.trim() ? `<pre class="cm-code"><code>${esc(part.replace(/\n$/, ""))}</code></pre>` : "";
      return part.split(/\n{2,}/).map(p => p.trim()).filter(Boolean).map(p => {
        let h = esc(p).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
        h = h.replace(/(^|[\s(])((?:https?:\/\/|www\.)[^\s<]+?)(?=[.,;:!?)]*(?:\s|$|<))/g, (m, pre, url) =>
          `${pre}<a href="${url.startsWith("www.") ? "https://" + url : url}" target="_blank" rel="nofollow ugc noopener noreferrer">${url}</a>`);
        return `<p>${h.replace(/\n/g, "<br>")}</p>`;
      }).join("");
    }).join("");
  }
  const hasLink = text => { CM_LINK.lastIndex = 0; return CM_LINK.test(text); };
  const linkNote = () => cmData && cmData.linkReview && !(cmData.me && cmData.me.trusted) && !(cmData.admin)
    ? `<p class="small cm-linknote" hidden>🔗 Your text contains a link. To keep the community safe, an admin checks posts with links before everyone can see them.</p>` : "";
  function watchLinks(field, note){
    if (!note) return;
    const check = () => { note.hidden = !hasLink(field.value); };
    field.addEventListener("input", check); check();
  }
  const levelBar = pts => {
    const i = CM_LEVELS.reduce((k, l, j) => pts >= l[0] ? j : k, 0), next = CM_LEVELS[i + 1];
    return next ? `<div class="cm-lvbar" role="progressbar" aria-valuemin="${CM_LEVELS[i][0]}" aria-valuemax="${next[0]}" aria-valuenow="${pts}"><span style="width:${Math.round((pts - CM_LEVELS[i][0]) / (next[0] - CM_LEVELS[i][0]) * 100)}%"></span></div>
      <p class="small muted">${esc(I18N.t("{0} more points to {1}").replace("{0}", next[0] - pts).replace("{1}", I18N.t(next[1])))}</p>` : "";
  };
  const mutedNotice = () => {
    const m = cmData && cmData.me && cmData.me.muted;
    if (!m) return "";
    if (m.readOnly) return `<div class="notice"><b>You can read the community.</b> <span>Your account can only read: you can learn, but not post, comment, like or review.</span></div>`;
    return `<div class="notice bad"><b>You cannot post in the community at the moment.</b>
      ${m.until ? `<span>${esc(I18N.t("Until {0}").replace("{0}", new Date(m.until * 1000).toLocaleString(I18N.locale(), { dateStyle:"medium", timeStyle:"short" })))}</span>` : ""}
      ${m.reason ? `<br><span class="small">Reason:</span> <span class="small" translate="no">${esc(m.reason)}</span>` : ""}</div>`;
  };
  const canPost = () => st().user && cmData && cmData.me && !cmData.me.muted;

  /* the community rules: the admin's own (admin.html#/community?tab=settings), else the built-in ones in the visitor's language */
  const rulesList = () => { const own = cmData && cmData.rules.length;
    return `<ol class="cm-rules"${own ? ` translate="no"` : ""}>${(own ? cmData.rules : CM_RULES).map(r => `<li>${esc(own ? r : I18N.t(r))}</li>`).join("")}</ol>`; };
  // the rules and how reputation works, folded: there when someone wants them, out of the way otherwise
  const goodToKnow = space => `<div class="card cm-know"><h3>Good to know</h3>
      <details><summary>Community rules</summary>${rulesList()}
        ${space && space.rules ? `<p class="small"><b>${esc(I18N.t("In {0}").replace("{0}", spaceText(space, "name")))}</b></p><p class="small" style="white-space:pre-wrap" translate="no">${esc(space.rules)}</p>` : ""}</details>
      <details><summary>How reputation works</summary>
        <ul class="small cm-how"><li>${esc(I18N.t("Post published: +{0}").replace("{0}", cmData.rep.thread))}</li><li>${esc(I18N.t("Answer published: +{0}").replace("{0}", cmData.rep.reply))}</li>
          <li>${esc(I18N.t("Each upvote you receive: +{0}").replace("{0}", cmData.rep.vote))}</li><li>${esc(I18N.t("Answer accepted: +{0}").replace("{0}", cmData.rep.accepted))}</li></ul>
        <p class="small muted">Newcomer → Contributor (20) → Expert (100) → Mentor (300)</p></details></div>`;

  /* the side column: my standing, the top members, the rules */
  function cmSide(space){
    const me = cmData.me;
    return `
      ${me ? `<div class="card"><h3>Your reputation</h3>
        <div class="cm-me">${avatar(st().user.name, me.h, true)}<div><b class="cm-rep">${me.rep}</b> <span class="small muted">points</span><br>
          <span class="cm-badge lv-${esc(me.level.toLowerCase())}">${esc(me.level)}</span></div></div>
        ${levelBar(me.rep)}
        ${me.pending ? `<p class="small cm-wait">⏳ ${esc(I18N.t(me.pending === 1 ? "1 of your posts is waiting for review." : "{0} of your posts are waiting for review.").replace("{0}", me.pending))}</p>` : ""}
        <a class="small" href="#/member/${esc(me.h)}">My community page →</a></div>` : ""}
      ${cmData.top.length ? `<div class="card"><h3>Top contributors</h3><ol class="cm-top">${cmData.top.map(p =>
        `<li>${who({ ...p, team:false })}<span class="small muted">${p.rep} pts</span></li>`).join("")}</ol></div>` : ""}
      ${goodToKnow(space)}`;
  }

  /* propose a new community: a name, an emoji and one sentence; an admin opens it */
  const CM_EMOJIS = ["💬", "🚗", "🏎️", "🔋", "⚡", "🔌", "🧩", "💻", "🛠️", "📡", "🤖", "🛰️", "🚀", "📚", "🎓", "💼", "🌍", "🔧", "🧪", "🛞"];
  function proposeDialog(after){
    const d = document.createElement("dialog");
    d.className = "cm-dialog";
    d.innerHTML = `<form id="ppF"><h2>Propose a community</h2>
      <p class="small muted">An admin checks it before it opens. You will get a notification.</p>
      <label for="ppName">Name</label><input id="ppName" required minlength="3" maxlength="60">
      <label for="ppDesc">What is it about?</label><input id="ppDesc" required minlength="10" maxlength="240">
      <fieldset class="cm-emo"><legend>Emoji</legend>${CM_EMOJIS.map((e, i) =>
        `<label><input type="radio" name="icon" value="${e}" ${i ? "" : "checked"}><span>${e}</span></label>`).join("")}</fieldset>
      <div class="row" style="margin-top:1rem;justify-content:flex-end"><button type="button" class="ghost" id="ppNo">Cancel</button><button id="ppYes">Send the proposal</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener("close", () => d.remove());
    d.querySelector("#ppNo").onclick = () => d.close();
    d.querySelector("#ppF").onsubmit = async e => {
      e.preventDefault(); const b = d.querySelector("#ppYes"); b.disabled = true;
      try { await api("POST", "/api/community/propose", { name:d.querySelector("#ppName").value.trim(), icon:d.querySelector("[name=icon]:checked").value, desc:d.querySelector("#ppDesc").value.trim() });
        d.close(); toast(I18N.t("Thank you! An admin will look at your proposal.")); await cmLoad(); after(); }
      catch(err){ toast(err.message); b.disabled = false; }
    };
    d.showModal(); d.querySelector("#ppName").focus();
  }
  async function joinSpace(id, btn){
    if (!st().user){ location.hash = "#/profile"; return; }
    btn.disabled = true;
    try { cmData = await api("POST", "/api/community/join", { space:id }); const s = cmSpace(id); toast(I18N.t(s && s.joined ? "You joined this community." : "You left this community.")); return s; }
    catch(err){ toast(err.message); }
    finally { btn.disabled = false; }
  }
  /* the members of a community hear of its new posts (the bell, "fpost"); each one can mute a community they belong to */
  const quietBtn = s => st().user && s.joined && s.status !== "pending" ? `<button type="button" class="ghost small cm-quiet${s.quiet ? " off" : ""}" data-quiet="${esc(s.id)}" aria-pressed="${!!s.quiet}"
      title="${esc(I18N.t(s.quiet ? "You get no notification of the new posts here. Press to get them again." : "You get a notification when someone posts here. Press to mute this community."))}">${s.quiet ? "🔕 Muted" : "🔔 Notifications on"}</button>` : "";
  async function quietSpace(id, btn){
    const s = cmSpace(id);
    if (!s) return;
    btn.disabled = true;
    try {
      s.quiet = (await api("POST", "/api/community/quiet", { space:id, quiet:!s.quiet })).quiet;
      toast(I18N.t(s.quiet ? "Muted: no notifications of new posts in this community." : "You will be notified of new posts in this community."));
      return true;
    } catch(err){ toast(err.message); }
    finally { btn.disabled = false; }
  }
  const joinBtn = s => s.status !== "active" ? "" : s.builtin ? (st().user ? `<span class="tag free cm-member" title="${esc(I18N.t("Every member belongs to News & Announcements."))}">✓ You are a member</span>` : "") : `<button type="button" class="${s.joined ? "ghost " : ""}small cm-join" data-join="${esc(s.id)}" aria-pressed="${s.joined}">${s.joined ? "✓ Joined" : "＋ Join"}</button>`;
  // a community in the list of the community page: one line, the whole of it opens the community
  const spaceChip = s => `<a class="cm-schip cc${s.color % 10}" href="#/space/${esc(s.id)}">
      <span class="cm-space-ic" aria-hidden="true">${esc(s.icon)}</span>
      <span class="cm-schip-txt"><b>${spaceName(s)}</b><small>${s.status === "pending" ? esc(I18N.t("Waiting for approval")) : esc(I18N.t(s.threads === 1 ? "1 post" : "{0} posts").replace("{0}", s.threads))}</small></span>
      ${!canRead(s) ? `<span class="cm-joined cm-muted" title="${esc(I18N.t("Only members read its posts"))}" aria-label="${esc(I18N.t("Only members read its posts"))}">🔒</span>` : ""}
      ${s.joined && s.quiet ? `<span class="cm-joined cm-muted" title="${esc(I18N.t("Muted"))}" aria-label="${esc(I18N.t("Muted"))}">🔕</span>` : ""}
      ${s.joined ? `<span class="cm-joined" title="${esc(I18N.t("You are a member"))}" aria-label="${esc(I18N.t("You are a member"))}">✓</span>` : ""}</a>`;

  /* Only the members who joined a community post and answer in it (admins everywhere); its posts are read by its members,
     and by everyone else only when the admins leave it open (server/community.py _readable, _may_post_in). */
  const canRead = s => !!(s && (s.builtin || s.open || s.joined || (cmData && cmData.admin)));
  const postsIn = s => !!(s && s.status === "active" && (cmData.admin || (s.post !== "admins" && (s.joined || s.builtin))));
  const joinFirst = (s, what) => `<div class="notice cm-joinfirst"><span>${esc(I18N.t(what))}</span> ${joinBtn(s)}</div>`;
  /* the box at the top of the list: start a post from where you are reading (the title goes on to the full form) */
  const quickBox = space => !st().user ? needUser("post") : cmData.me && cmData.me.muted ? mutedNotice()
    : space && space.status === "active" && space.post !== "admins" && !postsIn(space) ? joinFirst(space, "Join this community to post in it.")
    : space && !postsIn(space) ? ""
    : `<form class="cm-quick" id="cmQuick">${avatar(st().user.name, cmData.me && cmData.me.h)}
        <label for="cmQuickT" class="sr-only">Title of your post</label>
        <input id="cmQuickT" maxlength="140" autocomplete="off" placeholder="${esc(I18N.t("Ask a question or share something…"))}">
        <button>Create a post</button></form>`;
  function bindQuick(space){
    const f = document.getElementById("cmQuick");
    if (f) f.onsubmit = e => { e.preventDefault();
      const q = new URLSearchParams(); const t = f.cmQuickT.value.trim();
      if (t) q.set("title", t); if (space) q.set("space", space.id);
      location.hash = "#/community/new" + (q.toString() ? "?" + q : ""); };
  }

  /* the list of posts: one row of search, type and order; "my communities" when the member joined some */
  function cmFeed(el, fixed, my){
    const f = { q:"", kind:"", sort:"latest", joined:"" };
    let page = 1, items = [], total = 0;
    const mine = !fixed && cmData && cmData.spaces.some(s => s.joined);
    el.innerHTML = `
      ${mine ? `<div class="cm-seg" role="group" aria-label="Show"><button type="button" class="on" data-j="" aria-pressed="true">All communities</button><button type="button" data-j="1" aria-pressed="false">My communities</button></div>` : ""}
      <div class="cm-bar"><input type="search" id="cmQ" placeholder="Search the community" aria-label="Search the community">
        <select id="cmKind" aria-label="Type of post"><option value="">All types</option>${CM_KINDS.filter(k => k[0] !== "announcement").map(([k, ic, t]) => `<option value="${k}">${ic} ${t}</option>`).join("")}</select>
        <select id="cmSort" aria-label="Sort"><option value="latest">Latest activity</option><option value="top">Most upvoted</option><option value="new">Newest</option><option value="unanswered">Unanswered questions</option></select></div>
      <div id="cmList" aria-live="polite"><p class="muted">Loading…</p></div><div id="cmMore"></div>`;
    const list = document.getElementById("cmList"), more = document.getElementById("cmMore");
    async function load(reset){
      if (reset){ page = 1; items = []; }
      const qs = new URLSearchParams({ ...f, page, ...(fixed || {}) });
      [...qs.keys()].forEach(k => { if (!qs.get(k)) qs.delete(k); });
      try {
        const r = await api("GET", "/api/community/feed?" + qs);
        if (!still(my)) return;
        items = reset ? r.threads : items.concat(r.threads); total = r.total;
        draw();
      } catch(err){ if (still(my)) list.innerHTML = `<div class="notice bad">Could not load the discussions. Is the AUTOLAXY server running?</div>`; }
    }
    function draw(){
      const filtered = f.q || f.kind || f.joined || f.sort === "unanswered";
      list.innerHTML = items.map(cmCard).join("") || `<div class="cm-empty"><p class="muted">${filtered ? "No post matches." : "No discussions here yet. Start one!"}</p></div>`;
      more.innerHTML = items.length < total ? `<p style="text-align:center"><button type="button" class="ghost" id="cmMoreBtn">${esc(I18N.t("Show more ({0})").replace("{0}", total - items.length))}</button></p>` : "";
      const m = document.getElementById("cmMoreBtn"); if (m) m.onclick = () => { page++; load(false); };
    }
    let timer;
    document.getElementById("cmQ").oninput = e => { clearTimeout(timer); timer = setTimeout(() => { f.q = e.target.value.trim(); load(true); }, 250); };
    document.getElementById("cmKind").onchange = e => { f.kind = e.target.value; load(true); };
    document.getElementById("cmSort").onchange = e => { f.sort = e.target.value; load(true); };
    el.querySelectorAll("[data-j]").forEach(b => b.onclick = () => { f.joined = b.dataset.j;
      el.querySelectorAll("[data-j]").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); load(true); });
    load(true);
  }
  /* A team post about a new or changed course or simulator (server: community.announce), written in the visitor's
     language; null for every other post, and once an admin has edited it (their text is shown). */
  const AUTO = { "course-new":["New course: {0}", "A new course is now available in the Academy.", "Open the course"],
    "course-update":["Course updated: {0}", "This course has new or improved content.", "Open the course"],
    "sim-new":["New simulator: {0}", "A new simulator is ready to try.", "Open the simulator"],
    "sim-update":["Simulator updated: {0}", "This simulator has been improved.", "Open the simulator"] };
  // what an announcement of a changed course lists (server: community.course_changes), each with a link to it
  const AUTO_ITEM = { chapter:"New chapter: {0}", lesson:"New lesson: {0}", lang:"Now available in {0}" };
  function autoText(t){
    const a = t.auto, x = a && AUTO[a.type + "-" + a.event];
    if (!x) return null;
    const pick = o => (o && (o[I18N.lang] || o.en || Object.values(o)[0])) || "";
    const langName = l => { try { return new Intl.DisplayNames([I18N.locale()], { type:"language" }).of(l); } catch(e){ return l; } };   // "francés", "Französisch": each language's own way
    const cid = encodeURIComponent(a.id);
    const items = (a.items || []).filter(it => AUTO_ITEM[it.k]).map(it => ({ in:!!it.in,
      text:I18N.t(AUTO_ITEM[it.k]).replace("{0}", it.k === "lang" ? langName(it.l) : pick(it.t)),
      href:it.k === "lesson" ? `#/lesson/${cid}/${it.ci}/${it.li}` : it.k === "chapter" ? `#/course/${cid}` : "" }));
    return { title:I18N.t(x[0]).replace("{0}", pick(a.names)), line:I18N.t(x[1]), desc:pick(a.descs), button:I18N.t(x[2]), items,
      href:(a.type === "course" ? "#/course/" : "#/sim/") + cid };
  }
  const autoBody = au => `<p>${esc(au.line)}</p>
    ${au.items.length ? `<ul class="cm-auto-list">${au.items.map(it => `<li class="${it.in ? "in" : ""}">${it.href ? `<a href="${it.href}">${esc(it.text)}</a>` : esc(it.text)}</li>`).join("")}</ul>` : ""}
    ${au.desc ? `<p>${esc(au.desc)}</p>` : ""}<p><a class="btn small" href="${au.href}">${esc(au.button)} →</a></p>`;
  function cmCard(t){
    const s = cmSpace(t.space), [, ic, kind] = cmKind(t.kind), au = autoText(t);
    return `<article class="cm-card${t.pinned ? " pinned" : ""}${t.status !== "published" ? " held" : ""}">
      <div class="cm-card-main">
        <div class="cm-card-top">${s ? `<a class="cm-chip cc${s.color % 10}" href="#/space/${esc(s.id)}"><span aria-hidden="true">${esc(s.icon)}</span> ${spaceName(s)}</a>` : ""}
          <span class="cm-kind k-${esc(t.kind)}"><span aria-hidden="true">${ic}</span> ${kind}</span>
          ${t.pinned ? `<span class="tag cm-pin">📌 Pinned</span>` : ""}${t.locked ? `<span class="tag">🔒 Closed</span>` : ""}${t.answered ? `<span class="tag free">✓ Answered</span>` : ""}${statusTag(t)}</div>
        <h3 class="cm-title"><a href="#/thread/${esc(t.id)}" translate="no">${esc(au ? au.title : t.title)}</a></h3>
        ${au ? `<p class="cm-ex" translate="no">${esc(au.items.length ? au.items.slice(0, 3).map(it => it.text).join(" · ") + (au.items.length > 3 ? " …" : "") : au.desc || au.line)}</p>` : t.excerpt ? `<p class="cm-ex" translate="no">${esc(t.excerpt)}</p>` : ""}
        <div class="cm-card-foot">${who(t)}<span class="muted small">${when(t.t)}</span>
          ${t.tags.length ? `<span class="cm-tags" translate="no">${t.tags.map(g => `<span>#${esc(g)}</span>`).join("")}</span>` : ""}
          <span class="cm-card-stats"><span><b>${t.votes}</b> <small>${t.votes === 1 ? "vote" : "votes"}</small></span>
            <span class="${t.answered ? "ok" : ""}"><b>${t.replies}</b> <small>${t.replies === 1 ? "answer" : "answers"}</small></span></span></div>
      </div></article>`;
  }

  function communityPage(){
    setTitle("Community");
    const my = seq;
    render(head("Automotive Community", "Ask questions, share projects and help others. Earn reputation points for every contribution.") + `<div id="cmBody"><p class="muted">Loading…</p></div>`);
    cmLoad().then(() => { if (still(my)) draw(); })
      .catch(() => { if (still(my)) document.getElementById("cmBody").innerHTML = `<div class="notice bad">Could not load the discussions. Is the AUTOLAXY server running?</div>`; });
    function draw(){
      const s = cmData.stats, live = cmData.spaces.filter(x => x.status !== "archived");
      document.getElementById("cmBody").innerHTML = `
        <div class="cm-stats"><span><b>${s.members}</b> members</span><span><b>${s.threads}</b> discussions</span><span><b>${s.replies}</b> answers</span></div>
        <section class="cm-explore" aria-labelledby="cmExH"><div class="cm-strip-head"><h2 id="cmExH" class="cm-h">Communities</h2>
            ${cmData.proposals && canPost() ? `<button type="button" class="ghost small" id="cmProp">＋ Propose a community</button>` : ""}</div>
          <div class="cm-schips">${live.map(spaceChip).join("")}</div></section>
        <div class="split cm-split"><section aria-label="Discussions">${quickBox(null)}<div id="cmFeed"></div></section>
          <aside class="cm-side">${cmSide(null)}</aside></div>`;
      const p = document.getElementById("cmProp"); if (p) p.onclick = () => proposeDialog(draw);
      bindQuick(null);
      cmFeed(document.getElementById("cmFeed"), null, my);
    }
  }

  function spacePage(id){
    setTitle("Community");
    const my = seq;
    render(head("…", "", `<a href="#/community">Community</a>`) + `<p class="muted">Loading…</p>`);
    cmLoad().then(() => {
      if (!still(my)) return;
      const s = cmSpace(id);
      if (!s){ notFound(); return; }
      setTitle(spaceText(s, "name"));
      const draw = () => {
        const sp = cmSpace(id);
        render(`<div class="page-head cm-head"><div class="crumbs"><a href="#/community">Community</a></div></div>
          <header class="cm-banner cc${sp.color % 10}"><span class="cm-banner-ic" aria-hidden="true">${esc(sp.icon)}</span>
            <div class="cm-banner-txt"><h1>${spaceName(sp)}</h1><p translate="no">${esc(spaceText(sp, "desc"))}</p>
              <p class="small">${esc(I18N.t(sp.threads === 1 ? "1 post" : "{0} posts").replace("{0}", sp.threads))} · ${esc(I18N.t(sp.members === 1 ? "1 member" : "{0} members").replace("{0}", sp.members))}
                ${sp.post === "admins" ? ` · <span>Only the AUTOLAXY team posts here</span>` : !sp.joined && !sp.builtin ? ` · <span>Join to post</span>` : ""}
                ${sp.open ? "" : ` · 🔒 <span>Only members read its posts</span>`}</p></div>
            <div class="cm-banner-act">${sp.status === "pending" ? `<span class="tag cm-pending">Waiting for approval</span>` : sp.status === "archived" ? `<span class="tag">Closed</span>` : joinBtn(sp)}${quietBtn(sp)}</div></header>
          ${sp.status === "archived" ? `<div class="notice">This community is closed. You can still read its posts.</div>` : ""}
          <div class="split cm-split"><section aria-label="Discussions">${canRead(sp) ? `${quickBox(sp)}<div id="cmFeed"></div>`
            : `<div class="card cm-locked"><div><h2>🔒 <span>Members only</span></h2><p>Only the members of this community can read its posts. Join it to read them.</p>${st().user ? joinBtn(sp) : needUser("post")}</div></div>`}</section><aside class="cm-side">${cmSide(sp)}</aside></div>`);
        document.querySelectorAll("[data-join]").forEach(b => b.onclick = async () => { if (await joinSpace(b.dataset.join, b) !== undefined && still(my)) draw(); });
        document.querySelectorAll("[data-quiet]").forEach(b => b.onclick = async () => { if (await quietSpace(b.dataset.quiet, b) && still(my)) draw(); });
        if (!canRead(sp)) return;
        bindQuick(sp);
        cmFeed(document.getElementById("cmFeed"), { space:id }, my);
      };
      draw();
    }).catch(() => { if (still(my)) notFound(); });
  }

  /* write a post: #/community/new?space=&title= — title and text first; where and what kind on one line; tags only when wanted */
  function composePage(){
    setTitle("Create a post");
    const my = seq, q = new URLSearchParams(location.hash.split("?")[1] || ""), want = q.get("space") || "", title0 = q.get("title") || "";
    render(head("Create a post", "", `<a href="#/community">Community</a>`) + `<div id="cmBody" class="cm-narrow"><p class="muted">Loading…</p></div>`);
    if (!st().user){ document.getElementById("cmBody").innerHTML = needUser("post"); return; }
    cmLoad().then(() => {
      if (!still(my)) return;
      const body = document.getElementById("cmBody");
      if (cmData.me && cmData.me.muted){ body.innerHTML = mutedNotice(); return; }
      const open = cmData.spaces.filter(s => s.status === "active" && (s.post !== "admins" || cmData.admin));
      const kinds = CM_KINDS.filter(k => k[0] !== "announcement" || cmData.admin);
      const first = /\?\s*$/.test(title0) ? "question" : "discussion";
      // only the communities they joined (the one asked for, if they joined it; otherwise the first of theirs)
      const wantS = open.find(s => s.id === want), pick = (wantS && postsIn(wantS) ? wantS : open.find(postsIn) || {}).id;
      if (!pick){
        body.innerHTML = `${wantS ? joinFirst(wantS, "Join this community to post in it.") : ""}<div class="notice"><span>${esc(I18N.t("You can post in the communities you joined. Join one first."))}</span> <a href="#/community">${esc(I18N.t("See the communities"))}</a></div>`;
        body.querySelectorAll("[data-join]").forEach(b => b.onclick = async () => { await joinSpace(b.dataset.join, b); composePage(); });
        return;
      }
      body.innerHTML = `${wantS && !postsIn(wantS) ? joinFirst(wantS, "Join this community to post in it.") : ""}<form class="card cm-compose" id="cmF">
          <label for="cfTitle">Title</label><input id="cfTitle" required minlength="5" maxlength="140" value="${esc(title0)}" placeholder="${esc(I18N.t("e.g. Why does my CAN bus show error frames?"))}">
          <label for="cfBody">Details</label><textarea id="cfBody" required minlength="5" maxlength="8000" rows="8"></textarea>
          <p class="small muted cm-fmt">Write **bold**, \`code\`, and code blocks between \`\`\` lines.</p>
          ${linkNote()}
          <div class="cm-where">
            <div><label for="cfSpace">Community</label>
              <select id="cfSpace" required>${open.map(s => `<option value="${esc(s.id)}" ${s.id === pick ? "selected" : ""} ${postsIn(s) ? "" : "disabled"}>${esc(s.icon)} ${esc(spaceText(s, "name"))}${postsIn(s) ? "" : " — " + esc(I18N.t("join to post"))}</option>`).join("")}</select></div>
            <fieldset class="cm-kindpick"><legend>Type of post</legend>${kinds.map(([k, ic, t]) =>
              `<label class="cm-kopt"><input type="radio" name="kind" value="${k}" ${k === first ? "checked" : ""}><span><span aria-hidden="true">${ic}</span> ${t}</span></label>`).join("")}</fieldset>
          </div>
          ${Store.isStaff() ? `<p class="notice small cm-asnote"><span aria-hidden="true">🛡️</span> <span>You post as the AUTOLAXY team: your name is not shown.</span></p>`
            : `<fieldset class="cm-kindpick cm-aspick"><legend>Post as</legend>
              <label class="cm-kopt"><input type="radio" name="as" value="me" checked><span>${avatar(st().user.username || st().user.name, cmData.me && cmData.me.h)} <b translate="no">${esc(st().user.username || st().user.name)}</b></span></label>
              <label class="cm-kopt"><input type="radio" name="as" value="anon"><span><span class="cm-av anon" aria-hidden="true">?</span> <span>Anonymous member</span></span></label></fieldset>
            <p class="small muted cm-asnote" id="cfAsNote" hidden>Your username is not shown on this post, nor on your answers in it. The admins can still see who wrote it, and the community rules apply.</p>`}
          <details class="cm-more"><summary>Add tags</summary>
            <label for="cfTags" class="sr-only">Tags</label><input id="cfTags" maxlength="140" placeholder="can, diagnostics, python">
            <p class="small muted">Up to 5, separated by commas. They help others find your post.</p></details>
          <div class="cm-prev" id="cfPrev" hidden></div>
          <div class="row cm-send"><button id="cfSend">Publish (+5 points)</button><button type="button" class="ghost" id="cfPrevBtn" aria-pressed="false">Preview</button><a class="btn ghost" href="#/community">Cancel</a></div>
          <details class="cm-more small"><summary>Be kind and stay on topic. Read the community rules.</summary>${rulesList()}</details>
        </form>`;
      body.querySelectorAll("[data-join]").forEach(b => b.onclick = async () => { await joinSpace(b.dataset.join, b); composePage(); });
      const f = document.getElementById("cmF"), prev = document.getElementById("cfPrev"), pb = document.getElementById("cfPrevBtn");
      const note = f.querySelector(".cm-linknote"), asNote = document.getElementById("cfAsNote");
      f.querySelectorAll("[name=as]").forEach(r => r.onchange = () => { asNote.hidden = f.querySelector("[name=as]:checked").value !== "anon"; });
      const checkLinks = () => { if (note) note.hidden = !hasLink(f.cfTitle.value + " " + f.cfBody.value); };
      f.cfTitle.addEventListener("input", checkLinks); f.cfBody.addEventListener("input", checkLinks); checkLinks();
      (title0 ? f.cfBody : f.cfTitle).focus();
      pb.onclick = () => { prev.hidden = !prev.hidden; pb.setAttribute("aria-pressed", !prev.hidden);
        prev.innerHTML = `<h3 translate="no">${esc(f.cfTitle.value)}</h3><div class="cm-text" translate="no">${postHtml(f.cfBody.value) || `<p class="muted">…</p>`}</div>`; };
      f.cfBody.addEventListener("input", () => { if (!prev.hidden) prev.querySelector(".cm-text").innerHTML = postHtml(f.cfBody.value); });
      f.onsubmit = async e => {
        e.preventDefault(); const b = document.getElementById("cfSend"); b.disabled = true;
        const kind = f.querySelector("[name=kind]:checked").value;
        try {
          const anon = !!(f.querySelector("[name=as]:checked") && f.querySelector("[name=as]:checked").value === "anon");
          const r = await api("POST", "/api/community/post", { space:f.cfSpace.value, kind, title:f.cfTitle.value.trim(), body:f.cfBody.value.trim(), tags:f.cfTags.value, anon });
          track("post", { cat:f.cfSpace.value });
          if (r.status === "published"){ countPost(); Store.addPoints(5, "discussion started"); }
          else toast(I18N.t("Your post is waiting for review. You will get a notification when an admin has checked it."));
          gems(r.gems);
          location.hash = "#/thread/" + r.id;
        } catch(err){ b.disabled = false; toast(err.message); }
      };
    }).catch(() => { if (still(my)) document.getElementById("cmBody").innerHTML = `<div class="notice bad">Could not load the discussions. Is the AUTOLAXY server running?</div>`; });
  }

  const countPost = () => { const f = st().flags; f.posts = (f.posts || 0) + 1; };

  /* report a post or an answer: why, and an optional note for the admins */
  function reportDialog(tid, rid, after){
    if (!st().user){ toast(I18N.t("Log in to report a post")); return; }
    reportWindow(rid ? "Report this answer" : "Report this post", async (reason, note) => { await api("POST", "/api/community/report", { thread:tid, reply:rid || "", reason, note }); if (after) after(); });
  }
  /* The window that asks for a reason; send(reason, note) tells the server (posts, answers and course reviews). */
  function reportWindow(title, send){
    const d = document.createElement("dialog");
    d.className = "cm-dialog";
    d.innerHTML = `<form method="dialog" id="rpF"><h2>${title}</h2>
      <p class="small muted">Tell the admins what is wrong. The author does not see who reported it.</p>
      <fieldset class="cm-reasons"><legend class="sr-only">Why do you report it?</legend>${CM_REASONS.map(([k, t], i) =>
        `<label><input type="radio" name="reason" value="${k}" ${i === 0 ? "checked" : ""}> ${t}</label>`).join("")}</fieldset>
      <label for="rpNote">More details (optional)</label><textarea id="rpNote" maxlength="500" rows="3"></textarea>
      <div class="row" style="margin-top:.8rem;justify-content:flex-end"><button type="button" class="ghost" value="cancel" id="rpNo">Cancel</button><button id="rpYes">Send the report</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener("close", () => d.remove());
    d.querySelector("#rpNo").onclick = () => d.close();
    d.querySelector("#rpF").onsubmit = async e => {
      e.preventDefault(); const b = d.querySelector("#rpYes"); b.disabled = true;
      try { await send(d.querySelector("[name=reason]:checked").value, d.querySelector("#rpNote").value.trim());
        d.close(); toast(I18N.t("Thank you. An admin will look at it.")); }
      catch(err){ b.disabled = false; toast(err.message); }
    };
    d.showModal();
  }

  function threadPage(id){
    setTitle("Community");
    render(head("…", "", `<a href="#/community">Community</a>`) + `<p class="muted">Loading…</p>`);
    const my = seq;
    const go = new URLSearchParams(location.hash.split("?")[1] || "").get("r");
    Promise.all([cmData ? cmData : cmLoad().catch(() => null), api("GET", "/api/community/thread/" + encodeURIComponent(id))])
      .then(([, t]) => { if (still(my)){ drawThread(t); if (go) focusPost(go); } }).catch(() => { if (still(my)) notFound(); });
  }
  function focusPost(pid){
    const el = document.getElementById("p-" + pid);
    if (!el) return;
    el.scrollIntoView({ block:"center" }); el.classList.add("cm-flash"); setTimeout(() => el.classList.remove("cm-flash"), 2600);
  }
  function drawThread(t){
    if (t.membersOnly){   // a community only its members read: its banner and the way in
      const sp = t.space;
      setTitle(spaceText(sp, "name"));
      render(`<div class="page-head cm-head"><div class="crumbs"><a href="#/community">Community</a> › <a href="#/space/${esc(sp.id)}">${spaceName(sp)}</a></div></div>
        <div class="card cm-locked"><span class="cm-space-ic cc${sp.color % 10}" aria-hidden="true">${esc(sp.icon)}</span>
          <div><h2>🔒 <span>Members only</span></h2><p>Only the members of this community can read its posts. Join it to read them.</p>${st().user ? joinBtn(sp) : needUser("post")}</div></div>`);
      app.querySelectorAll("[data-join]").forEach(b => b.onclick = async () => { await joinSpace(b.dataset.join, b); threadPage(t.id); });
      return;
    }
    const au = autoText(t);
    setTitle(au ? au.title : t.title);
    const s = st(), admin = Store.isAdmin(), sp = t.space, [, ic, kind] = cmKind(t.kind);
    const muted = cmData && cmData.me && cmData.me.muted, live = t.status === "published";
    // News & Announcements (community.ANN): the team's own posts, nothing to report there (the server refuses it too)
    const canReport = !(sp && (sp.builtin || sp.id === "announcements"));
    const voteBtn = p => `<div class="votes cm-votes"><button type="button" class="${p.voted ? "on" : ""}" data-v="${p.id === t.id ? "" : esc(p.id)}" aria-label="Upvote" aria-pressed="${p.voted}" ${p.mine || p.status !== "published" ? "disabled" : ""}>▲</button><b>${p.votes}</b></div>`;
    const tools = (p, isReply) => `<div class="cm-tools no-reserve">
        ${!p.mine && live && canReport && p.status === "published" ? (p.reported ? `<span class="small muted">⚑ Reported</span>` : `<button type="button" class="ghost small" data-rep="${isReply ? esc(p.id) : ""}">⚑ Report</button>`) : ""}
        ${isReply && t.mine && t.kind === "question" && p.status === "published" && !p.mine ? `<button type="button" class="ghost small" data-acc="${esc(p.id)}">${p.accepted ? "Undo accept" : "✓ Accept this answer"}</button>` : ""}</div>`;
    const edits = (p, isReply) => p.mine || admin ? `<span class="item-act">
            ${p.status !== "removed" || admin ? `<button type="button" class="ghost small" data-edit="${isReply ? esc(p.id) : ""}">Edit</button>` : ""}
            <button type="button" class="ghost small del" data-del="${isReply ? esc(p.id) : ""}">Delete</button></span>` : "";
    const WHY = { link:"It contains a link.", words:"It contains words that need checking.", new:"It is the first post of a new member.", reports:"Members reported it." };
    const held = p => p.status === "pending" ? `<div class="notice small"><span aria-hidden="true">⏳</span> <span>${p.mine ? "Only you and the admins can see this until an admin has checked it." : "Waiting for review"}</span>
        ${(p.why || []).filter(w => WHY[w]).map(w => ` <span>${WHY[w]}</span>`).join("")}</div>`
      : p.status === "removed" ? `<div class="notice bad small">An admin removed this post.${p.note ? ` <span>Reason:</span> <span translate="no">${esc(p.note)}</span>` : ""}</div>` : "";
    const post = (p, isReply) => `<div class="cm-post${isReply ? " cm-reply" : ""}${p.accepted ? " accepted" : ""}" id="p-${esc(p.id)}">
        ${voteBtn(p)}<div class="cm-post-main">
          <div class="item-top no-reserve"><div class="cm-post-head">${who(p)}<span class="small muted">${when(p.t)}${p.edited ? ` · <span title="${esc(new Date(p.edited * 1000).toLocaleString(I18N.locale()))}">edited</span>` : ""}</span>
            ${p.accepted ? `<b class="cm-acc">✓ Accepted answer</b>` : ""}</div>${edits(p, isReply)}</div>
          ${held(p)}<div class="cm-text" translate="no" data-body="${isReply ? esc(p.id) : ""}">${!isReply && au ? autoBody(au) : postHtml(p.body)}</div>
          ${tools(p, isReply)}</div></div>`;
    const shown = t.replies.filter(r => r.status === "published").length;
    const replyBox = !s.user ? needUser("answer") : muted ? mutedNotice() : !live ? `<p class="small muted">You can answer once this post is published.</p>`
      : t.locked && !admin ? `<div class="notice">🔒 This discussion is closed: no new answers.</div>`
      : !sp.joined && !sp.builtin && !admin ? joinFirst(sp, "Join this community to answer in it.")
      : `<form id="rep"><label for="rBody" class="sr-only">Your answer</label><textarea id="rBody" required maxlength="4000" rows="5" placeholder="${esc(I18N.t("Share what you know. Be kind and specific."))}"></textarea>
          ${linkNote()}<button style="margin-top:.6rem">Post answer (+10 points)</button></form>`;
    render(`<div class="page-head cm-head"><div class="crumbs"><a href="#/community">Community</a> › <a href="#/space/${esc(sp.id)}">${spaceName(sp)}</a></div></div>
      <div class="cm-narrow">
      <article class="card cm-thread">
        <div class="cm-card-top"><a class="cm-chip cc${sp.color % 10}" href="#/space/${esc(sp.id)}"><span aria-hidden="true">${esc(sp.icon)}</span> ${spaceName(sp)}</a>
          <span class="cm-kind k-${esc(t.kind)}"><span aria-hidden="true">${ic}</span> ${kind}</span>
          ${t.pinned ? `<span class="tag cm-pin">📌 Pinned</span>` : ""}${t.locked ? `<span class="tag">🔒 Closed</span>` : ""}${statusTag(t)}</div>
        <h1 class="cm-h1" translate="no">${esc(au ? au.title : t.title)}</h1>
        ${post(t, false)}
        ${t.tags.length ? `<div class="cm-tags" translate="no">${t.tags.map(g => `<span>#${esc(g)}</span>`).join("")}</div>` : ""}
        <div class="cm-thread-act">
          ${s.user && live ? `<button type="button" class="ghost small" id="cmFollow" aria-pressed="${t.following}" title="${esc(I18N.t("Follow a discussion to get a notification for every new answer. You follow the discussions you start or answer."))}">${t.following ? "🔔 Following" : "🔕 Follow"}</button>` : ""}
          <button type="button" class="ghost small" id="cmShare">🔗 Copy link</button>
          ${admin ? `<span class="cm-admin"><b class="small">Admin:</b>
            <button type="button" class="ghost small" data-mod="pin">${t.pinned ? "Unpin" : "📌 Pin"}</button>
            <button type="button" class="ghost small" data-mod="lock">${t.locked ? "Reopen" : "🔒 Close"}</button>
            ${t.status === "pending" ? `<button type="button" class="ghost small" data-mod="approve">✓ Approve</button>` : ""}
            ${t.status !== "removed" ? `<button type="button" class="ghost small danger-text" data-mod="remove">Remove</button>` : `<button type="button" class="ghost small" data-mod="restore">Put back</button>`}
            <a class="btn ghost small" href="/admin.html#/community" target="_blank" rel="noopener">Moderation ↗</a></span>` : ""}
        </div>
      </article>
      <h2 class="cm-h" style="margin-top:1.5rem">${esc(I18N.t(shown === 1 ? "1 answer" : "{0} answers").replace("{0}", shown))}</h2>
      ${t.replies.map(r => `<div class="card cm-rcard">${post(r, true)}${admin && r.status === "pending" ? `<p class="cm-admin"><button type="button" class="ghost small" data-mod="approve" data-r="${esc(r.id)}">✓ Approve</button> <button type="button" class="ghost small danger-text" data-mod="reject" data-r="${esc(r.id)}">Reject</button></p>` : ""}</div>`).join("")
        || `<p class="muted">No answers yet. Be the first to help!</p>`}
      <div class="card" style="margin-top:1rem"><h3>Your answer</h3>${replyBox}
        <details class="cm-more small"><summary>Be kind and stay on topic. Read the community rules.</summary>${rulesList()}</details></div>
      </div>`);
    const act = async (fn, after) => { try { const r = await fn(); gems(r && r.gems); after ? after(r) : drawThread(r); } catch(err){ toast(err.message); } };
    app.querySelectorAll("[data-v]").forEach(b => b.onclick = () => {
      if (!s.user){ toast(I18N.t("Log in to vote")); return; }
      act(() => api("POST", "/api/community/vote", { thread:t.id, reply:b.dataset.v || null }));
    });
    app.querySelectorAll("[data-acc]").forEach(b => b.onclick = () => act(() => api("POST", "/api/community/accept", { thread:t.id, reply:b.dataset.acc })));
    app.querySelectorAll("[data-rep]").forEach(b => b.onclick = () => reportDialog(t.id, b.dataset.rep, () => threadPage(t.id)));
    app.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
      const rid = b.dataset.del;
      if (!confirm(I18N.t(rid ? "Delete this answer?" : "Delete this discussion and all its answers?"))) return;
      act(() => api("DELETE", `/api/community/thread/${t.id}` + (rid ? "?reply=" + encodeURIComponent(rid) : "")),
        () => { if (rid) threadPage(t.id); else location.hash = "#/community"; toast(I18N.t("Deleted")); });
    });
    app.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => {
      const rid = b.dataset.edit, p = rid ? t.replies.find(r => r.id === rid) : t, box = app.querySelector(`[data-body="${rid}"]`);
      b.disabled = true;
      box.removeAttribute("translate");
      box.innerHTML = `<form class="cm-editf">${rid ? "" : `<label>Title<input name="title" required minlength="5" maxlength="140" value="${esc(t.title)}"></label>`}
        <label>${rid ? "Your answer" : "Details"}<textarea name="body" required maxlength="${rid ? 4000 : 8000}" rows="${rid ? 5 : 9}">${esc(p.body)}</textarea></label>
        ${rid ? "" : `<label>Tags<input name="tags" maxlength="140" value="${esc(t.tags.join(", "))}"></label>`}${linkNote()}
        <div class="row" style="margin-top:.5rem"><button>Save</button><button type="button" class="ghost" data-cancel>Cancel</button></div></form>`;
      const f = box.querySelector("form");
      watchLinks(f.body, f.querySelector(".cm-linknote"));
      f.body.focus();
      f.querySelector("[data-cancel]").onclick = () => drawThread(t);
      f.onsubmit = e => { e.preventDefault();
        act(() => api("POST", "/api/community/edit", { thread:t.id, reply:rid || null, body:f.body.value.trim(), title:f.elements.title ? f.elements.title.value.trim() : undefined, tags:f.elements.tags ? f.elements.tags.value : undefined }),
          r => { drawThread(r); const q = rid ? r.replies.find(x => x.id === rid) : r; toast(I18N.t(q && q.status === "pending" ? "Saved. Your change is waiting for review." : "Saved")); }); };
    });
    app.querySelectorAll("[data-mod]").forEach(b => b.onclick = async () => {
      const a = b.dataset.mod, rid = b.dataset.r || "";
      let note = "";
      if (a === "remove" || a === "reject"){ note = prompt(I18N.t("Why? The author receives this reason (optional).")); if (note === null) return; }
      try { await api("POST", "/api/admin/community", { action:a, thread:t.id, reply:rid, note }); toast(I18N.t("Done")); threadPage(t.id); }
      catch(err){ toast(err.message); }
    });
    app.querySelectorAll("[data-join]").forEach(b => b.onclick = async () => { await joinSpace(b.dataset.join, b); threadPage(t.id); });
    const fl = document.getElementById("cmFollow");
    if (fl) fl.onclick = () => act(() => api("POST", "/api/community/follow", { thread:t.id }), r => { drawThread(r); toast(I18N.t(r.following ? "You will be notified of new answers." : "You no longer follow this discussion.")); });
    document.getElementById("cmShare").onclick = () => {
      const url = location.origin + "/#/thread/" + t.id;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast(I18N.t("Link copied")), () => prompt("", url));
    };
    const f = document.getElementById("rep");
    if (f){
      watchLinks(f.rBody, f.querySelector(".cm-linknote"));
      f.onsubmit = e => {
        e.preventDefault(); const body = f.rBody.value.trim(); if (!body) return;
        act(() => api("POST", "/api/community/reply", { thread:t.id, body }), r => {
          drawThread(r);
          if (r.result && r.result.status === "published"){ countPost(); Store.addPoints(10, "answer posted"); }
          else toast(I18N.t("Your answer is waiting for review. You will get a notification when an admin has checked it."));
          if (r.result) focusPost(r.result.id);
        });
      };
    }
  }

  /* a member's community page: #/member/<h> */
  function memberPage(h){
    setTitle("Community");
    const my = seq;
    render(head("…", "", `<a href="#/community">Community</a>`) + `<p class="muted">Loading…</p>`);
    Promise.all([cmData ? cmData : cmLoad().catch(() => null), api("GET", "/api/community/member/" + encodeURIComponent(h))]).then(([, m]) => {
      if (!still(my)) return;
      setTitle(m.name);
      render(`<div class="page-head cm-head"><div class="crumbs"><a href="#/community">Community</a></div></div>
        <header class="cm-profile">${avatar(m.name, m.h, true)}<div><h1 translate="no">${esc(m.name)}</h1>
          <p>${m.team ? `<span class="cm-badge team">Team</span>` : `<span class="cm-badge lv-${esc(m.level.toLowerCase())}">${esc(m.level)}</span>`}
            ${m.role ? ` · <span>${esc(m.role)}</span>` : ""}${m.country ? ` · <span>${esc(countryLabel(m.country))}</span>` : ""}
            · <span class="muted">${esc(I18N.t("Member since {0}").replace("{0}", fmtDate(m.joined)))}</span></p></div></header>
        <div class="cm-mstats"><div><b>${m.rep}</b><span>reputation</span></div><div><b>${m.threads}</b><span>posts</span></div>
          <div><b>${m.replies}</b><span>answers</span></div><div><b>${m.accepted}</b><span>accepted answers</span></div></div>
        ${m.spaces.length ? `<h2 class="cm-h">Communities</h2><div class="cm-chips">${m.spaces.map(s => `<a class="cm-chip cc${s.color % 10}" href="#/space/${esc(s.id)}"><span aria-hidden="true">${esc(s.icon)}</span> ${spaceName(s)}</a>`).join("")}</div>` : ""}
        <h2 class="cm-h">Posts</h2>${m.posts.map(cmCard).join("") || `<p class="muted">No posts yet.</p>`}`);
    }).catch(() => { if (still(my)) notFound(); });
  }

  /* ---------- AI assistant ---------- */
  function aiPage(){   // #/ai?tab=cv|road opens that tab, ?ask= fills in a question
    setTitle("AI Assistant");
    const query = new URLSearchParams(location.hash.split("?")[1] || ""), ask = query.get("ask"), tab = query.get("tab");
    render(head("AI Automotive Career Assistant", "Your personal guide: ask technical questions, analyse your CV and plan your path to a target role.") + `
      <div class="row" id="aiBar"><span class="ai-status"><span class="dot" id="aiDot"></span><span id="aiTxt">Checking local AI…</span></span>
        <select id="aiModel" style="width:auto" aria-label="AI model"></select><span class="small muted" id="aiLeft"></span></div>
      <div class="tabs" role="tablist">
        <button class="on" data-tab="chat" role="tab">💬 Learning Assistant</button>
        <button data-tab="cv" role="tab">📄 CV Analyzer</button>
        <button data-tab="road" role="tab">🗺️ Career Roadmap</button>
      </div>
      <div id="tab"></div>`);
    const left = () => { const n = AI.left(); document.getElementById("aiLeft").textContent = n === Infinity ? "Unlimited (Premium)" : `${n} AI requests left today`; };
    AI.status().then(s => {
      const dot = document.getElementById("aiDot"); if (!dot) return;
      dot.className = "dot " + (s.ok ? "on" : "off");
      document.getElementById("aiTxt").textContent = s.ok ? "Local AI connected (Ollama)" : "Local AI offline — start Ollama to enable AI answers";
      const sel = document.getElementById("aiModel");
      sel.innerHTML = s.models.map(m => `<option ${m===s.model?'selected':''}>${esc(m)}</option>`).join("") || `<option>no model</option>`;
      sel.onchange = () => { st().ai.model = sel.value; Store.save(); };
    });
    left();
    const tabs = { chat:chatTab, cv:cvTab, road:roadTab };
    document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => {
      document.querySelectorAll("[data-tab]").forEach(x => x.classList.toggle("on", x === b)); tabs[b.dataset.tab](left);
      if (b.dataset.tab !== "chat") track("page_view", { path:"/ai/" + b.dataset.tab });   // parts of their own in the admin dashboard
    });
    if (tab === "cv" || tab === "road") document.querySelector(`[data-tab="${tab}"]`).click(); else chatTab(left, ask);
  }

  let chatHistory = [];
  function chatTab(left, ask){
    const lvl = (st().user && st().user.level) || "Beginner";
    const examples = ["What is the difference between CAN and LIN?","Explain how an ADAS camera works.","What is the role of a Vehicle System Architect?","Explain ISO 26262 with practical examples."];
    document.getElementById("tab").innerHTML = `
      <div class="split"><div class="chat">
        <div class="chat-log" id="log" aria-live="polite"></div>
        <form class="chat-form" id="cf"><input id="ci" placeholder="Ask anything about automotive engineering…" aria-label="Your question" autocomplete="off"><button>Send</button><button type="button" class="ghost" id="stop" hidden>Stop</button></form>
      </div>
      <aside class="card">
        <label for="lv">Explain at my level</label>
        <select id="lv">${Object.keys(AX.levels).map(l => `<option ${l===lvl?'selected':''}>${l}</option>`).join("")}</select>
        <h3 style="margin-top:1rem">Try asking</h3>
        ${examples.map(x => `<button class="ghost small" style="margin:.2rem 0;text-align:left" data-ex="${esc(x)}">${esc(x)}</button>`).join("")}
        <p class="small muted" style="margin-top:1rem">Answers come from a local model and can be wrong. Check important facts against course material.</p>
        <button class="ghost small" id="clr">Clear conversation</button>
      </aside></div>`;
    const log = document.getElementById("log"), input = document.getElementById("ci");
    const paint = () => {
      log.innerHTML = chatHistory.length ? chatHistory.map(m => `<div class="msg ${m.role==='user'?'user':'bot'}">${esc(m.content)}</div>`).join("")
        : `<div class="msg bot ui">Hi! I'm your automotive learning assistant. Ask me about CAN, ADAS, EVs, AUTOSAR, functional safety or careers.</div>`;
      log.scrollTop = log.scrollHeight;
    };
    let ctrl = null;
    const sendQ = async q => {
      q = q.trim(); if (!q || ctrl) return;
      if (!AI.allow()){ chatHistory.push({ role:"user", content:q }, { role:"assistant", content:selling() ? "You have used today's free AI requests. With Premium, questions are unlimited." : "You have used today's AI requests. Come back tomorrow." }); paint(); return; }
      left(); track("ai_question", {});
      chatHistory.push({ role:"user", content:q }, { role:"assistant", content:"…" }); paint();
      const bot = chatHistory[chatHistory.length-1], msgs = [{ role:"system", content:AI.systemPrompt(document.getElementById("lv").value) }, ...chatHistory.slice(-9, -1)];
      ctrl = new AbortController(); document.getElementById("stop").hidden = false;
      try { await AI.chat(msgs, t => { bot.content = t; const el = log.lastElementChild; if (el) { el.textContent = t; log.scrollTop = log.scrollHeight; } }, ctrl.signal); }
      catch(e){ if (e.name !== "AbortError"){ bot.content = "⚠ Could not reach the local AI. Start Ollama and make sure a model is installed."; } }
      ctrl = null; const sb = document.getElementById("stop"); if (sb) sb.hidden = true; paint();
    };
    document.getElementById("cf").onsubmit = e => { e.preventDefault(); const q = input.value; input.value = ""; sendQ(q); };
    document.getElementById("stop").onclick = () => ctrl && ctrl.abort();
    document.getElementById("clr").onclick = () => { chatHistory = []; paint(); };
    document.querySelectorAll("[data-ex]").forEach(b => b.onclick = () => sendQ(b.dataset.ex));
    cleanup = () => ctrl && ctrl.abort();
    paint();
    if (ask) sendQ(ask);
  }

  function analyseCv(text){
    const skills = Object.entries(AX.skillKeywords).filter(([, re]) => re.test(text)).map(([k]) => k);
    const degree = (text.match(/\b(ph\.?d|doctorate|master'?s?|msc|m\.sc|meng|bachelor'?s?|bsc|b\.sc|beng|engineering degree|dipl[oô]me d'ing[ée]nieur|licence)\b[^\n.]{0,80}/i) || [""])[0].trim();
    const yearsM = [...text.matchAll(/(\d{1,2})\+?\s*(years?|yrs?|ans)\b/gi)].map(m => +m[1]).filter(n => n < 45);
    const years = yearsM.length ? Math.max(...yearsM) : null;
    const langs = ["C","C++","Python","MATLAB"].filter(s => skills.includes(s));
    const autoSkills = skills.filter(s => !["C","C++","Python","MATLAB","Git","Testing"].includes(s));
    const knowledge = autoSkills.length >= 8 ? "Advanced" : autoSkills.length >= 4 ? "Intermediate" : autoSkills.length >= 1 ? "Basic" : "None detected";
    const paths = AX.roles.map(r => {
      const have = r.needs.filter(n => skills.includes(n));
      return { role:r, have, missing:r.needs.filter(n => !skills.includes(n)), score:have.length / r.needs.length };
    }).sort((a,b) => b.score - a.score).slice(0, 3);
    const missingAll = [...new Set(paths.flatMap(p => p.missing))];
    const courses = AX.courses.filter(c => c.skills.some(s => missingAll.includes(s))).slice(0, 5);
    return { skills, degree, years, langs, knowledge, paths, missing:missingAll, courses };
  }

  async function readFile(file){
    if (/\.pdf$/i.test(file.name)){
      if (!window.pdfjsLib){
        await new Promise((ok, fail) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"; s.onload = ok; s.onerror = () => fail(new Error("Could not load the PDF reader. Check your internet connection or paste the text instead.")); document.head.appendChild(s); });
        pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      }
      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      let out = "";
      for (let i = 1; i <= Math.min(pdf.numPages, 10); i++){ const pg = await pdf.getPage(i); out += (await pg.getTextContent()).items.map(x => x.str).join(" ") + "\n"; }
      return out;
    }
    return file.text();
  }

  /* Each analysis costs Diamonds (gemPrices.cv, taken by the server: server/diamonds.py cv_pay), nothing with full access. The last
     one stays while the site is open, so that leaving the page does not lose what was paid. */
  let lastCv = null;   // {who, text}
  const cvPrice = () => AXDiamonds.on() && !Store.isPremium() ? (serverCfg.gemPrices || {}).cv || 0 : 0;
  function cvTab(left){
    const price = cvPrice(), who = ((Store.account() || {}).user || {}).email || "";
    document.getElementById("tab").innerHTML = `
      <div class="split"><div>
        <div class="card">
          <h3>Upload or paste your CV</h3>
          <p class="small">Your CV is processed in this browser and by the AI model running on this computer. It is not uploaded to any server.</p>
          <label for="cvFile">CV file (PDF or TXT)</label><input type="file" id="cvFile" accept=".pdf,.txt,.md">
          <label for="cvText">…or paste the text</label><textarea id="cvText" style="min-height:10rem" placeholder="Education, skills, experience…"></textarea>
          <div class="row" style="margin-top:.7rem"><button id="go"><span>Analyse my CV</span>${price ? ` <span class="cv-price" translate="no">−${AXDiamonds.num(price)} ${AXDiamonds.gem()}</span>` : ""}</button><button class="ghost" id="sample">Use a sample CV</button></div>
          ${price ? `<p class="small muted">${esc(AXDiamonds.T("Each analysis costs {0} Diamonds. Only the payment goes to our server, never your CV.", AXDiamonds.num(price)))}</p>` : ""}
          <p class="small muted" id="cvMsg" role="status"></p>
        </div>
        <div id="cvOut"></div>
      </div>
      <aside class="card"><h3>What the analyser checks</h3><ul class="small muted" style="padding-left:1.1rem">
        <li>Educational background</li><li>Technical skills</li><li>Programming languages</li><li>Automotive knowledge</li><li>Professional experience</li><li>Missing skills for your best-fit roles</li></ul></aside></div>`;
    const msg = document.getElementById("cvMsg");
    document.getElementById("sample").onclick = () => {
      document.getElementById("cvText").value = "Bachelor's degree in Electrical Engineering, 2025.\nExperience: 1 year as junior engineer at an electronics company.\nSkills: C, MATLAB, CANoe, basic CAN bus analysis, Git.\nProjects: Arduino-based temperature logger; final-year project on battery monitoring.";
    };
    document.getElementById("cvFile").onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      msg.textContent = "Reading " + f.name + "…";
      try { document.getElementById("cvText").value = (await readFile(f)).trim(); msg.textContent = "File read. Press “Analyse my CV”."; }
      catch(err){ msg.textContent = err.message; }
    };
    const go = document.getElementById("go"); let tid = "";   // the same id is sent again after a lost connection: paid once
    go.onclick = async () => {
      const text = document.getElementById("cvText").value.trim(), my = seq;
      if (text.length < 40){ msg.textContent = "Add a bit more of your CV so the analysis is meaningful."; return; }
      msg.textContent = "";
      if (price){
        go.disabled = true; tid = tid || [...crypto.getRandomValues(new Uint8Array(12))].map(x => x.toString(16).padStart(2, "0")).join("");
        try {
          const p = await AXDiamonds.api("/cv/pay", { id:tid }); tid = "";
          AXDiamonds.balance(p.balance); if (p.paid) AXDiamonds.spent(p.paid, "", "CV analysis");
        } catch(e){
          go.disabled = false;
          const has = (AXDiamonds.get() || {}).balance || 0;
          if (e.status === 400 && has < price) AXGems.tooFew("📄", "CV analysis", price, has);
          else msg.textContent = I18N.t(e.status ? e.message : "No connection. Please try again.");
          return;
        }
        go.disabled = false;
      }
      lastCv = { who, text };
      if (!still(my) || !go.isConnected) return;
      report(text, true);
    };
    const report = (text, fresh) => {
      const r = analyseCv(text), u = st().user;
      if (fresh) track("cv_analyse", { top:r.paths[0] ? r.paths[0].role.title : "" });
      if (u && fresh){ u.skills = r.skills; Store.save(); }
      document.getElementById("cvOut").innerHTML = `
        <div class="card" style="margin-top:1rem">
          <h2>Career report</h2>
          <h3>Candidate profile</h3>
          <table class="small">
            <tr><td>Degree</td><td>${esc(r.degree || "Not detected")}</td></tr>
            <tr><td>Experience</td><td>${r.years !== null ? r.years + " year(s)" : "Not detected"}</td></tr>
            <tr><td>Programming</td><td>${r.langs.join(", ") || "None detected"}</td></tr>
            <tr><td>Automotive knowledge</td><td>${r.knowledge}</td></tr>
          </table>
          <h3 style="margin-top:1rem">Skills found</h3><div>${r.skills.map(s => `<span class="skill-chip">${esc(s)}</span>`).join("") || `<span class="muted small">No known skills detected.</span>`}</div>
          <h3 style="margin-top:1rem">Potential career paths</h3>
          ${r.paths.map(p => `<div style="margin:.6rem 0"><div class="row" style="justify-content:space-between"><b>${p.role.title}</b><span class="mono small">${Math.round(p.score*100)}% match</span></div>
            <div class="progress"><span style="width:${p.score*100}%"></span></div>
            <div style="margin-top:.3rem">${p.missing.map(m => `<span class="skill-chip miss">${esc(m)}</span>`).join("")}</div></div>`).join("")}
          <h3 style="margin-top:1rem">Suggested courses</h3>
          <ul>${r.courses.map(c => `<li><a href="#/course/${c.id}">${esc(c.title)}</a> <span class="muted small">— ${c.skills.filter(s => r.missing.includes(s)).join(", ")}</span></li>`).join("") || "<li>You already cover the skills of your top paths. Look at the Advanced courses.</li>"}</ul>
          ${u ? `<p class="small muted">Your detected skills were saved to your profile and are used for job matching.</p>` : ""}
          <hr style="border-color:var(--line);margin:1rem 0">
          <h3>🤖 AI career advice</h3>
          <button id="aiCv">Write personal advice with AI</button>
          <div class="report" id="aiCvOut" style="margin-top:.8rem"></div>
          <hr style="border-color:var(--line);margin:1rem 0">
          <h3>📄 <span>Full CV evaluation</span></h3>
          <p class="small">Scores, strengths, gaps, rewritten sentences and keywords for the job you want.</p>
          ${Store.isPremium() || Store.unlocked("cv") ? `<label for="cvJob">Target job</label><select id="cvJob" style="max-width:26rem">${AX.roles.map(x => `<option value="${esc(x.title)}" ${r.paths[0] && r.paths[0].role === x ? "selected" : ""}>${esc(x.title)}</option>`).join("")}</select>
            <p style="margin-top:.6rem"><button id="cvFull">Evaluate my CV</button></p><div class="report" id="cvFullOut" style="margin-top:.8rem"></div>`
            : `<div class="row"><span class="gm-lock">🔒 <span>Locked</span></span>${AXGems.offer("cv") || (selling() ? `<a class="btn ghost" href="#/pricing">See the prices</a>` : "")}</div>`}
        </div>`;
      const full = document.getElementById("cvFull");
      if (full) full.onclick = async () => {   // the instructions come from the server, for those who unlocked them (server/diamonds.py cv_prompt)
        const out = document.getElementById("cvFullOut"), job = document.getElementById("cvJob").value;
        full.disabled = true; out.textContent = I18N.t("Reading your CV…");
        try {
          const p = await AXDiamonds.api("/cv", {}), lang = { en:"English", es:"Spanish", fr:"French", de:"German" }[I18N.lang];
          if (!(await AI.status()).ok) throw new Error("Ollama");
          await AI.chat([{ role:"system", content:p.prompt.replace("{lang}", lang) }, { role:"user", content:`Target job: ${job}\n\nCV:\n${text.slice(0, 9000)}` }], t => { out.innerHTML = AXRich.clean(md(t)); });
        } catch(err){ if (err.status) out.textContent = I18N.t(err.message); else out.innerHTML = aiError(err); }
        full.disabled = false;
      };
      document.getElementById("aiCv").onclick = async e => {
        const out = document.getElementById("aiCvOut");
        if (!AI.allow()){ out.innerHTML = selling() ? `<span>You have used today's free AI requests. With Premium, questions are unlimited.</span> <a href="#/pricing">See the prices</a>` : `<span>You have used today's AI requests. Come back tomorrow.</span>`; return; }
        left(); e.target.disabled = true; out.textContent = "Reading your CV…";
        try {
          await AI.status();
          await AI.chat([{ role:"system", content:"You are an automotive career coach. Be specific, encouraging and honest. Plain text, short sections." },
            { role:"user", content:`CV text:\n${text.slice(0, 6000)}\n\nDetected skills: ${r.skills.join(", ")}\nBest-fit roles: ${r.paths.map(p=>p.role.title).join(", ")}\nMissing skills: ${r.missing.join(", ")}\n\nWrite: 1) a two-sentence profile summary, 2) the three strongest points, 3) the three most important gaps and how to close them in the next 3 months, 4) one tip for the CV itself.` }],
            t => out.textContent = t);
        } catch(err){ out.innerHTML = aiError(err); }
        e.target.disabled = false;
      };
    };
    if (lastCv && lastCv.who === who){ document.getElementById("cvText").value = lastCv.text; report(lastCv.text); }
  }

  function roadTab(left){
    const s = st(), cur = s.roadmap || AX.roles[0].id;
    document.getElementById("tab").innerHTML = `
      <div class="split"><div>
        <label for="role">Target position</label>
        <select id="role" style="max-width:26rem">${AX.roles.map(r => `<option value="${r.id}" ${r.id===cur?'selected':''}>${r.title}</option>`).join("")}</select>
        <div id="road" style="margin-top:1rem"></div>
      </div>
      <aside class="card"><h3>How it works</h3><p class="small">Choose the role you want. Each step links to a course. Steps turn green when you finish the course; the roadmap tracks your progress automatically.</p>
      ${Store.isPremium() ? "" : `<p class="small">Premium adds AI-personalised advice for each roadmap.</p>`}</aside></div>`;
    const draw = () => {
      const r = AX.roles.find(x => x.id === document.getElementById("role").value);
      s.roadmap = r.id; Store.save();
      const steps = r.steps.map(([t]) => { const c = Store.stepCourse(t), p = c && Store.prog(c.id); return { t, c, done: !!(p && p.certifiedAt), pct: c ? Store.percent(c) : 0 }; });
      const doneN = steps.filter(x => x.done).length;
      const teach = Store.recommend(skillSet(r.needs)).filter(x => !steps.some(y => y.c && y.c.id === x.c.id)).sort((a, b) => Object.keys(AX.levels).indexOf(a.c.level) - Object.keys(AX.levels).indexOf(b.c.level));
      document.getElementById("road").innerHTML = `
        <div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${r.title}</h2><span class="mono">${doneN}/${steps.length} steps</span></div>
        <div class="progress" style="margin:.7rem 0"><span style="width:${doneN/steps.length*100}%"></span></div>
        <p class="small">Key skills: ${r.needs.map(n => `<span class="skill-chip ${Store.mySkills().includes(n)?'':'miss'}">${esc(n)}</span>`).join("")}</p></div>
        <ol class="road" style="margin-top:1rem">${steps.map((x, i) => `<li class="${x.done?'done':''}" data-n="${i+1}">
          <b>${esc(x.t)}</b><br>${x.c ? `<a href="#/course/${esc(x.c.id)}" class="small">${esc(x.c.title)}</a>
          <span class="small muted"> · ${x.done ? "completed" : x.pct ? Math.round(x.pct*100) + "% done" : "not started"}</span>` : `<span class="small muted">Course coming soon</span>`}</li>`).join("")}</ol>
        ${teach.length ? `<h3 style="margin-top:1.4rem">Courses that teach these key skills</h3>${recCards(teach)}` : ""}
        ${Store.isPremium() ? `<button id="aiRoad" style="margin-top:1rem">🤖 Personal advice for this roadmap</button><div class="report" id="aiRoadOut" style="margin-top:.8rem"></div>` : ""}
        ${serverCfg.jobs ? `<p style="margin-top:1rem"><a href="#/jobs">See jobs</a></p>` : ""}`;
      const b = document.getElementById("aiRoad");
      if (b) b.onclick = async () => {
        const out = document.getElementById("aiRoadOut"); b.disabled = true; out.textContent = "Planning…";
        try { await AI.status(); await AI.chat([{ role:"system", content:"You are an automotive career coach. Plain text, concise." },
          { role:"user", content:`I want to become a ${r.title}. My current skills: ${Store.mySkills().join(", ") || "none yet"}. My roadmap: ${r.steps.map(x=>x[0]).join(" → ")}. Give a 12-week weekly study plan and one practical project idea.` }], t => out.textContent = t); }
        catch(err){ out.innerHTML = aiError(err); }
        b.disabled = false;
      };
    };
    document.getElementById("role").onchange = draw;
    draw();
  }

  /* ---------- jobs ---------- */
  /* Real listings from job services (server/jobs.py, admin.html#/jobs). Open to everyone, each with the link to its service, and
     never used in the members' pages: Adzuna's terms ask for it, so other pages only link here.
     #/jobs?page=N&q=&country=&spec=&type=&level=&remote=1&sort=: JOBS_PER_PAGE a page; page and filters live in the address. */
  let jobList = null, jobsAt = 0;   // jobsAt: when they were loaded (changing the page asks again after 5 minutes only)
  const JOBS_PER_PAGE = 12;
  const jobLand = (c, lang) => { try { return c ? new Intl.DisplayNames([lang || I18N.lang], { type:"region" }).of(c.toUpperCase()) : ""; } catch(e){ return c.toUpperCase(); } };
  // AX.skillKeywords was made for CVs: in the sentences of a listing "can", "test" and a lone letter mean something else
  const JOB_WORDS = { CAN:/\bCAN\b|can bus|controller area network/, C:/\bC(?![+#&'’.\w-])(?=\s*(?:,|\/|and\b|und\b|et\b|y\b|programming|code))/, LIN:/\bLIN\b/, Cybersecurity:/cyber/i,
    CANoe:/\bcanoe\b|canalyzer/i, "System architecture":/system architect|systems engineering|sysml/i, Testing:/\btest(?:s|ing|er)?\b|validation|verification/i };
  const jobSkills = j => Object.entries(AX.skillKeywords).filter(([k, re]) => (JOB_WORDS[k] || re).test(j.title + " " + j.text)).map(([k]) => k);
  async function jobsPage(){
    setTitle("Jobs");
    const my = seq, top = head("Automotive Jobs & Careers", "Engineering roles worldwide, matched to the skills you build on AUTOLAXY.");
    const load = async () => { const r = await api("GET", "/api/jobs"); jobList = r.jobs.map(j => ({ ...j, skills:jobSkills(j) })); jobsAt = r.stale ? 0 : Date.now(); return r.stale; };
    if (!jobList) render(top + `<p class="muted">Loading…</p>`);
    let stale = false;
    try { if (!jobList || Date.now() - jobsAt > 300000) stale = await load(); } catch(e){ if (still(my)) render(top + `<div class="notice bad">The jobs could not be loaded. Try again in a moment.</div>`); return; }
    if (!still(my)) return;
    if (stale){   // time for an update: this visit asks for it; the page only waits when it has nothing to show
      const wait = api("POST", "/api/jobs/refresh", {}).then(load).catch(() => {});
      if (!jobList.length){ render(top + `<div class="card"><p>Looking for new jobs… this can take up to a minute.</p></div>`); await wait; if (!still(my)) return; }
    }
    if (!jobList.length) return render(top + `<div class="card"><h2>No job listings yet</h2>
      <p>Listings will appear here. Until then, choose the role you want and follow its career roadmap, step by step.</p>
      <div class="row"><a class="btn" href="#/ai?tab=road">Career roadmaps</a><a class="btn ghost" href="#/academy">Go to the Academy</a></div></div>`);
    const mine = isMember() ? Store.mySkills() : [], q = new URLSearchParams(location.hash.split("?")[1] || ""), get = k => q.get(k) || "", usual = mine.length ? "match" : "new";
    const f = { text:get("q").slice(0, 80), country:get("country"), spec:get("spec"), type:get("type"), level:get("level"), remote:get("remote") === "1", sort:get("sort") || usual };
    let page = parseInt(get("page"), 10) || 1;
    const href = n => { const u = new URLSearchParams(), put = (k, v) => { if (v) u.set(k, v); };
      put("page", n > 1 ? n : ""); put("q", f.text); ["country", "spec", "type", "level"].forEach(k => put(k, f[k])); put("remote", f.remote ? "1" : ""); put("sort", f.sort === usual ? "" : f.sort);
      return "#/jobs" + (u.size ? "?" + u : ""); };
    const uniq = k => [...new Set(jobList.map(j => j[k]).filter(Boolean))], opts = l => l.sort((a, b) => I18N.t(a).localeCompare(I18N.t(b))).map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
    const plain = s => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    jobList.forEach(j => j.words = plain([j.title, j.company, j.city, jobLand(j.country), jobLand(j.country, "en"), j.spec, ...j.skills].join(" ")));
    render(top + `
      ${mine.length ? `<div class="card" style="margin-bottom:1rem"><b>Your skills used for matching:</b> ${mine.map(s => `<span class="skill-chip">${esc(s)}</span>`).join("")}</div>`
        : isMember() ? `<div class="notice">Finish courses or run the <a href="#/ai?tab=cv">CV Analyzer</a> to get AI job matching.</div>`
        : `<div class="notice"><a href="#/get-started">Create your free account</a> <span>to see which jobs fit your skills.</span></div>`}
      <div class="filters">
        <input id="jText" maxlength="80" placeholder="Search title or skill" aria-label="Search jobs">
        <select id="jCountry" aria-label="Country"><option value="">All countries</option>${uniq("country").sort((a, b) => jobLand(a).localeCompare(jobLand(b))).map(c => `<option value="${esc(c)}" translate="no">${esc(jobLand(c))}</option>`).join("")}</select>
        <select id="jSpec" aria-label="Specialisation"><option value="">All specialisations</option>${opts(uniq("spec"))}</select>
        <select id="jType" aria-label="Type"><option value="">All types</option>${opts(uniq("type"))}</select>
        <select id="jLevel" aria-label="Level"><option value="">All levels</option>${opts(uniq("level"))}</select>
        <label class="row" style="margin:0"><input type="checkbox" id="jRemote"> Remote only</label>
        <select id="jSort" aria-label="Sort">${mine.length ? `<option value="match">Best match</option>` : ""}<option value="new">Newest first</option></select>
      </div>
      <div class="grid two" id="list"></div><div id="jPager"></div>`);
    const card = ({ j, m }) => { const miss = j.skills.filter(s => !mine.includes(s)), learn = mine.length && miss.length ? AX.courses.filter(c => c.published && c.skills.some(s => miss.includes(s))).slice(0, 3) : [];
      return `<article class="card job">
          ${mine.length && j.skills.length ? `<span class="lock mono" style="color:${m >= .5 ? "var(--green)" : m > 0 ? "var(--amber)" : "var(--muted)"}">${Math.round(m * 100)}% match</span>` : ""}
          <h3 translate="no"><a href="${esc(j.url)}" target="_blank" rel="noopener" data-go="${esc(j.src)}">${esc(j.title)}</a></h3>
          <p class="small job-at" translate="no">${esc([j.company, j.city, jobLand(j.country)].filter(Boolean).join(" · "))}</p>
          <div class="tags">${j.type ? `<span class="tag">${esc(j.type)}</span>` : ""}${j.level ? `<span class="tag">${esc(j.level)}</span>` : ""}${j.remote ? `<span class="tag free">Remote</span>` : ""}${j.spec ? `<span class="tag">${esc(j.spec)}</span>` : ""}${j.salary ? `<span class="tag" translate="no">${esc(j.salary)}</span>` : ""}</div>
          ${j.text ? `<p class="small job-text" translate="no">${esc(j.text)}</p>` : ""}
          ${j.skills.length ? `<div>${j.skills.map(s => `<span class="skill-chip ${mine.length && !mine.includes(s) ? "miss" : ""}">${esc(s)}</span>`).join("")}</div>` : ""}
          ${learn.length ? `<p class="small muted"><span>To strengthen your application, study:</span> ${learn.map(c => `<a href="#/course/${esc(c.id)}" translate="no">${esc(c.title)}</a>`).join(", ")}</p>` : ""}
          <div class="job-foot"><a class="btn small" href="${esc(j.url)}" target="_blank" rel="noopener" data-go="${esc(j.src)}">See the job ↗</a><span class="small muted" translate="no">${new Date(j.date * 1000).toLocaleDateString(I18N.locale(), { day:"numeric", month:"short", year:"numeric" })}</span>
            <a class="job-src" href="${esc(j.site)}" target="_blank" rel="noopener" translate="no">${j.src === "adzuna" ? "Jobs by Adzuna" : j.src === "jooble" ? "Jooble" : "Arbeitnow"}</a></div></article>`; };
    const draw = () => {
      const ws = plain(f.text).split(/\s+/).filter(Boolean);
      const list = jobList.filter(j => ws.every(w => j.words.includes(w)) && ["country", "spec", "type", "level"].every(k => !f[k] || j[k] === f[k]) && (!f.remote || j.remote))
        .map(j => ({ j, m:j.skills.length ? j.skills.filter(s => mine.includes(s)).length / j.skills.length : 0 }));
      list.sort((a, b) => (f.sort === "match" ? b.m - a.m : 0) || b.j.date - a.j.date);
      const box = document.getElementById("list"), pages = Math.max(1, Math.ceil(list.length / JOBS_PER_PAGE));
      page = Math.min(pages, Math.max(1, page));
      box.innerHTML = list.slice((page - 1) * JOBS_PER_PAGE, page * JOBS_PER_PAGE).map(card).join("") || `<p class="muted">No job matches these filters.</p>`;
      document.getElementById("jPager").innerHTML = pager("Job pages", href, page, pages);
      box.querySelectorAll("[data-go]").forEach(a => a.onclick = () => track("job_open", { src:a.dataset.go }));
    };
    let tt;
    const bind = (id, key, prop = "value") => { const el = document.getElementById(id); el[prop] = f[key]; f[key] = el[prop];   // an unknown value in the address = no filter
      if (key === "sort" && !f.sort) el.value = f.sort = usual;
      el.oninput = () => {
      f[key] = el[prop]; page = 1; history.replaceState(null, "", href(1)); draw();   // the results start on page 1
      if (key === "spec" || key === "country"){ clearTimeout(tt); tt = setTimeout(() => track("job_search", { spec:f.spec, country:jobLand(f.country, "en") }), 800); }
    }; };
    bind("jText","text"); bind("jCountry","country"); bind("jSpec","spec"); bind("jType","type"); bind("jLevel","level"); bind("jRemote","remote","checked"); bind("jSort","sort");
    draw();
  }

  /* ---------- challenges ---------- */
  function myChallengeTotal(){ return Object.values(st().challenges).reduce((a,b) => a + b, 0); }
  /* Written in the admin site (server/challenges.py), one version per language like the courses: the visitor's, else
     English, else the first. Passing one (its pass mark) gives its badge, once; the server grades and gives it. */
  async function loadChallenges(){
    let r = {}; try { r = await api("GET", "/api/challenges"); } catch(e){}
    AX.allChallenges = r.challenges || []; AX.myChallenges = r.mine || {}; AX.challengeTeam = !!r.team;   // team: writes them, so no Diamonds and no rank
    localizeChallenges();
  }
  function localizeChallenges(){
    AX.challenges = (AX.allChallenges || []).map(c => {
      const vs = c.versions, lang = vs[I18N.lang] ? I18N.lang : vs.en ? "en" : Object.keys(vs)[0], { versions, ...shared } = c;
      return { ...shared, ...vs[lang], lang };
    });
  }
  const earnedBadge = id => (st().earned || []).find(b => b.id === id);
  const badgeTitle = b => b.titles[I18N.lang] || b.titles.en || Object.values(b.titles)[0] || "";
  /* The badges won with challenges, as medals that open the whole badge (dashboard, profile). */
  const medalRow = () => `<ul class="medals">${(st().earned || []).map(b => `<li><a href="#/badge/${esc(b.id)}">${AXBadge.medal(b)}<span translate="no">${esc(badgeTitle(b))}</span></a></li>`).join("")}</ul>`;

  /* What the server knows of the member's attempts at a challenge: 3 a day, started = used; res = the first pass, the one
     that is ranked. */
  const myRun = id => { const m = (AX.myChallenges || {})[id] || { left:3, open:false, res:null };
    return m.again && m.again * 1000 < Date.now() ? { ...m, left:3 } : m; };
  const triesText = n => AXDiamonds.T("Attempts: {0}", n);
  const leftToday = n => AXDiamonds.T(n === 1 ? "1 attempt left today" : "{0} attempts left today", n);
  const gemsOf = c => AXDiamonds.on() && !AX.challengeTeam ? `<span class="ch-gems" translate="no">+${AXDiamonds.num(c.gems)} ${AXDiamonds.gem()}</span>` : "";

  /* The ranking of all challenges (id empty) or of one: the most completed, then the fewest attempts, then the least time. */
  async function challengeBoard(el, id, max = 10){
    let r; try { r = await api("GET", "/api/challenges/board" + (id ? "?id=" + encodeURIComponent(id) : "")); }
    catch(e){ if (el.isConnected) el.innerHTML = `<p class="small muted">The ranking could not be loaded.</p>`; return; }
    if (!el.isConnected) return;
    const face = y => y.picture ? `<img src="${esc(y.picture)}" alt="" width="28" height="28" loading="lazy" referrerpolicy="no-referrer">` : `<span aria-hidden="true">${esc(y.name.charAt(0).toUpperCase())}</span>`;
    const row = y => `<tr class="${y.me ? "me" : ""}"><td translate="no">${["🥇", "🥈", "🥉"][y.rank - 1] || y.rank}</td>
        <td><a class="gm-who" href="#/member/${esc(y.h)}"><span class="gm-face">${face(y)}</span><span translate="no">@${esc(y.name)}</span></a>${y.me ? ` <span class="small muted">(you)</span>` : ""}</td>
        <td class="num" translate="no">${y.tries}</td><td class="num" translate="no">${mmss(y.ms)}</td></tr>`;
    // all challenges: a narrow side box, so the numbers go under the name
    const item = y => `<li class="${y.me ? "me" : ""}"><span class="ch-no" translate="no">${["🥇", "🥈", "🥉"][y.rank - 1] || y.rank}</span><span class="gm-face">${face(y)}</span>
        <span class="ch-who"><a href="#/member/${esc(y.h)}" translate="no">@${esc(y.name)}</a>${y.me ? ` <span class="small muted">(you)</span>` : ""}
          <span class="ch-res"><b>${AXDiamonds.T("Challenges completed: {0}", y.done)}</b> <span>${triesText(y.tries)}</span> <span translate="no">⏱ ${mmss(y.ms)}</span></span></span></li>`;
    const list = r.rows.slice(0, max), me = r.me && !list.some(y => y.me) ? r.me : null;
    el.innerHTML = (list.length && !id ? `<ol class="ch-all">${list.map(item).join("")}${me ? item(me) : ""}</ol>` : list.length ? `<div class="table-wrap"><table class="lb ch-lb"><thead><tr><th>#</th><th>Member</th><th class="num" title="Attempts until the challenge was passed">Attempts</th><th class="num" title="Time of the attempt that passed">Time</th></tr></thead>
        <tbody>${list.map(row).join("")}${me ? row(me) : ""}</tbody></table></div>` : `<p class="small">Nobody is in this ranking yet. Be the first!</p>`)
      + (r.rows.length > max ? `<p><button type="button" class="ghost small" data-all>Show more</button></p>` : "")
      + (AX.challengeTeam ? `<p class="small muted">You write challenges, so you know the answers: you are not in the ranking.</p>` : "");
    const all = el.querySelector("[data-all]"); if (all) all.onclick = () => challengeBoard(el, id, 100);
  }

  function challengesPage(){
    setTitle("Challenges");
    const qs = n => n === 1 ? "1 question" : `${n} questions`;
    render(head("Challenges & Certifications", "Answer fast and accurately, and earn a badge for every challenge you pass.") + `
      <div class="split ch-split"><div>${AX.challenges.length ? `<div class="grid">${AX.challenges.map(c => {
        const best = st().challenges[c.id], won = earnedBadge(c.id), m = myRun(c.id);
        return `<a class="card ch-card" href="#/challenge/${esc(c.id)}"><span class="ch-medal${won ? "" : " off"}">${AXBadge.medal(c)}</span><h3 translate="no">${esc(c.title)}</h3>
          ${c.desc ? `<p class="small" translate="no">${esc(c.desc)}</p>` : ""}
          <div class="tags">${c.published ? "" : `<span class="tag" style="color:var(--amber)">Draft</span>`}${c.lang !== I18N.lang ? `<span class="tag" translate="no">${c.lang.toUpperCase()}</span>` : ""}<span class="tag">${qs(c.count)}</span><span class="tag">${c.minutes} min</span></div>
          ${m.res ? "" : gemsOf(c)}
          <p class="ch-state">${won ? `<b class="ok-text">✓ <span>Badge earned</span></b>` : best !== undefined ? "Badge not earned yet" : "Not attempted yet"}${m.res ? ` <span class="small muted">· <span>${triesText(m.res.tries)}</span> · <span translate="no">⏱ ${mmss(m.res.ms)}</span></span>`
            : m.left < 3 ? ` <span class="small muted">· <span>${esc(leftToday(m.left))}</span></span>` : ""}</p></a>`; }).join("")}</div>`
        : `<p class="muted">There is no challenge at the moment.</p>`}</div>
      <aside class="card sidebar"><h3>🏆 <span>Challenge ranking</span></h3><div id="chBoard"><p class="small muted">Loading…</p></div>
        <details class="small"><summary>How the ranking works</summary><ol class="ch-how"><li>The most challenges completed comes first.</li><li>Then the fewest attempts: passing at the first attempt beats a faster second one.</li><li>Then the least time.</li></ol>
          <p class="muted">Your first pass counts. Taking a challenge again is practice and does not change your place.</p></details>
        <p class="small"><span>Your challenge points:</span> <b translate="no">${myChallengeTotal()}</b></p></aside></div>`);
    challengeBoard(document.getElementById("chBoard"), "");
  }

  function challengePage(id){
    const c = AX.challenges.find(x => x.id === id); if (!c) return notFound();
    const n = c.count, won = earnedBadge(id), m = myRun(id), draft = !c.published, can = draft || m.left > 0 || m.open;
    setTitle(c.title);
    render(head(`${esc(c.icon)} <span translate="no">${esc(c.title)}</span>`, `<span>${n === 1 ? "1 question" : `${n} questions`}</span> · <span>${c.minutes} min</span> · <span>20 points per correct answer plus a time bonus.</span>`, `<a href="#/challenges">Challenges</a>`) + `
      <div id="cz"><div class="card ch-start"><span class="ch-medal${won ? "" : " off"}">${AXBadge.medal(c)}</span>
        <div>${c.desc ? `<p translate="no">${esc(c.desc)}</p>` : ""}
          <p><b>${won ? "You already have this badge." : "Win this badge"}</b> ${m.res ? "" : gemsOf(c)}<br><span class="small muted">${won ? `<a href="#/badge/${esc(id)}">See my badge</a>` : `Answer ${c.pass}% or more correctly to earn it.`}</span></p>
          ${m.res ? `<p class="small"><span>Your ranked result:</span> <b>${triesText(m.res.tries)}</b> · <b translate="no">⏱ ${mmss(m.res.ms)}</b></p>` : ""}
          ${!n ? `<p class="muted">This challenge has no question yet.</p>` : `${can ? `<button type="button" id="start">${m.open ? "Continue the attempt" : "Start challenge"}</button>` : ""}
          ${draft ? `<p class="small muted">This is a draft: trying it uses no attempt, and gives no badge and no Diamonds.</p>`
            : `<p class="small muted ch-left">${m.open ? "An attempt is running: its clock did not stop." : m.left ? `<b>${esc(leftToday(m.left))}</b> · <span>The clock starts with the button, and an attempt you leave counts too.</span>`
              : `<b>You used your 3 attempts today.</b> <span>${esc(AXDiamonds.T("You can try again from {0}.", new Date(m.again * 1000).toLocaleString(I18N.locale(), { weekday:"long", hour:"2-digit", minute:"2-digit" })))}</span>`}</p>`}`}</div></div></div>
      ${draft ? "" : `<section class="section ch-rank"><h2>Ranking of this challenge</h2><p class="small muted">The fewest attempts first, then the least time.</p><div id="chRank"><p class="small muted">Loading…</p></div></section>`}`);
    const rank = () => { const el = document.getElementById("chRank"); if (el) challengeBoard(el, id); };
    rank();
    const btn = document.getElementById("start");
    if (btn) btn.onclick = async () => {
      const my = seq, box = document.getElementById("cz");
      btn.disabled = true;
      let run;
      try { run = await api("POST", "/api/challenge/start", { id, lang:c.lang }); }   // the questions come now: the clock of the server runs
      catch(e){ toast(I18N.t(e.message)); await loadChallenges(); if (still(my)) challengePage(id); return; }
      if (!still(my)) return;
      if (!draft) AX.myChallenges[id] = run.mine;
      const end = Date.now() + run.seconds * 1000; let finished = false;
      box.innerHTML = `<p class="mono" id="timer" style="font-size:1.4rem;color:var(--amber)"></p><div style="max-width:48rem">${quizForm(run.questions, async (_, form, picks) => {
        finished = true; clearInterval(iv);
        form.insertAdjacentHTML("beforeend", `<div id="chOut" role="status"><p class="muted">Checking your answers…</p></div>`);
        const out = document.getElementById("chOut"), links = first => `<div class="row">${first}<a class="btn ghost" href="#/challenges">See the leaderboard</a></div>`;
        const show = r => {
          markAnswers(form, run.questions, r);
          const pts = r.late ? 0 : r.correct * 20 + (r.correct ? Math.round(Math.max(0, c.minutes * 60 - r.ms / 1000) / 4) : 0), best = st().challenges[id];
          if (best === undefined || pts > best){ st().challenges[id] = pts; if (best === undefined) Store.addPoints(15, "challenge completed"); }
          Store.save(); track("challenge", { id, score:pts });
          const left = draft ? 3 : r.mine.left;
          out.innerHTML = `<div class="notice ${r.pass ? "ok" : "bad"}"><b>${r.correct}/${n} correct · ${pts} points</b> <span translate="no">⏱ ${mmss(r.ms)}</span>${r.late ? ` <span>The time was over before your answers arrived.</span>` : ""}</div>`
            + (r.new ? `<div class="card ch-win">${AXBadge.medal(c)}<div><h2>You earned the badge!</h2><p translate="no"><b>${esc(c.title)}</b></p>
              <p class="small muted">Download it, print it, or find it on your dashboard.</p>${links(`<a class="btn" href="#/badge/${esc(id)}">See my badge</a>`)}</div></div>`
            : r.pass ? links(earnedBadge(id) ? `<a class="btn" href="#/badge/${esc(id)}">See my badge</a>` : "")
            : `<p>${`You need ${c.pass}% to earn the badge.`} <b>${esc(left ? leftToday(left) : I18N.t("You used your 3 attempts today."))}</b></p>${links(left ? `<button type="button" data-again>Try again</button>` : "")}`);
          const again = out.querySelector("[data-again]"); if (again) again.onclick = () => { challengePage(id); window.scrollTo(0, 0); };
          out.scrollIntoView({ block:"center", behavior:"smooth" });
        };
        // the server grades the answers with its own clock, and gives the badge and the Diamonds (server/challenges.py grade)
        const send = async () => {
          out.innerHTML = `<p class="muted">Checking your answers…</p>`;
          try {
            const r = await api("POST", "/api/challenge", { id, run:run.run, picks });
            if (!draft) AX.myChallenges[id] = r.mine;
            st().earned = r.earned;
            if (typeof r.balance === "number"){ AXDiamonds.balance(r.balance); AXDiamonds.show(r.got); }
            if (r.new && window.AXNotify) AXNotify.refresh();
            if (still(my)){ show(r); rank(); }
          } catch(err){
            if (!still(my)) return;
            out.innerHTML = `<div class="notice bad"><span>${esc(I18N.t(err.status ? err.message : "Your result could not be sent: check your connection."))}</span> ${err.status && err.status < 500 ? "" : `<button type="button" class="ghost small" data-send>Send again</button>`}</div>`;
            const b = out.querySelector("[data-send]"); if (b) b.onclick = send;
          }
        };
        send();
      }, "Finish", true)}</div>`;
      const tick = () => {
        const el = document.getElementById("timer"); if (!el){ clearInterval(iv); return; }
        const left = end - Date.now();
        el.textContent = `⏱ ${mmss(left)}`;
        if (left <= 0 && !finished){
          clearInterval(iv);
          const form = box.querySelector("form");
          form.querySelectorAll("input[required]").forEach(x => x.required = false); // unanswered = wrong
          toast("Time is up!"); form.requestSubmit();
        }
      };
      const iv = setInterval(tick, 1000); tick();
      cleanup = () => clearInterval(iv);
    };
  }

  /* ---------- a challenge's badge (#/badge/:id): a small portrait sheet to keep, share or print (js/badge.js) ---------- */
  function badgePage(id){
    const b = earnedBadge(id), c = AX.challenges.find(x => x.id === id);
    setTitle("Badge");
    if (!b){
      if (!c) return notFound();
      render(head("Badge", "", `<a href="#/challenges">Challenges</a>`) + `<div class="card ch-start"><span class="ch-medal off">${AXBadge.medal(c)}</span>
        <div><p><b translate="no">${esc(c.title)}</b></p><p>You have not earned this badge yet.</p><a class="btn" href="#/challenge/${esc(id)}">Take the challenge</a></div></div>`);
      return;
    }
    const title = badgeTitle(b), name = st().user.name, date = fmtDate(new Date(b.t * 1000).toISOString().slice(0, 10)), my = seq;
    render(`<style>${AXBadge.PAGE}</style><div class="bdg-sheet" id="bdg" role="img" aria-label="${esc(`${I18N.t("CHALLENGE BADGE")}: ${title}, ${name}, ${date}`)}"></div>
      <div class="row no-print" style="justify-content:center"><button type="button" data-save="pdf" disabled>Download PDF</button><button type="button" class="ghost" data-save="png" disabled>Download picture</button>
        <button type="button" class="ghost" id="bPrint" disabled>🖨 Print</button><a class="btn ghost" href="#/dashboard">My dashboard</a></div>`);
    const file = AXCert.fileName(name, title, "Badge"); document.title = file;   // the name suggested when printing to PDF
    AXBadge.draw({ ...b, title, name, date }).then(cv => {
      if (!still(my)) return;
      document.getElementById("bdg").appendChild(cv);
      app.querySelectorAll("[data-save], #bPrint").forEach(x => x.disabled = false);
      document.getElementById("bPrint").onclick = () => print();
      app.querySelectorAll("[data-save]").forEach(x => x.onclick = async () => {
        x.disabled = true;
        try { const pdf = x.dataset.save === "pdf"; download(pdf ? await AXBadge.pdf(cv, file) : await AXBadge.png(cv), file + (pdf ? ".pdf" : ".png")); }
        catch(err){ toast("The file could not be made. Use Print instead."); }
        finally { x.disabled = false; }
      });
    }).catch(() => { if (still(my)) toast("The badge could not be drawn. Please reload the page."); });
  }

  /* ---------- pricing ----------
     What Diamonds unlock, the two PayPal offers with the member's order, the coupon code and the offers for
     companies. Visitors get "Get started"; members switch plans here (a demo: payments are not connected). */
  /* Learning is free; Premium courses and simulators are unlocked one by one with Diamonds, at the price the admin gave each of them.
     Whoever wants everything pays full access with PayPal: one month, or for good. Nobody opens it for themselves: the member sends
     PayPal's transaction ID and an admin confirms the payment (server/plans.py, admin.html#/plans). */
  function pricingPage(){
    if (!selling()){ location.replace(isMember() ? "#/diamonds?tab=store" : "#/"); return; }   // hidden for now
    if (cleanup){ cleanup(); cleanup = null; }   // drawn again after a coupon
    setTitle("Pricing");
    const my = seq, full = Store.hasFullAccess(), until = (Store.account() || {}).until, forGood = full && !until, member = isMember(), offers = serverCfg.offers || { month:9.99, life:299, paypal:false };
    const icon = d => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`, CHECK = icon('<path d="m5 12.5 4.5 4.5L19 7.5"/>');
    // $9.99: the dollars large, the sign small, the cents over how long it lasts (the condensed figures of the news headlines)
    const money = (n, per) => { const [i, d] = n.toFixed(2).split(".");
      return `<span class="pr-cur">$</span><span class="pr-int">${i}</span><span class="pr-tail">${n && d !== "00" ? `<span class="pr-dec">.${d}</span>` : ""}<span class="pr-per">${per}</span></span>`; };
    const contact = document.querySelector('#mainNav [data-page="contact"], .sitefoot [data-page="contact"]'), write = contact ? esc(contact.getAttribute("href")) : "";
    let order = null;
    const pay = (id, lead) => forGood ? `<p class="pr-btn pr-incl">${CHECK}<span>Included</span></p>`
      : !member ? `<a class="btn pr-btn${lead}" href="${st().user ? "#/profile" : "#/get-started"}">Get started</a>`
      : offers.paypal ? `<button type="button" class="pr-btn${lead}" data-offer="${id}" ${order && order.state === "sent" ? "disabled" : ""}>Pay with PayPal</button>`
      : write ? `<a class="btn pr-btn${lead}" href="${write}">Contact us</a>` : "";
    const ALL = ["Every Premium course","Every simulator","All certificates","Unlimited AI assistant","Full CV analyser"];
    const cards = () => [
      ["gems", "Diamonds", "Learn for free and unlock what you want, one by one.", money(0, "always"), member ? `<a class="btn pr-btn ghost" href="#/diamonds?tab=store">Open the store</a>` : `<a class="btn pr-btn ghost" href="${st().user ? "#/profile" : "#/get-started"}">Get started</a>`,
        ["Free courses with quizzes and certificates","Community, news and jobs","You earn Diamonds by learning","Premium courses and simulators: each has its price in Diamonds","AI assistant: 10 questions a day"]],
      ["month", "Premium for 1 month", "Everything open for one month. It ends by itself.", money(offers.month, "for 1 month"), pay("month", ""), ALL],
      ["life", "Premium for good", "Everything open, without an end date.", money(offers.life, "once"), pay("life", " ghost"), [...ALL, "New Premium content too"]]];
    const BIZ = [
      [icon('<path d="M2.5 9 12 4.5 21.5 9 12 13.5z"/><path d="M6.5 11v4.6c1.5 1.4 3.4 2.1 5.5 2.1s4-.7 5.5-2.1V11M21.5 9v5"/>'), "Corporate training", "Training packages for engineering teams."],
      [icon('<rect x="3" y="7.5" width="18" height="12" rx="2"/><path d="M8.5 7.5V6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1.5M3 13h18"/>'), "Featured job ads", "Reach automotive talent worldwide."],
      [icon('<path d="M4 10v4h3l6 4.5v-13L7 10z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/>'), "Sponsored content", "Educational content for automotive technology companies."]
    ];
    render(`<div class="pr-page">` + head("Pricing", "Learn for free and unlock with Diamonds, or open everything at once.") + `
      ${full ? `<div class="notice ok"><b>⭐ <span>${paidPlan() ? "You have Premium." : "You have full access."}</span></b> <span>${accessText()}</span></div>` : ""}
      <div class="pr-plans no-reserve" id="prCards"></div>
      <div id="prOrder" aria-live="polite"></div>
      <p class="pr-fine"><span>${offers.paypal ? "Both are single payments: nothing renews by itself. Premium opens once an admin has confirmed your payment." : "Payment with PayPal opens soon. Write to us if you want Premium now."}</span></p>
      ${full || serverCfg.offline ? "" : `<form class="pr-coupon" id="cpF">
        <label for="cpC" class="pr-cp-t">${icon('<path d="M3.5 12.2V5a1.5 1.5 0 0 1 1.5-1.5h7.2L20.5 11.8a1.5 1.5 0 0 1 0 2.1l-6.6 6.6a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.4"/>')}<span>Have a coupon code?</span></label>
        <span class="pr-cp-f"><input id="cpC" required maxlength="24" autocomplete="off" placeholder="e.g. WELCOME30"><button>Redeem</button></span>
        <span class="small" id="cpM" role="status"></span></form>`}
      <section class="pr-biz" aria-labelledby="prBiz">
        <div class="pr-biz-head"><h2 id="prBiz">For companies</h2><p>Work with AUTOLAXY to train your teams or reach automotive talent.</p>
          ${write ? `<a class="btn ghost" href="${write}">Contact us</a>` : ""}</div>
        <ul class="pr-biz-list">${BIZ.map(([ic, t, d]) => `<li>${ic}<h3>${t}</h3><p>${d}</p></li>`).join("")}</ul>
      </section></div>`);
    const $ = id => document.getElementById(id), usd = n => "$" + Number(n).toFixed(2);
    const send = async (what, body) => { order = (await api("POST", "/api/order/" + what, body)).order; if (still(my)) draw(); };
    function draw(){
      $("prCards").innerHTML = cards().map(([id, name, blurb, price, act, feats]) => `
        <article class="pr-plan${id === "month" ? " lead" : ""}" aria-labelledby="pr-${id}"><h2 id="pr-${id}">${id === "gems" ? AXDiamonds.gem() + " " : ""}<span>${name}</span></h2>
          <p class="pr-blurb">${blurb}</p><p class="pr-price">${price}</p>${act}
          <ul class="pr-feats">${feats.map(f => `<li>${CHECK}<span>${f}</span></li>`).join("")}</ul></article>`).join("");
      app.querySelectorAll("[data-offer]").forEach(b => { b.onclick = async () => {
        b.disabled = true; track("plan_choose", { plan:b.dataset.offer });
        try { await send("new", { offer:b.dataset.offer }); $("prOrder").scrollIntoView({ block:"center", behavior:"smooth" }); } catch(e){ b.disabled = false; toast(I18N.t(e.message)); } }; });
      const o = order, box = $("prOrder"); if (!o){ box.innerHTML = ""; return; }
      const what = o.offer === "month" ? "Premium for 1 month" : "Premium for good", me = !/cgi-bin/.test(o.url);
      box.innerHTML = o.state === "sent" ? `<section class="card pr-order"><h2>We are checking your payment</h2><p><span>${what}</span> · <b translate="no">${usd(o.amount)}</b> · <span translate="no">${esc(o.tx)}</span></p>
          <p class="small muted">Premium opens as soon as an admin has found it in PayPal. You get a notification.</p></section>`
        : o.state === "no" ? `<section class="card pr-order"><h2>Your payment was not confirmed</h2><p><b>Reason:</b> <span translate="no">${esc(o.note)}</span></p><p class="small muted"><span translate="no">${esc(o.id)} · ${esc(o.tx)}</span></p>
          ${write ? `<p><a href="${write}">Contact us</a></p>` : ""}</section>`
        : `<section class="card pr-order"><div class="item-top"><h2>${what}</h2><button type="button" class="ghost small del" id="poNo">Cancel</button></div>
          <ol><li><b>${esc(I18N.t("Pay {0} with PayPal.").replace("{0}", usd(o.amount)))}</b>${me ? `<p class="small">${esc(I18N.t("Write this code in PayPal’s message field: {0}").replace("{0}", o.id))}</p>` : ""}
              ${o.url ? `<p><a class="btn" href="${esc(o.url)}" target="_blank" rel="noopener noreferrer">Open PayPal ↗</a></p>` : ""}</li>
            <li><b>Then send us the transaction ID.</b><p class="small muted">It is on PayPal’s receipt and in its e-mail: 17 letters and digits.</p>
              <form class="row" id="poF"><input id="poT" required minlength="10" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Transaction ID" placeholder="e.g. 5TY05013RG002845M"><button>Send</button></form></li></ol>
          <p class="small bad-text" id="poM" role="alert"></p></section>`;
      if (o.state !== "open") return;
      const fail = e => { $("poM").textContent = I18N.t(e.message); };
      $("poNo").onclick = () => send("cancel", { id:o.id }).catch(fail);
      $("poF").onsubmit = e => { e.preventDefault(); send("paid", { id:o.id, tx:$("poT").value }).catch(fail); };
    }
    draw(); bindCoupon(pricingPage);
    if (member && !forGood) api("GET", "/api/order").then(r => { if (r.order && still(my)){ order = r.order; draw(); } }).catch(() => {});
  }

  /* ---------- coupon codes ---------- */
  // the name of the plan an admin confirmed or gave (server/plans.py), or "" ("pro": a plan of an earlier version)
  const paidPlan = () => { const a = Store.account() || {}; return a.source === "plan" ? a.plan === "pro" ? "Professional" : "Premium" : ""; };
  function accessText(){
    const a = Store.account() || {};
    if (a.source === "plan") return a.until ? `Your plan runs until ${new Date(a.until*1000).toLocaleDateString(I18N.locale(), { day:"numeric", month:"long", year:"numeric", timeZone:"UTC" })}.` : "Your plan has no end date.";
    if (a.source === "coupon") return a.until ? `Unlocked with a coupon until ${new Date(a.until*1000).toLocaleDateString(I18N.locale(), { day:"numeric", month:"long", year:"numeric" })}.` : "Unlocked for good with a coupon.";
    if (a.source === "admin") return "You are an administrator.";
    return "An administrator unlocked every feature for your account — no plan needed.";
  }
  function couponBox(){
    if (serverCfg.offline) return "";
    return `<form class="card row" id="cpF" style="margin:1rem 0;max-width:34rem">
      <label for="cpC" style="margin:0;flex-basis:100%">Have a coupon code?</label>
      <input id="cpC" required maxlength="24" autocomplete="off" placeholder="e.g. WELCOME30" style="flex:1;min-width:10rem;text-transform:uppercase">
      <button>Redeem</button><span class="small" id="cpM" style="flex-basis:100%"></span></form>`;
  }
  function bindCoupon(after){
    const f = document.getElementById("cpF"); if (!f) return;
    f.onsubmit = async e => {
      e.preventDefault(); const m = document.getElementById("cpM");
      if (!st().user){ m.innerHTML = `Please <a href="#/profile">sign in</a> first, then redeem the code.`; return; }
      try {
        const r = await api("POST", "/api/redeem", { code:f.cpC.value });
        Store.useAccount(r); track("coupon", {}); updateChip(); await loadCourses();
        toast(r.days ? `Full access unlocked for ${r.days} days` : "Full access unlocked"); after();
      } catch(err){ m.textContent = err.message; m.style.color = "var(--red)"; }
    };
  }

  /* ---------- search (top bar 🔍, or press "/") ---------- */
  const fold = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const plainText = new WeakMap();
  function lessonText(l){
    if (!plainText.has(l)){
      const html = l.html ? AXRich.clean(l.html) : md(l.body || "");   // DOMParser never runs scripts
      plainText.set(l, (new DOMParser().parseFromString(html, "text/html").body.textContent || "").replace(/\s+/g, " ").trim());
    }
    return plainText.get(l);
  }
  /* Escaped text with every searched word marked. */
  function marked(text, words){
    const f = fold(text), hits = [];
    words.forEach(w => { for (let i = f.indexOf(w); i >= 0 && hits.length < 50; i = f.indexOf(w, i + w.length)) hits.push([i, i + w.length]); });
    hits.sort((a, b) => a[0] - b[0]);
    let out = "", at = 0;
    hits.forEach(([a, b]) => { if (a < at) return; out += esc(text.slice(at, a)) + "<mark>" + esc(text.slice(a, b)) + "</mark>"; at = b; });
    return out + esc(text.slice(at));
  }
  function snippet(text, words){
    const i = Math.max(0, fold(text).indexOf(words[0]));
    const a = Math.max(0, i - 70), b = Math.min(text.length, i + 130);
    return (a ? "…" : "") + marked(text.slice(a, b), words) + (b < text.length ? "…" : "");
  }
  document.addEventListener("keydown", e => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target; if (t.closest && t.closest("input, textarea, select, [contenteditable]")) return;
    e.preventDefault(); if (curPath() !== "/search") location.hash = "#/search"; else document.getElementById("sQ").focus();
  });
  function searchPage(){
    setTitle("Search");
    const q0 = new URLSearchParams(location.hash.split("?")[1] || "").get("q") || "";
    render(head("Search", "Courses, lessons, simulators, news, discussions, jobs and challenges.") + `
      <input id="sQ" type="search" value="${esc(q0)}" placeholder="What are you looking for?" aria-label="Search the platform" autocomplete="off" class="search-big">
      <div id="sOut" style="margin-top:1.2rem"></div>`);
    const my = seq, inp = document.getElementById("sQ");
    let forum = [];
    if (!serverCfg.offline) Promise.all([api("GET", "/api/community/feed?per=500"), cmLoad()]).then(([r]) => { if (still(my)){ forum = r.threads; run(); } }).catch(() => {});
    const both = (...xs) => xs.map(x => x + " " + I18N.t(x)).join(" ");   // the English text and its translation both match
    const pages = [["Academy","#/academy"],["Simulators","#/simulators"],["News","#/news"],["Community","#/community"],["AI Assistant","#/ai"],
      ["Jobs","#/jobs"],["Challenges","#/challenges"],...(selling() ? [["Pricing","#/pricing"]] : []),["My profile","#/profile"],["Dashboard","#/dashboard"],["Settings","#/settings"],["Help center","#/help"],["Check a certificate","#/verify"]];
    // the information pages, with their titles in every language, are the links in the top menu and the footer
    const info = [...document.querySelectorAll("#mainNav [data-page], .sitefoot [data-page]")].map(a => ({ href:a.getAttribute("href"), label:a.textContent, all:Object.values(JSON.parse(a.dataset.l)).join(" ") }));
    function run(){
      const q = inp.value.trim(), out = document.getElementById("sOut");
      history.replaceState(null, "", "#/search" + (q ? "?q=" + encodeURIComponent(q) : ""));
      const words = fold(q).split(/\s+/).filter(Boolean);
      if (q.length < 2){ out.innerHTML = ""; return; }   // nothing to show yet
      const has = text => { const t = fold(text); return words.every(w => t.includes(w)); };
      const groups = [];
      const add = (title, items) => { if (items.length) groups.push([title, items]); };
      add("Pages", pages.filter(([l]) => has(both(l))).map(([l, h]) => `<a class="search-hit" href="${h}"><b>${l}</b></a>`)
        .concat(info.filter(p => has(p.all)).map(p => `<a class="search-hit" href="${p.href}"><b translate="no">${marked(p.label, words)}</b></a>`)));
      add("Courses", AX.courses.filter(c => has([c.title, c.bio, c.desc, c.category, I18N.t(c.category), c.level, I18N.t(c.level), ...c.skills].join(" "))).map(c =>
        `<a class="search-hit" href="#/course/${c.id}"><b><span aria-hidden="true">${esc(c.icon)}</span> <span translate="no">${marked(c.title, words)}</span></b>
          <span class="small muted"><span>${esc(c.category)}</span> · <span>${c.level}</span></span>${c.bio || c.desc ? `<p class="small" translate="no">${snippet(c.bio || c.desc, words)}</p>` : ""}</a>`));
      const lessons = [];
      AX.courses.forEach(c => (c.chapters || []).forEach((ch, ci) => ch.lessons.forEach((l, li) => {
        const text = lessonText(l);
        if (has(l.title + " " + text)) lessons.push(`<a class="search-hit" href="#/lesson/${c.id}/${ci}/${li}"><b><span translate="no">${marked(l.title, words)}</span>${lessonOpen(c, ci, li) ? "" : " 🔒"}</b>
          <span class="small muted" translate="no">${esc(c.title)} › ${esc(ch.title)}</span>${text ? `<p class="small" translate="no">${snippet(text, words)}</p>` : ""}</a>`);
      })));
      add("Lessons", lessons);
      add("Simulators", liveSims().filter(s => has([s.title, s.desc, simText(s, "title", false), simText(s, "desc", false)].join(" "))).map(s =>
        `<a class="search-hit" href="#/sim/${esc(s.id)}"><b><span aria-hidden="true">${esc(s.icon)}</span> ${simText(s, "title")}</b><p class="small">${simText(s, "desc")}</p></a>`));
      add("News", newsFor().filter(n => has(n.title + " " + n.summary + " " + both(n.cat))).map(n =>
        `<a class="search-hit" href="/news/${esc(n.id)}"><b translate="no">${esc(n.title)}</b><span class="small muted"><span>${esc(n.cat)}</span> · ${fmtDate(n.date)}</span><p class="small">${esc(n.summary)}</p></a>`));
      add("Discussions", forum.filter(t => { const s = cmSpace(t.space); return has([t.title, t.excerpt, t.tags.join(" "), s ? s.name + " " + spaceText(s, "name") : ""].join(" ")); }).map(t =>
        `<a class="search-hit" href="#/thread/${esc(t.id)}"><b translate="no">${marked(t.title, words)}</b><span class="small muted">${spaceName(cmSpace(t.space))} · <span>${t.replies === 1 ? "1 answer" : t.replies + " answers"}</span></span>${t.excerpt ? `<p class="small" translate="no">${snippet(t.excerpt, words)}</p>` : ""}</a>`));
      if (serverCfg.jobs) add("Jobs", [`<a class="search-hit" href="#/jobs?q=${encodeURIComponent(q)}"><b>Search the job listings for these words</b></a>`]);
      add("Challenges", AX.challenges.filter(c => c.published && has(both(c.title + " " + c.desc))).map(c =>
        `<a class="search-hit" href="#/challenge/${esc(c.id)}"><b><span aria-hidden="true">${esc(c.icon)}</span> <span translate="no">${esc(c.title)}</span></b></a>`));
      const total = groups.reduce((n, g) => n + (g[0] === "Jobs" ? 0 : g[1].length), 0);
      noteSearch(q, total);
      out.innerHTML = (!total ? `<p class="muted">No results. Try another word.</p>` : `<p class="small muted">${total === 1 ? "1 result" : total + " results"}</p>`) + groups.map(([title, items]) => `<section class="search-group">
            <h2>${title} <span class="count">${items.length}</span></h2><div class="search-list">${items.slice(0, 12).join("")}</div>
            ${items.length > 12 ? `<p class="small muted">${items.length - 12} more. Add a word to narrow the search.</p>` : ""}</section>`).join("");
    }
    let t; inp.oninput = () => { clearTimeout(t); t = setTimeout(run, 150); };
    /* What people look for, and what they do not find (admin dashboard): sent once the visitor has stopped typing, and kept
       without saying who searched. Not the team's own searches, nor anything like an address or a number. */
    let nt, noted = "";
    function noteSearch(q, n){
      clearTimeout(nt);
      nt = setTimeout(() => {
        const w = q.toLowerCase().replace(/\s+/g, " ").slice(0, 60);
        if (w.length < 3 || w === noted || /@|\d{5}/.test(w) || Store.isStaff() || !still(my)) return;
        noted = w; track("search", { q:w, n });
      }, 1800);
    }
    inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
    run();
  }

  /* ---------- profile ---------- */
  /* Bookmarks and notes: one folder per course with everything the learner kept in it, in the order of the course.
     Only the courses in the learner's language. onlyId: just the folder of that course. */
  function noteFolders(onlyId){
    const s = st(), keys = new Set([...Object.keys(s.bookmarks).filter(k => s.bookmarks[k].on), ...Object.keys(s.notes).filter(k => s.notes[k].text.trim())]);
    const folders = new Map();
    keys.forEach(k => {
      const [cid, pos] = k.split("|");
      if (!pos || (onlyId && cid !== onlyId)) return;   // no position: a favorite course
      const c = course(cid), [ci, li] = pos.split("-").map(Number), l = c && c.chapters && c.chapters[ci] && c.chapters[ci].lessons[li];
      if (!l) return;   // the lesson was removed from the course
      if (!folders.has(cid)) folders.set(cid, { c, t:0, rows:[] });
      const f = folders.get(cid);
      f.rows.push({ k, ci, li, l, on:Store.bookmarked(k), note:Store.note(k).trim() });
      f.t = Math.max(f.t, (s.bookmarks[k] || {}).t || 0, (s.notes[k] || {}).t || 0);
    });
    folders.forEach(f => f.rows.sort((a, b) => a.ci - b.ci || a.li - b.li));
    return [...folders.values()].sort((a, b) => b.t - a.t);
  }
  function folderHtml(f, open){
    const notes = f.rows.filter(r => r.note).length, marks = f.rows.filter(r => r.on).length;
    const count = (n, one, many) => n ? `<span class="tag">${n === 1 ? one : n + " " + many}</span>` : "";
    return `<details class="note-folder" ${open ? "open" : ""}>
      <summary><span aria-hidden="true">📁</span> <b translate="no">${esc(f.c.title)}</b> ${count(notes, "1 note", "notes")} ${count(marks, "1 bookmark", "bookmarks")}</summary>
      ${notes ? `<button type="button" class="ghost small" data-pdf="${f.c.id}">⬇ Download my notes (PDF)</button>` : ""}
      <ul class="saved-list">${f.rows.map(r => `<li><div class="item-top no-reserve"><div>
        <span class="small muted">Chapter ${r.ci + 1}</span> <span class="small muted" aria-hidden="true">›</span>
        <a href="#/lesson/${f.c.id}/${r.ci}/${r.li}">${r.on ? "★ " : ""}<span translate="no">${esc(r.l.title)}</span></a></div>
          ${r.note ? `<span class="item-act"><button type="button" class="ghost small note-del" data-ndel="${esc(r.k)}" aria-label="Delete this note" title="Delete this note"><span aria-hidden="true">🗑</span> <span>Delete</span></button></span>` : ""}</div>
        ${r.note ? `<p translate="no">${esc(r.note)}</p>` : ""}</li>`).join("")}</ul></details>`;
  }
  /* Deleting a note (its text becomes empty, which also reaches the learner's other devices). After it, the lists of
     notes on the page are drawn again: the lesson page sets refreshNotes, the profile has #savedBox. */
  let refreshNotes = null;
  app.addEventListener("click", e => {
    const b = e.target.closest("[data-ndel]"); if (!b) return;
    if (!confirm(I18N.t("Delete this note? This cannot be undone."))) return;
    const open = [...app.querySelectorAll(".note-folder")].map(d => d.open);
    Store.setNote(b.dataset.ndel, "");
    toast("Note deleted");
    if (refreshNotes && document.getElementById("noteAll")) refreshNotes(b.dataset.ndel);
    const box = document.getElementById("savedBox");
    if (box){ box.innerHTML = savedLessons(); box.querySelectorAll(".note-folder").forEach((d, i) => { if (open[i]) d.open = true; }); }
  });
  function savedLessons(){
    const fs = noteFolders();
    return fs.length ? fs.map(f => folderHtml(f, fs.length === 1)).join("")
      : `<p class="small">Use ☆ Bookmark and 📝 My notes on any lesson. You find them here, in one folder per course.</p>`;
  }
  function download(blob, name){
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  async function notesDownload(id, btn){
    if (saveNote) saveNote();
    const f = noteFolders(id)[0]; if (!f) return;
    btn.disabled = true;
    try {
      download(await notesPdf({ title:f.c.title, sub:[I18N.t("My notes"), st().user.name, fmtDate(today())].join(" · "),
        items:f.rows.filter(r => r.note).map(r => ({ label:I18N.t("Chapter " + (r.ci + 1)), head:r.l.title, text:r.note })) }),
        id.replace(/^c-/, "") + "-notes.pdf");
    } catch(e){ toast("The PDF could not be made."); }
    btn.disabled = false;
  }
  function profilePage(){
    const s = st(), u = s.user;
    setTitle(u ? "My profile" : "Log in");
    if (!u) return signInPage();
    const mode = sessionStorage.getItem("ax_auth"); sessionStorage.removeItem("ax_auth");
    if (!u.role){
      // Signed in with Google/LinkedIn but not signed up on AUTOLAXY yet: create the account, once.
      const roles = ["Student", "Graduate", "Professional", "Automotive enthusiast"], pre = signupPrefill(u);
      render(authShell("Create your account", "One last step. You only do this once: next time, just log in.", `
        <form id="su" class="su-form">
          <p class="small req-note"><span aria-hidden="true">*</span> <span>Every field is required: your account is created only when all of them are filled in.</span></p>
          ${mode === "login" ? `<div class="notice small" style="margin-top:0">No AUTOLAXY account was found for this e-mail yet, so let's create one.</div>` : ""}
          <p class="small muted"><span>Signed in with</span> <b>${methodName(u.provider)}</b> · <b translate="no">${esc(u.email)}</b></p>
          <div class="field-grid">
            <div><label for="sFirst">First name</label><input id="sFirst" required maxlength="40" autocomplete="given-name" value="${esc(pre.first)}" aria-describedby="sNameH"></div>
            <div><label for="sLast">Last name</label><input id="sLast" required maxlength="40" autocomplete="family-name" value="${esc(pre.last)}" aria-describedby="sNameH"></div>
          </div>
          <p class="small muted" id="sNameH">Write your real full name as it should appear on your certificates. You confirm it before your first certificate; after that, it can no longer be changed.</p>
          <label for="sUser">Username</label>${usernameInput("sUser", pre.username)}
          <label for="sRole">I am a…</label><select id="sRole" required><option value="">Choose one</option>${roles.map(r => `<option value="${r}">${r}</option>`).join("")}</select>
          <label for="sLevel">My level</label><select id="sLevel" required><option value="">Choose your level</option>${Object.entries(AX.levels).map(([k,v]) => `<option value="${k}">${k} — ${v}</option>`).join("")}</select>
          <label for="sCountry">Country</label>${countrySelect("sCountry", "", true)}
          <div class="su-act"><button>Create my account</button>
          <button type="button" class="ghost" id="suCancel">Cancel</button></div>
        </form>`));
      document.getElementById("su").onsubmit = async e => {
        e.preventDefault(); const f = e.target, b = f.querySelector("button");
        if (!filledIn(f)) return;
        const name = `${f.sFirst.value.trim()} ${f.sLast.value.trim()}`.trim();
        const prof = { name:name || u.name, first:f.sFirst.value.trim(), last:f.sLast.value.trim(), username:f.sUser.value.trim(), role:f.sRole.value, level:f.sLevel.value, country:f.sCountry.value, lang:I18N.lang };
        b.disabled = true;
        if (!await usernameOk(f.sUser)){ b.disabled = false; return; }
        try { await api("POST", "/api/profile", prof); }
        catch(err){ b.disabled = false; toast(err.message); return; }
        prof.username = prof.username.replace(/^@/, "").toLowerCase();
        localStorage.removeItem("ax_signup");
        Object.assign(u, prof);
        track("signup", { role:u.role, level:u.level });
        Store.save(); Store.addPoints(10, "welcome to AUTOLAXY");
        await loadCourses(); updateChip();   // members get the lessons' text (visitors only the outlines)
        const next = takeNext();
        if (next) location.hash = next; else profilePage();
      };
      const suF = document.getElementById("su");
      watchUsername(suF.sUser, { first:suF.sFirst, last:suF.sLast, hint:() => emailWord(u.email) });
      document.getElementById("suCancel").onclick = async () => {
        try { await api("POST", "/auth/logout"); } catch(e){}
        Store.useAccount(null); await loadCourses(); updateChip(); profilePage();
      };
      return;
    }
    // Came here from "Log in to comment" on a news article (js/pages.js): back to its comments, within 30 minutes.
    try {
      const back = JSON.parse(sessionStorage.getItem("ax_return") || "null");
      sessionStorage.removeItem("ax_return");
      if (back && Date.now() - back.t < 1800000 && /^\/news\/[\w-]{1,80}#comments$/.test(back.to)){ location.href = back.to; return; }
    } catch(e){}
    if (mode) toast(`Welcome back, ${u.name.split(" ")[0]}!`);
    const certs = Store.completedCourses(), badges = Store.badges(), skills = Store.mySkills();
    const roles = ["Student", "Graduate", "Professional", "Automotive enthusiast"];
    if (u.role && !roles.includes(u.role)) roles.push(u.role);
    const won = s.earned || [], got = badges.filter(b => b.got).length + won.length, nm = nameParts(u), gaps = profileGaps(u);
    render((gaps.length ? `<div class="notice bad" id="pfGaps"><p><b>Complete your profile</b></p>
        <p><span>Every field of your profile is required. Still missing:</span> ${gaps.map(g => `<b>${esc(I18N.t(g))}</b>`).join(", ")}</p></div>`
      : mustConfirm() ? confirmBox("Until then, you cannot receive certificates.") : "") + `
      <section class="pf-hero card">
        ${bigAvatar(u)}
        <div class="pf-id">
          <h1><span translate="no">${esc(u.name)}</span>${u.confirmed ? ` <span class="tag ok pf-ok" title="${esc(I18N.t("Your name is confirmed."))}">✓ <span>Name confirmed</span></span>` : ""}</h1>
          ${u.username ? `<p class="pf-user muted" translate="no">@${esc(u.username)}</p>` : ""}
          <p class="pf-line"><span>${esc(u.role)}</span>${u.level ? ` <span aria-hidden="true">·</span> <span>${esc(u.level)}</span>` : ""}${u.country ? ` <span aria-hidden="true">·</span> <span translate="no">${esc(countryLabel(u.country))}</span>` : ""}</p>
          <p class="small muted">Member since ${fmtDate(u.joined)}</p>
          <p class="tags">${planTag()}${Store.isAdmin() ? `<span class="tag">Admin</span>` : ""}</p>
        </div>
        <div class="pf-act">
          <button type="button" class="ghost" id="pfEdit" aria-expanded="false" aria-controls="pfForm"><span aria-hidden="true">✎</span> <span>Edit profile</span></button>
          <a class="btn" href="#/dashboard">My dashboard</a>
        </div>
      </section>
      <form class="card pf-form" id="pfForm" hidden>
        <h2>Edit profile</h2>
        <p class="small req-note"><span aria-hidden="true">*</span> <span>Every field is required.</span></p>
        <div class="field-grid">
          <div><label for="pFirst">First name</label><input id="pFirst" required maxlength="40" autocomplete="given-name" value="${esc(nm.first)}" aria-describedby="pNameH" ${u.confirmed ? "readonly" : ""}></div>
          <div><label for="pLast">Last name</label><input id="pLast" required maxlength="40" autocomplete="family-name" value="${esc(nm.last)}" aria-describedby="pNameH" ${u.confirmed ? "readonly" : ""}></div>
          <div><label for="pUser">Username</label>${usernameInput("pUser", u.username || "")}</div>
          <div><label for="pRole">I am a…</label><select id="pRole" required>${roles.map(r => `<option value="${esc(r)}" ${r === u.role ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div>
          <div><label for="pLevel">My level</label><select id="pLevel" required>${u.level ? "" : `<option value="">Choose your level</option>`}${Object.keys(AX.levels).map(l => `<option value="${l}" ${l === u.level ? "selected" : ""}>${l}</option>`).join("")}</select></div>
          <div><label for="pCountry">Country</label>${countrySelect("pCountry", u.country, true)}</div>
        </div>
        <p class="small muted" id="pNameH">${u.confirmed ? "Your name is confirmed: it is the one on your certificates and can no longer be changed. Other members only see your username, on your posts, comments and reviews."
          : "Your name is shown on your certificates. Once you confirm it, it can no longer be changed. Other members only see your username, on your posts, comments and reviews."}</p>
        <div class="row"><button>Save changes</button><button type="button" class="ghost" id="pfCancel">Cancel</button></div>
      </form>
      <div class="stats pf-stats">
        ${AXDiamonds.on() ? `<a class="card gm-stat" href="#/diamonds"><div class="stat">${AXDiamonds.gem()}<span data-gems translate="no">${AXDiamonds.num(AXDiamonds.get().balance)}</span></div><div class="muted small">Diamonds</div></a>` : ""}
        <div class="card"><div class="stat">${s.points}</div><div class="muted small">Reputation points</div></div>
        <div class="card"><div class="stat">${certs.length}</div><div class="muted small">Certificates</div></div>
        <div class="card"><div class="stat">${got}<small>/${badges.length + won.length}</small></div><div class="muted small">Badges</div></div>
        <div class="card"><div class="stat">${skills.length}</div><div class="muted small">Skills</div></div>
      </div>
      <div class="grid pf-grid">
        <div class="card"><h3>Certificates</h3>${certList(certs)}</div>
        <div class="card"><h3>My skills</h3>${skills.map(x => `<span class="skill-chip" translate="no">${esc(x)}</span>`).join("") || `<p class="small">Complete courses or run the <a href="#/ai">CV Analyzer</a>.</p>`}</div>
        <div class="card" style="grid-column:1/-1"><h3>Badges</h3>${won.length ? medalRow() : ""}<div class="pf-badges">${badges.map(b => `<span class="badge ${b.got ? "" : "locked"}" title="${b.got ? "Earned" : "Not earned yet"}">${b.icon} ${b.name}</span>`).join("")}</div></div>
      </div>`);
    const form = document.getElementById("pfForm"), edit = document.getElementById("pfEdit");
    const showForm = on => { form.hidden = !on; edit.setAttribute("aria-expanded", String(on)); if (on){ form.scrollIntoView({ block:"nearest" }); form.pFirst.focus(); } };
    edit.onclick = () => showForm(form.hidden);
    watchUsername(form.pUser, { first:form.pFirst, last:form.pLast, hint:() => emailWord(u.email), fill:false });
    document.getElementById("pfCancel").onclick = () => { form.reset(); showForm(false); edit.focus(); };
    form.onsubmit = async e => {
      e.preventDefault(); const b = form.querySelector("button");
      if (!filledIn(form)) return;
      const prof = { role:form.pRole.value, level:form.pLevel.value, country:form.pCountry.value };
      if (!u.confirmed){   // a confirmed name is fixed
        prof.first = form.pFirst.value.trim(); prof.last = form.pLast.value.trim();
        prof.name = `${prof.first} ${prof.last}`.trim() || u.name;
      }
      const un = form.pUser.value.trim().replace(/^@/, "").toLowerCase();
      if (un !== u.username) prof.username = un;
      b.disabled = true;
      if (prof.username && !await usernameOk(form.pUser)){ b.disabled = false; return; }
      try { await api("POST", "/api/profile", prof); }
      catch(err){ b.disabled = false; toast(err.message); return; }
      Object.assign(u, prof); Store.save(); updateChip(); toast("Your profile is saved.");
      profilePage();
    };
    // "Edit profile" in the settings, or a profile with required fields still empty (older accounts)
    if (gaps.length || new URLSearchParams(location.hash.split("?")[1] || "").get("edit")) showForm(true);
  }

  /* Every profile field is required (server: datastore.PROFILE_FIELDS). profileGaps = the labels of those an older
     account still lacks; filledIn trims the text fields (spaces alone do not count) and shows the browser's message
     on the first empty one. */
  function profileGaps(u){
    if (!u || !u.role) return [];
    const nm = nameParts(u), name = u.confirmed ? [] : [["First name", nm.first], ["Last name", nm.last]];   // a confirmed name is fixed
    return [...name, ["Username", u.username], ["My level", u.level], ["Country", u.country]]
      .filter(([, v]) => !String(v || "").trim()).map(([label]) => label);
  }
  function filledIn(form){
    form.querySelectorAll("input[required]:not([type=password]):not([readonly])").forEach(i => { i.value = i.value.trim(); });
    return form.reportValidity();
  }

  /* ---------- countries ----------
     The country of a profile is picked from a list (ISO 3166 codes). The list shows the names in the visitor's
     language (Intl.DisplayNames); the value saved is the English name, so the admin statistics group members
     whatever language they used. An older free-text value is matched to a country when it can be, else kept as it is. */
  const COUNTRY_CODES = ("AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ "
    + "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE "
    + "GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY "
    + "KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL "
    + "NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS "
    + "ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW").split(" ");
  const regionNames = {};
  function regionName(code, lang){
    try { return (regionNames[lang] ||= new Intl.DisplayNames([lang], { type:"region" })).of(code) || code; }
    catch { return code; }
  }
  const foldName = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "'").trim().toLowerCase();
  /* The ISO code of a saved country (English name, or a name typed earlier in any of the 4 languages), or "". */
  function countryCode(v){
    const k = foldName(v); if (!k) return "";
    if (k.length === 2 && COUNTRY_CODES.includes(k.toUpperCase())) return k.toUpperCase();
    for (const lang of ["en", I18N.lang, "es", "fr", "de"]){
      const c = COUNTRY_CODES.find(c => foldName(regionName(c, lang)) === k); if (c) return c;
    }
    return "";
  }
  /* A saved country, shown in the visitor's language. */
  const countryLabel = v => { const c = countryCode(v); return c ? regionName(c, I18N.lang) : String(v || ""); };
  function countrySelect(id, value, required){
    const code = countryCode(value), other = !code && value ? String(value) : "";
    const list = COUNTRY_CODES.map(c => ({ v:regionName(c, "en"), name:regionName(c, I18N.lang), c }))
      .sort((a, b) => a.name.localeCompare(b.name, I18N.lang));
    return `<select id="${id}" autocomplete="country-name" ${required ? "required" : ""}><option value="">Choose your country</option>`
      + (other ? `<option value="${esc(other)}" selected translate="no">${esc(other)}</option>` : "")
      + list.map(o => `<option value="${esc(o.v)}" ${o.c === code ? "selected" : ""} translate="no">${esc(o.name)}</option>`).join("")
      + `</select>`;
  }

  /* ---------- name confirmation ----------
     Supabase already confirmed the e-mail address. After signing up, a member confirms their name with a link sent by
     e-mail (server: /api/account/confirm-mail). The confirmed name is printed on their certificates
     and can no longer be changed; before that, the server issues no certificate. */
  const METHODS = { google:"Google", github:"GitHub", email:"E-mail" };
  const methodName = m => METHODS[m] || esc(m || "");
  const mustConfirm = () => { const u = st().user; return !!(u && u.role && !u.confirmed && !serverCfg.offline); };
  /* The page where the member confirms their name, and the page to come back to afterwards (the one they were on). */
  const confirmHref = back => "#/confirm?back=" + encodeURIComponent(back || (location.hash && !/^#\/(confirm|profile\?edit)/.test(location.hash) ? location.hash : "#/profile"));
  function confirmBox(why){
    const u = st().user;
    return `<div class="notice confirm-box" id="cfBox"><p><b>Confirm your name</b></p><p>${why}</p>
      <p class="small"><span>Your certificates will show:</span> <b translate="no">${esc(u.name)}</b></p>
      <div class="row"><a class="btn small" href="${confirmHref()}">Check and confirm my name</a>
        <a class="btn ghost small" href="#/profile?edit=1">Change my name first</a></div></div>`;
  }
  /* The bar under the top bar, on every page, for members who have not confirmed their name yet: without it they get no
     certificate. Its × hides it for a week (localStorage ax_cfbar:<email>); not shown on the confirmation page. */
  const CF_BAR_PAUSE = 7 * 86400000;
  function confirmBar(){
    const bar = document.getElementById("cfBar"), u = st().user;
    if (!bar) return;
    const key = u ? "ax_cfbar:" + u.email : "", path = location.hash.split("?")[0];
    if (profileGaps(u).length){
      bar.hidden = path === "#/profile";
      bar.innerHTML = bar.hidden ? "" : `<div class="wrap cf-bar-in" role="region" aria-label="${esc(I18N.t("Complete your profile"))}">
        <span class="cf-bar-ic" aria-hidden="true">📝</span>
        <p><b>Complete your profile</b> <span>Every field of your profile is required.</span></p>
        <a class="btn small" href="#/profile?edit=1">Complete my profile</a></div>`;
      return;
    }
    const hidden = !mustConfirm() || /^#\/(confirm|auth)$/.test(path) || Date.now() - (+localStorage.getItem(key) || 0) < CF_BAR_PAUSE;
    bar.hidden = hidden;
    if (hidden){ bar.innerHTML = ""; return; }
    bar.innerHTML = `<div class="wrap cf-bar-in" role="region" aria-label="${esc(I18N.t("Confirm your name"))}">
        <span class="cf-bar-ic" aria-hidden="true">🪪</span>
        <p><b>Confirm your name</b> <span>It is printed on your certificates: without it, you cannot get any.</span></p>
        <a class="btn small" href="${confirmHref()}">Check and confirm my name</a>
        <button type="button" class="cf-bar-x" data-cfb-x aria-label="${esc(I18N.t("Hide this message"))}" title="${esc(I18N.t("Hide this message"))}">×</button>
      </div>`;
    bar.querySelector("[data-cfb-x]").onclick = () => { localStorage.setItem(key, String(Date.now())); confirmBar(); };
  }
  /* #/confirm: the member checks the name printed on their certificates and confirms it, on the site (no e-mail). A
     certificate preview, three checks and the name typed again (same spelling, capitals and accents; pasting is refused)
     before the button works, because once confirmed the name is fixed (POST /api/account/confirm-name). */
  const CF_CHECKS = [
    "My first and last name are spelled correctly, with the right capital letters and accents.",
    "This is my real name, as on my official ID: not a nickname or a username.",
    "I understand that once confirmed, my name can no longer be changed and is printed on all my certificates.",
  ];
  function confirmPage(){
    setTitle("Confirm your name");
    if (needMember()) return;
    const u = st().user;
    const b = new URLSearchParams(location.hash.split("?")[1] || "").get("back") || "";
    const back = /^#\/[\w\-/?=&%.]*$/.test(b) && !/^#\/confirm/.test(b) ? b : "#/profile";
    if (u.confirmed){
      render(head("Confirm your name") + `<div class="card cf-card"><p><span>Your name is already confirmed:</span> <b translate="no">${esc(u.name)}</b></p>
        <a class="btn" href="${esc(back)}">Continue</a></div>`);
      return;
    }
    const nm = nameParts(u);
    render(head("Confirm your name", "This is the name printed on every certificate you earn. Take a moment to check it: once confirmed, it can no longer be changed.") + `
      <div class="cf-layout">
        <section class="cf-preview" aria-label="${esc(I18N.t("Certificate preview"))}">
          <p class="small muted cf-cap">Preview: your name on a certificate</p>
          ${AXCert.html({ name:u.name, title:I18N.t("Your course title"), level:"", date:fmtDate(new Date().toISOString().slice(0, 10)), id:"AX-XXXX-XXXX", link:"" })}
        </section>
        <form class="card cf-form" id="cnF" novalidate>
          <dl class="cf-parts"><div><dt>First name</dt><dd translate="no">${esc(nm.first) || "—"}</dd></div><div><dt>Last name</dt><dd translate="no">${esc(nm.last) || "—"}</dd></div></dl>
          <p class="small"><a href="#/profile?edit=1">Something is wrong? Change my name first</a></p>
          <fieldset class="cf-checks"><legend>Before you confirm, check each point:</legend>
            ${CF_CHECKS.map((t, i) => `<label class="cf-check"><input type="checkbox" data-cf="${i}"><span>${t}</span></label>`).join("")}
          </fieldset>
          <label for="cnName">Type your full name exactly as shown</label>
          <input id="cnName" autocomplete="off" spellcheck="false" autocapitalize="off" translate="no" aria-describedby="cnNameH">
          <p class="small un-hint" id="cnNameH" aria-live="polite"></p>
          <button id="cnGo" disabled>Confirm my name</button>
        </form>
      </div>`);
    const f = document.getElementById("cnF"), go = document.getElementById("cnGo"), hint = document.getElementById("cnNameH");
    const norm = v => String(v || "").trim().split(/\s+/).join(" ");
    const plain = v => norm(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const check = () => {
      const typed = norm(f.cnName.value), want = norm(u.name), same = typed === want;
      if (!typed){ hint.className = "small un-hint"; hint.textContent = ""; }
      else if (same){ hint.className = "small un-hint ok"; hint.textContent = I18N.t("The name matches."); }
      else {
        hint.className = "small un-hint bad";
        hint.textContent = I18N.t(typed.toLowerCase() === want.toLowerCase() ? "Check the capital letters."
          : plain(typed) === plain(want) ? "Check the accents."
          : plain(typed).toLowerCase() === plain(want).toLowerCase() ? "Check the capital letters and the accents." : "This is not exactly the name shown.");
      }
      go.disabled = !(same && [...f.querySelectorAll("[data-cf]")].every(c => c.checked));
    };
    f.addEventListener("input", check); f.addEventListener("change", check);
    f.cnName.addEventListener("paste", e => { e.preventDefault(); toast("Please type your name: it helps you check it."); });
    f.onsubmit = async e => {
      e.preventDefault(); check();
      if (go.disabled) return;
      go.disabled = true;
      try { await api("POST", "/api/account/confirm-name", { name:f.cnName.value }); }
      catch(err){ go.disabled = false; toast(err.message); return; }
      u.confirmed = Math.floor(Date.now() / 1000); u.confirmedVia = "site"; Store.save(); updateChip();
      toast("Your name is confirmed.");
      location.hash = back;
    };
  }
  /* #/auth?th=…: the link of the e-mail sign-in (Supabase's e-mail), or the return from Google/GitHub (oauthBack).
     The page logs in with a script (js/sb.js), never the link alone, so mail scanners cannot use the link up. */
  function authLinkPage(){
    setTitle("Log in");
    const qp = new URLSearchParams(location.hash.split("?")[1] || ""), back = oauthBack, my = seq;
    const t = qp.get("th") || "", type = qp.get("type") || "email";
    oauthBack = null;
    if (back && back.error) return void (location.hash = "#/profile?error=" + (back.error === "access_denied" ? "cancelled" : "provider"));
    // no link to use (Back to this page after the log-in, or the address typed again): the home page instead
    if (!t && !back) return void location.replace("#/");
    history.replaceState(null, "", "#/auth");   // the link works once: keep it out of the address bar and the history
    render(head("Log in to AUTOLAXY") + `<div class="card cf-card" id="alCard"><p class="muted">Logging you in…</p></div>`);
    const fail = err => { if (still(my)) document.getElementById("alCard").innerHTML = `<div class="notice bad" style="margin-top:0">${esc(err.message)}</div>
      <a class="btn" href="#/profile">Ask for a new link</a>`; };
    if (!serverCfg.supabase) return fail(new Error(I18N.t("This sign-in link is not valid any more. Ask for a new one.")));
    const signedIn = back ? AXSupa.exchange(back.code).catch(() => { location.hash = "#/profile?error=provider"; return new Promise(() => {}); })
      : AXSupa.verifyLink(t, type);
    signedIn.then(me => finishSignIn(me)).catch(fail);
  }

  /* The member's picture, or the first letter of their name on a coloured disc. */
  const bigAvatar = u => u.picture ? `<img class="pf-av" src="${esc(u.picture)}" alt="" width="96" height="96" referrerpolicy="no-referrer">`
    : `<span class="pf-av" aria-hidden="true" translate="no">${esc(String(u.name || u.email || "?").trim().charAt(0).toUpperCase())}</span>`;
  function planTag(){
    if (Store.hasFullAccess()) return `<span class="tag premium">⭐ ${paidPlan() || "Full access"}</span>`;
    return `<span class="tag free">Free</span>`;
  }
  const certList = certs => certs.length ? `<ul class="pf-certs">${certs.map(c => `<li><span aria-hidden="true">🎓</span>
      <a href="#/certificate/${c.id}" translate="no">${esc(c.title)}</a></li>`).join("")}</ul>` : `<p class="small">Pass a final exam to earn your first certificate.</p>`;

  /* Dashboard and settings are for members: signed out, the log-in page; signed in with Google or LinkedIn but not
     signed up yet, the sign-up form. */
  function needMember(){
    const u = st().user;
    if (!u){ setTitle("Log in"); signInPage(); return true; }
    if (!u.role){ profilePage(); return true; }
    return false;
  }

  /* ---------- dashboard: the member's learning at a glance ---------- */
  function dashboardPage(){
    setTitle("Dashboard");
    if (needMember()) return;
    const s = st(), u = s.user, prog = Object.values(s.progress);
    const lessons = prog.reduce((n, x) => n + Object.keys(x.lessons || {}).length, 0);
    const quizzes = prog.reduce((n, x) => n + Object.values(x.quizzes || {}).filter(v => v >= 0.7).length, 0);
    const going = AX.courses.filter(c => c.chapters && Store.percent(c) > 0 && !(Store.prog(c.id) || {}).certifiedAt)
      .sort((a, b) => Store.percent(b) - Store.percent(a));
    const certs = Store.completedCourses(), favs = AX.courses.filter(c => Store.bookmarked(c.id));
    const rec = Store.suggest(4);
    const done = AX.challenges.filter(c => s.challenges[c.id] !== undefined);
    const stat = (n, label) => `<div class="card"><div class="stat">${n}</div><div class="muted small">${label}</div></div>`;
    const tiles = [["🖥️", "Simulators", "#/simulators", "Practise in your browser"], ["🏆", "Challenges", "#/challenges", "Test yourself and earn points"],
      ["🤖", "AI Assistant", "#/ai", "Ask a question or check your CV"], ["🌍", "Community", "#/community", "Ask and help other members"]];
    render(head(`Hi, ${esc(u.name.split(" ")[0])}`, "Your learning at a glance: pick up where you left off.") + `
      <div class="stats">${stat(s.points, "Reputation points")}${stat(going.length, "Courses in progress")}${stat(lessons, "Lessons done")}${stat(quizzes, "Quizzes passed")}${stat(certs.length, "Certificates")}</div>
      ${AXDiamonds.on() ? `<section class="section db-sec gm no-reserve" id="gmBox" aria-label="Rewards & Diamonds"><p class="small muted">Loading…</p></section>` : ""}
      <section class="section db-sec"><h2>Continue learning</h2>
        ${going.length ? `<div class="db-list">${going.map(c => { const pct = Math.round(Store.percent(c) * 100); return `<div class="db-course card">
            ${c.image ? `<img class="db-th" src="${esc(c.image)}" alt="" loading="lazy">` : `<span class="db-th" aria-hidden="true">${esc(c.icon)}</span>`}
            <div class="db-main"><a href="#/course/${c.id}" translate="no"><b>${esc(c.title)}</b></a>
              <div class="progress"><span style="width:${pct}%"></span></div><span class="small muted">${pct}% complete</span></div>
            <a class="btn small" href="${nextStep(c)}">Continue</a></div>`; }).join("")}</div>`
          : `<div class="card db-empty"><p>No course in progress.</p><a class="btn" href="#/academy">Browse the Academy</a></div>`}
      </section>
      ${rec.length ? `<section class="section rec"><h2>Recommended for you</h2>${recCards(rec)}</section>` : ""}
      <div class="grid pf-grid">
        <div class="card"><h3>Favorite courses</h3>${favs.length ? `<ul class="fav-list">${favs.map(c => `<li><a href="#/course/${c.id}" translate="no">${esc(c.title)}</a> ${favBtn(c)}</li>`).join("")}</ul>`
          : `<p class="small">Use ♡ on a course to find it here.</p>`}</div>
        <div class="card"><h3>Certificates</h3>${certList(certs)}</div>
        <div class="card"><h3>Challenges</h3>${done.length ? `<ul class="db-ch">${done.map(c => `<li><a href="#/challenge/${esc(c.id)}"><span aria-hidden="true">${esc(c.icon)}</span> <span translate="no">${esc(c.title)}</span></a>
            <span class="small muted">Your best: <b>${s.challenges[c.id]} pts</b></span></li>`).join("")}</ul>` : `<p class="small">No challenge taken yet. <a href="#/challenges">See the challenges</a>.</p>`}</div>
        <div class="card"><h3>Badges</h3>${(s.earned || []).length ? medalRow() : `<p class="small"><span>Pass a challenge to earn its badge.</span> <a href="#/challenges">See the challenges</a></p>`}${(b => `<p class="db-badges">${b.filter(x => x.got).map(x => `<span class="badge" title="${x.name}">${x.icon}</span>`).join("") || `<span class="small">None yet.</span>`}</p>
          <p class="small muted"><span>${b.filter(x => x.got).length}/${b.length}</span> · <a href="#/profile">See all on your profile</a></p>`)(Store.badges())}</div>
        <div class="card" style="grid-column:1/-1"><h3>Bookmarks & notes</h3><div id="savedBox">${savedLessons()}</div></div>
      </div>
      <section class="section"><h2>Keep practising</h2>
        <div class="db-quick">${tiles.map(([i, t, h, d]) => `<a class="card db-tile" href="${h}"><span class="h-si" aria-hidden="true">${i}</span><b>${t}</b><span class="small muted">${d}</span></a>`).join("")}</div>
      </section>`);
    const gb = document.getElementById("gmBox"), my = seq; if (gb) AXGems.box(gb, () => still(my));
  }

  /* ---------- settings: account, plan, preferences and data ---------- */
  /* Changing the password (settings): first the member proves it is them by opening a link sent to their e-mail address
     (Supabase's Reset Password e-mail, #/reset), then chooses the new one there (resetPage); the other devices are signed
     out (POST /auth/reset). Also for accounts made with Google or GitHub: they get a password too. */
  const PW_ASK = "ax_pwchange";   // {email, t}: the link was asked from the settings of this browser
  function bindPassword(email){
    const btn = document.getElementById("pwLink"), msg = document.getElementById("pwMsg");
    if (!btn) return;
    let timer = null;
    const wait = s => {
      btn.disabled = true;
      const tick = () => { if (!document.body.contains(btn)){ clearInterval(timer); return; }
        if (s <= 0){ clearInterval(timer); btn.disabled = false; btn.textContent = I18N.t("Send the link again"); return; }
        btn.textContent = I18N.t("Send again in {0} s").replace("{0}", s--); };
      tick(); timer = setInterval(tick, 1000);
    };
    btn.onclick = async () => {
      if (!serverCfg.supabase){ toast(I18N.t("Sign-in is not set up yet.")); return; }
      btn.disabled = true;
      try {
        await AXSupa.resetPassword(email);
        localStorage.setItem(PW_ASK, JSON.stringify({ email:email.toLowerCase(), t:Date.now() }));
        msg.className = "notice ok pw-sent";
        msg.textContent = I18N.t("We sent a link to {0}. Open it (on this device if you can) to choose your new password. Not there? Look in your spam folder.").replace("{0}", email);
        wait(60);   // Supabase sends one e-mail a minute
      } catch(err){ btn.disabled = false; toast(err.message); }
    };
  }

  function settingsPage(){
    setTitle("Settings");
    if (needMember()) return;
    const s = st(), u = s.user;
    const via = methodName(u.provider);
    const secs = [["setAccount", "Account"], ["setPw", "Password"], ["setPlan", "Access"], ["setPrefs", "Preferences"], ["setData", "Your data"], ["setDelete", "Delete my account"]];
    const theme = AXTheme.choice();
    render(head("Settings", "Your account, preferences and data.") + `
      <div class="set-layout">
        <nav class="set-nav" aria-label="Settings sections">${secs.map(([id, t]) => `<button type="button" class="ghost" data-go="${id}">${t}</button>`).join("")}</nav>
        <div class="set-main">
          <section class="card set-sec" id="setAccount"><div class="item-top no-reserve"><h2>Account</h2>
              <a class="btn ghost small" href="#/profile?edit=1"><span aria-hidden="true">✎</span> <span>Edit profile</span></a></div>
            <div class="set-who">${bigAvatar(u)}<div><b translate="no">${esc(u.name)}</b><br><span class="small muted" translate="no">${esc(u.email)}</span>
              <br><span class="small muted"><span>Signed in with</span> <b>${via}</b></span>
              ${u.confirmed ? `<br><span class="small"><span class="done-mark">✓</span> <span>Name confirmed on</span> ${fmtDate(new Date(u.confirmed * 1000).toISOString().slice(0, 10))}</span>` : ""}</div></div>
            ${mustConfirm() ? confirmBox("Until then, you cannot receive certificates.") : ""}
            <p class="small muted">${u.confirmed ? "Your name is confirmed: it is the one on your certificates and can no longer be changed. Other members only see your username, on your posts, comments and reviews." : "Your name is shown on your certificates. Once you confirm it, it can no longer be changed. Other members only see your username, on your posts, comments and reviews."}</p>
            <div class="row"><button type="button" class="ghost" id="out">Sign out</button></div>
          </section>
          <section class="card set-sec" id="setPw"><h2>Password</h2>
            <p class="small">To change your password, first confirm that it is you: we send a link to your e-mail address. Open it, then choose your new password.</p>
            <p class="pw-to"><span aria-hidden="true">✉️</span> <b translate="no">${esc(u.email)}</b></p>
            <button type="button" id="pwLink">Send me the link</button>
            <p class="small muted" style="margin-top:.6rem">If you log in with Google or GitHub, this gives you a password too: then you can also log in with your e-mail address or username.</p>
            <p id="pwMsg" role="status"></p>
          </section>
          <section class="card set-sec" id="setPlan"><h2>Access</h2>
            ${Store.hasFullAccess() ? `<p>${planTag()}</p><p class="small muted">${accessText()}</p>`
              : `<p>${planTag()}</p><p class="row"><a class="btn ghost small" href="#/diamonds?tab=store">Open the store</a>${selling() ? `<a class="btn ghost small" href="#/pricing">See the prices</a>` : ""}</p>${couponBox()}`}
            ${Store.isAdmin() ? `<p><a class="btn small" href="/admin.html" target="_blank" rel="noopener">Admin area ↗</a></p>` : ""}
          </section>
          <section class="card set-sec" id="setPrefs"><h2>Preferences</h2>
            <label for="stLang">Language</label>
            <select id="stLang" translate="no">${I18N.langs.map(([c, n]) => `<option value="${c}" ${c === I18N.lang ? "selected" : ""}>${n}</option>`).join("")}</select>
            <p class="small muted">Saved with your account: it follows you on every device.</p>
            <span class="set-label" id="thL">Theme</span>
            <div class="seg" role="radiogroup" aria-labelledby="thL">${[["light", "Light"], ["dark", "Dark"], ["auto", "Same as my device"]].map(([k, t]) =>
              `<button type="button" role="radio" data-th="${k}" aria-checked="${k === theme}" class="${k === theme ? "on" : ""}">${t}</button>`).join("")}</div>
            <p class="small muted">Saved on this browser.</p>
            <label for="eLevel">Learning level (used by the AI assistant)</label>
            <select id="eLevel">${u.level ? "" : `<option value="" disabled selected>Choose your level</option>`}${Object.keys(AX.levels).map(l => `<option value="${l}" ${l === u.level ? "selected" : ""}>${l}</option>`).join("")}</select>
          </section>
          <section class="card set-sec" id="setData"><h2>Your data</h2>
            <p class="small">Download everything AUTOLAXY keeps about you: your profile, progress, certificates, posts and reviews.</p>
            <button type="button" class="ghost" id="exp">⬇ Download my data</button>
            <hr>
            <p class="small muted">Starts your learning again from zero: course progress, points, badges and notes. Certificates you already received stay valid, and your Diamonds stay as they are.</p>
            <button type="button" class="danger" id="wipe">Reset my progress</button>
          </section>
          <section class="card set-sec set-danger" id="setDelete"><h2>Delete my account</h2>
            <form id="delF"><p class="small">Your account, progress, certificates and reviews are deleted for good. Your forum posts stay, shown as written by a deleted member. This cannot be undone.</p>
              <label for="delE">Type your e-mail address to confirm</label><input id="delE" type="email" required autocomplete="off">
              <button class="danger" style="margin-top:.6rem">Delete my account</button></form>
          </section>
        </div>
      </div>`);
    app.querySelectorAll("[data-go]").forEach(b => b.onclick = () => {
      const el = document.getElementById(b.dataset.go);
      el.scrollIntoView({ behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block:"start" });
      const f = el.querySelector("h2"); f.tabIndex = -1; f.focus({ preventScroll:true });
    });
    document.getElementById("stLang").onchange = e => I18N.set(e.target.value);   // the page is drawn again in the new language
    bindPassword(u.email);
    app.querySelectorAll("[data-th]").forEach(b => b.onclick = () => {
      AXTheme.set(b.dataset.th);
      app.querySelectorAll("[data-th]").forEach(x => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-checked", String(on)); });
    });
    document.getElementById("eLevel").onchange = e => {
      u.level = e.target.value; Store.save();
      api("POST", "/api/profile", { level:u.level }).then(() => toast("Saved"), err => toast(err.message));
    };
    document.getElementById("wipe").onclick = async () => {
      if (confirm(I18N.t("Reset your course progress, points, badges and notes? Your account and certificates stay. This cannot be undone."))){ await Store.reset(); chatHistory = []; updateChip(); settingsPage(); toast("Your progress was reset."); }
    };
    document.getElementById("exp").onclick = async () => {
      try {
        download(new Blob([JSON.stringify(await api("GET", "/api/account/export"), null, 2)], { type:"application/json" }), "autolaxy-my-data.json");
      } catch(err){ toast(err.message); }
    };
    document.getElementById("delF").onsubmit = async e => {
      e.preventDefault(); const email = u.email;
      if (document.getElementById("delE").value.trim().toLowerCase() !== email.toLowerCase()){ toast(I18N.t("The e-mail address does not match.")); return; }
      confirmDelete(email);
    };
    /* The last step: a window that says what is lost, with Cancel first (and focused); only its red button deletes. */
    function confirmDelete(email){
      const d = document.createElement("dialog");
      d.className = "cm-dialog del-dialog";
      d.setAttribute("aria-labelledby", "delT");
      d.innerHTML = `<form method="dialog"><h2 id="delT">Delete your account?</h2>
        <p class="small">${esc(I18N.t("Your account {0} will be deleted for good.", email))}</p>
        <ul class="small"><li>Your profile, course progress, points and badges</li><li>Your certificates: they can no longer be checked</li><li>Your reviews, notes and bookmarks</li></ul>
        <p class="small"><b>This cannot be undone.</b></p>
        <div class="row" style="margin-top:.9rem;justify-content:flex-end"><button type="button" class="ghost" id="delNo" autofocus>Cancel</button><button type="button" class="danger" id="delYes">Yes, delete my account</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener("close", () => d.remove());
      d.querySelector("#delNo").onclick = () => d.close();
      d.querySelector("#delYes").onclick = async () => {
        const yes = d.querySelector("#delYes"), no = d.querySelector("#delNo");
        yes.disabled = no.disabled = true; yes.textContent = I18N.t("Deleting…");
        try { await api("POST", "/api/account/delete", { confirm:email }); }
        catch(err){ yes.disabled = no.disabled = false; yes.textContent = I18N.t("Yes, delete my account"); toast(err.message); return; }
        d.close();
        Store.forget(email); chatHistory = []; await Store.useAccount(null); await loadCourses(); updateChip();
        location.hash = "#/"; toast(I18N.t("Your account has been deleted."));
      };
      d.addEventListener("cancel", e => { if (d.querySelector("#delYes").disabled) e.preventDefault(); });   // no Escape while deleting
      d.showModal();
    }
    document.getElementById("out").onclick = signOut;
    bindCoupon(settingsPage);
  }

  /* ---------- help center: short answers about how the platform works (keep them true when the rules change) ---------- */
  const HELP = () => [
    ["Getting started", [
      ["How do I create an account?", "Choose Get started at the top right. Fill in your name, a username, your e-mail address and a password, or sign up with Google or GitHub. Then open the link we send you by e-mail to activate your account.", ["Log in or sign up", "#/get-started"]],
      ["Is AUTOLAXY free?", "Yes, you can start for free: the free courses, quizzes, the basic simulators, the community and the news. Premium courses and simulators are unlocked one by one with Diamonds, which you earn by learning. You can also open everything at once with Premium, for one month or for good.", ["See the prices", "#/pricing"]].map((x, i) => selling() ? x : ["", "Yes: the free courses, quizzes, the basic simulators, the community and the news are free. Premium courses and simulators are unlocked one by one with Diamonds, which you earn by learning.", ["Open the store", "#/diamonds?tab=store"]][i] || x),
      ...(!selling() ? [] : [["How do I pay for Premium?", "Open Pricing, choose one month or full access for good, and pay with PayPal. Then send us the transaction ID from PayPal’s receipt. Premium opens once an admin has confirmed the payment, and you get a notification. Nothing renews by itself.", ["See the prices", "#/pricing"]]])]],
    ["Courses", [
      ["How do courses work?", "A course is made of chapters. In each chapter you read the lessons one after the other, then take its quizzes. The next chapter opens when the one before is finished. A quiz is passed with 70% or more.", ["Go to the Academy", "#/academy"]],
      ["What happens if I fail a quiz or the exam?", "You have 3 attempts. After 3 failed attempts, you wait a moment (2 minutes for a quiz, 5 minutes for the final exam) and get 3 new ones. Leaving before you submit uses no attempt."],
      ["Where do I find my notes and bookmarks?", "On your dashboard, in one folder per course. You can also download the notes of a course as a PDF.", ["Open my dashboard", "#/dashboard"]]]],
    ["Points and certificates", [
      ["How do I earn points?", "You get 10 points for creating your account, 5 for each chapter you finish, 15 for passing a final exam, 15 for each challenge you complete, and in the community 5 for each post and 10 for each answer that is published at once."],
      ["How do I earn a badge?", "Pass a challenge: its page says how many right answers you need. The badge then shows on your dashboard and profile, and you can download it or print it. You have 3 attempts a day at each challenge.", ["See the challenges", "#/challenges"]],
      ["How does the challenge ranking work?", "The member who completed the most challenges is first. With the same number, the fewest attempts win, then the least time. Your first pass of each challenge counts; later attempts are practice. Passing a challenge also gives its Diamonds, once.", ["See the ranking", "#/challenges"]],
      ["What are Diamonds?", "Diamonds are AUTOLAXY’s virtual reward: you earn them by completing lessons, quizzes and courses, answering the questions of news articles, coming back every day, and helping others in the community. You use them to unlock Premium features. They have no cash value and cannot be sold, given away or paid out.", ["See my Diamonds", "#/diamonds"]],
      ...(cvPrice() ? [["How much does the CV analysis cost?", "Each analysis costs a few Diamonds: the button shows how many. Your last analysis stays on the page until you close the site.", ["Open the CV analyzer", "#/ai?tab=cv"]]] : []),
      ["Why did I not get Diamonds?", "Each lesson, quiz, course and article pays once, after the time it takes to read it. There are limits per day and per week, shown on the Earn tab. Lessons you completed before Diamonds existed do not pay.", ["See how to earn", "#/diamonds?tab=earn"]],
      ["How do I get a certificate?", "Confirm your name first, on the site (Profile, then Check and confirm my name): it is printed on your certificates. Then finish the lessons and quizzes of a course and pass its final exam with 70% or more. Your certificate shows your name and its own ID."],
      ["How can someone check my certificate?", "Every certificate has an ID. Anyone can enter it on the Check a certificate page to see that it is real.", ["Check a certificate", "#/verify"]]]],
    ["Community", [
      ["Why is my post waiting for review?", "To keep the community safe, an admin checks posts and answers that contain a link, or words on our moderation list, before everyone can see them. You get a notification when your post is approved or removed."],
      ["How do I report a post that breaks the rules?", "Open the post and choose Report under it or under the answer, then tell us why. An admin looks at every report, and the author does not see who reported it. A post reported by several members is hidden until an admin has checked it."],
      ["Why am I in News & Announcements?", "Every member belongs to News & Announcements, so nobody misses important news. The AUTOLAXY team posts there when a course or a simulator is added or changed, and you get a notification about every new course and simulator, and about changes to the courses you started or saved as favourites.", ["Open News & Announcements", "#/space/announcements"]],
      ["What is my community reputation?", "It shows how much you help others: 5 for each post published, 2 for each answer, 1 for each upvote you receive and 15 when your answer is accepted. It gives you a level: Contributor at 20, Expert at 100 and Mentor at 300.", ["Open the community", "#/community"]]]],
    ["Account and data", [
      ["How do I change my name, role or level?", "Open Profile in the account menu at the top right and choose Edit profile. You can change your name until you confirm it; after that it stays the same, because it is printed on your certificates.", ["Edit my profile", "#/profile?edit=1"]],
      ["How do I change the language or the theme?", "Use the buttons at the top of the page, or open Settings in the account menu. The language is saved with your account."],
      ["How do I download or delete my data?", "Open Settings in the account menu. Under Your data you can download everything AUTOLAXY keeps about you, or delete your account.", ["Open my settings", "#/settings"]]]]
  ];
  function helpPage(){
    setTitle("Help");
    // the questions-and-answers and contact pages, when the admin published them (their links are in the menus)
    const pageLink = id => document.querySelector(`#mainNav [data-page="${id}"], .sitefoot [data-page="${id}"]`);
    const faq = pageLink("faq"), contact = pageLink("contact");
    const ways = [
      faq && ["📚", "All questions and answers", faq.getAttribute("href"), "Our full list of frequently asked questions."],
      ["🤖", "Ask the AI assistant", "#/ai", "Technical questions about vehicles, careers and courses."],
      ["🌍", "Ask the community", "#/community", "Other members and experts answer your questions."],
      contact && ["✉️", "Contact us", contact.getAttribute("href"), "Write to the AUTOLAXY team. We answer by e-mail."]
    ].filter(Boolean);
    let n = 0;
    render(head("Help center", "Quick answers about AUTOLAXY, and where to ask when you need more.") + `
      <div class="help-search"><input id="hQ" type="search" placeholder="Search the help" aria-label="Search the help" autocomplete="off" class="search-big"></div>
      <div class="help-ways">${ways.map(([i, t, h, d]) => `<a class="card db-tile" href="${esc(h)}"><span class="h-si" aria-hidden="true">${i}</span><b>${t}</b><span class="small muted">${d}</span></a>`).join("")}</div>
      <div id="hList">${HELP().map(([group, qs]) => `<section class="section help-group"><h2>${group}</h2><div class="faq-list">${qs.map(([q, a, link]) => `
        <details class="faq-item" id="hq${++n}"><summary>${q}</summary><div class="faq-a"><p>${a}</p>${link ? `<p><a href="${link[1]}"><span>${link[0]}</span> <span aria-hidden="true">→</span></a></p>` : ""}</div></details>`).join("")}</div></section>`).join("")}</div>
      <p class="muted" id="hNone" hidden>No answer matches your search. Try another word, or ask the AI assistant.</p>`);
    const inp = document.getElementById("hQ");
    inp.oninput = () => {
      const words = fold(inp.value.trim()).split(/\s+/).filter(Boolean);
      let shown = 0;
      app.querySelectorAll(".help-group").forEach(sec => {
        let any = false;
        sec.querySelectorAll(".faq-item").forEach(d => {
          const hit = words.every(w => fold(d.textContent).includes(w));   // the text in the visitor's language
          d.hidden = !hit; if (hit){ any = true; shown++; }
          d.open = !!words.length && hit;
        });
        sec.hidden = !any;
      });
      document.getElementById("hNone").hidden = shown > 0;
    };
  }

  /* ---------- usernames ----------
     One per member, unique, 3–20 characters: letters, numbers, . and _ (datastore.check_username). Like the big social
     networks: while the member types their name, the field fills in a free username made from it (until they type one
     themselves) and shows other free ones to click; a username that is taken gets free ones instead
     (GET /api/username, datastore.suggest_usernames). */
  const USERNAME_HINT = "3 to 20 characters: letters, numbers, dots and underscores.";
  const usernameInput = (id, value, optional) => `<input id="${id}" ${optional ? "" : "required"} minlength="3" maxlength="21" autocomplete="username"
      spellcheck="false" autocapitalize="none" value="${esc(value)}" aria-describedby="${id}H" translate="no">
    <p class="small muted un-hint" id="${id}H" aria-live="polite">${USERNAME_HINT}</p>
    <div class="un-sugg" id="${id}S" hidden></div>`;
  const unQuery = input => {
    const n = input._names ? input._names() : {};
    return ["first", "last", "hint"].filter(k => n[k]).map(k => `${k}=${encodeURIComponent(n[k])}`).join("&");
  };
  function unHint(input, ok, text){
    const hint = document.getElementById(input.id + "H");
    if (ok == null){ hint.className = "small muted un-hint"; hint.textContent = I18N.t(USERNAME_HINT); return; }
    hint.className = "small un-hint " + (ok ? "ok" : "bad");
    hint.innerHTML = ok ? `<span>Available:</span> <b translate="no">@${esc(text)}</b>` : esc(text);
  }
  function unSuggestions(input, list){
    const box = document.getElementById(input.id + "S"), v = input.value.trim().toLowerCase();
    list = (list || []).filter(x => x !== v);
    box.hidden = !list.length;
    box.innerHTML = list.length ? `<span class="small muted">Suggestions:</span>`
      + list.map(x => `<button type="button" class="un-chip" data-un="${esc(x)}" translate="no">@${esc(x)}</button>`).join("") : "";
  }
  async function usernameOk(input, quiet){
    const v = input.value.trim();
    if (!v){ unHint(input); unSuggestions(input, []); return !input.required; }
    let r;
    const q = unQuery(input);
    try { r = await api("GET", "/api/username?u=" + encodeURIComponent(v) + (q ? "&" + q : "")); }
    catch(e){ return true; }   // the server checks it again when the form is sent
    if (input.value.trim() !== v) return false;   // changed meanwhile: the next check answers
    unHint(input, r.ok, r.ok ? r.username : r.error);
    unSuggestions(input, r.ok ? [] : r.suggestions);
    if (!r.ok && !quiet) input.focus();
    return r.ok;
  }
  /* A free username from the name typed so far, put in the field while the member has not typed one themselves. */
  async function suggestUsername(input, fill){
    const q = unQuery(input);
    if (!q){ if (fill && input.dataset.auto === "1"){ input.value = ""; unHint(input); unSuggestions(input, []); } return; }
    let r;
    try { r = await api("GET", "/api/username?" + q); } catch(e){ return; }
    const list = r.suggestions || [];
    if (!list.length || q !== unQuery(input)) return;   // the name changed meanwhile: the next answer counts
    if (fill && input.dataset.auto === "1"){ input.value = list[0]; unHint(input, true, list[0]); unSuggestions(input, list.slice(1)); }
    else if (!input.value.trim()) unSuggestions(input, list);
  }
  /* o: {first, last: the name inputs; also: more inputs that change the suggestions (the e-mail address);
     hint(): a word to use when the name gives none; fill: false = only offer, never fill in (the edit form)} */
  function watchUsername(input, o = {}){
    const fill = o.fill !== false;
    input._names = () => ({ first: o.first ? o.first.value.trim() : "", last: o.last ? o.last.value.trim() : "", hint: o.hint ? o.hint() : "" });
    input.dataset.auto = input.value.trim() ? "" : "1";
    let t, ts;
    input.addEventListener("input", () => {
      input.dataset.auto = input.value.trim() ? "" : "1";
      clearTimeout(t); t = setTimeout(() => input.value.trim() ? usernameOk(input, true) : suggestUsername(input, fill), 450);
    });
    document.getElementById(input.id + "S").addEventListener("click", e => {
      const b = e.target.closest("[data-un]"); if (!b) return;
      input.value = b.dataset.un; input.dataset.auto = ""; usernameOk(input, true); input.focus();
    });
    [o.first, o.last, ...(o.also || [])].filter(Boolean).forEach(f => f.addEventListener("input", () => {
      if (input.dataset.auto !== "1") return;
      clearTimeout(ts); ts = setTimeout(() => suggestUsername(input, fill), 400);
    }));
    if (input.value.trim()) usernameOk(input, true); else suggestUsername(input, fill);
  }
  const emailWord = e => String(e || "").split("@")[0];
  /* First and last name of a member: as saved, else the full name cut after its first word (older accounts). */
  const nameParts = u => {
    if (u.first || u.last) return { first: u.first || "", last: u.last || "" };
    const w = String(u.name || "").trim().split(/\s+/);
    return { first: w[0] || "", last: w.slice(1).join(" ") };
  };
  /* What the account form starts with: what the Get started form sent (through Supabase, or kept in this browser),
     else the name Google or GitHub gave. The username is then suggested from the name (watchUsername). */
  function signupPrefill(u){
    const m = (lastMe && lastMe.user) || {};
    let kept = {};
    try { kept = JSON.parse(localStorage.getItem("ax_signup") || "{}") || {}; } catch(e){}
    if (kept.email !== u.email) kept = {};
    const given = u.name && u.name !== emailWord(u.email) ? String(u.name).trim().split(/\s+/) : [];
    return { first: m.first || kept.first || given[0] || "", last: m.last || kept.last || given.slice(1).join(" "),
      username: m.username || kept.username || "" };
  }

  /* After the server opened the platform's session (me: its answer, as /api/me): the account, then the profile. */
  async function finishSignIn(me, dest){
    await useMe(me); await loadCourses(); updateChip();
    const next = isMember() && takeNext();   // the members-only page that sent them to log in
    const to = dest || next || "#/profile";   // dest: a password changed from the settings goes back there
    // the log-in page (or the link's page) leaves the history: Back from where they land goes to the home page
    if (AUTH_PAGES.test(curPath())) history.replaceState(null, "", location.pathname + "#/");
    if (!next && !sessionStorage.getItem("ax_auth")) sessionStorage.setItem("ax_auth", "login");
    if (location.hash === to) route(); else location.hash = to;   // already there (the log-in drawn in place): draw it anew
  }

  /* ---------- passwords ----------
     A strong password: 8 characters or more, with an uppercase and a lowercase letter, a number and a special character
     (the symbols Supabase counts). Set the same rule in Supabase (server/README.md): it checks it again. */
  const PW_RULES = [
    ["At least 8 characters", p => p.length >= 8],
    ["An uppercase letter (A–Z)", p => /[A-Z]/.test(p)],
    ["A lowercase letter (a–z)", p => /[a-z]/.test(p)],
    ["A number (0–9)", p => /[0-9]/.test(p)],
    ["A special character (! @ # $ % & * …)", p => /[!@#$%^&*()_+\-=\[\]{};':"\\|<>?,.\/`~]/.test(p)],
  ];
  const EYE = `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
  const EYE_OFF = `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 20 20 4"/></svg>`;
  const eyeBtn = id => `<button type="button" class="pw-eye" data-eye="${id}" aria-label="Show password" title="Show password" aria-pressed="false">${EYE}</button>`;
  function bindEyes(){
    app.querySelectorAll("[data-eye]").forEach(b => b.onclick = () => {
      const input = document.getElementById(b.dataset.eye), show = input.type === "password";
      input.type = show ? "text" : "password";
      b.setAttribute("aria-pressed", String(show)); b.innerHTML = show ? EYE_OFF : EYE;
      b.title = I18N.t(show ? "Hide password" : "Show password"); b.setAttribute("aria-label", b.title);
    });
  }
  /* The password, its checklist, and the same password again. */
  const passwordFields = (id, label = "Password") => `
    <label for="${id}">${label}</label>
    <div class="pw-wrap"><input id="${id}" type="password" required minlength="8" maxlength="72" autocomplete="new-password" aria-describedby="${id}R">${eyeBtn(id)}</div>
    <ul class="pw-rules" id="${id}R">${PW_RULES.map(([t], i) => `<li data-rule="${i}"><span class="pw-ic" aria-hidden="true"></span><span>${t}</span></li>`).join("")}</ul>
    <label for="${id}2">Retype the password</label>
    <div class="pw-wrap"><input id="${id}2" type="password" required maxlength="72" autocomplete="new-password" aria-describedby="${id}M">${eyeBtn(id + "2")}</div>
    <p class="small un-hint" id="${id}M" aria-live="polite"></p>`;
  /* Ticks the rules while typing; returns check(): true when the password is strong and typed twice the same. */
  function watchPassword(id){
    const a = document.getElementById(id), b = document.getElementById(id + "2"), list = document.getElementById(id + "R"), m = document.getElementById(id + "M");
    const draw = () => {
      PW_RULES.forEach(([, ok], i) => list.querySelector(`[data-rule="${i}"]`).classList.toggle("ok", ok(a.value)));
      if (!b.value){ m.className = "small un-hint"; m.textContent = ""; return; }
      const same = a.value === b.value;
      m.className = "small un-hint " + (same ? "ok" : "bad");
      m.textContent = I18N.t(same ? "The passwords match." : "The passwords do not match.");
    };
    a.addEventListener("input", draw); b.addEventListener("input", draw);
    return () => {
      draw();
      if (!PW_RULES.every(([, ok]) => ok(a.value))){ list.classList.add("strict"); a.focus(); return false; }
      if (a.value !== b.value){ m.className = "small un-hint bad"; m.textContent = I18N.t("The passwords do not match."); b.focus(); return false; }
      return true;
    };
  }
  /* #/forgot: the e-mail to choose a new password (also for members who signed up with a link and have none). */
  function forgotPage(){
    setTitle("Forgot your password?");
    const pre = sessionStorage.getItem("ax_forgot") || ""; sessionStorage.removeItem("ax_forgot");
    render(authShell("Forgot your password?", "Enter the e-mail address of your account. We send you a link to choose a new password.", `
        <form id="fgF" class="gs-form"><fieldset ${serverCfg.email ? "" : "disabled"}>
          <label for="fgA">E-mail address</label>
          <input id="fgA" type="email" required maxlength="200" autocomplete="email" placeholder="name@example.com" value="${esc(pre)}">
          <button>Send me the link</button>
        </fieldset></form>
        <div id="fgDone" hidden></div>
        <p class="small auth-back"><a href="#/profile">Back to log in</a></p>`));
    const f = document.getElementById("fgF"), done = document.getElementById("fgDone");
    f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector("fieldset > button"), email = f.fgA.value.trim();
      b.disabled = true;
      try { if (!serverCfg.supabase) throw new Error(I18N.t("Sign-in is not set up yet.")); await AXSupa.resetPassword(email); }
      catch(err){ b.disabled = false; toast(err.message); return; }
      f.hidden = true; done.hidden = false;
      done.innerHTML = `<div class="notice ok" style="margin-top:0"><p><b>Check your inbox</b></p>
        <p><span>If an account exists for this address, we sent it a link to choose a new password:</span> <b translate="no">${esc(email)}</b></p>
        <p class="small">Not received? Check your spam folder.</p></div>`;
    };
  }
  /* #/reset?th=…&type=recovery: the link of that e-mail. The new password is set when the form is sent, never by the
     link alone (mail scanners open links). */
  function resetPage(){
    setTitle("Choose a new password");
    const th = new URLSearchParams(location.hash.split("?")[1] || "").get("th") || resetPage.th || "";
    resetPage.th = th;
    history.replaceState(null, "", "#/reset");   // keep the link out of the address bar and the history
    if (!th){
      render(authShell("Choose a new password", "", `<div class="notice bad" style="margin-top:0">This link is not valid any more. Ask for a new one.</div>
        <a class="btn auth-wide" href="#/forgot">Ask for a new link</a>`));
      return;
    }
    render(authShell("Choose a new password", "Choose a strong password. You will be logged in with it.", `
        <form id="rsF" class="gs-form"><fieldset>
          ${passwordFields("rsPw", "New password")}
          <button>Save my new password</button>
        </fieldset></form>`));
    const f = document.getElementById("rsF"), check = watchPassword("rsPw");
    bindEyes();
    f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector("fieldset > button");
      if (!check()) return;
      b.disabled = true;
      try {
        if (!serverCfg.supabase) throw new Error(I18N.t("Sign-in is not set up yet."));
        const me = await AXSupa.recover(th, f.rsPw.value);
        resetPage.th = "";
        sessionStorage.setItem("ax_auth", "login");
        // asked from the settings (PW_ASK, this browser, within 2 hours): back there
        let ask = null; try { ask = JSON.parse(localStorage.getItem(PW_ASK) || "null"); } catch(e){}
        localStorage.removeItem(PW_ASK);
        const fromSettings = !!(ask && me.user && ask.email === String(me.user.email || "").toLowerCase() && Date.now() - ask.t < 72e5);
        await finishSignIn(me, fromSettings ? "#/settings" : "");
        toast(I18N.t("Your new password is saved. Your other devices are signed out."));
      } catch(err){
        b.disabled = false;
        toast(err.message);
      }
    };
  }

  /* "Remember me" on the log-in form: this browser keeps the e-mail address or username (localStorage ax_login) and
     fills it in next time; the password is kept by the browser's own password manager (encrypted), never by the site:
     PasswordCredential asks Chrome/Edge to save it and gives it back to fill the field, other browsers offer to save
     it themselves (autocomplete="username" / "current-password"). Unticked: the site forgets the login. */
  const REMEMBER = "ax_login";
  const rememberedLogin = () => { try { return localStorage.getItem(REMEMBER) || ""; } catch(e){ return ""; } };
  function rememberLogin(login, password, on){
    try {
      if (!on){ localStorage.removeItem(REMEMBER); return; }
      localStorage.setItem(REMEMBER, login);
      if (window.PasswordCredential && navigator.credentials)
        navigator.credentials.store(new PasswordCredential({ id:login, password, name:login })).catch(() => {});
    } catch(e){}
  }
  function fillRemembered(form){   // the saved password of the remembered login, when the browser gives it
    const login = rememberedLogin();
    if (!login || !window.PasswordCredential || !navigator.credentials) return;
    navigator.credentials.get({ password:true, mediation:"silent" }).then(c => {
      if (c && c.password && form.isConnected && c.id.toLowerCase() === login.toLowerCase() && !form.pwA.value
          && form.emA.value.trim().toLowerCase() === login.toLowerCase()) form.pwA.value = c.password;
    }).catch(() => {});
  }

  /* The pages to log in, create an account, reset a password and finish the account: always the same box (same width,
     same place under the top bar, the AUTOLAXY logo on its top edge), title and text inside it; short notes under it. */
  function authShell(title, sub, inner, after){
    return `<section class="auth-page"><div class="card auth-box">
        <img class="auth-logo" src="assets/logo.jpg" alt="" width="56" height="56">
        <h1>${title}</h1>${sub ? `<p class="auth-sub">${sub}</p>` : ""}
        ${inner}
      </div>${after ? `<div class="auth-after">${after}</div>` : ""}</section>`;
  }

  function signInPage(gate){   // gate: opened instead of a members-only page (membersOnly)
    const qp = new URLSearchParams(location.hash.split("?")[1] || "");
    const err = qp.get("error"), signup = qp.get("mode") === "signup" || /^#\/get-started/.test(location.hash);
    const msg = { cancelled:"Sign-in was cancelled.", state:"The sign-in link expired. Please try again.", provider:"Google or GitHub did not confirm the sign-in. Please try again.",
      email:"Your account has no verified e-mail address.", "google-not-configured":"Google sign-in is not set up yet.", "github-not-configured":"GitHub sign-in is not set up yet." }[err];
    const verb = signup ? "Sign up with" : "Log in with";
    const btn = (id, label, logo) => serverCfg[id]
      ? `<a class="btn ghost auth-btn" href="#/profile" data-auth="${id}">${logo} <span>${verb}</span> ${label}</a>`
      : `<button class="ghost auth-btn" disabled>${logo} <span>${verb}</span> ${label}</button>`;
    const gLogo = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
    const ghLogo = `<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`;
    render(authShell(gate ? "Log in to continue" : signup ? "Create your account" : "Log in to AUTOLAXY",
        signup ? "It takes a minute: use your Google or GitHub account, or fill in the form." : "Log in the way you signed up: Google, GitHub, your e-mail address or your username.", `
        <div class="auth-tabs" role="tablist">
          <button type="button" role="tab" aria-selected="${!signup}" class="${signup ? "" : "on"}" data-mode="login">Log in</button>
          <button type="button" role="tab" aria-selected="${signup}" class="${signup ? "on" : ""}" data-mode="signup">Create account</button>
        </div>
        ${msg ? `<div class="notice bad small" style="margin-top:0">${msg}</div>` : ""}
        <div class="auth-btns">${btn("google", "Google", gLogo)}${btn("github", "GitHub", ghLogo)}</div>
        <div class="auth-or"><span>${signup ? "or with your e-mail address" : "or with your e-mail address or username"}</span></div>
        ${signup ? `<form id="emF" class="gs-form">
          <fieldset ${serverCfg.email ? "" : "disabled"}>
            <div class="field-grid">
              <div><label for="gsFirst">First name</label><input id="gsFirst" required maxlength="40" autocomplete="given-name"></div>
              <div><label for="gsLast">Last name</label><input id="gsLast" required maxlength="40" autocomplete="family-name"></div>
            </div>
            <label for="gsUser">Username</label>${usernameInput("gsUser", "")}
            <label for="emA">E-mail address</label>
            <input id="emA" type="email" required maxlength="200" autocomplete="email" placeholder="name@example.com">
            ${passwordFields("gsPw")}
            <button>Create my account</button>
          </fieldset>
        </form>`
        : `<form id="emF" class="gs-form">
          <fieldset ${serverCfg.email ? "" : "disabled"}>
            <label for="emA">E-mail address or username</label>
            <input id="emA" name="username" required maxlength="200" autocomplete="username" autocapitalize="none" spellcheck="false"
              placeholder="name@example.com or username" value="${esc(rememberedLogin())}">
            <div class="pw-label"><label for="pwA">Password</label><a href="#/forgot" class="small" id="pwForgot">Forgot your password?</a></div>
            <div class="pw-wrap"><input id="pwA" name="password" type="password" required maxlength="72" autocomplete="current-password">${eyeBtn("pwA")}</div>
            <label class="remember" title="Your e-mail address or username stays filled in on this device, and your browser offers to save your password. Do not use it on a shared computer.">
              <input type="checkbox" id="rmMe" ${rememberedLogin() ? "checked" : ""}> <span>Remember me</span></label>
            <button>Log in</button>
          </fieldset>
        </form>`}
        <div id="emDone" hidden></div>
        ${serverCfg.offline ? `<div class="notice small">Sign-in needs the AUTOLAXY server. Start it with <span class="mono">python server/server.py</span>.</div>`
          : !serverCfg.google && !serverCfg.github && !serverCfg.email ? `<div class="notice small">Sign-in is not set up yet. The site owner needs to add the Supabase keys to <span class="mono">.env.local</span> (see <span class="mono">server/README.md</span>).</div>`
          : !serverCfg.email ? `<p class="small muted">E-mail sign-in is not set up yet.</p>` : ""}`,
      `${serverCfg.email && !serverCfg.offline ? `<p>Your password is checked by Supabase, our sign-in service: AUTOLAXY never stores it.</p>` : ""}
        <p>We only receive your name, e-mail and profile picture. You stay logged in on this browser for 30 days.</p>`));
    app.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { location.hash = b.dataset.mode === "signup" ? "#/get-started" : "#/profile"; });
    app.querySelectorAll("[data-auth]").forEach(a => a.addEventListener("click", async e => {
      e.preventDefault(); sessionStorage.setItem("ax_auth", signup ? "signup" : "login");
      try { if (!serverCfg.supabase) throw new Error(I18N.t("Sign-in is not set up yet.")); await AXSupa.oauth(a.dataset.auth); }
      catch(err){ toast(err.message); }
    }));
    // e-mail and password (Supabase): a new account gets a confirmation e-mail (#/auth?th=…), then logs in like the others
    const emF = document.getElementById("emF"), done = document.getElementById("emDone");
    const pwOk = signup ? watchPassword("gsPw") : null;
    bindEyes();
    const forgot = document.getElementById("pwForgot");
    if (forgot) forgot.onclick = () => { const v = emF.emA.value.trim(); if (v.includes("@")) sessionStorage.setItem("ax_forgot", v); };
    if (!signup){
      fillRemembered(emF);
      emF.rmMe.onchange = () => { if (!emF.rmMe.checked) rememberLogin("", "", false); };   // unticked: forgotten at once
    }
    const ready = () => { if (!serverCfg.supabase) throw new Error(I18N.t("Sign-in is not set up yet.")); };
    // the confirmation e-mail: sent, or needed before logging in
    const mailBox = (email, sent) => {
      done.hidden = false;
      done.innerHTML = `<div class="notice ${sent ? "ok" : "bad"}" style="margin-top:${sent ? 0 : ".9rem"}">${sent ? `<p><b>Check your inbox</b></p>
          <p><span>We sent a confirmation link to:</span> <b translate="no">${esc(email)}</b></p>
          <p class="small">Open it to activate your account. Not received? Check your spam folder.</p>`
        : `<p>Confirm your e-mail address first: open the link we sent you.</p>`}</div>
        <div class="row"><button type="button" class="ghost small" id="emResend">Send the e-mail again</button>
        ${sent ? `<button type="button" class="ghost small" id="emAgain">Use another address</button>` : ""}</div>`;
      document.getElementById("emResend").onclick = async ev => {
        ev.target.disabled = true;
        try { ready(); await AXSupa.resend(email); toast("We sent the e-mail again."); }
        catch(err){ toast(err.message); }
        setTimeout(() => { ev.target.disabled = false; }, 30000);
      };
      const again = document.getElementById("emAgain");
      if (again) again.onclick = () => { done.hidden = true; emF.hidden = false; emF.querySelector("fieldset > button").disabled = false; emF.emA.focus(); };
    };
    emF.onsubmit = async e => {
      e.preventDefault(); const b = emF.querySelector("fieldset > button"), email = emF.emA.value.trim();
      b.disabled = true;
      sessionStorage.setItem("ax_auth", signup ? "signup" : "login");
      try {
        ready();
        if (!signup){
          const pw = emF.pwA.value, me = await AXSupa.signIn(email, pw);
          rememberLogin(email, pw, emF.rmMe.checked);
          return await finishSignIn(me);
        }
        if (!await usernameOk(emF.gsUser) || !pwOk()){ b.disabled = false; return; }
        // the Get started form: Supabase keeps these with the new account (server/supa.py reads them)
        const first = emF.gsFirst.value.trim(), last = emF.gsLast.value.trim(), username = emF.gsUser.value.trim().replace(/^@/, "").toLowerCase();
        localStorage.setItem("ax_signup", JSON.stringify({ email:email.toLowerCase(), first, last, username }));
        const me = await AXSupa.signUp(email, emF.gsPw.value, I18N.lang, { first_name:first, last_name:last, username });
        if (me) return await finishSignIn(me);   // "Confirm email" is off in Supabase
        emF.hidden = true; mailBox(email, true);
      } catch(err){
        b.disabled = false;
        if (err.code === "email_not_confirmed" && email.includes("@")) mailBox(email, false); else toast(err.message);
      }
    };
    if (signup) watchUsername(emF.gsUser, { first:emF.gsFirst, last:emF.gsLast, also:[emF.emA], hint:() => emailWord(emF.emA.value) });
  }


  refreshAccount().then(route);
})();
