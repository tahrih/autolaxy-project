/* AUTOLAXY admin area: dashboard, users & access, courses (with editor), coupons.
   Uses helpers that js/app.js exposes as window.AXapp. Every value from the server or a form goes through esc(). */
window.Admin = (function(){
  const A = () => window.AXapp;
  const esc = s => A().esc(s);
  const num = n => Number(n || 0).toLocaleString("en-GB");
  const day = t => t ? new Date(t * 1000).toLocaleDateString("en-GB", { day:"numeric", month:"short", year:"numeric" }) : "—";
  const ago = t => {
    if (!t) return "never";
    const d = Math.floor((Date.now()/1000 - t) / 86400);
    return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : day(t);
  };
  let range = 30;

  function shell(tab, inner){
    const t = { dashboard:["Dashboard", "Visitors, what they are interested in, and who your members are."],
      users:["Users & access", "Everyone who has signed in, and who has full access."],
      courses:["Courses", "Create and publish your own courses."],
      learning:["Learner progress", "How far members get in each course, and where they stop."],
      coupons:["Coupons", "Codes that give members full access for a while."],
      messages:["Messages", "What visitors sent with the contact form."],
      pages:["Pages", "About, contact, legal texts and your own pages. Visitors find them at the bottom of every page."] }[tab];
    A().setTitle(t[0]);
    A().render(A().head(t[0], t[1]) + `<div id="adm">${inner || `<p class="muted">Loading…</p>`}</div>`);
    return document.getElementById("adm");
  }
  const fail = (el, e) => { el.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; };

  /* ================================================================ dashboard */
  /* Shared hover tooltip for all charts. */
  function tooltip(){
    let t = document.getElementById("vizTip");
    if (!t){ t = document.createElement("div"); t.id = "vizTip"; t.className = "viz-tip"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    return t;
  }
  function showTip(html, x, y){
    const t = tooltip(); t.innerHTML = html; t.style.display = "block";
    const w = t.offsetWidth, h = t.offsetHeight;
    t.style.left = Math.min(window.innerWidth - w - 8, Math.max(8, x + 14)) + "px";
    t.style.top = Math.max(8, y - h - 12) + "px";
  }
  function hideTip(){ const t = document.getElementById("vizTip"); if (t) t.style.display = "none"; }

  /* Nice round axis maximum and tick step (1, 2, 5 × 10^k). */
  function niceScale(max, ticks = 4){
    if (max <= 0) return { max:4, step:1 };
    const raw = max / ticks, p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map(m => m * p).find(s => s >= raw);
    const s = Math.max(1, step);
    return { max: Math.ceil(max / s) * s, step: s };
  }

  /* Line + area chart of one series over days, with crosshair tooltip. */
  function lineChart(el, series){
    const draw = () => {
      const W = Math.max(280, el.clientWidth), H = 220, m = { l:36, r:14, t:12, b:26 };
      const iw = W - m.l - m.r, ih = H - m.t - m.b, n = series.length;
      const { max, step } = niceScale(Math.max(...series.map(d => d.visitors)));
      const x = i => m.l + (n === 1 ? iw / 2 : i * iw / (n - 1)), y = v => m.t + ih - v / max * ih;
      const pts = series.map((d, i) => [x(i), y(d.visitors)]);
      const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join("");
      const area = line + `L${x(n-1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
      let grid = "";
      for (let v = 0; v <= max; v += step)
        grid += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" class="${v ? "viz-grid" : "viz-base"}"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end" class="viz-tick">${num(v)}</text>`;
      const lab = i => { const d = new Date(series[i].date + "T00:00:00"); return d.toLocaleDateString("en-GB", { day:"numeric", month:"short" }); };
      const xi = n > 2 ? [0, Math.floor((n - 1) / 2), n - 1] : n === 2 ? [0, 1] : [0];
      const xl = xi.map((i, k) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${k === 0 && xi.length > 1 ? "start" : k === xi.length - 1 && xi.length > 1 ? "end" : "middle"}" class="viz-tick">${lab(i)}</text>`).join("");
      const last = pts[n - 1];
      el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Daily visitors, last ${n} days">
        ${grid}${xl}
        <path d="${area}" class="viz-area"/><path d="${line}" class="viz-line"/>
        <circle cx="${last[0]}" cy="${last[1]}" r="4" class="viz-dot"/>
        <g id="xh" style="display:none"><line y1="${m.t}" y2="${m.t + ih}" class="viz-cross"/><circle r="4" class="viz-dot"/></g>
        <rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" id="hit"/>
      </svg>`;
      const hit = el.querySelector("#hit"), xh = el.querySelector("#xh");
      hit.onmousemove = e => {
        const r = hit.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left) / r.width * (n - 1))));
        const d = series[i];
        xh.style.display = ""; xh.querySelector("line").setAttribute("x1", x(i)); xh.querySelector("line").setAttribute("x2", x(i));
        xh.querySelector("circle").setAttribute("cx", x(i)); xh.querySelector("circle").setAttribute("cy", y(d.visitors));
        showTip(`<b>${esc(new Date(d.date + "T00:00:00").toLocaleDateString("en-GB", { weekday:"short", day:"numeric", month:"short" }))}</b><br>${num(d.visitors)} visitors<br>${num(d.views)} page views`, e.clientX, e.clientY);
      };
      hit.onmouseleave = () => { xh.style.display = "none"; hideTip(); };
    };
    draw();
    return draw;
  }

  /* Horizontal bar list: one series, value at the bar tip, tooltip with details. */
  function bars(title, rows, opts = {}){
    const body = !rows.length ? `<p class="muted small">No data for this period yet.</p>` : (() => {
      const max = Math.max(...rows.map(r => r.count));
      return `<div class="bars">${rows.map(r => `
        <div class="bar-row" tabindex="0" data-tip="${esc(`<b>${esc(r.label)}</b><br>${num(r.count)} ${opts.unit || ""}${r.extra ? "<br>" + esc(r.extra) : ""}`)}">
          <span class="bar-label" title="${esc(r.label)}">${esc(r.label)}</span>
          <span class="bar-track"><span class="bar" style="width:max(2px, calc(${(r.count / max * 100).toFixed(1)}% - 3rem))"></span><span class="bar-val">${num(r.count)}</span></span>
        </div>`).join("")}</div>`;
    })();
    return `<div class="card viz-card"><h3>${title}</h3>${opts.sub ? `<p class="small muted" style="margin-top:-.4rem">${opts.sub}</p>` : ""}${body}</div>`;
  }

  function tile(label, value, prev, sub){
    let delta = "";
    if (prev !== undefined){
      if (!prev && !value) delta = "";
      else if (!prev) delta = `<span class="delta up">▲ new</span>`;
      else {
        const p = Math.round((value - prev) / prev * 100);
        delta = p === 0 ? `<span class="delta">= same</span>` : `<span class="delta ${p > 0 ? "up" : "down"}">${p > 0 ? "▲" : "▼"} ${Math.abs(p)}%</span>`;
      }
    }
    return `<div class="card"><div class="muted small">${label}</div><div class="stat" style="margin:.35rem 0">${num(value)}</div>
      <div class="small muted">${delta}${delta && sub ? " · " : ""}${sub || ""}</div></div>`;
  }

  async function dashboard(){
    const el = shell("dashboard");
    let d;
    try { d = await A().api("GET", "/api/admin/stats?days=" + range); } catch(e){ return fail(el, e); }
    const t = d.totals, vs = `vs previous ${d.days} days`;
    const courseName = id => { const c = AX.courses.find(c => c.id === id); return c ? c.title : id; };
    const simName = id => { const s = A().SIMS.find(s => s.id === id); return s ? s.title : id; };
    const pageName = p => {
      const map = { "/":"Home", "/academy":"Academy", "/news":"News", "/simulators":"Simulators", "/community":"Community", "/ai":"AI Assistant",
        "/jobs":"Jobs", "/challenges":"Challenges", "/pricing":"Pricing", "/profile":"Profile / sign in" };
      if (map[p]) return map[p];
      let m;
      if ((m = p.match(/^\/course\/([\w-]+)/))) return "Course: " + courseName(m[1]);
      if ((m = p.match(/^\/sim\/(\w+)/))) return "Simulator: " + simName(m[1]);
      if ((m = p.match(/^\/(exam|certificate)\/([\w-]+)/))) return (m[1] === "exam" ? "Exam: " : "Certificate: ") + courseName(m[2]);
      if (p.startsWith("/article/")) return "News article";
      if (p.startsWith("/thread/")) return "Community thread";
      if (p.startsWith("/challenge/")) return "Challenge";
      if (p.startsWith("/admin")) return "Admin area";
      return p;
    };
    el.innerHTML = `
      <div class="row" style="justify-content:space-between;margin-bottom:1rem">
        <div class="seg" role="group" aria-label="Period">${[7, 30, 90].map(n => `<button class="${n === range ? "on" : ""}" data-r="${n}" aria-pressed="${n === range}">Last ${n} days</button>`).join("")}</div>
        <span class="small muted">Visitors are counted by a random browser ID. No IP addresses are stored.</span>
      </div>
      <div class="stats">
        ${tile("Visitors", t.visitors, t.prevVisitors, vs)}
        ${tile("Page views", t.views, t.prevViews, vs)}
        ${tile("Registered members", t.users, undefined, `+${num(t.newUsers)} new in ${d.days} days`)}
        ${tile("AI questions", t.aiQuestions, undefined, `${num(t.cvAnalyses)} CV analyses`)}
        ${tile("Lessons completed", t.lessons, undefined, `${num(t.quizzes)} quizzes · ${num(t.exams)} certificates`)}
        ${tile("Community & challenges", t.posts + t.challenges, undefined, `${num(t.posts)} posts · ${num(t.challenges)} challenge runs`)}
      </div>
      <div class="card viz-card" style="margin-top:1rem">
        <h3>Daily visitors</h3>
        <div id="lc" class="viz-line-wrap"></div>
        <details class="small" style="margin-top:.4rem"><summary>Show as a table</summary>
          <table style="margin-top:.5rem"><tr><th>Date</th><th style="text-align:right">Visitors</th><th style="text-align:right">Page views</th></tr>
          ${d.series.slice().reverse().map(r => `<tr><td>${esc(r.date)}</td><td class="num">${num(r.visitors)}</td><td class="num">${num(r.views)}</td></tr>`).join("")}</table></details>
      </div>
      <h2 style="margin-top:1.6rem">What visitors are interested in</h2>
      <div class="grid two">
        ${bars("Courses opened", d.courses.map(r => ({ label:courseName(r.key), count:r.count, extra:`${num(r.visitors)} different visitors` })), { unit:"opens" })}
        ${bars("Simulators used", d.sims.map(r => ({ label:simName(r.key), count:r.count })), { unit:"sessions" })}
        ${bars("Most visited pages", d.pages.map(r => ({ label:pageName(r.key), count:r.count })), { unit:"views" })}
        ${bars("Job searches by field", d.jobSpecs.map(r => ({ label:r.key, count:r.count })), { unit:"searches", sub:"Specialisation chosen in the job filters" })}
        ${bars("Job searches by country", d.jobCountries.map(r => ({ label:r.key, count:r.count })), { unit:"searches" })}
      </div>
      <h2 style="margin-top:1.6rem">Who your members are</h2>
      <p class="small muted" style="margin-top:-.4rem">All registered members, from the profile they filled in at sign-up.</p>
      <div class="grid three">
        ${bars("Members by role", d.roles.map(r => ({ label:r.key, count:r.count })), { unit:"members" })}
        ${bars("Members by level", d.levels.map(r => ({ label:r.key, count:r.count })), { unit:"members" })}
        ${bars("Members by country", d.countries.map(r => ({ label:r.key, count:r.count })), { unit:"members" })}
      </div>`;
    el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => { range = +b.dataset.r; dashboard(); });
    el.querySelectorAll("[data-tip]").forEach(r => {
      r.onmousemove = e => showTip(r.dataset.tip, e.clientX, e.clientY);
      r.onmouseleave = hideTip;
      r.onfocus = () => { const b = r.getBoundingClientRect(); showTip(r.dataset.tip, b.left + b.width / 2, b.top); };
      r.onblur = hideTip;
    });
    const redraw = lineChart(document.getElementById("lc"), d.series);
    let rt; const onResize = () => { clearTimeout(rt); rt = setTimeout(redraw, 120); };
    window.addEventListener("resize", onResize);
    A().setCleanup(() => { window.removeEventListener("resize", onResize); hideTip(); });
  }

  /* ================================================================ users & access */
  async function users(){
    const el = shell("users");
    let data, q = "";
    const accessCell = u => {
      if (u.source === "admin") return `<span class="tag premium">⭐ Admin</span>`;
      if (u.source === "list") return `<span class="tag premium">⭐ Full access</span>`;
      if (u.source === "coupon") return `<span class="tag premium">⭐ Coupon</span><div class="small muted">${u.until ? "until " + day(u.until) : "no end date"}</div>`;
      return `<span class="tag">Free</span>`;
    };
    const action = u => u.source === "admin" ? `<span class="small muted">set in config</span>`
      : u.source === "list" ? `<button class="ghost small" data-off="${esc(u.email)}">Remove full access</button>`
      : `<button class="small" data-on="${esc(u.email)}">${u.source === "coupon" ? "Make permanent" : "Give full access"}</button>`;
    const draw = () => {
      const list = data.users.filter(u => !q || (u.email + " " + (u.name || "") + " " + (u.country || "") + " " + (u.role || "")).toLowerCase().includes(q));
      const full = data.users.filter(u => u.fullAccess).length;
      document.getElementById("uCount").textContent = `${num(data.users.length)} accounts · ${num(full)} with full access`;
      document.getElementById("uList").innerHTML = list.length ? `<div class="table-wrap"><table>
        <tr><th>Person</th><th>Signed in with</th><th>Profile</th><th>Last visit</th><th class="num">Visits</th><th>Access</th><th></th></tr>
        ${list.map(u => `<tr>
          <td><div class="row" style="gap:.5rem;flex-wrap:nowrap">${u.picture ? `<img src="${esc(u.picture)}" alt="" width="28" height="28" referrerpolicy="no-referrer" style="border-radius:50%">` : `<span class="avatar-ph">${esc((u.name || u.email)[0].toUpperCase())}</span>`}
            <span><b>${esc(u.name || "—")}</b><br><span class="small muted">${esc(u.email)}</span></span></div></td>
          <td>${u.provider === "google" ? "Google" : u.provider === "linkedin" ? "LinkedIn" : u.provider === "dev" ? "Test login" : `<span class="muted small">not signed in yet</span>`}</td>
          <td class="small">${[u.role, u.level, u.country].filter(Boolean).map(esc).join(" · ") || `<span class="muted">—</span>`}</td>
          <td class="small">${ago(u.last_seen)}${u.first_seen ? `<div class="muted">joined ${day(u.first_seen)}</div>` : ""}</td>
          <td class="num">${u.visits ? num(u.visits) : "—"}</td>
          <td>${accessCell(u)}</td>
          <td style="text-align:right">${action(u)}</td></tr>`).join("")}</table></div>`
        : `<p class="muted">${data.users.length ? "No account matches the search." : "No one has signed in yet."}</p>`;
      el.querySelectorAll("[data-on]").forEach(b => b.onclick = () => change("POST", b.dataset.on));
      el.querySelectorAll("[data-off]").forEach(b => b.onclick = () => { if (confirm(`Remove full access for ${b.dataset.off}?`)) change("DELETE", b.dataset.off); });
    };
    const change = async (method, email) => {
      try {
        data = method === "POST" ? await A().api("POST", "/api/admin/access", { email }) : await A().api("DELETE", "/api/admin/access?email=" + encodeURIComponent(email));
        toast(method === "POST" ? `${email} now has full access` : `Full access removed for ${email}`); draw();
      } catch(e){ toast(e.message); }
    };
    try { data = await A().api("GET", "/api/admin/users"); } catch(e){ return fail(el, e); }
    el.innerHTML = `
      <div class="grid two" style="align-items:start">
        <form class="card" id="addF"><h3>Give full access by e-mail</h3>
          <p class="small muted">Works before the person has signed up: they are unlocked as soon as they sign in with this Google or LinkedIn e-mail.</p>
          <div class="row"><input id="addE" type="email" required placeholder="name@gmail.com" style="flex:1;min-width:12rem" aria-label="E-mail to give full access"><button>Give full access</button></div>
          <p class="small" id="addMsg"></p></form>
        <div class="card"><h3>Admins</h3><p class="small muted">Admins always have full access and see this area. They are set in <span class="mono">server/config.json</span>.</p>
          ${data.admins.map(a => `<span class="skill-chip">${esc(a)}</span>`).join("")}</div>
      </div>
      <div class="row" style="justify-content:space-between;margin:1.2rem 0 .6rem">
        <input id="uQ" placeholder="Search name, e-mail, country or role" aria-label="Search accounts" style="max-width:22rem">
        <span class="small muted" id="uCount"></span>
      </div>
      <div class="card" id="uList" style="padding:.4rem"></div>`;
    document.getElementById("uQ").oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
    document.getElementById("addF").onsubmit = async e => {
      e.preventDefault(); const inp = document.getElementById("addE"), m = document.getElementById("addMsg");
      try { data = await A().api("POST", "/api/admin/access", { email:inp.value }); m.textContent = `${inp.value} now has full access.`; m.style.color = "var(--green)"; inp.value = ""; draw(); }
      catch(err){ m.textContent = err.message; m.style.color = "var(--red)"; }
    };
    draw();
  }

  /* ================================================================ courses */
  async function courses(){
    const el = shell("courses");
    let list;
    try { list = (await A().api("GET", "/api/admin/courses")).courses; } catch(e){ return fail(el, e); }
    // counts are those of the course's main version (the first language it has); every version is listed
    list = list.map(c => { const vs = c.versions || { en:c }, l = LANGS.map(x => x[0]).find(x => vs[x]) || Object.keys(vs)[0];
      return { ...c, title:vs[l].title, chapters:vs[l].chapters || [], langs:LANGS.map(x => x[0]).filter(x => vs[x]) }; });
    const lessons = c => c.chapters.reduce((n, ch) => n + ch.lessons.length, 0);
    const quizzes = c => c.chapters.reduce((n, ch) => n + (ch.quizzes || []).length, 0);
    el.innerHTML = `
      <div class="row" style="justify-content:space-between;margin-bottom:1rem">
        <p class="muted" style="margin:0">Courses you create here appear in the Academy once published, for learners whose language has a version of the course. Drafts are only visible to admins.</p>
        <a class="btn" href="#/course/new">＋ New course</a>
      </div>
      <div class="card" style="padding:.4rem">${list.length ? `<div class="table-wrap"><table>
        <tr><th>Course</th><th>Status</th><th>Languages</th><th>Level</th><th>Access</th><th class="num">Chapters</th><th class="num">Lessons</th><th class="num">Quizzes</th><th>Updated</th><th></th></tr>
        ${list.map(c => `<tr>
          <td><b>${esc(c.icon)} ${esc(c.title)}</b><div class="small muted">${esc(c.category)}</div></td>
          <td>${c.published ? `<span class="tag free">● Published</span>` : `<span class="tag">○ Draft</span>`}</td>
          <td>${c.langs.map(l => `<span class="tag" title="${esc(langName(l))}">${l.toUpperCase()}</span>`).join(" ")}</td>
          <td>${esc(c.level)}</td><td>${c.premium ? "Premium" : "Free"}</td>
          <td class="num">${c.chapters.length}</td><td class="num">${lessons(c)}</td><td class="num">${quizzes(c)}</td><td class="small">${day(c.updated)}</td>
          <td style="text-align:right;white-space:nowrap"><a class="btn ghost small" href="/#/course/${esc(c.id)}" target="_blank" rel="noopener">View ↗</a>
            <a class="btn small" href="#/course/${esc(c.id)}">Edit</a>
            <button class="ghost small" data-del="${esc(c.id)}" data-t="${esc(c.title)}">Delete</button></td></tr>`).join("")}</table></div>`
        : `<p class="muted" style="padding:1rem">You have not created a course yet. <a href="#/course/new">Create the first one</a>.</p>`}</div>`;
    el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      if (!confirm(`Delete the course “${b.dataset.t}”? Learners lose access to it. This cannot be undone.`)) return;
      try { await A().api("DELETE", "/api/admin/courses?id=" + encodeURIComponent(b.dataset.del)); await A().loadCourses(); toast("Course deleted"); courses(); }
      catch(e){ toast(e.message); }
    });
  }

  /* ================================================================ learner progress
     Per course and language version: started / finished, then every lesson and quiz in course order with how many
     learners completed it, and how many unfinished learners stopped right after it. */
  let learnSel = null;
  async function learning(){
    const el = shell("learning");
    let d;
    try { d = await A().api("GET", "/api/admin/learning"); } catch(e){ return fail(el, e); }
    if (!d.courses.length){ el.innerHTML = `<div class="card"><p class="muted">No course yet. <a href="#/course/new">Create the first one</a>.</p></div>`; return; }
    const key = c => c.id + "@" + c.lang;
    if (!learnSel || !d.courses.some(c => key(c) === learnSel)) learnSel = key(d.courses.slice().sort((a, b) => b.started - a.started)[0]);
    const pct = (a, b) => b ? Math.round(a / b * 100) + "%" : "—";
    const draw = () => {
      const c = d.courses.find(x => key(x) === learnSel);
      const max = Math.max(1, ...c.items.map(i => i.done));
      el.innerHTML = `
        <div class="row" style="justify-content:space-between;margin-bottom:1rem">
          <label class="row" style="margin:0;gap:.5rem">Course <select id="lnSel" style="width:auto;max-width:32rem">${d.courses.map(x =>
            `<option value="${esc(key(x))}" ${key(x) === learnSel ? "selected" : ""}>${esc(x.icon)} ${esc(x.title)} · ${esc(langName(x.lang))}${x.published ? "" : " (draft)"}</option>`).join("")}</select></label>
          <span class="small muted">${num(d.learners)} ${d.learners === 1 ? "member has" : "members have"} saved progress. A lesson counts once marked complete; a quiz once passed (70%).</span>
        </div>
        <div class="stats">
          ${tile("Learners who started", c.started, undefined, `${num(c.active)} active in the last 30 days`)}
          ${tile("Finished (certificate)", c.finished, undefined, `${pct(c.finished, c.started)} of those who started`)}
          ${tile("Certificates issued", c.certificates, undefined, c.examAvg != null ? `average exam score ${Math.round(c.examAvg * 100)}%` : "no exam scores yet")}
          ${tile("Rating", c.rating ? c.rating.avg : 0, undefined, c.rating ? `${num(c.rating.count)} ${c.rating.count === 1 ? "review" : "reviews"} (all languages)` : "no reviews yet")}
        </div>
        <div class="card viz-card" style="margin-top:1rem">
          <h3>Where learners get to</h3>
          <p class="small muted" style="margin-top:-.4rem">Bars: learners who completed each step. “Stopped here”: learners without a certificate whose last completed step is this one.</p>
          ${c.items.length ? `<div class="table-wrap"><table class="learn-table">
            <tr><th>Step</th><th style="width:40%">Completed by</th><th class="num">Quiz attempts</th><th class="num">Pass rate</th><th class="num">Stopped here</th></tr>
            ${c.items.map((it, i) => `<tr${it.stopped && it.stopped === Math.max(...c.items.map(x => x.stopped)) ? ` class="hot"` : ""}>
              <td><span class="small muted">Ch. ${it.chapter} · ${it.kind === "quiz" ? "📝 quiz" : "lesson"}</span><br>${esc(it.title)}</td>
              <td><div class="bar-track" title="${num(it.done)} of ${num(c.started)} learners"><span class="bar" style="width:max(2px, calc(${(it.done / max * 100).toFixed(1)}% - 3rem))"></span><span class="bar-val">${num(it.done)} <span class="muted small">(${pct(it.done, c.started)})</span></span></div></td>
              <td class="num">${it.kind === "quiz" ? num(it.attempted) : ""}</td>
              <td class="num">${it.kind === "quiz" ? pct(it.done, it.attempted) : ""}</td>
              <td class="num">${it.stopped ? num(it.stopped) : `<span class="muted">0</span>`}</td></tr>`).join("")}</table></div>`
            : `<p class="muted small">This version has no lessons or quizzes yet.</p>`}
          ${!c.started ? `<p class="muted small" style="margin-top:.6rem">Nobody has started this course yet.</p>` : ""}
        </div>`;
      document.getElementById("lnSel").onchange = e => { learnSel = e.target.value; draw(); };
    };
    draw();
  }

  /* ================================================================ course editor
     Left: outline of the course (details, chapters, lessons, quizzes, final exam). Right: the selected item.
     Lessons are written in the Word-style editor from js/richtext.js. Every chapter is saved; quizzes are optional. */
  const blankQuestion = () => ({ q:"", options:["", "", "", ""], a:0, why:"" });
  const blankLesson = () => ({ title:"", html:"" });
  const blankQuiz = () => ({ title:"", questions:[blankQuestion()] });
  const blankChapter = () => ({ title:"", lessons:[blankLesson()], quizzes:[] });
  const blankVersion = () => ({ title:"", desc:"", chapters:[blankChapter()], exam:[] });   // exam: the admin's own final exam, optional
  /* Languages a course can be written in. Learners only see the versions that exist: nothing is machine-translated. */
  const LANGS = [["en", "English", "🇬🇧"], ["es", "Español", "🇪🇸"], ["fr", "Français", "🇫🇷"], ["de", "Deutsch", "🇩🇪"]];
  const langName = l => (LANGS.find(x => x[0] === l) || [l, l])[1];
  const ICONS = ["📘","🚗","🏎️","🚙","🚚","🛻","🏍️","⚡","🔋","🔌","🔧","🛠️","⚙️","🧰","🔩","🧪","🖥️","💻","📡","🛰️","📶","🌐","🔒","🛡️","🦺","🧠","🤖","👁️","📷","🎯","🧭","🗺️","🚦","🛞","⛽","🌱","📊","📈","🧮","🎓","📝","💡","🏭","🧩","🚀"];

  async function editor(id){
    A().setTitle("Course editor");
    let isNew = id === "new", origId = isNew ? null : id, c, list = [];
    if (isNew){
      try { list = (await A().api("GET", "/api/admin/courses")).courses; } catch(e){ /* only used for the skill suggestions */ }
      c = { id:"", icon:"📘", category:"", image:"", level:"Beginner", premium:false, hours:2, skills:[], published:false,
            versions:{ en:blankVersion() } };
    } else {
      A().render(`<p class="muted">Loading…</p>`);
      try { list = (await A().api("GET", "/api/admin/courses")).courses; } catch(e){ A().render(`<div class="notice bad">${esc(e.message)}</div>`); return; }
      const found = list.find(x => x.id === id);
      if (!found){ A().render(A().head("Course not found", `<a href="#/courses">Back to courses</a>`)); return; }
      c = JSON.parse(JSON.stringify(found)); c.id = c.id.replace(/^c-/, "");
    }
    // One version per language (title, description, chapters); the other settings are shared.
    if (!c.versions){ c.versions = { en:{ title:c.title, desc:c.desc, chapters:c.chapters } }; }
    delete c.title; delete c.desc; delete c.chapters;
    const fourAnswers = q => { while (q.options.length < 4) q.options.push(""); };
    Object.values(c.versions).forEach(v => (v.exam = v.exam || []).forEach(fourAnswers));
    Object.values(c.versions).forEach(v => (v.chapters = v.chapters || []).forEach(ch => {
      ch.lessons.forEach(l => { if (!l.html && l.body) l.html = AXRich.fromMarkdown(l.body); delete l.body; if (l.html === undefined) l.html = ""; });
      if (!Array.isArray(ch.quizzes)) ch.quizzes = ch.quiz && ch.quiz.length ? [{ title:"Chapter quiz", questions:ch.quiz }] : [];
      delete ch.quiz;
      ch.quizzes.forEach(qz => qz.questions.forEach(fourAnswers));
    }));
    let lang = LANGS.map(l => l[0]).find(l => c.versions[l]) || "en";
    if (!c.versions[lang]) c.versions[lang] = blankVersion();
    let V = c.versions[lang];
    const firstSel = () => V.chapters[0] && V.chapters[0].lessons[0] ? { t:"lesson", ci:0, li:0 } : { t:"details" };

    let sel = isNew ? { t:"details" } : firstSel();
    let ed = null, dirty = false, idTouched = !isNew;
    const onLeave = e => { if (dirty){ e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", onLeave);
    A().setGuard && A().setGuard(() => { commit(); return !dirty || confirm("You have unsaved changes. Leave without saving?"); });
    A().setCleanup(() => { window.removeEventListener("beforeunload", onLeave); if (ed) ed.destroy(); });

    /* Skill suggestions: the skills the CV analyser, career roadmaps and job listings know, plus those of other courses. */
    const skillsKnown = [...new Set([...Object.keys(AX.skillKeywords), ...AX.roles.flatMap(r => r.needs),
      ...AX.jobs.flatMap(j => j.skills), ...list.flatMap(x => x.skills || [])])].filter((s, i, all) => all.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i).sort((a, b) => a.localeCompare(b));
    const MAX_SKILLS = 6, same = (a, b) => a.toLowerCase() === b.toLowerCase();
    const usedIn = s => list.filter(x => x.id !== origId && (x.skills || []).some(y => same(y, s))).length;
    /* The skills of the course, like on a LinkedIn profile: chips with ✕, and a search box that proposes known skills. */
    function skillPicker(box){
      const input = box.querySelector("input"), menu = box.querySelector("[role=listbox]"), msg = box.querySelector("[role=status]");
      let opts = [], at = -1;
      const has = s => c.skills.some(x => same(x, s)), full = () => c.skills.length >= MAX_SKILLS;
      const close = () => { menu.hidden = true; at = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
      const draw = () => {
        box.querySelector("[data-n]").textContent = `${c.skills.length} of ${MAX_SKILLS}`;
        box.querySelector(".sk-chips").innerHTML = c.skills.map((s, i) => `<span class="skill-chip">${esc(s)}<button type="button" data-rm="${i}" aria-label="Remove ${esc(s)}" title="Remove">✕</button></span>`).join("") || `<span class="small muted">No skill yet.</span>`;
        input.disabled = full(); input.placeholder = full() ? "6 skills added. Remove one to add another." : "Search or type a skill, then press Enter";
        // proposed from the title, the description and the chapter and lesson titles of the course
        const text = Object.values(c.versions).map(v => [v.title, v.desc, ...v.chapters.flatMap(ch => [ch.title, ...ch.lessons.map(l => l.title)])].join(" ")).join(" ") + " " + c.category;
        const sug = full() ? [] : Object.entries(AX.skillKeywords).filter(([s, re]) => re.test(text) && !has(s)).map(([s]) => s).slice(0, 8);
        box.querySelector(".sk-sug").innerHTML = sug.length ? `<span class="small muted">Suggested for this course:</span> ${sug.map(s => `<button type="button" class="ghost small" data-add="${esc(s)}">＋ ${esc(s)}</button>`).join("")}` : "";
        close();
      };
      /* A known skill keeps its usual spelling, so that courses and jobs with the same skill find each other. */
      const add = text => {
        msg.textContent = "";
        const s = text.replace(/\s+/g, " ").trim().slice(0, 40); if (!s) return;
        if (has(s)) msg.textContent = `“${s}” is already in the list.`;
        else if (full()) msg.textContent = `“${s}” was not added: a course can have up to ${MAX_SKILLS} skills.`;
        else { set("skills", [...c.skills, skillsKnown.find(x => same(x, s)) || s]); }
        input.value = ""; draw();
      };
      const propose = () => {
        const q = input.value.trim().toLowerCase(); if (!q) return close();
        const hits = skillsKnown.filter(s => !has(s) && s.toLowerCase().includes(q)).sort((a, b) => b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q)).slice(0, 8);
        opts = [...hits, ...(skillsKnown.some(s => same(s, q)) || has(q) ? [] : [input.value.trim().slice(0, 40)])];
        menu.innerHTML = opts.map((s, i) => { const n = usedIn(s); return `<li role="option" id="skO${i}" data-i="${i}" aria-selected="false">${hits.includes(s) ? `<b>${esc(s)}</b>` : `<span>＋ Add “<b>${esc(s)}</b>”</span>`}${n ? `<span class="small muted">in ${plural(n, "other course")}</span>` : ""}</li>`; }).join("");
        at = -1; menu.hidden = !opts.length; input.setAttribute("aria-expanded", String(!!opts.length)); input.removeAttribute("aria-activedescendant");
      };
      input.oninput = () => {
        if (!input.value.includes(",")) return propose();
        const said = [];                                                                     // "CAN, LIN" typed or pasted
        input.value.split(",").forEach(s => { add(s); if (msg.textContent) said.push(msg.textContent); });
        msg.textContent = [...new Set(said)].join(" ");
      };
      input.onkeydown = e => {
        if (e.key === "Enter"){ e.preventDefault(); add(at >= 0 ? opts[at] : input.value); if (!full()) input.focus(); }
        else if (e.key === "Escape") close();
        else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !menu.hidden){
          e.preventDefault(); at = (at + (e.key === "ArrowDown" ? 1 : at < 0 ? 0 : -1) + opts.length) % opts.length;
          menu.querySelectorAll("li").forEach((li, i) => li.setAttribute("aria-selected", String(i === at)));
          input.setAttribute("aria-activedescendant", "skO" + at);
        }
      };
      input.onblur = close;
      menu.onmousedown = e => e.preventDefault();
      menu.onclick = e => { const li = e.target.closest("li"); if (li){ add(opts[+li.dataset.i]); if (!full()) input.focus(); } };
      box.addEventListener("click", e => {
        const rm = e.target.closest("[data-rm]"), b = e.target.closest("[data-add]");
        if (rm){ set("skills", c.skills.filter((_, i) => i !== +rm.dataset.rm)); msg.textContent = ""; draw(); input.focus(); }
        if (b) add(b.dataset.add);
      });
      draw();
    }
    const cats = [...new Set(AX.categories)];
    // paths starting with title / desc / chapters / exam belong to the language version being edited
    const root = path => ["title", "desc", "chapters", "exam"].includes(path.split(".")[0]) ? V : c;
    const get = path => path.split(".").reduce((o, k) => o[k], root(path));
    const set = (path, v) => { const ks = path.split("."), last = ks.pop(); ks.reduce((o, k) => o[k], root(path))[last] = v; touch(); };
    const field = (path, label, attrs = "") => `<label>${label}<input data-p="${path}" value="${esc(get(path))}" ${attrs}></label>`;
    const touch = () => { dirty = true; status(); };
    const commit = () => { if (ed && sel.t === "lesson" && V.chapters[sel.ci] && V.chapters[sel.ci].lessons[sel.li]) V.chapters[sel.ci].lessons[sel.li].html = ed.html(); };
    const lessonCount = () => V.chapters.reduce((n, ch) => n + ch.lessons.length, 0);
    const quizCount = () => V.chapters.reduce((n, ch) => n + ch.quizzes.length, 0);
    const quizQuestions = () => V.chapters.reduce((n, ch) => n + ch.quizzes.reduce((m, qz) => m + qz.questions.filter(q => q.q.trim()).length, 0), 0);
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : w.endsWith("z") ? "zes" : "s"}`;
    const quizName = (qz, qi) => qz.title || `Quiz ${qi + 1}`;

    A().render(`
      <div class="ce-top">
        <div><div class="crumbs"><a href="#/courses">Courses</a> › Editor</div><h1 id="ceTitle"></h1></div>
        <div class="ce-actions">
          <span id="ceStatus" class="small"></span>
          <button type="button" class="ghost" id="cePreview" title="Save, then open the course on the platform in a new tab">Preview ↗</button>
          <button type="button" class="ghost" id="ceSave">Save</button>
          <button type="button" id="cePub"></button>
        </div>
        <div id="ceMsg" class="small" role="status"></div>
      </div>
      <div class="ce-langs" id="ceLangs" role="tablist" aria-label="Course language"></div>
      <div class="ce-grid">
        <nav class="card ce-outline" id="ceOutline" aria-label="Course outline"></nav>
        <section id="cePane" class="ce-pane"></section>
      </div>`);

    function status(){
      document.getElementById("ceTitle").textContent = `${c.icon || ""} ${V.title || "New course"}`.trim();
      document.getElementById("ceStatus").innerHTML = `${c.published ? `<span class="tag free">● Published</span>` : `<span class="tag">○ Draft</span>`}
        ${dirty ? `<span class="unsaved">Unsaved changes</span>` : `<span class="muted">All changes saved</span>`}`;
      document.getElementById("cePub").textContent = c.published ? "Move to drafts" : "Publish";
      document.getElementById("cePub").className = c.published ? "ghost" : "";
    }

    /* Language tabs: one version of the course per language. A language without a version is not offered to learners. */
    function langTabs(){
      const box = document.getElementById("ceLangs");
      box.innerHTML = LANGS.map(([l, name, flag]) => {
        const has = !!c.versions[l], on = l === lang;
        return `<button type="button" role="tab" aria-selected="${on}" class="ce-lang ${on ? "on" : ""} ${has ? "" : "missing"}" data-lang="${l}">
          ${flag} ${name} <span class="small">${has ? "✓" : "＋"}</span></button>`;
      }).join("") + `<span class="small muted ce-lang-note">Learners see the version in the language they chose. Languages without a version don't show this course.</span>`;
      box.querySelectorAll("[data-lang]").forEach(b => b.onclick = () => switchLang(b.dataset.lang));
    }
    function switchLang(l){
      if (l === lang) return;
      commit(); if (ed){ ed.destroy(); ed = null; }
      lang = l;
      if (c.versions[l]){ V = c.versions[l]; sel = firstSel(); }
      else sel = { t:"newlang" };
      render();
    }
    function render(){ langTabs(); status(); if (sel.t === "newlang") document.getElementById("ceOutline").innerHTML = ""; else outline(); pane(); }

    function outline(){
      const item = (s, label, extra = "") => {
        const on = s.t === sel.t && s.ci === sel.ci && s.li === sel.li && s.qi === sel.qi;
        return `<button type="button" class="ol-item ${on ? "on" : ""} ${extra}" data-sel='${JSON.stringify(s)}' ${on ? 'aria-current="true"' : ""}>${label}</button>`;
      };
      document.getElementById("ceOutline").innerHTML = `
        <p class="small muted" style="margin:0 0 .4rem">${esc(langName(lang))} version</p>
        ${item({ t:"details" }, "⚙️ Course details")}
        ${V.chapters.map((ch, ci) => `
          <div class="ol-ch">
            ${item({ t:"chapter", ci }, `<b>Chapter ${ci + 1}</b> <span>${esc(ch.title || "Untitled chapter")}</span>`, "ol-chapter")}
            ${ch.lessons.map((l, li) => item({ t:"lesson", ci, li }, `📄 ${esc(l.title || `Lesson ${li + 1}`)}`, "ol-sub")).join("")}
            ${ch.quizzes.map((qz, qi) => item({ t:"quiz", ci, qi }, `📝 ${esc(quizName(qz, qi))} <span class="muted">(${qz.questions.length})</span>`, "ol-sub")).join("")}
            <div class="ol-add"><button type="button" class="linklike small" data-add-lesson="${ci}">＋ Lesson</button>
              <button type="button" class="linklike small" data-add-quiz="${ci}">＋ Quiz</button></div>
          </div>`).join("")}
        <button type="button" class="ghost small" id="olAddCh" style="margin-top:.6rem;width:100%">＋ Add chapter</button>
        <div class="ol-ch" style="margin-top:.6rem">${item({ t:"exam" }, `🎓 Final exam <span class="muted">(${V.exam.length || (quizQuestions() ? "from the quizzes" : "none")})</span>`)}</div>
        <p class="small muted" style="margin:.8rem 0 0">${plural(V.chapters.length, "chapter")} · ${plural(lessonCount(), "lesson")} · ${plural(quizCount(), "quiz")}</p>`;
      const ol = document.getElementById("ceOutline");
      ol.querySelectorAll("[data-sel]").forEach(b => b.onclick = () => go(JSON.parse(b.dataset.sel)));
      ol.querySelectorAll("[data-add-lesson]").forEach(b => b.onclick = () => { commit(); const ci = +b.dataset.addLesson; V.chapters[ci].lessons.push(blankLesson()); touch(); go({ t:"lesson", ci, li:V.chapters[ci].lessons.length - 1 }); });
      ol.querySelectorAll("[data-add-quiz]").forEach(b => b.onclick = () => { commit(); const ci = +b.dataset.addQuiz; V.chapters[ci].quizzes.push(blankQuiz()); touch(); go({ t:"quiz", ci, qi:V.chapters[ci].quizzes.length - 1 }); });
      document.getElementById("olAddCh").onclick = () => { commit(); V.chapters.push(blankChapter()); touch(); go({ t:"chapter", ci:V.chapters.length - 1 }); };
    }

    function go(s){
      commit();
      if (ed){ ed.destroy(); ed = null; }
      sel = s; outline(); pane();
    }

    function moveBtns(kind, i, n){
      return `<button type="button" class="ghost small" data-mv="${kind}:-1" ${i ? "" : "disabled"} aria-label="Move up">↑ Up</button>
        <button type="button" class="ghost small" data-mv="${kind}:1" ${i < n - 1 ? "" : "disabled"} aria-label="Move down">↓ Down</button>`;
    }

    /* The question forms, the same for a quiz and for the final exam. path: where the list is, e.g. "exam". */
    function questionsHtml(questions, path){
      return questions.map((q, k) => `
            <div class="sub-edit">
              <div class="row" style="justify-content:space-between"><b class="small">Question ${k + 1}</b>
                <button type="button" class="ghost small" data-qdel="${k}">Remove</button></div>
              ${field(`${path}.${k}.q`, "Question", 'maxlength="300"')}
              <fieldset class="opts"><legend class="small">Answers — select the correct one</legend>
                ${q.options.map((o, oi) => `<div class="row" style="gap:.5rem;flex-wrap:nowrap">
                  <input type="radio" name="a-${k}" data-ans="${k}" value="${oi}" ${q.a === oi ? "checked" : ""} aria-label="Answer ${oi + 1} is correct">
                  <input data-p="${path}.${k}.options.${oi}" value="${esc(o)}" maxlength="200" placeholder="Answer ${oi + 1}${oi > 1 ? " (optional)" : ""}"></div>`).join("")}
              </fieldset>
              ${field(`${path}.${k}.why`, "Explanation shown after answering (optional)", 'maxlength="300"')}
            </div>`).join("");
    }
    function bindQuestions(p, questions, min){
      p.querySelectorAll("[data-ans]").forEach(r => r.onchange = () => { questions[+r.dataset.ans].a = +r.value; touch(); });
      p.querySelectorAll("[data-qdel]").forEach(b => b.onclick = () => { questions.splice(+b.dataset.qdel, 1); if (questions.length < min) questions.push(blankQuestion()); touch(); go(sel); });
      p.querySelector("[data-qadd]").onclick = () => { questions.push(blankQuestion()); touch(); go(sel); };
    }

    function pane(){
      const p = document.getElementById("cePane");
      if (sel.t === "newlang"){
        const have = LANGS.filter(([l]) => c.versions[l]);
        p.innerHTML = `<div class="card" style="max-width:40rem"><h2 style="margin-top:0">No ${esc(langName(lang))} version yet</h2>
          <p class="muted">Learners who use AUTOLAXY in ${esc(langName(lang))} don't see this course. Write a ${esc(langName(lang))} version to offer it to them; nothing is translated automatically.</p>
          <div class="row"><button type="button" data-newv="">Start an empty ${esc(langName(lang))} version</button>
            ${have.map(([l, name]) => `<button type="button" class="ghost" data-newv="${l}">Copy the ${esc(name)} version to translate it</button>`).join("")}</div></div>`;
        p.querySelectorAll("[data-newv]").forEach(b => b.onclick = () => {
          const from = b.dataset.newv;
          c.versions[lang] = from ? JSON.parse(JSON.stringify(c.versions[from])) : blankVersion();
          V = c.versions[lang]; touch(); sel = from ? firstSel() : { t:"details" }; render();
        });
        return;
      }
      if (sel.t === "details"){
        const nVersions = Object.keys(c.versions).length;
        p.innerHTML = `<div class="card"><h2 style="margin-top:0">Course details</h2>
          <h3 class="ce-sub">${esc(langName(lang))} version</h3>
          ${field("title", `Title in ${esc(langName(lang))}`, 'maxlength="120" placeholder="e.g. Introduction to LIN networks"')}
          <label>Short description in ${esc(langName(lang))} (shown on the course card)<textarea data-p="desc" rows="2" maxlength="400">${esc(V.desc)}</textarea></label>
          <button type="button" class="ghost small danger-text" data-delv style="margin-top:.4rem" ${nVersions > 1 ? "" : 'disabled title="A course needs at least one language version"'}>Delete the ${esc(langName(lang))} version</button>
          <h3 class="ce-sub">Shared by all languages</h3>
          <div class="form-grid">
            <label>Course ID (used in the link)<input data-p="id" value="${esc(c.id)}" maxlength="40" placeholder="filled in from the title" ${isNew ? "" : 'title="Changing it breaks saved links and resets learners\' progress"'}></label>
            <label>Icon (one emoji — type or paste any, or pick below)<input data-p="icon" value="${esc(c.icon)}" maxlength="16" style="max-width:6rem;font-size:1.3rem" id="ceIcon"></label>
            <label>Category<input data-p="category" value="${esc(c.category)}" list="catList" maxlength="60" placeholder="choose or type a new one"></label>
            <datalist id="catList">${cats.map(x => `<option value="${esc(x)}">`).join("")}</datalist>
            <label>Level<select data-p="level">${["Beginner","Intermediate","Advanced"].map(l => `<option ${l === c.level ? "selected" : ""}>${l}</option>`).join("")}</select></label>
            <label>Duration in hours<input data-p="hours" type="number" min="0.5" max="200" step="0.5" value="${esc(c.hours)}"></label>
          </div>
          <div class="ce-icons" role="group" aria-label="Pick an icon">${ICONS.map(i => `<button type="button" class="ghost small ${i === c.icon ? "on" : ""}" data-icon="${i}" aria-label="Use ${i} as the icon">${i}</button>`).join("")}</div>
          <div class="ce-thumb"><div class="ce-thumb-box">${c.image ? `<img src="${esc(c.image)}" alt="Thumbnail">` : "No thumbnail"}</div>
            <div><b>Thumbnail</b> <span class="muted small">(optional)</span>
              <p class="small muted" style="margin:.2rem 0 .6rem">Shown on the course card and the course page. Without one, the icon is shown. Best size: 1280 × 720 pixels. PNG, JPEG, GIF or WebP, up to 8 MB.</p>
              <input type="file" id="ceThumb" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
              <div class="row"><button type="button" class="ghost small" data-thumb>${c.image ? "Change the picture" : "Choose a picture"}</button>
                ${c.image ? `<button type="button" class="ghost small danger-text" data-nothumb>Remove</button>` : ""}<span class="small" id="ceThumbMsg" role="status"></span></div></div></div>
          <div class="sk" id="ceSkills"><label for="ceSkill">Skills learners build <span class="tag" data-n></span></label>
            <p class="small muted" style="margin:.1rem 0 .5rem">Choose up to 6. Learners see them on the course page. Courses that share a skill are recommended to them, and matching jobs are found with them.</p>
            <div class="sk-chips"></div>
            <div class="sk-add"><input id="ceSkill" maxlength="300" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="ceSkillList" aria-autocomplete="list"><ul role="listbox" id="ceSkillList" aria-label="Skills" hidden></ul></div>
            <p class="small" role="status"></p><div class="sk-sug"></div></div>
          <label class="check" style="margin-top:.8rem"><input type="checkbox" data-p="premium" ${c.premium ? "checked" : ""}> Premium course <span class="small muted">(free members only see chapter 1)</span></label>
          <p class="small muted" style="margin-top:1rem">Next: pick a chapter or lesson on the left. Every chapter you create is published with the course. Quizzes are optional: a chapter can have none, one or several.</p>
        </div>`;
        skillPicker(p.querySelector("#ceSkills"));
        const dv = p.querySelector("[data-delv]");
        if (dv) dv.onclick = () => {
          if (!confirm(`Delete the ${langName(lang)} version of this course, with all its chapters? Learners using ${langName(lang)} will no longer see the course once you save.`)) return;
          delete c.versions[lang]; touch();
          lang = LANGS.map(l => l[0]).find(l => c.versions[l]); V = c.versions[lang]; sel = { t:"details" }; render();
        };
        const file = p.querySelector("#ceThumb"), say = (t, bad) => { const m = p.querySelector("#ceThumbMsg"); m.textContent = t; m.className = "small " + (bad ? "bad-text" : ""); };
        p.querySelector("[data-thumb]").onclick = () => file.click();
        file.onchange = async () => {
          const f = file.files[0]; file.value = ""; if (!f) return;
          if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return say("Choose a PNG, JPEG, GIF or WebP picture.", true);
          if (f.size > 8 * 1024 * 1024) return say("The picture is larger than 8 MB.", true);
          say("Uploading…");
          try { c.image = await A().upload(f); touch(); if (sel.t === "details") pane(); } catch(err){ say(err.message, true); }
        };
        const nt = p.querySelector("[data-nothumb]"); if (nt) nt.onclick = () => { c.image = ""; touch(); pane(); };
        p.querySelectorAll("[data-icon]").forEach(b => b.onclick = () => {
          set("icon", b.dataset.icon); document.getElementById("ceIcon").value = b.dataset.icon;
          p.querySelectorAll("[data-icon]").forEach(x => x.classList.toggle("on", x === b)); status();
        });
      }
      if (sel.t === "chapter"){
        const ch = V.chapters[sel.ci];
        p.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Chapter ${sel.ci + 1}</h2>
            <span class="row" style="gap:.3rem">${moveBtns("ch", sel.ci, V.chapters.length)}<button type="button" class="ghost small danger-text" data-del="ch">Delete chapter</button></span></div>
          ${field(`chapters.${sel.ci}.title`, "Chapter title", 'maxlength="120" placeholder="e.g. LIN basics"')}
          <p class="small muted">${plural(ch.lessons.length, "lesson")} · ${ch.quizzes.length ? plural(ch.quizzes.length, "quiz") + ": " + ch.quizzes.map((qz, qi) => esc(quizName(qz, qi))).join(", ") : "no quiz"}</p>
          <div class="row"><button type="button" class="small" data-go-add="lesson">＋ Add a lesson</button>
            <button type="button" class="ghost small" data-go-add="quiz">＋ Add a quiz (optional)</button></div>
          <p class="small muted" style="margin-top:.8rem">Learners see the lessons first, then the quizzes in the order shown on the left.</p></div>`;
        p.querySelectorAll("[data-go-add]").forEach(b => b.onclick = () => {
          const k = b.dataset.goAdd;
          if (k === "lesson"){ ch.lessons.push(blankLesson()); touch(); go({ t:"lesson", ci:sel.ci, li:ch.lessons.length - 1 }); }
          if (k === "quiz"){ ch.quizzes.push(blankQuiz()); touch(); go({ t:"quiz", ci:sel.ci, qi:ch.quizzes.length - 1 }); }
        });
      }
      if (sel.t === "lesson"){
        const ch = V.chapters[sel.ci], l = ch.lessons[sel.li];
        p.innerHTML = `<div class="card ce-lesson">
          <div class="row" style="justify-content:space-between"><span class="small muted">Chapter ${sel.ci + 1} · ${esc(ch.title || "Untitled chapter")} › Lesson ${sel.li + 1}</span>
            <span class="row" style="gap:.3rem">${moveBtns("l", sel.li, ch.lessons.length)}<button type="button" class="ghost small danger-text" data-del="l">Delete lesson</button></span></div>
          <input class="ce-lesson-title" data-p="chapters.${sel.ci}.lessons.${sel.li}.title" value="${esc(l.title)}" maxlength="120" placeholder="Lesson title" aria-label="Lesson title">
          <div id="rteHost"></div></div>`;
        ed = AXRich.editor(document.getElementById("rteHost"), l.html, { upload: A().upload });
        ed.onChange(touch);
      }
      if (sel.t === "quiz"){
        const ch = V.chapters[sel.ci], qz = ch.quizzes[sel.qi], base = `chapters.${sel.ci}.quizzes.${sel.qi}`;
        p.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><span class="small muted">Chapter ${sel.ci + 1} · ${esc(ch.title || "Untitled chapter")} › Quiz ${sel.qi + 1} of ${ch.quizzes.length}</span>
            <span class="row" style="gap:.3rem">${moveBtns("qz", sel.qi, ch.quizzes.length)}<button type="button" class="ghost small danger-text" data-del="quiz">Delete quiz</button></span></div>
          <input class="ce-lesson-title" data-p="${base}.title" value="${esc(qz.title)}" maxlength="120" placeholder="Quiz title, e.g. Check your CAN basics" aria-label="Quiz title">
          <p class="small muted">Optional. Learners need 70% to pass each quiz. Unless you write your own final exam (🎓 on the left), the questions of all quizzes together form it.</p>
          ${questionsHtml(qz.questions, base + ".questions")}
          <div class="row"><button type="button" class="ghost small" data-qadd>＋ Add question</button>
            <button type="button" class="ghost small" data-qznew>＋ Another quiz in this chapter</button></div></div>`;
        bindQuestions(p, qz.questions, 1);
        p.querySelector("[data-qznew]").onclick = () => { ch.quizzes.push(blankQuiz()); touch(); go({ t:"quiz", ci:sel.ci, qi:ch.quizzes.length - 1 }); };
      }
      if (sel.t === "exam"){
        const own = V.exam.length, fromQuizzes = quizQuestions();
        p.innerHTML = `<div class="card"><h2 style="margin-top:0">🎓 Final exam</h2>
          <p class="muted">The last step of the course, for the ${esc(langName(lang))} version. It opens when the learner has finished every chapter. 70% is needed to pass and earn the certificate; the questions come in a random order.</p>
          ${own ? "" : `<div class="notice small">${fromQuizzes ? `You have not written an exam. For now it is made of the ${plural(fromQuizzes, "question")} of your chapter quizzes.` : "You have not written an exam, and the chapters have no quiz. For now learners get the certificate when every lesson is done."} Add a question to make your own exam.</div>`}
          ${questionsHtml(V.exam, "exam")}
          <div class="row" style="margin-top:.8rem"><button type="button" class="${own ? "ghost " : ""}small" data-qadd>＋ Add ${own ? "question" : "the first question"}</button></div></div>`;
        bindQuestions(p, V.exam, 0);
      }
      // shared bindings
      p.querySelectorAll("[data-p]").forEach(inp => {
        const ev = inp.type === "checkbox" || inp.tagName === "SELECT" ? "change" : "input";
        inp.addEventListener(ev, () => {
          const path = inp.dataset.p;
          if (inp.type === "checkbox") set(path, inp.checked);
          else if (path === "hours") set(path, +inp.value);
          else set(path, inp.value);
          if (path === "title" && !idTouched){
            c.id = V.title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
            p.querySelector('[data-p="id"]').value = c.id;
          }
          if (path === "id") idTouched = true;
          if (/title$/.test(path) || path === "icon") { outline(); status(); }
        });
      });
      p.querySelectorAll("[data-mv]").forEach(b => b.onclick = () => {
        commit();
        const [kind, d] = b.dataset.mv.split(":"), dir = +d;
        if (kind === "ch"){ const a = V.chapters, i = sel.ci; [a[i], a[i + dir]] = [a[i + dir], a[i]]; touch(); go({ t:"chapter", ci:i + dir }); }
        if (kind === "l"){ const a = V.chapters[sel.ci].lessons, i = sel.li; [a[i], a[i + dir]] = [a[i + dir], a[i]]; touch(); go({ t:"lesson", ci:sel.ci, li:i + dir }); }
        if (kind === "qz"){ const a = V.chapters[sel.ci].quizzes, i = sel.qi; [a[i], a[i + dir]] = [a[i + dir], a[i]]; touch(); go({ t:"quiz", ci:sel.ci, qi:i + dir }); }
      });
      p.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
        const k = b.dataset.del, ch = V.chapters[sel.ci];
        if (k === "ch"){
          if (!confirm(`Delete chapter ${sel.ci + 1} with its ${plural(ch.lessons.length, "lesson")}${ch.quizzes.length ? " and " + plural(ch.quizzes.length, "quiz") : ""}?`)) return;
          if (ed){ ed.destroy(); ed = null; }
          V.chapters.splice(sel.ci, 1); touch(); go(V.chapters.length ? { t:"chapter", ci:Math.max(0, sel.ci - 1) } : { t:"details" });
        }
        if (k === "l"){
          if (!confirm("Delete this lesson?")) return;
          if (ed){ ed.destroy(); ed = null; }
          ch.lessons.splice(sel.li, 1); touch(); go({ t:"chapter", ci:sel.ci });
        }
        if (k === "quiz"){
          if (!confirm(`Delete “${quizName(ch.quizzes[sel.qi], sel.qi)}” and all its questions?`)) return;
          ch.quizzes.splice(sel.qi, 1); touch();
          go(ch.quizzes.length ? { t:"quiz", ci:sel.ci, qi:Math.max(0, sel.qi - 1) } : { t:"chapter", ci:sel.ci });
        }
      });
    }

    const questionOut = q => {
      const kept = q.options.map((o, i) => ({ o:o.trim(), i })).filter(x => x.o);
      return { q:q.q, why:q.why, options:kept.map(x => x.o), a:Math.max(0, kept.findIndex(x => x.i === q.a)) };
    };
    const questionIn = q => ({ ...q, options:[...q.options, "", "", "", ""].slice(0, Math.max(4, q.options.length)) });
    const toServer = v => ({ title:v.title, desc:v.desc, exam:v.exam.map(questionOut), chapters: v.chapters.map(ch => ({ title:ch.title, lessons:ch.lessons.map(l => ({ title:l.title, html:l.html })),
      quizzes: ch.quizzes.map(qz => ({ title:qz.title, questions: qz.questions.map(questionOut) })) })) });
    const fromServer = v => ({ title:v.title, desc:v.desc || "", exam:(v.exam || []).map(questionIn), chapters:(v.chapters || []).map(ch => ({ title:ch.title, lessons:ch.lessons.map(l => ({ title:l.title, html:l.html || "" })),
      quizzes:(ch.quizzes || []).map(qz => ({ title:qz.title, questions:qz.questions.map(questionIn) })) })) });

    async function save(publish){
      commit();
      const m = document.getElementById("ceMsg");
      const blankAns = [];
      const check = (questions, place) => questions.forEach((q, k) => { if (q.q.trim() && !String(q.options[q.a] || "").trim()) blankAns.push(`${place}, question ${k + 1}`); });
      Object.entries(c.versions).forEach(([l, v]) => {
        v.chapters.forEach((ch, ci) => ch.quizzes.forEach((qz, qi) => check(qz.questions, `${langName(l)}: chapter ${ci + 1}, ${quizName(qz, qi)}`)));
        check(v.exam, `${langName(l)}: final exam`);
      });
      if (blankAns.length){ m.textContent = `The answer marked as correct is empty in ${blankAns.join("; ")}.`; m.className = "small bad-text"; return false; }
      const versions = {};
      Object.entries(c.versions).forEach(([l, v]) => versions[l] = toServer(v));
      const body = { ...c, versions, published: publish, originalId: origId };
      const btns = document.querySelectorAll(".ce-actions button"); btns.forEach(b => b.disabled = true);
      m.textContent = "Saving…"; m.className = "small";
      try {
        const r = await A().api("POST", "/api/admin/courses", body);
        origId = r.course.id; c.id = r.course.id.replace(/^c-/, ""); c.published = r.course.published; isNew = false; idTouched = true;
        // keep the editor's working copy in step with what the server stored (default titles, removed empty slots and versions)
        const shape = v => v ? JSON.stringify(v.chapters.map(ch => [ch.lessons.length, ch.quizzes.map(qz => qz.questions.length)])) : "";
        const before = shape(c.versions[lang]);
        c.versions = {};
        Object.entries(r.course.versions).forEach(([l, v]) => c.versions[l] = fromServer(v));
        if (ed){ ed.destroy(); ed = null; }
        if (!c.versions[lang]) sel = { t:"newlang" };                    // an empty version was not kept
        else { V = c.versions[lang];
          if (shape(V) !== before && sel.t !== "exam") sel = V.chapters[sel.ci] ? { t:"chapter", ci:sel.ci } : { t:"details" }; }  // empty slots were dropped
        dirty = false;
        history.replaceState(null, "", "#/course/" + origId);
        await A().loadCourses();
        const langsNow = Object.keys(c.versions).map(langName).join(", ");
        m.textContent = r.course.published ? `Saved. The course is live in the Academy (${langsNow}) with all its chapters.` : `Saved as a draft (${langsNow}). Only admins can see it.`;
        m.className = "small ok-text";
        render();
        return true;
      } catch(err){ m.textContent = err.message; m.className = "small bad-text"; return false; }
      finally { btns.forEach(b => b.disabled = false); }
    }
    document.getElementById("ceSave").onclick = () => save(c.published);
    document.getElementById("cePub").onclick = () => {
      if (c.published && !confirm("Move this course to drafts? Learners will no longer see it.")) return;
      save(!c.published);
    };
    // Preview opens the course on the platform in the language being edited
    document.getElementById("cePreview").onclick = async () => {
      const w = window.open("about:blank", "_blank");
      if (await save(c.published) && c.versions[lang]){ if (w) w.location = `/#/course/${origId}?lang=${lang}`; }
      else if (w) w.close();
    };

    render();
  }

  /* ================================================================ coupons */
  async function coupons(){
    const el = shell("coupons");
    let list;
    try { list = (await A().api("GET", "/api/admin/coupons")).coupons; } catch(e){ return fail(el, e); }
    const today = new Date().toISOString().slice(0, 10);
    const status = c => !c.active ? ["Paused", "⏸"] : c.expires && c.expires < today ? ["Expired", "⌛"]
      : c.max_uses && c.uses.length >= c.max_uses ? ["Used up", "✓"] : ["Active", "●"];
    const gen = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint8Array(8)); return "AX-" + [...r].map(x => a[x % a.length]).join(""); };
    const draw = () => {
      document.getElementById("cpList").innerHTML = list.length ? `<div class="table-wrap"><table>
        <tr><th>Code</th><th>Gives</th><th class="num">Used</th><th>Valid until</th><th>Status</th><th>Note</th><th></th></tr>
        ${list.map(c => { const [s, i] = status(c); return `<tr>
          <td><span class="mono"><b>${esc(c.code)}</b></span> <button type="button" class="ghost small" data-copy="${esc(c.code)}" aria-label="Copy ${esc(c.code)}">Copy</button></td>
          <td>${c.days ? `${num(c.days)} days of full access` : "Full access, no end date"}</td>
          <td class="num">${c.uses.length ? `<button type="button" class="linklike" data-who="${esc(c.code)}">${num(c.uses.length)}</button>` : "0"}${c.max_uses ? ` / ${num(c.max_uses)}` : ""}</td>
          <td>${c.expires ? esc(c.expires) : `<span class="muted">no limit</span>`}</td>
          <td><span class="tag ${s === "Active" ? "free" : ""}">${i} ${s}</span></td>
          <td class="small">${esc(c.note)}</td>
          <td style="text-align:right;white-space:nowrap"><button type="button" class="ghost small" data-tog="${esc(c.code)}" data-on="${c.active ? 0 : 1}">${c.active ? "Pause" : "Resume"}</button>
            <button type="button" class="ghost small" data-del="${esc(c.code)}">Delete</button></td></tr>
          <tr id="who-${esc(c.code)}" hidden><td colspan="7" class="small">${c.uses.map(u => `${esc(u.email)} <span class="muted">· ${day(u.at)}</span>`).join("<br>")}</td></tr>`; }).join("")}</table></div>`
        : `<p class="muted" style="padding:1rem">No coupons yet. Create one with the form above.</p>`;
      el.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => toast("Copied " + b.dataset.copy), () => toast(b.dataset.copy)));
      el.querySelectorAll("[data-who]").forEach(b => b.onclick = () => { const r = document.getElementById("who-" + b.dataset.who); r.hidden = !r.hidden; });
      el.querySelectorAll("[data-tog]").forEach(b => b.onclick = async () => {
        try { list = (await A().api("POST", "/api/admin/coupons", { code:b.dataset.tog, toggle:b.dataset.on === "1" })).coupons; draw(); } catch(e){ toast(e.message); }
      });
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
        if (!confirm(`Delete coupon ${b.dataset.del}? People who already redeemed it keep their access until it ends.`)) return;
        try { list = (await A().api("DELETE", "/api/admin/coupons?code=" + encodeURIComponent(b.dataset.del))).coupons; toast("Coupon deleted"); draw(); } catch(e){ toast(e.message); }
      });
    };
    el.innerHTML = `
      <form class="card" id="cpNew" style="max-width:52rem"><h3>Create a coupon</h3>
        <p class="small muted">A signed-in member types the code on the Pricing or Profile page and gets full access — every course, simulator and unlimited AI — for the time you choose.</p>
        <div class="form-grid">
          <label>Code<span class="row" style="gap:.4rem;flex-wrap:nowrap"><input id="cCode" required maxlength="24" pattern="[A-Za-z0-9\\-]{3,24}" style="text-transform:uppercase" placeholder="e.g. STUDENT2027"><button type="button" class="ghost small" id="cGen">Generate</button></span></label>
          <label>Full access for (days)<input id="cDays" type="number" min="1" max="3650" value="30"></label>
          <label class="check" style="align-self:end"><input type="checkbox" id="cForever"> No end date</label>
          <label>Maximum uses <span class="muted small">(0 = unlimited)</span><input id="cMax" type="number" min="0" max="100000" value="0"></label>
          <label>Code can be redeemed until <span class="muted small">(optional)</span><input id="cExp" type="date" min="${today}"></label>
          <label>Note for yourself <span class="muted small">(optional)</span><input id="cNote" maxlength="120" placeholder="e.g. University partnership"></label>
        </div>
        <div class="row" style="margin-top:.8rem"><button>Create coupon</button><span class="small" id="cMsg"></span></div>
      </form>
      <div class="card" id="cpList" style="margin-top:1rem;padding:.4rem"></div>`;
    const f = document.getElementById("cpNew");
    document.getElementById("cGen").onclick = () => { f.cCode.value = gen(); };
    f.cForever.onchange = () => { f.cDays.disabled = f.cForever.checked; };
    f.onsubmit = async e => {
      e.preventDefault(); const m = document.getElementById("cMsg");
      try {
        list = (await A().api("POST", "/api/admin/coupons", { code:f.cCode.value, days:+f.cDays.value, forever:f.cForever.checked,
          max_uses:+f.cMax.value, expires:f.cExp.value, note:f.cNote.value })).coupons;
        m.textContent = `Coupon ${f.cCode.value.toUpperCase()} created.`; m.style.color = "var(--green)"; f.cCode.value = ""; f.cNote.value = ""; draw();
      } catch(err){ m.textContent = err.message; m.style.color = "var(--red)"; }
    };
    draw();
  }

  /* ================================================================ contact messages */
  function unread(list){
    const n = list.filter(m => !m.read).length, el = document.getElementById("msgNew");
    if (el){ el.hidden = !n; el.textContent = n; el.title = n + " unread"; }
  }
  async function messages(){
    const el = shell("messages");
    let list;
    try { list = (await A().api("GET", "/api/admin/messages")).messages; } catch(e){ return fail(el, e); }
    const draw = () => {
      unread(list);
      el.innerHTML = list.length ? list.map(m => `<article class="card msg-card ${m.read ? "" : "new"}">
        <div class="row" style="justify-content:space-between"><div><b>${esc(m.name)}</b> <a href="mailto:${esc(m.email)}">${esc(m.email)}</a> ${m.read ? "" : `<span class="tag free">New</span>`}
          <div class="small muted">${esc(m.topic)} · ${esc(langName(m.lang))} · ${day(m.t)}</div></div>
          <div class="row"><a class="btn small" href="mailto:${esc(m.email)}?subject=${encodeURIComponent("Re: " + m.topic + " (AUTOLAXY)")}">Reply by e-mail</a>
            <button type="button" class="ghost small" data-read="${esc(m.id)}" data-v="${m.read ? 0 : 1}">${m.read ? "Mark as unread" : "Mark as read"}</button>
            <button type="button" class="ghost small" data-del="${esc(m.id)}">Delete</button></div></div>
        <p style="white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink);margin-bottom:0">${esc(m.text)}</p></article>`).join("")
        : `<div class="card"><p class="muted" style="margin:0">No messages yet. They arrive here when someone uses the <a href="/contact.html" target="_blank" rel="noopener">contact page</a>.</p></div>`;
      el.querySelectorAll("[data-read]").forEach(b => b.onclick = async () => {
        try { list = (await A().api("POST", "/api/admin/messages", { id:b.dataset.read, read:b.dataset.v === "1" })).messages; draw(); } catch(e){ toast(e.message); }
      });
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
        if (!confirm("Delete this message? This cannot be undone.")) return;
        try { list = (await A().api("DELETE", "/api/admin/messages?id=" + encodeURIComponent(b.dataset.del))).messages; toast("Message deleted"); draw(); } catch(e){ toast(e.message); }
      });
    };
    draw();
  }

  /* ================================================================ information pages (about, contact, privacy… and new ones) */
  const PLACES = [["company", "Company"], ["legal", "Legal"], ["", "Not in the footer"]];
  const pageTitle = p => (p.versions.en || Object.values(p.versions)[0] || {}).title || p.id;
  async function pages(){
    const el = shell("pages");
    let list;
    try { list = (await A().api("GET", "/api/admin/pages")).pages; } catch(e){ return fail(el, e); }
    const draw = () => {
      el.innerHTML = `<p><a class="btn" href="#/page/new">＋ New page</a></p>
        <div class="card" style="padding:.4rem"><div class="table-wrap"><table>
        <tr><th>Page</th><th>Languages</th><th>Footer column</th><th>Status</th><th>Changed</th><th></th></tr>
        ${list.map(p => `<tr>
          <td><a href="#/page/${esc(p.id)}"><b>${esc(pageTitle(p))}</b></a><br><span class="small muted">/${esc(p.id)}.html</span></td>
          <td>${LANGS.filter(([l]) => p.versions[l]).map(([l, name, flag]) => `<span title="${name}">${flag}</span>`).join(" ")}</td>
          <td>${PLACES.find(x => x[0] === p.group)[1]}</td>
          <td>${p.published ? `<span class="tag free">● Published</span>` : `<span class="tag">○ Hidden</span>`}</td>
          <td class="small">${day(p.updated)}</td>
          <td style="text-align:right;white-space:nowrap"><a class="btn ghost small" href="#/page/${esc(p.id)}">Edit</a>
            <a class="btn ghost small" href="/${esc(p.id)}.html" target="_blank" rel="noopener">View ↗</a>
            ${p.builtin ? "" : `<button type="button" class="ghost small danger-text" data-del="${esc(p.id)}">Delete</button>`}</td></tr>`).join("")}</table></div></div>`;
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
        const p = list.find(x => x.id === b.dataset.del);
        if (!confirm(`Delete the page “${pageTitle(p)}” in all its languages? This cannot be undone.`)) return;
        try { list = (await A().api("DELETE", "/api/admin/pages?id=" + encodeURIComponent(p.id))).pages; toast("Page deleted"); draw(); } catch(e){ toast(e.message); }
      });
    };
    draw();
  }

  async function pageEditor(id){
    A().setTitle("Page editor");
    A().render(`<p class="muted">Loading…</p>`);
    const blank = () => ({ title:"", desc:"", html:"" }), copyOf = o => JSON.parse(JSON.stringify(o));
    let origId = id === "new" ? "" : id, p;
    if (!origId) p = { id:"", kind:"page", builtin:false, group:"company", published:false, showDate:false, versions:{ en:blank() } };
    else {
      let list;
      try { list = (await A().api("GET", "/api/admin/pages")).pages; } catch(e){ A().render(`<div class="notice bad">${esc(e.message)}</div>`); return; }
      p = list.find(x => x.id === id);
      if (!p){ A().render(A().head("Page not found", `<a href="#/pages">Back to the pages</a>`)); return; }
    }
    let lang = LANGS.map(l => l[0]).find(l => p.versions[l]) || "en", ed = null, dirty = false, idTouched = !!origId;
    const $ = i => document.getElementById(i);
    const commit = () => { if (ed) p.versions[lang].html = ed.html(); };
    const closeEd = () => { commit(); if (ed){ ed.destroy(); ed = null; } };
    const onLeave = e => { if (dirty){ e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", onLeave);
    const guard = () => A().setGuard(() => !dirty || confirm("You have unsaved changes. Leave without saving?")); guard();
    A().setCleanup(() => { window.removeEventListener("beforeunload", onLeave); if (ed) ed.destroy(); });

    A().render(`
      <div class="ce-top">
        <div><div class="crumbs"><a href="#/pages">Pages</a> › Editor</div><h1 id="pgTitle"></h1></div>
        <div class="ce-actions"><span id="pgStatus" class="small"></span>
          <a class="btn ghost" id="pgView" target="_blank" rel="noopener">View ↗</a>
          <button type="button" class="ghost" id="pgSave">Save</button><button type="button" id="pgPub"></button></div>
        <div id="ceMsg" class="small" role="status"></div>
      </div>
      <div class="ce-langs" id="pgLangs" role="tablist" aria-label="Page language"></div>
      <div class="ce-grid"><aside class="card ce-outline" id="pgSet" aria-label="Page settings"></aside><section class="ce-pane" id="pgPane"></section></div>`);

    const touch = () => { dirty = true; status(); };
    function status(){
      $("pgTitle").textContent = origId || p.versions.en && p.versions.en.title ? pageTitle(p) : "New page";
      $("pgStatus").innerHTML = `${p.published ? `<span class="tag free">● Published</span>` : `<span class="tag">○ Hidden</span>`}
        ${dirty ? `<span class="unsaved">Unsaved changes</span>` : `<span class="muted">All changes saved</span>`}`;
      $("pgPub").textContent = p.published ? "Hide page" : "Publish"; $("pgPub").className = p.published ? "ghost" : "";
      $("pgView").hidden = !origId; $("pgView").href = `/${origId}.html`;
    }
    function settings(){
      $("pgSet").innerHTML = `<h2 style="margin:0 0 .4rem;font-size:1.05rem">Page settings</h2>
        <label>Address<input id="pgId" value="${esc(p.id)}" maxlength="40" placeholder="filled in from the title" ${p.builtin ? "disabled" : ""}></label>
        <p class="small muted" style="margin:.2rem 0 .6rem">/<span id="pgIdShow"></span>.html</p>
        <label>Column at the bottom of the site<select id="pgGroup">${PLACES.map(([v, t]) => `<option value="${v}" ${v === p.group ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        ${p.kind === "contact" ? `<p class="small muted">The contact form is always shown below your text.</p>`
          : `<label class="check" style="margin-top:.8rem"><input type="checkbox" id="pgDate" ${p.showDate ? "checked" : ""}> Show the date of the last change</label>`}
        ${p.builtin ? `<button type="button" class="ghost small" id="pgRestore" style="margin-top:1rem">Restore the original text</button>` : ""}`;
      const showId = () => { $("pgIdShow").textContent = p.id || "…"; }; showId();
      $("pgId").oninput = e => { idTouched = true; p.id = e.target.value.trim().toLowerCase(); showId(); touch(); };
      $("pgGroup").onchange = e => { p.group = e.target.value; touch(); };
      if ($("pgDate")) $("pgDate").onchange = e => { p.showDate = e.target.checked; touch(); };
      if ($("pgRestore")) $("pgRestore").onclick = async () => {
        if (!confirm("Put the original text back in every language? Your own text of this page will be lost.")) return;
        try { const r = await A().api("POST", "/api/admin/pages", { restore:origId }); if (ed){ ed.destroy(); ed = null; }
          p = r.page; dirty = false; if (!p.versions[lang]) lang = "en"; draw(); say("The original text is back.", "ok-text"); } catch(e){ say(e.message, "bad-text"); }
      };
    }
    function langTabs(){
      $("pgLangs").innerHTML = LANGS.map(([l, name, flag]) => `<button type="button" role="tab" aria-selected="${l === lang}" class="ce-lang ${l === lang ? "on" : ""} ${p.versions[l] ? "" : "missing"}" data-lang="${l}">
          ${flag} ${name} <span class="small">${p.versions[l] ? "✓" : "＋"}</span></button>`).join("")
        + `<span class="small muted ce-lang-note">Visitors see the language they chose. Where a language is missing, they see the English text.</span>`;
      $("pgLangs").querySelectorAll("[data-lang]").forEach(b => b.onclick = () => { if (b.dataset.lang === lang) return; closeEd(); lang = b.dataset.lang; langTabs(); pane(); });
    }
    function pane(){
      const box = $("pgPane"), v = p.versions[lang], name = esc(langName(lang));
      if (!v){
        box.innerHTML = `<div class="card" style="max-width:40rem"><h2 style="margin-top:0">No ${name} text yet</h2>
          <p class="muted">Nothing is translated automatically. Write the ${name} text yourself, or start from a copy of another language.</p>
          <div class="row"><button type="button" data-from="">Start with an empty ${name} page</button>
            ${LANGS.filter(([l]) => p.versions[l]).map(([l, n]) => `<button type="button" class="ghost" data-from="${l}">Copy the ${esc(n)} text to translate it</button>`).join("")}</div></div>`;
        box.querySelectorAll("[data-from]").forEach(b => b.onclick = () => { p.versions[lang] = b.dataset.from ? copyOf(p.versions[b.dataset.from]) : blank(); touch(); langTabs(); pane(); });
        return;
      }
      box.innerHTML = `<div class="card ce-lesson">
          <input class="ce-lesson-title" id="pgT" value="${esc(v.title)}" maxlength="120" placeholder="Page title in ${name}" aria-label="Page title">
          <div id="rteHost"></div>
          <label style="margin-top:1rem">Short description for Google <span class="muted small">(optional)</span><input id="pgD" value="${esc(v.desc)}" maxlength="200"></label>
          ${Object.keys(p.versions).length > 1 ? `<button type="button" class="ghost small danger-text" id="pgDelV" style="margin-top:.8rem">Delete the ${name} text</button>` : ""}</div>`;
      $("pgT").oninput = e => {
        v.title = e.target.value;
        if (!idTouched){ p.id = v.title.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, ""); $("pgId").value = p.id; $("pgIdShow").textContent = p.id || "…"; }
        touch();
      };
      $("pgD").oninput = e => { v.desc = e.target.value; touch(); };
      if ($("pgDelV")) $("pgDelV").onclick = () => {
        if (!confirm(`Delete the ${langName(lang)} text of this page?`)) return;
        if (ed){ ed.destroy(); ed = null; } delete p.versions[lang]; touch(); langTabs(); pane();
      };
      ed = AXRich.editor($("rteHost"), v.html, { upload: A().upload }); ed.onChange(touch);
    }
    function draw(){ langTabs(); settings(); pane(); status(); }
    function say(t, cls = ""){ $("ceMsg").textContent = t; $("ceMsg").className = "small " + cls; }
    async function save(publish){
      commit();
      const btns = document.querySelectorAll(".ce-actions button"); btns.forEach(b => b.disabled = true); say("Saving…");
      try {
        const r = await A().api("POST", "/api/admin/pages", { ...p, published:publish, originalId:origId });
        if (ed){ ed.destroy(); ed = null; }
        p = r.page; origId = p.id; idTouched = true; dirty = false;
        history.replaceState(null, "", "#/page/" + origId); guard();
        draw(); say(p.published ? `Saved. Visitors can read it at /${p.id}.html` : "Saved. The page is hidden: only admins can open it.", "ok-text");
      } catch(e){ say(e.message, "bad-text"); }
      btns.forEach(b => b.disabled = false);
    }
    $("pgSave").onclick = () => save(p.published);
    $("pgPub").onclick = () => { if (!p.published || confirm("Hide this page? Visitors can no longer open it.")) save(!p.published); };
    draw();
  }

  return {
    page(tab){ ({ dashboard, users, courses, learning, coupons, messages, pages })[tab](); },
    editor, pageEditor, unread
  };
})();
