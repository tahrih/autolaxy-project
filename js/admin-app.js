/* AUTOLAXY admin site (admin.html): sign-in check, router and the helpers js/admin.js uses (window.AXapp). */
(function(){
  const app = document.getElementById("app");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let cleanup = null, me = null, title = "";
  // the first page: the dashboard for admins, an editor's first part
  const home = () => me && !me.admin && me.editor && me.editor.length ? me.editor[0] : "dashboard";
  // the admin site's language (js/i18n.js, texts in js/i18n-admin.js); the page itself is translated as it is drawn
  const T = (s, ...a) => window.I18N ? I18N.t(s, ...a) : a.reduce((o, v, i) => o.split("{" + i + "}").join(v), s);
  // another language: the texts change at once (js/i18n.js); a page without an open editor is drawn again, so that its
  // dates and numbers follow too (an editor keeps its unsaved work: its dates follow on the next page)
  addEventListener("ax-lang", () => { if (title) document.title = T(title) + " — AUTOLAXY Admin"; if (me && me.admin && !guard) route(); });

  window.toast = msg => {
    const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600);
  };
  const MAX_BODY = 4 * 1024 * 1024;   // online, the server takes 4.5 MB at most in one go; also in server/cloud.py
  async function api(method, url, body, raw){
    let data = raw || (body ? JSON.stringify(body) : undefined), zip = {};
    if (data && (data.size || data.length) > 1e6 && (!raw || raw.type === "text/html") && window.CompressionStream){   // large texts travel compressed
      data = await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"))).blob(); zip = { "Content-Encoding":"gzip" };
    }
    const r = await fetch(url, { method, credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", ...(raw ? { "Content-Type":raw.type || "application/octet-stream" } : body ? { "Content-Type":"application/json" } : {}), ...zip },
      body: data });
    const j = await r.json().catch(() => ({}));
    if (r.status === 413) throw new Error(T("This is too large to send. Make it smaller, or split it."));
    if (!r.ok) throw new Error(j.error || ("Server error " + r.status));
    return j;
  }
  async function loadCourses(){
    let list = [];
    if (!can("courses") && !isAdmin()) return;
    try { list = (await api("GET", "/api/admin/courses")).courses; } catch(e){}
    // display title: the course's first language version
    AX.courses = list.map(c => { const vs = c.versions || { en:c }, v = vs.en || vs[Object.keys(vs)[0]] || {};
      return { ...c, title:v.title || c.id, chapters:v.chapters || [] }; });
    list.forEach(c => { if (!AX.categories.includes(c.category)) AX.categories.push(c.category); });
  }
  /* Admins have every part of this site; an editor (server/roles.py, given in Users & access) only the parts of their rights,
     and never publishes: they ask, and an admin approves (the Approvals page). nav -> the right it needs. */
  const NAV_RIGHT = { courses:"courses", course:"courses", sims:"sims", sim:"sims", challenges:"challenges", challenge:"challenges", news:"news", article:"news" };
  const isAdmin = () => !!(me && me.admin);
  const can = right => isAdmin() || !!(me && me.editor && me.editor.includes(right));
  const isEditor = () => !isAdmin() && !!(me && me.editor && me.editor.length);
  // "requests": an editor's own requests and the admins' answers (admins answer them in Approvals)
  const allowed = nav => nav === "requests" ? isEditor() : nav === "reviews" ? isAdmin() || isEditor() : isAdmin() || (NAV_RIGHT[nav] && can(NAV_RIGHT[nav]));
  // the editors' requests to publish (courses, simulators, challenges, news): waiting, sent back, and answered (history)
  let approvals = [];
  async function loadApprovals(){
    try { const r = await api("GET", "/api/admin/approvals"); approvals = r.approvals;
      const b = document.getElementById("apNew"); if (b){ b.hidden = !r.pending || !isAdmin(); b.textContent = r.pending; b.title = T("{0} waiting", r.pending); }
      const q = document.getElementById("rqNew"); if (q){ q.hidden = !r.back || isAdmin(); q.textContent = r.back; q.title = T("{0} sent back", r.back); }
    } catch(e){ approvals = []; }
    return approvals;
  }
  // every simulator, hidden ones too (names for the dashboard; edited in js/admin-sims.js)
  async function loadSims(){
    if (!can("sims")) { AX.sims = []; return; }
    try { AX.sims = (await api("GET", "/api/admin/sims")).sims; } catch(e){ AX.sims = []; }
  }
  const head = (title, sub, crumbs) => `<div class="page-head">${crumbs ? `<div class="crumbs">${crumbs}</div>` : ""}<h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>`;

  window.AXapp = {
    esc, api, head, loadCourses, loadSims,
    get SIMS(){ return AX.sims; },
    render: html => { app.innerHTML = html; },
    setTitle: t => { title = t; document.title = (t ? T(t) + " — " : "") + "AUTOLAXY Admin"; },
    t: T,   // a text that is not on the page (alerts, confirmations, the tab title) in the admin's language
    setCleanup: f => { cleanup = f; },
    setGuard: f => { guard = f; lastHash = location.hash; },
    // an HTML file (lesson editor, js/richtext.js) is marked twice, by its type and by ?kind=html (server.py admin_post)
    upload: async file => {
      const html = file.type === "text/html";
      if (!html && file.size > MAX_BODY){   // online: straight to the storage, then checked by the server (server/datastore.py sign_upload)
        const s = await api("POST", "/api/admin/upload?sign=1", { size:file.size, type:file.type });
        if (s.put){
          const r = await fetch(s.put, { method:"PUT", headers:{ "Content-Type":file.type, "x-upsert":"false" }, body:file }).catch(() => ({}));
          if (!r.ok) throw new Error(T("The file did not arrive. Please try again."));
          return (await api("POST", "/api/admin/upload?done=" + s.name)).url;
        }
      }
      return (await api("POST", "/api/admin/upload" + (html ? "?kind=html" : ""), null, file)).url;
    },
    me: () => me,
    isAdmin, can, loadApprovals,
    // the request to publish this item ({state pending|changes, note, name…}) or null; kind: course | sim | challenge | news
    approval: (kind, id) => approvals.find(a => a.kind === kind && a.id === id && (a.state === "pending" || a.state === "changes")) || null,
    approvals: () => approvals
  };

  const routes = [
    [/^\/?$/, () => location.replace("#/" + home())],
    [/^\/dashboard$/, () => AdminDashboard.page()],
    [/^\/plans$/, () => AdminPlans.page()],
    [/^\/diamonds$/, () => AdminDiamonds.page()],
    [/^\/(users|courses|learning|coupons|messages|pages|approvals|requests)$/, tab => Admin.page(tab)],
    [/^\/course\/([\w-]+)$/, id => Admin.editor(id)],
    [/^\/page\/([\w-]+)$/, id => Admin.pageEditor(id)],
    [/^\/news$/, () => AdminNews.list()],
    [/^\/sims$/, () => AdminSims.list()],
    [/^\/community$/, () => AdminCommunity.page()],
    [/^\/social$/, () => AdminSocial.page()],
    [/^\/jobs$/, () => AdminJobs.page()],
    [/^\/reviews$/, () => AdminReviews.page()],
    [/^\/sim\/([\w-]+)$/, id => AdminSims.editor(id)],
    [/^\/challenges$/, () => AdminChallenges.list()],
    [/^\/challenge\/([\w-]+)$/, id => AdminChallenges.editor(id)],
    [/^\/article\/([\w-]+)$/, id => AdminNews.editor(id)]
  ];
  let guard = null, lastHash = location.hash;
  function route(){
    // An open editor can refuse to be left while it has unsaved changes.
    if (guard && location.hash !== lastHash && !guard()){ history.replaceState(null, "", lastHash); return; }
    guard = null; lastHash = location.hash;
    if (cleanup){ try { cleanup(); } catch(e){} cleanup = null; }
    const path = (location.hash.replace(/^#/, "") || "/").split("?")[0];
    // an editor only opens the parts of their rights (the server refuses the rest anyway)
    const part = path.split("/")[1] || "";
    // a notification's link (js/notify.js) for the other side: an admin answers in Approvals, an editor reads in My requests
    const swap = part === "requests" && isAdmin() ? "approvals" : part === "approvals" && isEditor() ? "requests" : "";
    if (swap){ location.replace("#/" + swap + location.hash.slice(location.hash.indexOf(part) + part.length)); return; }
    if (part && !allowed(part)){ location.replace("#/" + home()); return; }
    const hit = routes.find(([re]) => re.test(path));
    document.querySelectorAll("[data-nav]").forEach(a => {
      const on = path.startsWith("/" + a.dataset.nav) || (a.dataset.nav === "courses" && path.startsWith("/course/")) || (a.dataset.nav === "pages" && path.startsWith("/page/")) || (a.dataset.nav === "news" && path.startsWith("/article/")) || (a.dataset.nav === "sims" && path.startsWith("/sim/")) || (a.dataset.nav === "challenges" && path.startsWith("/challenge/"));
      a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
      if (on){   // coming to a page opens its group; after a reload, a group that was closed on purpose stays closed
        const g = a.closest(".adm-group"), b = g && g.querySelector(".adm-gt");
        if (b && g !== navGroup && (navGroup || groups()[b.id] !== false)) openGroup(b, true);
        navGroup = g;
      }
      const nav = a.closest(".adm-nav");   // on a low screen the menu scrolls: the open page's link stays in sight
      if (on && nav && nav.scrollHeight > nav.clientHeight){ const r = a.getBoundingClientRect(), n = nav.getBoundingClientRect(); if (r.top < n.top) nav.scrollTop -= n.top - r.top + 8; else if (r.bottom > n.bottom) nav.scrollTop += r.bottom - n.bottom + 8; }
    });
    if (!hit){ app.innerHTML = head("Page not found", `<a href="#/dashboard">Back to the dashboard</a>`); return; }
    hit[1](...path.match(hit[0]).slice(1));
    window.scrollTo(0, 0);
  }

  /* small screens: the menu opens with the Menu button and closes when a page is chosen */
  const side = document.querySelector(".adm-side"), menuBtn = document.getElementById("admMenu");
  const showMenu = on => { side.classList.toggle("open", on); menuBtn.setAttribute("aria-expanded", String(on)); };
  menuBtn.onclick = () => showMenu(!side.classList.contains("open"));
  document.getElementById("admNav").addEventListener("click", e => { if (e.target.closest("a")) showMenu(false); });

  /* The sidebar's groups open and close; this browser remembers it (localStorage ax_adm_open {id: open}). admin.html
     puts them as they were before the page is drawn. */
  let navGroup = null;
  const groups = () => { try { return JSON.parse(localStorage.getItem("ax_adm_open")) || {}; } catch(e){ return {}; } };
  function openGroup(b, on, keep = true){
    b.parentNode.classList.toggle("shut", !on); b.setAttribute("aria-expanded", String(on));
    if (keep) try { localStorage.setItem("ax_adm_open", JSON.stringify({ ...groups(), [b.id]:on })); } catch(e){}
  }
  document.querySelectorAll("#admNav .adm-gt").forEach(b => b.onclick = () => {
    const on = b.parentNode.classList.contains("shut"), nav = document.getElementById("admNav"); openGroup(b, on);
    if (on && nav.scrollHeight > nav.clientHeight){   // its links come into sight, its title stays
      const g = b.parentNode.getBoundingClientRect(), n = nav.getBoundingClientRect();
      if (g.bottom > n.bottom) nav.scrollTop += Math.min(g.bottom - n.bottom, g.top - n.top);
    }
  });

  // the number next to "Plans": the PayPal payments to check, or, without any, the accesses that end within 15 days (js/admin-plans.js tells it too)
  const plansSoon = t => { const b = document.getElementById("plNew15"), n = t.orders || t.soon; if (b){ b.hidden = !n; b.textContent = n; b.title = t.orders ? T("Payments to check: {0}", n) : T("{0} end within 15 days", n); } };
  addEventListener("ax-plans", e => plansSoon(e.detail));
  // members whose Diamonds look suspicious (js/admin-diamonds.js)
  const gemFlags = n => { const b = document.getElementById("gmNew"); if (b){ b.hidden = !n; b.textContent = n; b.title = T("{0} to check", n); } };
  addEventListener("ax-gem-counts", e => gemFlags(e.detail));

  async function boot(){
    try { me = await api("GET", "/api/me"); } catch(e){ me = null; }
    if (!me || !me.user){
      document.getElementById("admNav").hidden = true;
      app.innerHTML = head("Admin sign-in", "") + `<div class="card" style="max-width:30rem"><p>Sign in on the platform with an admin e-mail, then come back to this page.</p>
        <a class="btn" href="/#/profile">Sign in on the platform</a> <button class="ghost" onclick="location.reload()">I've signed in — reload</button></div>`;
      return;
    }
    document.getElementById("admWho").textContent = me.user.email;
    if (!me.admin && !(me.editor && me.editor.length)){
      document.getElementById("admNav").hidden = true;
      app.innerHTML = head("Admins only", "") + `<div class="card" style="max-width:30rem"><p>Signed in as: <b translate="no">${esc(me.user.email)}</b></p>
        <p>This account is not an admin. Admins are listed in the server's configuration file:</p><p class="mono" translate="no">server/config.json</p><a class="btn ghost" href="/">Back to the platform</a></div>`;
      return;
    }
    // an editor's sidebar: their parts only
    document.querySelectorAll("[data-nav]").forEach(a => { a.hidden = !allowed(a.dataset.nav); });
    if (isEditor()) document.querySelectorAll("#admNav .adm-gt").forEach(b => { if (groups()[b.id] === undefined) openGroup(b, true, false); });   // few links: open at first
    document.querySelector(".adm-brand").href = "#/" + home();
    const out = document.getElementById("admOut"); out.hidden = false;
    out.onclick = async () => { try { await api("POST", "/auth/logout"); } catch(e){} location.href = "/"; };
    AX.gemPrices = { course:300, sim:100 };   // the standard prices in Diamonds (server/diamonds.py), shown in the editors
    await Promise.all([loadCourses(), loadSims(), loadApprovals(), api("GET", "/api/config").then(c => { if (c.gemPrices) AX.gemPrices = c.gemPrices; }).catch(() => {})]);
    if (isAdmin()){
      api("GET", "/api/admin/plans?counts=1").then(plansSoon).catch(() => {});   // the number next to "Plans"
      api("GET", "/api/admin/diamonds?counts=1").then(r => gemFlags(r.suspicious)).catch(() => {});
      api("GET", "/api/admin/messages").then(r => Admin.unread(r.messages)).catch(() => {});
      // the community: posts waiting for review, open reports and proposed communities (the number next to "Community")
      api("GET", "/api/admin/community?counts=1").then(c => dispatchEvent(new CustomEvent("ax-cm-counts", { detail:c.queue + c.reports + c.proposals }))).catch(() => {});
    }
    addEventListener("hashchange", route);
    route();
    // new requests and answers show up in the sidebar's numbers (the bell, js/notify.js, checks every minute too)
    setInterval(() => { if (document.visibilityState === "visible") loadApprovals(); }, 60000);
  }
  boot();
})();
