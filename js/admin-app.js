/* AUTOLAXY admin site (admin.html): sign-in check, router and the helpers js/admin.js uses (window.AXapp). */
(function(){
  const app = document.getElementById("app");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let cleanup = null, me = null;

  window.toast = msg => {
    const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600);
  };
  async function api(method, url, body, raw){
    const r = await fetch(url, { method, credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", ...(raw ? { "Content-Type":raw.type || "application/octet-stream" } : body ? { "Content-Type":"application/json" } : {}) },
      body: raw || (body ? JSON.stringify(body) : undefined) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ("Server error " + r.status));
    return j;
  }
  async function loadCourses(){
    let list = [];
    try { list = (await api("GET", "/api/admin/courses")).courses; } catch(e){}
    // display title: the course's first language version
    AX.courses = list.map(c => { const vs = c.versions || { en:c }, v = vs.en || vs[Object.keys(vs)[0]] || {};
      return { ...c, title:v.title || c.id, chapters:v.chapters || [] }; });
    list.forEach(c => { if (!AX.categories.includes(c.category)) AX.categories.push(c.category); });
  }
  // every simulator, hidden ones too (names for the dashboard; edited in js/admin-sims.js)
  async function loadSims(){
    try { AX.sims = (await api("GET", "/api/admin/sims")).sims; } catch(e){ AX.sims = []; }
  }
  const head = (title, sub, crumbs) => `<div class="page-head">${crumbs ? `<div class="crumbs">${crumbs}</div>` : ""}<h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>`;

  window.AXapp = {
    esc, api, head, loadCourses, loadSims,
    get SIMS(){ return AX.sims; },
    render: html => { app.innerHTML = html; },
    setTitle: t => { document.title = (t ? t + " — " : "") + "AUTOLAXY Admin"; },
    setCleanup: f => { cleanup = f; },
    setGuard: f => { guard = f; lastHash = location.hash; },
    upload: async file => (await api("POST", "/api/admin/upload", null, file)).url,
    me: () => me
  };

  const routes = [
    [/^\/?$/, () => location.replace("#/dashboard")],
    [/^\/(dashboard|users|courses|learning|coupons|messages|pages)$/, tab => Admin.page(tab)],
    [/^\/course\/([\w-]+)$/, id => Admin.editor(id)],
    [/^\/page\/([\w-]+)$/, id => Admin.pageEditor(id)],
    [/^\/news$/, () => AdminNews.list()],
    [/^\/sims$/, () => AdminSims.list()],
    [/^\/community$/, () => AdminCommunity.page()],
    [/^\/social$/, () => AdminSocial.page()],
    [/^\/sim\/([\w-]+)$/, id => AdminSims.editor(id)],
    [/^\/article\/([\w-]+)$/, id => AdminNews.editor(id)]
  ];
  let guard = null, lastHash = location.hash;
  function route(){
    // An open editor can refuse to be left while it has unsaved changes.
    if (guard && location.hash !== lastHash && !guard()){ history.replaceState(null, "", lastHash); return; }
    guard = null; lastHash = location.hash;
    if (cleanup){ try { cleanup(); } catch(e){} cleanup = null; }
    const path = (location.hash.replace(/^#/, "") || "/").split("?")[0];
    const hit = routes.find(([re]) => re.test(path));
    document.querySelectorAll("[data-nav]").forEach(a => {
      const on = path.startsWith("/" + a.dataset.nav) || (a.dataset.nav === "courses" && path.startsWith("/course/")) || (a.dataset.nav === "pages" && path.startsWith("/page/")) || (a.dataset.nav === "news" && path.startsWith("/article/")) || (a.dataset.nav === "sims" && path.startsWith("/sim/"));
      a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
    });
    if (!hit){ app.innerHTML = head("Page not found", `<a href="#/dashboard">Back to the dashboard</a>`); return; }
    hit[1](...path.match(hit[0]).slice(1));
    window.scrollTo(0, 0);
  }

  async function boot(){
    try { me = await api("GET", "/api/me"); } catch(e){ me = null; }
    if (!me || !me.user){
      document.getElementById("admNav").hidden = true;
      app.innerHTML = head("Admin sign-in", "") + `<div class="card" style="max-width:30rem"><p>Sign in on the platform with an admin e-mail, then come back to this page.</p>
        <a class="btn" href="/#/profile">Sign in on the platform</a> <button class="ghost" onclick="location.reload()">I've signed in — reload</button></div>`;
      return;
    }
    document.getElementById("admWho").textContent = me.user.email;
    if (!me.admin){
      document.getElementById("admNav").hidden = true;
      app.innerHTML = head("Admins only", "") + `<div class="card" style="max-width:30rem"><p>You are signed in as <b>${esc(me.user.email)}</b>, which is not an admin account.
        Admins are listed in <span class="mono">server/config.json</span>.</p><a class="btn ghost" href="/">Back to the platform</a></div>`;
      return;
    }
    const out = document.getElementById("admOut"); out.hidden = false;
    out.onclick = async () => { try { await api("POST", "/auth/logout"); } catch(e){} location.href = "/"; };
    await Promise.all([loadCourses(), loadSims()]);
    api("GET", "/api/admin/messages").then(r => Admin.unread(r.messages)).catch(() => {});
    // the community: posts waiting for review, open reports and proposed communities (the number next to "Community")
    api("GET", "/api/admin/community?counts=1").then(c => dispatchEvent(new CustomEvent("ax-cm-counts", { detail:c.queue + c.reports + c.proposals }))).catch(() => {});
    addEventListener("hashchange", route);
    route();
  }
  boot();
})();
