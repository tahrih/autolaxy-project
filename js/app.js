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
    [/^\/community$/, communityPage], [/^\/thread\/([\w-]+)$/, threadPage],
    [/^\/ai$/, aiPage], [/^\/jobs$/, jobsPage], [/^\/challenges$/, challengesPage], [/^\/challenge\/([\w-]+)$/, challengePage],
    [/^\/pricing$/, pricingPage], [/^\/profile$/, profilePage], [/^\/dashboard$/, dashboardPage], [/^\/settings$/, settingsPage], [/^\/help$/, helpPage],
    [/^\/search$/, searchPage], [/^\/verify(?:\/([\w-]+))?$/, verifyPage],
    [/^\/admin(\/.*)?$/, () => { location.replace("/admin.html"); }]
  ];

  /* ---------- server API ---------- */
  let serverCfg = { google:false, linkedin:false, devLogin:false, offline:false };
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
    } catch(e){
      // Opened without the AUTOLAXY server (e.g. a plain static server): sign-in is unavailable.
      serverCfg = { google:false, linkedin:false, devLogin:false, offline:true }; Store.useAccount(null);
    }
    await Promise.all([loadCourses(), loadNews(), loadSims()]);
  }

  /* Switch to the signed-in account (null: guest), with its progress saved on the server and the language saved with it:
     the language a member chose follows them to any browser and comes back when they log in again. */
  async function useMe(me){
    await Store.useAccount(me);
    const l = me && me.profile && me.profile.lang;
    if (l && !urlLang && l !== I18N.lang) I18N.set(l, true);   // quiet: the caller loads the courses and draws the page
  }

  /* News articles (written in the admin site, sent by automation tools or imported from feeds): the published
     ones, newest first, without their text. Each article has its own page, /news/<id> (server/news.py). */
  async function loadNews(){
    try { AX.news = (await api("GET", "/api/news")).articles || []; } catch(e){ AX.news = []; }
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
    let list = [], home = null;
    try {
      const r = await api("GET", Store.isAdmin() ? "/api/admin/courses" : "/api/courses");
      list = r.courses; home = Array.isArray(r.home) ? r.home : null;
    } catch(e){ /* offline: no courses */ }
    AX.allCourses = list;
    AX.homeCourses = home;   // the admin's choice for the home page, in order; null = never chosen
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
    localizeCourses(); route();
    if (st().user) api("POST", "/api/profile", { lang:I18N.lang }).catch(() => {});
  });
  // ?lang=xx in the address (the admin's Preview uses it) switches the language
  const urlLang = new URLSearchParams(location.hash.split("?")[1] || "").get("lang");
  if (urlLang) I18N.set(urlLang, true);

  /* Anonymous usage statistics for the admin dashboard: a random visitor ID, no IP stored. */
  const visitorId = (() => {
    let v = localStorage.getItem("ax_vid");
    if (!v){ v = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); localStorage.setItem("ax_vid", v); }
    return v;
  })();
  function track(e, p){
    if (serverCfg.offline) return;
    fetch("/api/track", { method:"POST", keepalive:true, credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" },
      body: JSON.stringify({ v:visitorId, e, p:p || {} }) }).catch(() => {});
  }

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
    track("page_view", { path });
    const hit = routes.find(([re]) => re.test(path));
    const args = hit ? path.match(hit[0]).slice(1) : [];
    app.classList.toggle("wide", /^\/(course|lesson|quiz|exam)\//.test(path));   // course content uses more of the screen
    (hit ? hit[1] : notFound)(...args);
    document.querySelectorAll(".mainnav a").forEach(a => {
      const seg = a.getAttribute("href").slice(2);
      a.classList.toggle("active", path.startsWith("/" + seg) || (seg === "academy" && /^\/(course|lesson|quiz|exam|certificate)/.test(path))
        || (seg === "simulators" && path.startsWith("/sim/")) || (seg === "news" && path.startsWith("/article")) || (seg === "community" && path.startsWith("/thread"))
        || (seg === "challenges" && path.startsWith("/challenge")));
    });
    document.getElementById("mainNav").classList.remove("open");
    document.getElementById("menuBtn").setAttribute("aria-expanded", "false");
    updateChip();
    setTimeout(I18N.reserve, 350);   // simulators draw some parts after the page opens
    window.scrollTo(0, 0);
    app.focus({ preventScroll:true });
  }
  window.addEventListener("hashchange", route);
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
    const u = st().user, plan = AX.pricing.find(p => p.id === st().plan);
    AXUserMenu.set(u ? { name:u.name, email:u.email, picture:u.picture, points:st().points, full:Store.hasFullAccess(), admin:Store.isAdmin(),
      plan: plan ? plan.name : "Free" } : null);
    if (window.AXNotify) AXNotify.refresh();   // the bell: shown and filled for members (js/notify.js)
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
    if (/^\/thread\//.test(path)) return "#/community";
    if (/^\/challenge\//.test(path)) return "#/challenges";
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
    // the courses the admin chose for the home page (at most 6, in their order), those that exist in the visitor's
    // language and are published; never chosen: the newest published courses
    const featured = (AX.homeCourses ? AX.homeCourses.map(id => course(id)) : AX.courses.slice().sort((a, b) => (b.created || 0) - (a.created || 0)))
      .filter(c => c && c.published).slice(0, 6);
    const news = newsFor().slice(0, 3);
    const day = d => new Date(d + "T12:00:00").toLocaleDateString(I18N.locale(), { day:"numeric", month:"short", year:"numeric" });
    render(`
<section class="h-hero">
  <div class="h-hero-text">
    <p class="h-eyebrow"><span aria-hidden="true">🚗</span> <span>Automotive learning &amp; career platform</span></p>
    <h1>Your automotive universe.</h1>
    <p class="slogan">Learn. Simulate. Innovate. Drive Your Career.</p>
    <p class="lede">AUTOLAXY helps enthusiasts, students, graduates and professionals discover the automotive industry, build real skills and find their next role — anywhere in the world.</p>
    <div class="row h-cta">
      ${u ? `<a class="btn big" href="#/academy">Continue learning</a>` : `<a class="btn big" href="#/profile?mode=signup">Sign up — it's free</a>`}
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
    <div class="h-float f1"><span class="h-fi">🛰️</span><div><b>CAN frame sent</b><small class="mono" translate="no">ID 0x1A0 · 8 bytes</small></div></div>
    <div class="h-float f2"><span class="h-fi">📈</span><div><b>Course progress</b><span class="progress"><span style="width:72%"></span></span></div></div>
    <div class="h-float f3"><span class="h-fi">🎓</span><div><b>Certificate earned</b><small>Anyone can check it</small></div></div>
  </div>
</section>

<section class="h-stats" aria-label="AUTOLAXY in numbers">
  ${stats.map(([n, l]) => `<div><b>${n}</b><span>${l}</span></div>`).join("")}
</section>

${u && inProgress.length ? `<section class="section"><h2>Continue where you left off</h2><div class="grid h-courses">${inProgress.map(c => courseCard(c)).join("")}</div></section>` : ""}

${featured.length ? `<section class="section">
  <div class="h-head row"><div><p class="h-kicker">Academy</p><h2>Featured courses</h2></div><a class="h-more" href="#/academy">See all courses →</a></div>
  <div class="grid h-courses">${featured.map(c => courseCard(c)).join("")}</div>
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
    ${liveSims().slice(0, 8).map(s => `<a class="h-sim" href="#/sim/${esc(s.id)}"><span class="h-si" aria-hidden="true">${esc(s.icon)}</span><span class="h-sim-t">${simText(s, "title")}</span><span class="tag ${s.free ? "free" : "premium"}">${s.free ? "Free" : "Premium"}</span></a>`).join("")}
  </div>
</section>

<section class="section">
  <div class="h-head"><p class="h-kicker">For every level</p><h2>Three learning levels</h2></div>
  <div class="h-levels">${Object.entries(AX.levels).map(([k, v]) => `<a class="h-level ${k.toLowerCase()}" href="#/academy?level=${k}"><span class="tag ${k.toLowerCase()}">${k}</span><p>${v}</p><span class="small">${(n => n === 1 ? "1 course" : n + " courses")(AX.courses.filter(c => c.level === k).length)}</span></a>`).join("")}</div>
</section>

<section class="section">
  <div class="h-head row"><div><p class="h-kicker">Industry news</p><h2>Latest from the automotive world</h2></div><a class="h-more" href="#/news">All news →</a></div>
  <div class="h-news">${news.map(a => `<a class="h-tile${a.image ? " has-img" : ""}" href="/news/${esc(a.id)}">${a.image ? `<img class="h-nimg" src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}<span class="h-cat">${esc(a.cat)}</span><h3 translate="no" lang="${esc(a.lang || "en")}">${esc(a.title)}</h3><span class="small muted">${day(a.date)}</span></a>`).join("")}</div>
</section>

<section class="h-final">
  ${u ? `<h2>Keep your career moving</h2><p>Pick up a course, try a new simulator or ask the AI assistant about your next step.</p><div class="row"><a class="btn big" href="#/academy">Go to the Academy</a><a class="btn ghost big" href="#/ai">Ask the AI assistant</a></div>`
      : `<h2>Ready to start your automotive career?</h2><p>Create your free account in a minute: your progress, points and certificates follow you on every device.</p><div class="row"><a class="btn big" href="#/profile?mode=signup">Sign up — it's free</a><a class="btn ghost big" href="#/academy">Browse the Academy</a></div>`}
</section>`);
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
      const box = f.parentElement; f.outerHTML = favBtn(c, f.dataset.wide); box.querySelector("[data-fav]").focus();
    }
    if (d) notesDownload(d.dataset.pdf, d);
  });
  const thumb = c => c.image ? `<img class="c-thumb" src="${esc(c.image)}" alt="" loading="lazy">` : "";
  /* A course card that says which skills it has in common with the learner or the course; list: from Store.recommend. */
  const recCards = list => `<div class="grid">${list.map(x => courseCard(x.c, x.common)).join("")}</div>`;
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
  function courseCard(c, common){
    const shared = Array.isArray(common) ? skillSet(common) : null;   // recommended cards: the skills in common stand out
    return `<div class="course-box"><a class="card" href="#/course/${c.id}">
      ${c.premium && !Store.isPremium() ? `<span class="lock" title="Premium">🔒</span>` : ""}
      ${c.image ? thumb(c) : `<span class="icon">${esc(c.icon)}</span>`}<h3 title="${esc(c.title)}">${esc(c.title)}</h3>
      <div class="tags">${c.custom && !c.published ? `<span class="tag" style="color:var(--amber)">Draft</span>` : ""}<span class="tag ${c.level.toLowerCase()}">${c.level}</span><span class="tag ${c.premium?'premium':'free'}">${c.premium?'Premium':'Free'}</span><span class="tag">${c.hours} h</span>${c.chapters ? "" : `<span class="tag">Outline</span>`}${langTag(c)}</div>
      ${c.bio ? `<p class="c-bio" translate="no">${esc(c.bio)}</p>` : ""}
      <div class="c-meta">
        <p class="small c-rate">${ratingLine(c)}</p>
        ${c.skills.length ? `<p class="c-skills">${c.skills.map(s => shared && shared.has(s.toLowerCase())
          ? `<span class="skill-chip common" title="In common with your interests">✓ ${esc(s)}</span>` : `<span class="skill-chip">${esc(s)}</span>`).join("")}</p>` : ""}
        ${c.chapters ? progressLine(c) : ""}
      </div>
    </a>${favBtn(c)}</div>`;
  }

  function academy(){
    setTitle("Academy");
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    const f = { cat:q.get("cat")||"", level:q.get("level")||"", price:"", text:"" };
    if (!AX.courses.length){
      render(head("Automotive Academy", "The heart of the platform: structured courses with lessons, quizzes and a certificate.") +
        `<div class="card"><h3>New courses are on the way</h3><p class="muted">No course is published yet. Come back soon, or try the <a href="#/simulators">simulators</a> meanwhile.</p></div>`);
      return;
    }
    const rec = Store.recommend(Store.interests());
    render(head("Automotive Academy", "The heart of the platform: structured courses with lessons, quizzes and a certificate.") + `
      ${rec.length ? `<section id="rec" class="rec"><h2>Recommended for you</h2><p class="small muted">Chosen from the skills of your courses, your favorites, your CV and your target role.</p>${recCards(rec)}<h2>All courses</h2></section>` : ""}
      <div class="filters">
        <input id="fText" placeholder="Search courses" aria-label="Search courses">
        <select id="fCat" aria-label="Category"><option value="">All categories</option>${AX.categories.map(c=>`<option>${esc(c)}</option>`).join("")}</select>
        <select id="fLevel" aria-label="Level"><option value="">All levels</option>${Object.keys(AX.levels).map(l=>`<option>${l}</option>`).join("")}</select>
        <select id="fPrice" aria-label="Price"><option value="">Free and Premium</option><option value="free">Free</option><option value="premium">Premium</option></select>
      </div>
      <div class="grid" id="list"></div>`);
    const draw = () => {
      const r = document.getElementById("rec"); if (r) r.hidden = !!(f.cat || f.level || f.price || f.text);   // someone who searches wants the results
      const list = AX.courses.filter(c => (!f.cat || c.category === f.cat) && (!f.level || c.level === f.level)
        && (!f.price || (f.price === "premium") === c.premium)
        && (!f.text || (c.title + c.bio + c.desc + c.category + c.skills.join(" ")).toLowerCase().includes(f.text.toLowerCase())));
      document.getElementById("list").innerHTML = list.length ? list.map(c => courseCard(c)).join("") : `<p class="muted">No course matches these filters.</p>`;
    };
    const bind = (id, key) => { const el = document.getElementById(id); el.value = f[key]; el.oninput = () => { f[key] = el.value; draw(); }; };
    bind("fText","text"); bind("fCat","cat"); bind("fLevel","level"); bind("fPrice","price");
    draw();
  }

  /* Two reasons can close a chapter: the course is Premium, or a chapter before it is not finished yet. */
  function canOpenChapter(c, ci){ return !c.premium || Store.isPremium() || ci === 0; }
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
    if (allDone) return hasExam ? box("Last step", "Final exam", go(`#/exam/${c.id}`, "Start the exam"))
      : c.premium && !Store.isPremium() ? "" : box("You completed every lesson.", "Your certificate is ready.", `<button type="button" class="big" id="getCertTop">Get my certificate</button>`);
    const n = steps.filter(s => s.done).length, href = nextStep(c), s = steps.find(x => x.href === href); if (!s) return "";
    if (!canOpenChapter(c, s.ci)) return box("You finished the free preview.", "The next chapters are Premium.", go("#/pricing", "Upgrade"));
    const name = s.name ? `<span translate="no">${esc(s.name)}</span>` : `Quiz ${s.quiz}`;
    return box(n ? `<span>${s.quiz ? "Next quiz" : "Next lesson"}</span> · <span>${n} of ${steps.length} done</span>` : `<span>${s.quiz ? "First quiz" : "First lesson"}</span>`, name, go(href, n || Store.percent(c) ? "Continue" : "Start the course"));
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
            : allDone ? `<p>You finished every chapter. Score 70% or more to earn your certificate.</p><a class="btn" href="#/exam/${id}">Start the exam</a>`
            : `<p class="muted">Finish every chapter to open the exam.</p>`}
        </div>` : `
        <div class="card"><h3>🎓 Certificate</h3>
          ${p.certifiedAt ? `<p>Course completed.</p><a class="btn" href="#/certificate/${id}">View certificate</a>`
            : allDone ? `<p>You completed every lesson.</p>${c.premium && !Store.isPremium() ? `<a class="btn" href="#/pricing">Upgrade to get the certificate</a>` : `<button id="getCert">Get my certificate</button>`}`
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
      `<span class="tag ${c.level.toLowerCase()}">${c.level}</span>`, `<span class="tag ${c.premium?'premium':'free'}">${c.premium?'Premium':'Free'}</span>`,
      `<span class="c-fact">⏱ <span>${count(c.hours, "1 hour", "{0} hours")}</span></span>`,
      ...(c.chapters ? [`<span class="c-fact">📚 <span>${count(c.chapters.length, "1 chapter", "{0} chapters")}</span> · <span>${count(nLessons, "1 lesson", "{0} lessons")}</span>${nQuizzes ? ` · <span>${count(nQuizzes, "1 quiz", "{0} quizzes")}</span>` : ""}</span>`] : []),
      ...(c.chapters && hasExam ? [`<span class="c-fact">🎓 <span>Final exam and certificate</span></span>`] : c.chapters ? [`<span class="c-fact">🎓 <span>Certificate</span></span>`] : [])
    ].join("");
    const reviews = c.chapters && !serverCfg.offline;
    const jobs = AX.jobs.filter(j => j.skills.some(s => c.skills.includes(s))).length;
    const aboutTab = `
      ${c.desc ? `<div class="c-desc" translate="no">${c.desc.split(/\n\s*\n/).map(t => `<p>${esc(t.trim()).replace(/\n/g, "<br>")}</p>`).join("")}</div>` : ""}
      <div class="c-about-grid">
        ${c.skills.length ? `<div><h3>Skills you build</h3><div class="c-skills">${c.skills.map(s => `<span class="skill-chip">${esc(s)}</span>`).join("")}</div></div>` : ""}
        <div><h3>Level</h3><p><span class="tag ${c.level.toLowerCase()}">${c.level}</span> <span class="small">${AX.levels[c.level]}</span></p></div>
        <div><h3>Jobs that use them</h3><p class="small">${count(jobs, "1 matching listing.", "{0} matching listings.")} <a href="#/jobs">See jobs</a></p></div>
        ${c.chapters ? `<div><h3>How it works</h3><p class="small"><span>Lessons, quizzes and chapters open one after the other.</span> <span>Finish a chapter and pass its quizzes to earn 5 points.</span>${hasExam ? ` <span>Pass the final exam to earn 15 points.</span>` : ""}</p></div>` : ""}
      </div>`;
    const tabs = [["content", "Course content", `
        ${c.premium && !Store.isPremium() && c.chapters ? `<div class="notice">Premium course: chapter 1 is a free preview. <a href="#/pricing">Upgrade</a> to unlock everything and earn the certificate.</div>` : ""}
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
    if (gc) gc.onclick = async () => {
      gc.disabled = true; if (top) top.disabled = true;
      // signed-in members get their certificate from the server, with an ID anyone can check
      if (st().user && !serverCfg.offline){
        try { await Store.flush(); const r = await api("POST", "/api/certificate", { course:id, lang:c.lang }); if (r.certificate){ p.cert = r.certificate.id; p.certifiedAt = p.certifiedAt || r.certificate.date; } }
        catch(err){ gc.disabled = false; if (top) top.disabled = false; toast(err.message); return; }
      }
      if (!p.certifiedAt){ p.certifiedAt = today(); p.exam = null; track("exam_pass", { course:id }); }
      Store.save(); location.hash = "#/certificate/" + id;
    };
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
  function drawReviews(c, list){
    const el = document.getElementById("reviews"), mine = list.find(r => r.mine);
    const done = Object.keys(st().progress).some(k => (k === c.id || k.startsWith(c.id + "@")) && st().progress[k].certifiedAt);
    const avg = list.length ? list.reduce((n, r) => n + r.stars, 0) / list.length : 0;
    const form = !st().user ? "" : !done ? `<p class="small muted">Finish the course to rate it.</p>` : `
      <form id="rvF" class="review-form">
        <p class="small" id="rvL" style="margin:0 0 .2rem">${mine ? "Change your rating" : "Your rating"}</p>
        <div class="stars-in" role="radiogroup" aria-labelledby="rvL">
          ${[5,4,3,2,1].map(n => `<input type="radio" name="rvS" id="rvS${n}" value="${n}" ${mine && mine.stars === n ? "checked" : ""} required><label for="rvS${n}" title="${n} / 5" aria-label="${n} / 5">★</label>`).join("")}</div>
        <label for="rvT">Your review (optional)</label><textarea id="rvT" maxlength="1000" rows="3">${mine ? esc(mine.text) : ""}</textarea>
        <button style="margin-top:.6rem">${mine ? "Update my review" : "Post my review"}</button></form>`;
    el.innerHTML = `${list.length ? `<p class="rating-big"><span class="stars" aria-hidden="true">${stars(avg)}</span> <b>${avg.toLocaleString(I18N.locale(), { maximumFractionDigits:1 })}</b> <span class="muted small">${list.length === 1 ? "1 review" : list.length + " reviews"}</span></p>` : `<p class="muted small">No reviews yet.</p>`}
      ${form}
      ${list.slice(0, 30).map(r => `<div class="review"><p class="small"><span class="stars" aria-label="${r.stars} / 5">${stars(r.stars)}</span> <b translate="no">${esc(r.name)}</b> <span class="muted">· ${fmtDate(r.date)}</span>
          ${r.mine || Store.isAdmin() ? `<button type="button" class="ghost small" data-rdel="${esc(r.id)}">Delete</button>` : ""}</p>
        ${r.text ? `<p translate="no" style="white-space:pre-wrap">${esc(r.text)}</p>` : ""}</div>`).join("")}`;
    const f = document.getElementById("rvF");
    if (f) f.onsubmit = async e => {
      e.preventDefault(); const b = f.querySelector("button"); b.disabled = true;
      try { drawReviews(c, (await api("POST", "/api/reviews", { course:c.id, stars:+f.querySelector("[name=rvS]:checked").value, text:f.rvT.value, lang:c.lang })).reviews); toast("Thank you for your review!"); }
      catch(err){ b.disabled = false; toast(err.message); }
    };
    el.querySelectorAll("[data-rdel]").forEach(b => b.onclick = async () => {
      if (!confirm(I18N.t("Delete this review?"))) return;
      try { drawReviews(c, (await api("DELETE", `/api/reviews?course=${encodeURIComponent(c.id)}&id=${encodeURIComponent(b.dataset.rdel)}`)).reviews); }
      catch(err){ toast(err.message); }
    });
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
      <div class="row" style="margin-top:.8rem">
        <a class="btn ghost" href="#/course/${id}">Back to course</a>
        <a class="btn ghost" href="#/ai?ask=${encodeURIComponent("Explain in more detail: " + l.title)}">🤖 Ask the AI about this</a>
        ${st().user ? `<button type="button" class="ghost" id="bmk" aria-pressed="false"></button>` : ""}
      </div>
      ${st().user ? `<details class="card notes-box" id="notesBox" ${Store.note(nkey) ? "open" : ""}>
        <summary><b>📝 My notes</b> <span class="small muted">Only you can see them.</span></summary>
        <textarea id="noteT" rows="6" maxlength="5000" aria-label="My notes" placeholder="Write down what you want to remember…">${esc(Store.note(nkey))}</textarea>
        <div class="note-tools"><p class="small muted" id="noteS" aria-live="polite"></p>
          <button type="button" class="ghost small note-del" id="noteDel" data-ndel="${esc(nkey)}" ${Store.note(nkey).trim() ? "" : "hidden"}><span aria-hidden="true">🗑</span> <span>Delete this note</span></button></div>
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
    document.getElementById("done").onclick = () => {
      if (!p.lessons[key]){ p.lessons[key] = true; Store.rewardChapter(c, ci); track("lesson_done", { course:id }); }
      Store.save(); location.hash = next();
    };
  }

  function lockedPage(c){
    setTitle("Premium");
    render(head("🔒 Premium content", `This part of “${esc(c.title)}” is included in Premium.`) + `<a class="btn" href="#/pricing">See plans</a> <a class="btn ghost" href="#/course/${c.id}">Back to course</a>`);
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
  function quizForm(questions, onDone, submitLabel){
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
        questions.forEach((q, i) => {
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
        ${reviewLessons(c, ci)}
        <h2 class="att-review-h">Your answers</h2>${quizReview(qz.questions, saved.picks)}`);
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
    render(top + attemptBar(`#/course/${id}`, "Leave the quiz", a, prev) + reviewLessons(c, ci) +
      `<div>${quizForm(order.map(i => qz.questions[i]), (score, form, choices) => {
        const best = Math.max(score, p.quizzes[key] || 0), firstPass = score >= 0.7 && !wasPassed;
        p.quizzes[key] = best; track("quiz", { course:id, score:Math.round(score*100) });
        const picks = qz.questions.map(() => -1); order.forEach((i, k) => { picks[i] = choices[k]; });
        const t = Date.now();
        p.answers = p.answers || {};
        const before = p.answers[key] || {};
        p.answers[key] = { t, score, picks, log:[...(before.log || []), { t, s:score }].slice(-20), since:before.since || 0 };
        if (score < 0.7) Store.failAttempt(p, key); else Store.save();   // a retake after a pass counts too (from its reset)
        if (firstPass) Store.rewardChapter(c, ci);
        const now = score >= 0.7 ? null : Store.attempts(p, key);
        const next = afterQuiz(c, ci, qi), more = next !== `#/course/${id}`;   // after the result: passing may open the next step
        form.insertAdjacentHTML("beforeend", `<div class="notice ${score>=0.7?'ok':'bad'}"><b>${Math.round(score*100)}%</b> — ${score>=0.7?'Quiz passed!':'Not quite. Review the lessons and try again.'}</div>
          ${now && !now.left ? lockNotice("quiz", now.until) : ""}
          <div class="row">${score >= 0.7 && more ? `<a class="btn" href="${next}">Continue</a>` : ""}
          <a class="btn ghost" href="#/course/${id}">Back to course</a>
          <button type="button" class="ghost quiz-retry" ${now && !now.left ? "disabled" : ""}>Retry</button>
          <span class="small muted">${!now ? "You start again with 3 attempts." : now.left ? leftText(now.left) : ""}</span></div>`);
        const btn = form.querySelector(".quiz-retry");
        btn.onclick = () => again(!now);   // passed: the retry starts a new round of attempts
        if (now && !now.left) countdown(form.querySelector(".att-cd"), now.until, () => { btn.disabled = false; form.querySelector(".att-lock").remove(); });
      })}</div>`);
  }

  function examPage(id){
    const c = course(id); if (!c || !c.chapters) return otherLanguageCourse(id) || notFound();
    if (c.premium && !Store.isPremium()) return lockedPage(c);
    const p = Store.courseProgress(id);
    const qs = examQuestions(c).sort(() => Math.random() - .5);
    if (!qs.length || !allChaptersDone(c)){ location.hash = "#/course/" + id; return; }
    setTitle("Exam: " + c.title);
    const a = p.certifiedAt ? null : Store.attempts(p, "exam");   // once passed, no limit
    const top = head(`Final exam — ${esc(c.title)}`, `${qs.length} questions. 70% to pass.`, `<a href="#/course/${id}">${esc(c.title)}</a>`);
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
            score = r.score; pass = r.pass; cert = r.certificate; fromServer = true;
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
        if (pass && !p.certifiedAt){ p.certifiedAt = cert ? cert.date : today(); p.exam = score; Store.addPoints(15, "exam passed"); track("exam_pass", { course:id }); }
        else if (pass) p.exam = Math.max(p.exam||0, score);
        if (cert) p.cert = cert.id;
        Store.save();
        const now = pass || !a ? null : Store.attempts(p, "exam");   // a is null when the course was already certified
        form.insertAdjacentHTML("beforeend", `<div class="notice ${pass?'ok':'bad'}"><b>${Math.round(score*100)}%</b> — ${pass ? "Congratulations, you passed!" : "Not passed this time. Review and try again."}</div>
          ${now && !now.left ? lockNotice("exam", now.until) : ""}
          ${pass ? `<a class="btn" href="#/certificate/${id}">View your certificate</a>` : `<div class="row"><a class="btn ghost" href="#/course/${id}">Back to course</a>
            <button type="button" class="ghost exam-retry" ${now && !now.left ? "disabled" : ""}>Retry</button>
            ${now && now.left ? `<span class="small muted">${leftText(now.left)}</span>` : ""}</div>`}`);
        const btn = form.querySelector(".exam-retry");
        if (btn) btn.onclick = again;
        if (btn && now && !now.left) countdown(form.querySelector(".att-cd"), now.until, () => { btn.disabled = false; form.querySelector(".att-lock").remove(); });
      }, "Submit exam")}</div>`);
  }

  function certificatePage(id){
    const c = course(id), p = Store.prog(id);
    if (!c || !p || !p.certifiedAt) return otherLanguageCourse(id) || notFound();
    setTitle("Certificate");
    const name = st().user ? st().user.name : "AUTOLAXY Learner";
    const certId = p.cert || "AX-" + id.toUpperCase().slice(0,4) + "-" + p.certifiedAt.replace(/-/g,"");
    const link = p.cert ? location.origin + "/#/verify/" + p.cert : "";
    const hasExam = examQuestions(c).length > 0;
    // A4 landscape when printed (js/certificate.js); the <style> leaves with the page, so other pages print as usual
    render(`<style>${AXCert.PAGE}</style>` + AXCert.html({ name, title:c.title, level:c.level, score:p.exam != null ? Math.round(p.exam*100) : null,
        date:fmtDate(p.certifiedAt), id:certId, link, lang:c.lang || I18N.lang }) + `
    <div class="row no-print" style="justify-content:center"><button onclick="print()">🖨 Print or save as PDF</button>
      ${link ? `<button type="button" class="ghost" id="copyLink">🔗 Copy the check link</button>` : ""}<a class="btn ghost" href="#/profile">My profile</a></div>
    ${!link && st().user && !serverCfg.offline ? `<div class="notice small no-print" style="max-width:40rem;margin:1rem auto">This certificate has no check link yet.
      ${hasExam ? `<a href="#/exam/${id}">Take the final exam again</a> to get one.` : `<button type="button" class="ghost small" id="getLink">Get a check link</button>`}</div>` : ""}`);
    const cl = document.getElementById("copyLink");
    if (cl) cl.onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch(e){ prompt("Copy this link:", link); } };
    const gl = document.getElementById("getLink");
    if (gl) gl.onclick = async () => {
      try { const r = await api("POST", "/api/certificate", { course:id, lang:c.lang }); p.cert = r.certificate.id; Store.save(); certificatePage(id); }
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
          <p class="small"><span>${c.score != null ? `Final exam: ${Math.round(c.score * 100)}%` : "Completed every lesson"}</span> · <span>Issued ${fmtDate(c.date)}</span></p></div>`;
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
  function newsPager(cat, page, pages){
    if (pages < 2) return "";
    const link = (n, html) => `<a class="pg${n === page ? " on" : ""}" href="${esc(newsHref(cat, n))}"${n === page ? ` aria-current="page"` : ""}>${html}</a>`;
    return `<nav class="pager" aria-label="News pages">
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
    const cards = page === 1 ? `<div class="nw-front${side.length ? "" : " solo"}">${newsCard(shown[0], "lead")}
        ${side.length ? `<div class="nw-side">${side.map(n => newsCard(n, "side")).join("")}</div>` : ""}</div>` + grid(shown.slice(4))
      : grid(shown);
    render(`<div class="nw-list">` + head("Automotive News & Trends", "Electric vehicles, autonomous driving, ADAS, software and regulations.") + `
      ${cats.length > 1 ? `<nav class="nw-tabs" aria-label="Categories">${["", ...cats].map(c =>
        `<a class="${c ? newsCC(c) : "cc-all"}${c === cat ? " on" : ""}" href="${esc(newsHref(c, 1))}"${c === cat ? ` aria-current="page"` : ""}>${c ? esc(c) : "All"}</a>`).join("")}</nav>` : ""}
      <div id="list">${!items.length ? `<p class="nw-empty">No news yet. Come back soon.</p>`
        : cards + newsPager(cat, page, pages)}</div></div>`);
  }

  function aiError(err){
    return `<div class="notice bad">Could not reach the local AI (Ollama). Make sure Ollama is running on this computer and a model is installed, e.g. <span class="mono">ollama pull qwen3.5:0.8b</span>. <span class="small muted">(${esc(err.message)})</span></div>`;
  }

  /* ---------- simulators ---------- */
  /* Edited in the admin site (admin.html#/sims, server/sims.py). The file runs in a sandboxed frame without a box of its
     own: js/sim-frame.js tells its height (unless the admin set one) and the badges it gives (SIM_FLAGS, js/store.js). */
  const SIM_FLAGS = ["canFault", "evRun", "diagClear", "gatewayDone", "archFeature", "fusaAll", "adasRun", "autosarGen"];
  const simTags = s => `<span class="tag ${s.free ? "free" : "premium"}">${s.free ? "Free" : "Premium"}</span>${s.published ? "" : ` <span class="tag">Hidden</span>`}`;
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
    if (!s.free && !Store.isPremium()){
      render(head(title, simText(s, "desc"), crumbs) + `<div class="notice">Advanced simulators are part of Premium. <a href="#/pricing">See plans</a> — in this prototype you can switch plans for free.</div>`);
      return;
    }
    // Premium files are checked by the server too: it needs the account, and the plan chosen in this browser saved
    if (!s.free && !st().user){
      render(head(title, intro, crumbs) + `<div class="notice"><span>The Premium simulators need an account.</span> <a href="#/profile">Log in</a></div>`);
      return;
    }
    if (!(s.langs || []).length){
      render(head(title, intro, crumbs) + `<div class="notice">This simulator has no file yet.</div>`);
      return;
    }
    render(head(title, intro, crumbs) + (s.published ? "" : `<div class="notice small">This simulator is hidden: only admins can open it.</div>`) +
      `<iframe class="sim-embed" id="simFrame" title="${esc(simText(s, "title", false))}" sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock"
        referrerpolicy="same-origin" style="height:${s.height > 0 ? s.height : 600}px"></iframe>`);
    const frame = document.getElementById("simFrame"), my = seq;
    const onMsg = e => {
      const d = e.source === frame.contentWindow && e.data;
      if (!d) return;
      if (d.autolaxy === "height" && !(s.height > 0)){ const h = Math.round(+d.height); if (h > 0) frame.style.height = Math.min(Math.max(h, 150), 6000) + "px"; }
      if (d.autolaxy === "flag" && SIM_FLAGS.includes(d.name) && !st().flags[d.name]){ st().flags[d.name] = true; Store.save(); }
    };
    const onTheme = () => { if (frame.contentWindow) frame.contentWindow.postMessage({ autolaxy:"theme", theme:AXTheme.get() }, "*"); };
    addEventListener("message", onMsg); addEventListener("ax-theme", onTheme);
    cleanup = () => { removeEventListener("message", onMsg); removeEventListener("ax-theme", onTheme); };
    (s.free ? Promise.resolve() : Store.flush().catch(() => {})).then(() => {
      if (!still(my)) return;
      frame.src = `${s.src}&lang=${encodeURIComponent(I18N.lang)}&theme=${AXTheme.get()}`;
      track("sim_open", { sim:id });
    });
  }

  /* ---------- community ---------- */
  /* The forum is shared by every member and kept on the server. */
  const countPost = () => { const f = st().flags; f.posts = (f.posts || 0) + 1; };
  function communityPage(){
    setTitle("Community");
    let cat = "", sort = "top", all = null;
    const my = seq;
    render(head("Automotive Community", "Ask questions, share projects and help others. Earn reputation points for every contribution.") + `
      <div class="split"><div>
        <div class="filters" id="cats"><button class="pill on" data-c="">All</button>${AX.forumCategories.map(c => `<button class="pill" data-c="${esc(c)}">${esc(c)}</button>`).join("")}</div>
        <div class="row" style="margin-bottom:.8rem"><span class="muted small">Sort:</span><button class="pill on" data-s="top">Top</button><button class="pill" data-s="new">Newest</button></div>
        <div id="list"></div>
      </div>
      <aside class="card sidebar">
        <h3>Start a discussion</h3>
        ${st().user ? `<form id="newT">
          <label for="tCat">Category</label><select id="tCat">${AX.forumCategories.map(c => `<option>${esc(c)}</option>`).join("")}</select>
          <label for="tTitle">Title</label><input id="tTitle" required maxlength="140">
          <label for="tBody">Details</label><textarea id="tBody" required maxlength="4000"></textarea>
          <button style="margin-top:.7rem">Post (+5 points)</button></form>` : needUser("post")}
        <h3 style="margin-top:1rem">Reputation</h3>
        <p class="small">Earn points for completing course chapters, answering questions, sharing resources and joining challenges.</p>
      </aside></div>`);
    const listEl = () => document.getElementById("list");
    const draw = () => {
      if (!all) return;
      const list = all.filter(t => !cat || t.cat === cat).sort((a,b) => sort === "top" ? b.votes - a.votes : b.date.localeCompare(a.date));
      listEl().innerHTML = list.map(t => `
        <a class="card" href="#/thread/${esc(t.id)}" style="margin-bottom:.7rem"><div class="thread">
          <div class="votes"><b>${t.votes}</b><span class="small muted">votes</span></div>
          <div><h3 translate="no">${esc(t.title)}</h3><div class="tags"><span class="tag">${esc(t.cat)}</span><span class="tag">${t.replies === 1 ? "1 reply" : t.replies + " replies"}</span>${t.answered?`<span class="tag free">Answered</span>`:""}</div>
          <p class="small">by ${esc(t.author)} · ${fmtDate(t.date)}</p></div></div></a>`).join("") || `<p class="muted">No discussions here yet. Start one!</p>`;
    };
    listEl().innerHTML = `<p class="muted">Loading…</p>`;
    api("GET", "/api/forum").then(r => { if (still(my)){ all = r.threads; draw(); } })
      .catch(() => { if (still(my)) listEl().innerHTML = `<div class="notice bad">Could not load the discussions. Is the AUTOLAXY server running?</div>`; });
    document.querySelectorAll("#cats .pill").forEach(b => b.onclick = () => { cat = b.dataset.c; document.querySelectorAll("#cats .pill").forEach(x => x.classList.toggle("on", x === b)); draw(); });
    document.querySelectorAll("[data-s]").forEach(b => b.onclick = () => { sort = b.dataset.s; document.querySelectorAll("[data-s]").forEach(x => x.classList.toggle("on", x === b)); draw(); });
    const form = document.getElementById("newT");
    if (form) form.onsubmit = async e => {
      e.preventDefault(); const b = form.querySelector("button"); b.disabled = true;
      try {
        const r = await api("POST", "/api/forum", { cat:form.tCat.value, title:form.tTitle.value.trim(), body:form.tBody.value.trim() });
        countPost(); Store.addPoints(5, "discussion started"); track("post", { cat:form.tCat.value }); location.hash = "#/thread/" + r.id;
      } catch(err){ b.disabled = false; toast(err.message); }
    };
  }

  function threadPage(id){
    setTitle("Community");
    render(head("…", "", `<a href="#/community">Community</a>`) + `<p class="muted">Loading…</p>`);
    const my = seq;
    api("GET", "/api/forum/" + encodeURIComponent(id)).then(t => { if (still(my)) drawThread(t); }).catch(() => { if (still(my)) notFound(); });
  }
  function drawThread(t){
    setTitle(t.title);
    const s = st(), admin = Store.isAdmin();
    const voteBtn = (rid, p) => `<div class="votes"><button type="button" class="${p.voted?'on':''}" data-v="${esc(rid)}" aria-label="Upvote" aria-pressed="${p.voted}">▲</button><b>${p.votes}</b></div>`;
    const del = (rid, p) => p.mine || admin ? `<button type="button" class="ghost small" data-del="${esc(rid)}">Delete</button>` : "";
    render(head(`<span translate="no">${esc(t.title)}</span>`, "", `<a href="#/community">Community</a> › ${esc(t.cat)}`) + `
      <div class="card"><div class="thread">${voteBtn("", t)}<div style="flex:1">
        <p class="small muted"><span translate="no">${esc(t.author)}</span> · ${fmtDate(t.date)} ${del("", t)}</p><p style="white-space:pre-wrap" translate="no">${esc(t.body)}</p></div></div></div>
      <h2 style="margin-top:1.5rem">${t.replies.length === 1 ? "1 reply" : t.replies.length + " replies"}</h2>
      ${t.replies.map(r => `<div class="reply ${r.accepted?'accepted':''}"><div class="thread">${voteBtn(r.id, r)}<div style="flex:1">
        <p class="small muted"><span translate="no">${esc(r.author)}</span> · ${fmtDate(r.date)} ${r.accepted ? `· <b style="color:var(--green)">✓ Accepted answer</b>` : ""} ${del(r.id, r)}</p>
        <p style="white-space:pre-wrap" translate="no">${esc(r.body)}</p>
        ${t.mine && !r.accepted && !r.mine ? `<button type="button" class="ghost small" data-acc="${esc(r.id)}">Accept this answer</button>` : ""}</div></div></div>`).join("")}
      <div class="card" style="margin-top:1rem">
        <h3>Your answer</h3>
        ${s.user ? `<form id="rep"><textarea id="rBody" required maxlength="4000" aria-label="Your answer"></textarea><button style="margin-top:.6rem">Post answer (+10 points)</button></form>` : needUser("answer")}
      </div>`);
    const act = async (fn, after) => { try { const r = await fn(); after ? after(r) : drawThread(r); } catch(err){ toast(err.message); } };
    app.querySelectorAll("[data-v]").forEach(b => b.onclick = () => {
      if (!s.user){ toast(I18N.t("Log in to vote")); return; }
      act(() => api("POST", `/api/forum/${t.id}/vote`, { reply:b.dataset.v || null }));
    });
    app.querySelectorAll("[data-acc]").forEach(b => b.onclick = () => act(() => api("POST", `/api/forum/${t.id}/accept`, { reply:b.dataset.acc })));
    app.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
      const rid = b.dataset.del;
      if (!confirm(I18N.t(rid ? "Delete this answer?" : "Delete this discussion and all its answers?"))) return;
      act(() => api("DELETE", `/api/forum/${t.id}` + (rid ? "?reply=" + encodeURIComponent(rid) : "")),
        () => { if (rid) threadPage(t.id); else location.hash = "#/community"; toast(I18N.t("Deleted")); });
    });
    const f = document.getElementById("rep");
    if (f) f.onsubmit = e => {
      e.preventDefault(); const body = f.rBody.value.trim(); if (!body) return;
      act(() => api("POST", `/api/forum/${t.id}/reply`, { body }), r => { countPost(); Store.addPoints(10, "answer posted"); drawThread(r); });
    };
  }

  /* ---------- AI assistant ---------- */
  function aiPage(){
    setTitle("AI Assistant");
    const ask = new URLSearchParams(location.hash.split("?")[1] || "").get("ask");
    render(head("AI Automotive Career Assistant", "Your personal guide: ask technical questions, analyse your CV and plan your path to a target role.") + `
      <div class="row" id="aiBar"><span class="ai-status"><span class="dot" id="aiDot"></span><span id="aiTxt">Checking local AI…</span></span>
        <select id="aiModel" style="width:auto" aria-label="AI model"></select><span class="small muted" id="aiLeft"></span></div>
      <div class="tabs" role="tablist">
        <button class="on" data-tab="chat" role="tab">💬 Learning Assistant</button>
        <button data-tab="cv" role="tab">📄 CV Analyzer</button>
        <button data-tab="road" role="tab">🗺️ Career Roadmap</button>
      </div>
      <div id="tab"></div>`);
    const left = () => { const n = AI.left(); document.getElementById("aiLeft").textContent = n === Infinity ? "Unlimited (Premium)" : `${n} AI requests left today (Free plan)`; };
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
    });
    chatTab(left, ask);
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
      if (!AI.allow()){ chatHistory.push({ role:"user", content:q }, { role:"assistant", content:"You have used today's free AI requests. Upgrade to Premium for unlimited questions." }); paint(); return; }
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

  function cvTab(left){
    document.getElementById("tab").innerHTML = `
      <div class="split"><div>
        <div class="card">
          <h3>Upload or paste your CV</h3>
          <p class="small">Your CV is processed in this browser and by the AI model running on this computer. It is not uploaded to any server.</p>
          <label for="cvFile">CV file (PDF or TXT)</label><input type="file" id="cvFile" accept=".pdf,.txt,.md">
          <label for="cvText">…or paste the text</label><textarea id="cvText" style="min-height:10rem" placeholder="Education, skills, experience…"></textarea>
          <div class="row" style="margin-top:.7rem"><button id="go">Analyse my CV</button><button class="ghost" id="sample">Use a sample CV</button></div>
          <p class="small muted" id="cvMsg"></p>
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
    document.getElementById("go").onclick = () => {
      const text = document.getElementById("cvText").value.trim();
      if (text.length < 40){ msg.textContent = "Add a bit more of your CV so the analysis is meaningful."; return; }
      msg.textContent = "";
      const r = analyseCv(text), u = st().user;
      track("cv_analyse", { top:r.paths[0] ? r.paths[0].role.title : "" });
      if (u){ u.skills = r.skills; Store.save(); }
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
        </div>`;
      document.getElementById("aiCv").onclick = async e => {
        const out = document.getElementById("aiCvOut");
        if (!AI.allow()){ out.innerHTML = `Daily AI limit reached on the Free plan. <a href="#/pricing">Upgrade</a> for the full CV analyser.`; return; }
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
  }

  /* A roadmap step links to the published course whose title matches the step (either contains the other), if any. */
  function stepCourse(step){
    const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const t = norm(step);
    return AX.courses.find(c => { const n = norm(c.title); return c.published !== false && n.length > 2 && (n.includes(t) || t.includes(n)); });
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
      const steps = r.steps.map(([t]) => { const c = stepCourse(t), p = c && Store.prog(c.id); return { t, c, done: !!(p && p.certifiedAt), pct: c ? Store.percent(c) : 0 }; });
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
        <p style="margin-top:1rem"><a href="#/jobs">See ${r.title} jobs →</a></p>`;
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
  function jobsPage(){
    setTitle("Jobs");
    const mine = Store.mySkills();
    const countries = [...new Set(AX.jobs.map(j => j.country))].sort(), specs = [...new Set(AX.jobs.map(j => j.spec))].sort();
    const f = { text:"", country:"", spec:"", type:"", level:"", remote:false, sort:mine.length ? "match" : "new" };
    render(head("Automotive Jobs & Careers", "Engineering roles worldwide, matched to the skills you build on AUTOLAXY.") + `
      <div class="notice small">Sample listings with fictional companies, to show how matching works. The live portal will aggregate jobs from authorised job APIs.</div>
      ${mine.length ? `<div class="card" style="margin-bottom:1rem"><b>Your skills used for matching:</b> ${mine.map(s => `<span class="skill-chip">${esc(s)}</span>`).join("")}</div>`
        : `<div class="notice">Finish courses or run the <a href="#/ai">CV Analyzer</a> to get AI job matching.</div>`}
      <div class="filters">
        <input id="jText" placeholder="Search title or skill" aria-label="Search jobs">
        <select id="jCountry" aria-label="Country"><option value="">All countries</option>${countries.map(c => `<option>${c}</option>`).join("")}</select>
        <select id="jSpec" aria-label="Specialisation"><option value="">All specialisations</option>${specs.map(c => `<option>${c}</option>`).join("")}</select>
        <select id="jType" aria-label="Type"><option value="">All types</option><option>Full-time</option><option>Internship</option><option>Graduate</option></select>
        <select id="jLevel" aria-label="Level"><option value="">All levels</option><option>Entry</option><option>Mid</option><option>Senior</option></select>
        <label class="row" style="margin:0"><input type="checkbox" id="jRemote"> Remote only</label>
        <select id="jSort" aria-label="Sort"><option value="match">Best match</option><option value="new">Default order</option></select>
      </div>
      <div class="grid two" id="list"></div>`);
    const draw = () => {
      const list = AX.jobs.map(j => ({ j, m: j.skills.filter(s => mine.includes(s)).length / j.skills.length }))
        .filter(({j}) => (!f.text || (j.title + j.skills.join(" ") + j.company).toLowerCase().includes(f.text.toLowerCase()))
          && (!f.country || j.country === f.country) && (!f.spec || j.spec === f.spec) && (!f.type || j.type === f.type)
          && (!f.level || j.level === f.level) && (!f.remote || j.remote));
      if (f.sort === "match") list.sort((a,b) => b.m - a.m);
      document.getElementById("list").innerHTML = list.map(({j, m}) => `
        <div class="card">
          ${mine.length ? `<span class="lock mono" style="color:${m>=.5?'var(--green)':m>0?'var(--amber)':'var(--muted)'}">${Math.round(m*100)}% match</span>` : ""}
          <h3 style="padding-right:5.5rem" translate="no">${esc(j.title)}</h3>
          <p class="small" style="margin:0">${esc(j.company)} · ${esc(j.city)}, ${esc(j.country)}</p>
          <div class="tags"><span class="tag">${j.type}</span><span class="tag">${j.level}</span>${j.remote?`<span class="tag free">Remote</span>`:""}<span class="tag">${esc(j.spec)}</span></div>
          <div>${j.skills.map(s => `<span class="skill-chip ${mine.length && !mine.includes(s) ? 'miss' : ''}">${esc(s)}</span>`).join("")}</div>
          <button class="ghost small" style="margin-top:.6rem" data-j="${j.id}">View details</button>
          <div class="small muted" id="d-${j.id}" hidden style="margin-top:.5rem">Sample listing: the live portal links to the employer's application page.
            ${j.skills.filter(s => !mine.includes(s)).length ? `To strengthen your application, study: ${AX.courses.filter(c => c.skills.some(s => j.skills.includes(s) && !mine.includes(s))).map(c => `<a href="#/course/${c.id}">${esc(c.title)}</a>`).join(", ")}.` : "You have every listed skill."}</div>
        </div>`).join("") || `<p class="muted">No jobs match these filters.</p>`;
      document.querySelectorAll("[data-j]").forEach(b => b.onclick = () => { const d = document.getElementById("d-" + b.dataset.j); d.hidden = !d.hidden; });
    };
    let tt;
    const bind = (id, key, prop="value") => { const el = document.getElementById(id); el[prop] = f[key]; el.oninput = () => {
      f[key] = el[prop]; draw();
      if (key === "spec" || key === "country"){ clearTimeout(tt); tt = setTimeout(() => track("job_search", { spec:f.spec, country:f.country }), 800); }
    }; };
    bind("jText","text"); bind("jCountry","country"); bind("jSpec","spec"); bind("jType","type"); bind("jLevel","level"); bind("jRemote","remote","checked"); bind("jSort","sort");
    draw();
  }

  /* ---------- challenges ---------- */
  function myChallengeTotal(){ return Object.values(st().challenges).reduce((a,b) => a + b, 0); }
  function challengesPage(){
    setTitle("Challenges");
    const me = st().user ? st().user.name : "You";
    const board = [...AX.leaders.map(([n,s]) => ({ n, s })), { n:me, s:myChallengeTotal(), me:true }].sort((a,b) => b.s - a.s);
    render(head("Challenges & Certifications", "Monthly competitions. Answer fast and accurately to climb the leaderboard and earn badges.") + `
      <div class="split"><div><div class="grid">${AX.challenges.map(c => {
        const best = st().challenges[c.id];
        return `<a class="card" href="#/challenge/${c.id}"><span class="icon">${c.icon}</span><h3>${c.title}</h3>
          <div class="tags"><span class="tag">${c.month}</span><span class="tag">${c.questions.length} questions</span><span class="tag">${c.minutes} min</span></div>
          <p>${best !== undefined ? `Your best: <b>${best} pts</b>` : "Not attempted yet"}</p></a>`; }).join("")}</div></div>
      <aside class="card sidebar"><h3>🏆 Leaderboard — December 2026</h3>
        <table class="lb small"><tr><th>#</th><th>Player</th><th>Points</th></tr>
        ${board.map((r, i) => `<tr class="${r.me?'me':''}"><td>${i+1}</td><td>${esc(r.n)}${r.me?" (you)":""}</td><td>${r.s}</td></tr>`).join("")}</table>
        <p class="small muted">Other players are sample entries in this prototype.</p></aside></div>`);
  }

  function challengePage(id){
    const c = AX.challenges.find(x => x.id === id); if (!c) return notFound();
    setTitle(c.title);
    render(head(`${c.icon} ${c.title}`, `${c.questions.length} questions · ${c.minutes} minutes. 20 points per correct answer plus a time bonus.`, `<a href="#/challenges">Challenges</a>`) + `
      <div id="cz"><button id="start">Start challenge</button></div>`);
    document.getElementById("start").onclick = () => {
      let left = c.minutes * 60, finished = false;
      const box = document.getElementById("cz");
      box.innerHTML = `<p class="mono" id="timer" style="font-size:1.4rem;color:var(--amber)"></p><div style="max-width:48rem">${quizForm(c.questions, (score, form) => {
        finished = true; clearInterval(iv);
        const correct = Math.round(score * c.questions.length), pts = correct*20 + (correct ? Math.round(left/4) : 0);
        const best = st().challenges[id];
        if (best === undefined || pts > best){ st().challenges[id] = pts; Store.save(); if (best === undefined) Store.addPoints(15, "challenge completed"); }
        track("challenge", { id, score:pts });
        form.insertAdjacentHTML("beforeend", `<div class="notice ok"><b>${correct}/${c.questions.length} correct · ${pts} points</b>${best !== undefined && pts <= best ? ` (your best is ${best})` : " — new personal best!"}</div><a class="btn" href="#/challenges">See the leaderboard</a>`);
      }, "Finish")}</div>`;
      const tick = () => {
        const el = document.getElementById("timer"); if (!el){ clearInterval(iv); return; }
        el.textContent = `⏱ ${Math.floor(left/60)}:${String(left%60).padStart(2,"0")}`;
        if (left-- <= 0 && !finished){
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

  /* ---------- pricing ---------- */
  function pricingPage(){
    setTitle("Pricing");
    const plan = st().plan;
    render(head("Plans & Pricing", "Start free. Upgrade when you want advanced courses, simulators and unlimited AI.") + `
      ${Store.hasFullAccess() ? `<div class="notice ok"><b>⭐ You have full access.</b> ${accessText()}</div>`
        : `<div class="notice small">Prototype: payments are not connected yet. Switching plans here is free and only unlocks features in this browser.</div>${couponBox()}`}
      <div class="grid">${AX.pricing.map(p => `<div class="card plan ${p.id===plan?'current':''}">
        <h3>${p.name}</h3><div class="price">$${p.price.toFixed(2)}<small> / month</small></div>
        <p>${p.blurb}</p><ul class="small" style="padding-left:1.1rem">${p.features.map(f => `<li>${f}</li>`).join("")}</ul>
        ${Store.hasFullAccess() ? "" : p.id === plan ? `<button disabled>Current plan</button>` : `<button data-plan="${p.id}">${p.price ? "Switch (demo)" : "Switch to Free"}</button>`}
      </div>`).join("")}</div>
      <p class="small muted">Annual subscriptions will get a discount. Prices are initial hypotheses, not yet market-validated.</p>
      <h2 style="margin-top:2rem">Free vs Premium</h2>
      <div class="card"><table class="compare"><tr><th>Feature</th><th>Free</th><th>Premium</th></tr>
        ${AX.comparison.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join("")}</table></div>
      <h2 style="margin-top:2rem">For companies</h2>
      <div class="grid"><div class="card"><h3>Corporate training</h3><p>Training packages for engineering teams.</p></div>
        <div class="card"><h3>Featured job ads</h3><p>Reach automotive talent worldwide.</p></div>
        <div class="card"><h3>Sponsored content</h3><p>Educational content for automotive technology companies.</p></div></div>`);
    document.querySelectorAll("[data-plan]").forEach(b => b.onclick = () => { st().plan = b.dataset.plan; Store.save(); toast(`You are now on the ${AX.pricing.find(p => p.id === b.dataset.plan).name} plan`); pricingPage(); updateChip(); });
    bindCoupon(pricingPage);
  }

  /* ---------- coupon codes ---------- */
  function accessText(){
    const a = Store.account() || {};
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
    if (!serverCfg.offline) api("GET", "/api/forum").then(r => { if (still(my)){ forum = r.threads; run(); } }).catch(() => {});
    const both = (...xs) => xs.map(x => x + " " + I18N.t(x)).join(" ");   // the English text and its translation both match
    const pages = [["Academy","#/academy"],["Simulators","#/simulators"],["News","#/news"],["Community","#/community"],["AI Assistant","#/ai"],
      ["Jobs","#/jobs"],["Challenges","#/challenges"],["Pricing","#/pricing"],["My profile","#/profile"],["Dashboard","#/dashboard"],["Settings","#/settings"],["Help center","#/help"],["Check a certificate","#/verify"]];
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
      add("Discussions", forum.filter(t => has(t.title + " " + both(t.cat))).map(t =>
        `<a class="search-hit" href="#/thread/${esc(t.id)}"><b translate="no">${marked(t.title, words)}</b><span class="small muted"><span>${esc(t.cat)}</span> · <span>${t.replies === 1 ? "1 reply" : t.replies + " replies"}</span></span></a>`));
      add("Jobs", AX.jobs.filter(j => has(both(j.title, j.spec, j.type) + " " + [j.company, j.city, j.country, I18N.t(j.country), ...j.skills].join(" "))).map(j =>
        `<a class="search-hit" href="#/jobs"><b translate="no">${marked(j.title, words)}</b><span class="small muted" translate="no">${esc(j.company)} · ${esc(j.city)}, ${esc(j.country)}</span></a>`));
      add("Challenges", AX.challenges.filter(c => has(both(c.title))).map(c =>
        `<a class="search-hit" href="#/challenge/${c.id}"><b><span aria-hidden="true">${c.icon}</span> ${c.title}</b></a>`));
      const total = groups.reduce((n, g) => n + g[1].length, 0);
      out.innerHTML = !total ? `<p class="muted">No results. Try another word.</p>`
        : `<p class="small muted">${total === 1 ? "1 result" : total + " results"}</p>` + groups.map(([title, items]) => `<section class="search-group">
            <h2>${title} <span class="count">${items.length}</span></h2><div class="search-list">${items.slice(0, 12).join("")}</div>
            ${items.length > 12 ? `<p class="small muted">${items.length - 12} more. Add a word to narrow the search.</p>` : ""}</section>`).join("");
    }
    let t; inp.oninput = () => { clearTimeout(t); t = setTimeout(run, 150); };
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
      <ul class="saved-list">${f.rows.map(r => `<li>
        <span class="small muted">Chapter ${r.ci + 1}</span> <span class="small muted" aria-hidden="true">›</span>
        <a href="#/lesson/${f.c.id}/${r.ci}/${r.li}">${r.on ? "★ " : ""}<span translate="no">${esc(r.l.title)}</span></a>
        ${r.note ? `<p translate="no">${esc(r.note)}</p>
          <button type="button" class="ghost small note-del" data-ndel="${esc(r.k)}"><span aria-hidden="true">🗑</span> <span>Delete this note</span></button>` : ""}</li>`).join("")}</ul></details>`;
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
      const roles = ["Student", "Graduate", "Professional", "Automotive enthusiast"];
      render(head("Create your account", "One last step. You only do this once: next time, just log in.") + `
        <form class="card" id="su" style="max-width:34rem">
          ${mode === "login" ? `<div class="notice small" style="margin-top:0">No AUTOLAXY account was found for this e-mail yet, so let's create one.</div>` : ""}
          <p class="small muted">${u.provider === "linkedin" ? "LinkedIn account" : u.provider === "google" ? "Google account" : "Test account"}: <b>${esc(u.email)}</b></p>
          <label for="sName">Name (shown on certificates and posts)</label><input id="sName" required maxlength="60" autocomplete="name" value="${esc(u.name)}">
          <label for="sRole">I am a…</label><select id="sRole">${roles.map(r => `<option value="${r}">${r}</option>`).join("")}</select>
          <label for="sLevel">My level</label><select id="sLevel">${Object.entries(AX.levels).map(([k,v]) => `<option value="${k}">${k} — ${v}</option>`).join("")}</select>
          <label for="sCountry">Country</label><input id="sCountry" maxlength="60" autocomplete="country-name">
          <button style="margin-top:.8rem">Create my account</button>
          <button type="button" class="ghost" id="suCancel" style="margin-top:.8rem">Cancel</button>
        </form>`);
      document.getElementById("su").onsubmit = async e => {
        e.preventDefault(); const f = e.target, b = f.querySelector("button");
        const prof = { name:f.sName.value.trim() || u.name, role:f.sRole.value, level:f.sLevel.value, country:f.sCountry.value.trim(), lang:I18N.lang };
        b.disabled = true;
        try { await api("POST", "/api/profile", prof); }
        catch(err){ b.disabled = false; toast(err.message); return; }
        Object.assign(u, prof);
        track("signup", { role:u.role, level:u.level });
        Store.save(); Store.addPoints(10, "welcome to AUTOLAXY"); profilePage(); updateChip();
      };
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
    const got = badges.filter(b => b.got).length;
    render(`
      <section class="pf-hero card">
        ${bigAvatar(u)}
        <div class="pf-id">
          <h1 translate="no">${esc(u.name)}</h1>
          <p class="pf-line"><span>${esc(u.role)}</span>${u.level ? ` <span aria-hidden="true">·</span> <span>${esc(u.level)}</span>` : ""}${u.country ? ` <span aria-hidden="true">·</span> <span translate="no">${esc(u.country)}</span>` : ""}</p>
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
        <div class="field-grid">
          <div><label for="pName">Name</label><input id="pName" required maxlength="60" autocomplete="name" value="${esc(u.name)}"></div>
          <div><label for="pRole">I am a…</label><select id="pRole">${roles.map(r => `<option value="${esc(r)}" ${r === u.role ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div>
          <div><label for="pLevel">My level</label><select id="pLevel">${Object.keys(AX.levels).map(l => `<option value="${l}" ${l === u.level ? "selected" : ""}>${l}</option>`).join("")}</select></div>
          <div><label for="pCountry">Country</label><input id="pCountry" maxlength="60" autocomplete="country-name" value="${esc(u.country || "")}"></div>
        </div>
        <p class="small muted">Your name is shown on your certificates and posts. Certificates you already received keep the name they were issued with.</p>
        <div class="row"><button>Save changes</button><button type="button" class="ghost" id="pfCancel">Cancel</button></div>
      </form>
      <div class="stats pf-stats">
        <div class="card"><div class="stat">${s.points}</div><div class="muted small">Reputation points</div></div>
        <div class="card"><div class="stat">${certs.length}</div><div class="muted small">Certificates</div></div>
        <div class="card"><div class="stat">${got}<small>/${badges.length}</small></div><div class="muted small">Badges</div></div>
        <div class="card"><div class="stat">${skills.length}</div><div class="muted small">Skills</div></div>
      </div>
      <div class="grid pf-grid">
        <div class="card"><h3>Certificates</h3>${certList(certs)}</div>
        <div class="card"><h3>My skills</h3>${skills.map(x => `<span class="skill-chip" translate="no">${esc(x)}</span>`).join("") || `<p class="small">Complete courses or run the <a href="#/ai">CV Analyzer</a>.</p>`}</div>
        <div class="card" style="grid-column:1/-1"><h3>Badges</h3><div class="pf-badges">${badges.map(b => `<span class="badge ${b.got ? "" : "locked"}" title="${b.got ? "Earned" : "Not earned yet"}">${b.icon} ${b.name}</span>`).join("")}</div></div>
      </div>`);
    const form = document.getElementById("pfForm"), edit = document.getElementById("pfEdit");
    const showForm = on => { form.hidden = !on; edit.setAttribute("aria-expanded", String(on)); if (on){ form.scrollIntoView({ block:"nearest" }); form.pName.focus(); } };
    edit.onclick = () => showForm(form.hidden);
    document.getElementById("pfCancel").onclick = () => { form.reset(); showForm(false); edit.focus(); };
    form.onsubmit = async e => {
      e.preventDefault(); const b = form.querySelector("button");
      const prof = { name:form.pName.value.trim() || u.name, role:form.pRole.value, level:form.pLevel.value, country:form.pCountry.value.trim() };
      b.disabled = true;
      try { await api("POST", "/api/profile", prof); }
      catch(err){ b.disabled = false; toast(err.message); return; }
      Object.assign(u, prof); Store.save(); updateChip(); toast("Your profile is saved."); profilePage();
    };
    if (new URLSearchParams(location.hash.split("?")[1] || "").get("edit")) showForm(true);   // "Edit profile" in the settings
  }

  /* The member's picture, or the first letter of their name on a coloured disc. */
  const bigAvatar = u => u.picture ? `<img class="pf-av" src="${esc(u.picture)}" alt="" width="96" height="96" referrerpolicy="no-referrer">`
    : `<span class="pf-av" aria-hidden="true" translate="no">${esc(String(u.name || u.email || "?").trim().charAt(0).toUpperCase())}</span>`;
  function planTag(){
    if (Store.hasFullAccess()) return `<span class="tag premium">⭐ Full access</span>`;
    const p = AX.pricing.find(x => x.id === st().plan) || AX.pricing[0];
    return `<span class="tag ${p.id === "free" ? "free" : "premium"}">${p.name}</span>`;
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
    const rec = Store.recommend(Store.interests(), { level:u.level, max:4 });
    const done = AX.challenges.filter(c => s.challenges[c.id] !== undefined);
    const stat = (n, label) => `<div class="card"><div class="stat">${n}</div><div class="muted small">${label}</div></div>`;
    const tiles = [["🖥️", "Simulators", "#/simulators", "Practise in your browser"], ["🏆", "Challenges", "#/challenges", "Test yourself and earn points"],
      ["🤖", "AI Assistant", "#/ai", "Ask a question or check your CV"], ["🌍", "Community", "#/community", "Ask and help other members"]];
    render(head(`Hi, ${esc(u.name.split(" ")[0])}`, "Your learning at a glance: pick up where you left off.") + `
      <div class="stats">${stat(s.points, "Reputation points")}${stat(going.length, "Courses in progress")}${stat(lessons, "Lessons done")}${stat(quizzes, "Quizzes passed")}${stat(certs.length, "Certificates")}</div>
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
        <div class="card"><h3>Challenges</h3>${done.length ? `<ul class="db-ch">${done.map(c => `<li><a href="#/challenge/${c.id}"><span aria-hidden="true">${c.icon}</span> ${c.title}</a>
            <span class="small muted">Your best: <b>${s.challenges[c.id]} pts</b></span></li>`).join("")}</ul>` : `<p class="small">No challenge taken yet. <a href="#/challenges">See the challenges</a>.</p>`}</div>
        <div class="card"><h3>Badges</h3>${(b => `<p class="db-badges">${b.filter(x => x.got).map(x => `<span class="badge" title="${x.name}">${x.icon}</span>`).join("") || `<span class="small">None yet.</span>`}</p>
          <p class="small muted"><span>${b.filter(x => x.got).length}/${b.length}</span> · <a href="#/profile">See all on your profile</a></p>`)(Store.badges())}</div>
        <div class="card" style="grid-column:1/-1"><h3>Bookmarks & notes</h3><div id="savedBox">${savedLessons()}</div></div>
      </div>
      <section class="section"><h2>Keep practising</h2>
        <div class="db-quick">${tiles.map(([i, t, h, d]) => `<a class="card db-tile" href="${h}"><span class="h-si" aria-hidden="true">${i}</span><b>${t}</b><span class="small muted">${d}</span></a>`).join("")}</div>
      </section>`);
  }

  /* ---------- settings: account, plan, preferences and data ---------- */
  function settingsPage(){
    setTitle("Settings");
    if (needMember()) return;
    const s = st(), u = s.user, plan = AX.pricing.find(p => p.id === s.plan) || AX.pricing[0];
    const via = u.provider === "linkedin" ? "LinkedIn" : u.provider === "google" ? "Google" : "test login";
    const secs = [["setAccount", "Account"], ["setPlan", "Plan & access"], ["setPrefs", "Preferences"], ["setData", "Your data"], ["setDelete", "Delete my account"]];
    const theme = AXTheme.choice();
    render(head("Settings", "Your account, preferences and data.") + `
      <div class="set-layout">
        <nav class="set-nav" aria-label="Settings sections">${secs.map(([id, t]) => `<button type="button" class="ghost" data-go="${id}">${t}</button>`).join("")}</nav>
        <div class="set-main">
          <section class="card set-sec" id="setAccount"><h2>Account</h2>
            <div class="set-who">${bigAvatar(u)}<div><b translate="no">${esc(u.name)}</b><br><span class="small muted" translate="no">${esc(u.email)}</span>
              <br><span class="small muted"><span>Signed in with</span> <b>${via}</b></span></div></div>
            <p class="small muted">Your name, role, level and country are shown on your profile.</p>
            <div class="row"><a class="btn ghost" href="#/profile?edit=1"><span aria-hidden="true">✎</span> <span>Edit profile</span></a><button type="button" class="ghost" id="out">Sign out</button></div>
          </section>
          <section class="card set-sec" id="setPlan"><h2>Plan & access</h2>
            ${Store.hasFullAccess() ? `<p>${planTag()}</p><p class="small muted">${accessText()}</p>`
              : `<p><span>Your plan:</span> ${planTag()}</p><a class="btn ghost small" href="#/pricing">See the plans</a>${couponBox()}`}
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
            <select id="eLevel">${Object.keys(AX.levels).map(l => `<option value="${l}" ${l === u.level ? "selected" : ""}>${l}</option>`).join("")}</select>
          </section>
          <section class="card set-sec" id="setData"><h2>Your data</h2>
            <p class="small">Download everything AUTOLAXY keeps about you: your profile, progress, certificates, posts and reviews.</p>
            <button type="button" class="ghost" id="exp">⬇ Download my data</button>
            <hr>
            <p class="small muted">Starts your learning again from zero: course progress, points, badges and notes. Certificates you already received stay valid.</p>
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
      try { await api("POST", "/api/account/delete", { confirm:email }); }
      catch(err){ toast(err.message); return; }
      Store.forget(email); chatHistory = []; await Store.useAccount(null); await loadCourses(); updateChip();
      location.hash = "#/"; toast(I18N.t("Your account has been deleted."));
    };
    document.getElementById("out").onclick = signOut;
    bindCoupon(settingsPage);
  }

  /* ---------- help center: short answers about how the platform works (keep them true when the rules change) ---------- */
  const HELP = [
    ["Getting started", [
      ["How do I create an account?", "Choose Log in at the top right, then Create account, and sign up with Google or LinkedIn. After that, you just log in with the same account.", ["Log in or sign up", "#/profile?mode=signup"]],
      ["Is AUTOLAXY free?", "Yes, you can start for free: the free courses, quizzes, the basic simulators, the community and the news. Premium courses, the advanced simulators and unlimited AI help come with a paid plan or a coupon code.", ["See the plans", "#/pricing"]]]],
    ["Courses", [
      ["How do courses work?", "A course is made of chapters. In each chapter you read the lessons one after the other, then take its quizzes. The next chapter opens when the one before is finished. A quiz is passed with 70% or more.", ["Go to the Academy", "#/academy"]],
      ["What happens if I fail a quiz or the exam?", "You have 3 attempts. After 3 failed attempts, you wait a moment (2 minutes for a quiz, 5 minutes for the final exam) and get 3 new ones. Leaving before you submit uses no attempt."],
      ["Where do I find my notes and bookmarks?", "On your dashboard, in one folder per course. You can also download the notes of a course as a PDF.", ["Open my dashboard", "#/dashboard"]]]],
    ["Points and certificates", [
      ["How do I earn points?", "You get 10 points for creating your account, 5 for each chapter you finish, 15 for passing a final exam and 15 for each challenge you complete."],
      ["How do I get a certificate?", "Finish the lessons and quizzes of a course, then pass its final exam with 70% or more. Your certificate shows your name and its own ID."],
      ["How can someone check my certificate?", "Every certificate has an ID. Anyone can enter it on the Check a certificate page to see that it is real.", ["Check a certificate", "#/verify"]]]],
    ["Account and data", [
      ["How do I change my name, role or level?", "Open Profile in the account menu at the top right and choose Edit profile.", ["Edit my profile", "#/profile?edit=1"]],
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
      <div id="hList">${HELP.map(([group, qs]) => `<section class="section help-group"><h2>${group}</h2><div class="faq-list">${qs.map(([q, a, link]) => `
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

  function signInPage(){
    const qp = new URLSearchParams(location.hash.split("?")[1] || "");
    const err = qp.get("error"), signup = qp.get("mode") === "signup";
    const msg = { cancelled:"Sign-in was cancelled.", state:"The sign-in link expired. Please try again.", provider:"Google or LinkedIn did not confirm the sign-in. Please try again.",
      email:"Your account has no verified e-mail address.", "google-not-configured":"Google sign-in is not set up yet.", "linkedin-not-configured":"LinkedIn sign-in is not set up yet." }[err];
    const verb = signup ? "Sign up with" : "Log in with";
    const btn = (id, label, logo) => serverCfg[id]
      ? `<a class="btn ghost" href="/auth/${id}" data-auth style="justify-content:center;width:100%;padding:.75rem;font-size:1rem">${logo} <span>${verb}</span> ${label}</a>`
      : `<button class="ghost" disabled style="justify-content:center;width:100%;padding:.75rem;font-size:1rem">${logo} <span>${verb}</span> ${label}</button>`;
    const gLogo = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
    const inLogo = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="4" fill="#0A66C2"/><path fill="#fff" d="M7.1 9.5H4.6V19h2.5V9.5zM5.9 5.2a1.4 1.4 0 1 0 0 2.9 1.4 1.4 0 0 0 0-2.9zM19.4 13.6c0-2.5-1.3-4.3-3.8-4.3-1.3 0-2.1.7-2.5 1.3V9.5h-2.4V19h2.5v-4.7c0-1.2.3-2.4 1.8-2.4s1.5 1.4 1.5 2.5V19h2.5v-5.4z"/></svg>`;
    render(head(signup ? "Create your AUTOLAXY account" : "Log in to AUTOLAXY",
        signup ? "Sign up once with Google or LinkedIn. After that, you just log in." : "Welcome back. Log in with the Google or LinkedIn account you signed up with.") + `
      <div class="card" style="max-width:26rem">
        <div class="seg" role="tablist" style="width:100%;margin-bottom:1rem">
          <button type="button" role="tab" aria-selected="${!signup}" class="${signup ? "" : "on"}" data-mode="login" style="flex:1">Log in</button>
          <button type="button" role="tab" aria-selected="${signup}" class="${signup ? "on" : ""}" data-mode="signup" style="flex:1">Create account</button>
        </div>
        ${msg ? `<div class="notice bad small" style="margin-top:0">${msg}</div>` : ""}
        <div style="display:grid;gap:.7rem">${btn("google", "Google", gLogo)}${btn("linkedin", "LinkedIn", inLogo)}</div>
        ${serverCfg.offline ? `<div class="notice small">Sign-in needs the AUTOLAXY server. Start it with <span class="mono">python server/server.py</span>.</div>`
          : !serverCfg.google && !serverCfg.linkedin ? `<div class="notice small">Sign-in is not set up yet. The site owner needs to add Google and LinkedIn keys to <span class="mono">server/config.json</span> (see <span class="mono">server/README.md</span>).</div>` : ""}
        ${serverCfg.devLogin ? `<hr style="border-color:var(--line);margin:1rem 0">
          <form id="dev"><p class="small" style="color:var(--amber)"><b>Test sign-in</b> (dev_login is on — turn it off for real use)</p>
          <label for="dEmail">E-mail</label><input id="dEmail" type="email" required>
          <button class="ghost small" style="margin-top:.6rem">${signup ? "Sign up" : "Log in"} for testing</button></form>` : ""}
        <p class="small muted" style="margin-top:1rem">${signup ? "Already have an account?" : "New to AUTOLAXY?"} <a href="#/profile${signup ? "" : "?mode=signup"}">${signup ? "Log in" : "Create a free account"}</a></p>
        <p class="small muted">We only receive your name, e-mail and profile picture. You stay logged in on this browser for 30 days.</p>
      </div>`);
    app.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { location.hash = b.dataset.mode === "signup" ? "#/profile?mode=signup" : "#/profile"; });
    app.querySelectorAll("[data-auth]").forEach(a => a.addEventListener("click", () => sessionStorage.setItem("ax_auth", signup ? "signup" : "login")));
    const dev = document.getElementById("dev");
    if (dev) dev.onsubmit = async e => {
      e.preventDefault(); sessionStorage.setItem("ax_auth", signup ? "signup" : "login");
      try { await useMe(await api("POST", "/auth/dev", { email:dev.dEmail.value })); await loadCourses(); updateChip(); profilePage(); }
      catch(err){ toast(err.message); }
    };
  }


  refreshAccount().then(route);
})();
