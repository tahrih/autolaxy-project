/* AUTOLAXY admin area: dashboard, users & access, courses (with editor), coupons.
   Uses helpers that js/app.js exposes as window.AXapp. Every value from the server or a form goes through esc(). */
window.Admin = (function(){
  const A = () => window.AXapp;
  const esc = s => A().esc(s);
  const loc = () => window.I18N ? I18N.locale() : "en-GB";   // numbers and dates in the admin's language (js/i18n.js)
  const num = n => Number(n || 0).toLocaleString(loc());
  const day = t => t ? new Date(t * 1000).toLocaleDateString(loc(), { day:"numeric", month:"short", year:"numeric" }) : "—";
  const when = t => t ? new Date(t * 1000).toLocaleString(loc(), { day:"numeric", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit" }) : "—";   // date and time
  const ago = t => {
    if (!t) return "never";
    const d = Math.floor((Date.now()/1000 - t) / 86400);
    return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 30 ? `${d} days ago` : day(t);
  };
  /* A member's country is saved as its English name (js/app.js countrySelect): shown here in the admin's language. */
  let countryCodes = null;
  const country = name => {
    try {
      if (!countryCodes){
        countryCodes = new Map(); const en = new Intl.DisplayNames(["en"], { type:"region" }), A_ = 65;
        for (let i = 0; i < 26; i++) for (let j = 0; j < 26; j++){
          const c = String.fromCharCode(A_ + i, A_ + j), n = en.of(c);
          if (n && n !== c) countryCodes.set(n.toLowerCase(), c);
        }
      }
      const c = countryCodes.get(String(name).trim().toLowerCase());
      return c ? new Intl.DisplayNames([window.I18N ? I18N.lang : "en"], { type:"region" }).of(c) : name;
    } catch(e){ return name; }
  };
  let range = 30;

  function shell(tab, inner){
    const t = { dashboard:["Dashboard", "Visitors, what they are interested in, and who your members are."],
      users:["Users & access", "Everyone who has signed in, and who has full access."],
      courses:["Courses", "Create and publish your own courses."],
      learning:["Learner progress", "How far members get in each course, and where they stop."],
      coupons:["Coupons", "Codes that give members full access for a while."],
      messages:["Contact messages", "What visitors sent with the contact form."],
      approvals:["Approvals", "Courses, simulators, challenges and articles that editors ask you to publish."],
      requests:["My requests", "What you asked the admins to publish, and their answers."],
      pages:["Pages", "About, contact, legal texts and your own pages. Visitors find them in the top menu or at the bottom of every page."] }[tab];
    if (tab === "courses" && !A().isAdmin()) t[1] = "Write courses: an admin publishes them.";   // an editor (server/roles.py)
    A().setTitle(t[0]);
    A().render(A().head(t[0], t[1]) + `<div id="adm">${inner || `<p class="muted">Loading…</p>`}</div>`);
    return document.getElementById("adm");
  }
  const fail = (el, e) => { el.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; };

  /* ================================================================ editors' work and the admins' approval (server/roles.py)
     An editor saves drafts and asks to publish them; an admin publishes them (= approves) or sends them back with a note.
     Used by the courses here, js/admin-news.js, js/admin-sims.js and js/admin-challenges.js (window.AXflow). kind: course | sim | challenge | news */
  const FLOW_API = { course:"/api/admin/courses", sim:"/api/admin/sims", challenge:"/api/admin/challenges", news:"/api/admin/news" };
  const FLOW_NAME = { course:"course", sim:"simulator", news:"article" };
  const flow = {
    // the status of an item in a list: published, waiting for an admin, sent back, or a draft
    tag(kind, id, published){
      if (published) return `<span class="tag free">● Published</span>`;
      const a = A().approval(kind, id);
      if (a && a.state === "pending") return `<span class="tag warn" title="${esc(A().t("Asked by {0}", a.name || a.by))}">⏳ Waiting for approval</span>`;
      if (a && a.state === "changes") return `<span class="tag bad" title="${esc(a.note)}">↩ Sent back</span>`;
      return `<span class="tag">○ Draft</span>`;
    },
    // can the person change this item? (an editor: drafts only)
    canChange: published => A().isAdmin() || !published,
    // the banner of an editor page: who asked, the admins' note; the buttons are bound by bindBar
    bar(kind, id, published){
      const a = id && A().approval(kind, id), admin = A().isAdmin();
      if (!admin && published) return `<div class="notice appr-bar"><b>Published.</b> <span>Only an admin can change what is published.</span></div>`;
      if (!a) return admin ? "" : `<div class="notice appr-bar"><span>${esc(A().t(kind === "course" ? "You work on a draft: when it is ready, ask an admin to publish it." : kind === "sim" ? "You work on a draft simulator: when it is ready, ask an admin to publish it." : kind === "challenge" ? "You work on a draft challenge: when it is ready, ask an admin to publish it." : "You work on a draft article: when it is ready, ask an admin to publish it."))}</span></div>`;
      const when = day(a.at), who = a.name || a.by;
      if (a.state === "pending") return `<div class="notice appr-bar warn">${admin
        ? `<span>${esc(A().t("{0} asked to publish this on {1}.", who, when))}</span> <span>${esc(A().t("Check it, then publish it, or send it back with a note."))}</span> <button type="button" class="ghost small" data-sendback>Send back…</button>`
        : `<span>${esc(A().t("Waiting for an admin since {0}.", when))}</span> <span>You can still change it.</span>`}${flow.thread(a, admin)}</div>`;
      return `<div class="notice appr-bar bad"><b>${esc(A().t("Sent back by an admin on {0}:", day(a.nat)))}</b> <span translate="no" style="white-space:pre-wrap">${esc(a.note || "")}</span>
        ${admin ? "" : `<br><span class="small">Change it, then ask again.</span>`}</div>`;
    },
    // after a send-back: the admin's note and the editor's answer, side by side (what the admin decides on)
    thread(a, admin){
      if (!a || !a.reply) return "";
      return `<div class="rq-thread"><div><div class="small"><b>Note sent back:</b></div><div class="rq-note" translate="no">${esc(a.note || "")}</div></div>
        <div><div class="small"><b>${esc(admin ? A().t("{0} answered on {1}:", a.name || a.by, when(a.rat)) : A().t("Your answer:"))}</b></div>
        <div class="rq-note rq-reply" translate="no">${esc(a.reply)}</div></div></div>`;
    },
    bindBar(box, kind, id, after){
      const b = box && box.querySelector("[data-sendback]");
      if (b) b.onclick = () => flow.sendBack(kind, id, after);
    },
    // an editor asks the admins to publish the item (saved first by the page); after a send-back, with an answer to the note
    async ask(kind, id){
      await A().loadApprovals();
      const a = A().approval(kind, id);
      let reply = "";
      if (a && a.state === "changes"){ reply = await flow.answer(a); if (reply === null) return false; }
      try { await A().api("POST", FLOW_API[kind], { submit:id, reply }); await A().loadApprovals(); toast(A().t("Sent to the admins: they publish it or tell you what to change."));
        return true; }
      catch(e){ toast(e.message); return false; }
    },
    // the editor answers the admin's note before asking again: what they changed, or why not. The text, or null (cancelled).
    answer(a){
      return new Promise(done => {
        const d = document.createElement("dialog");
        d.className = "cm-dialog rp-dialog";
        d.setAttribute("aria-labelledby", "rpH");
        d.innerHTML = `<form method="dialog" id="rpF"><h2 id="rpH">Answer the admin</h2>
          <p class="small muted">${esc(A().t("{0} sent it back on {1} with this note:", a.nname || A().t("An admin"), when(a.nat)))}</p>
          <div class="rq-note" translate="no">${esc(a.note || "")}</div>
          <label for="rpN" style="margin-top:.9rem">Your answer</label>
          <p class="small muted" style="margin:.1rem 0 .4rem">Say what you changed, or why you did not change something. The admins read it before they decide.</p>
          <div class="rp-quick"><button type="button" class="rp-chip" data-fill>All the changes are made.</button></div>
          <textarea id="rpN" rows="4" maxlength="1000" required></textarea>
          <div class="row" style="margin-top:.8rem;justify-content:flex-end"><button type="button" class="ghost" id="rpNo">Cancel</button><button id="rpYes">Send and ask again</button></div></form>`;
        document.body.appendChild(d);
        let out = null;
        const box = d.querySelector("#rpN");
        d.addEventListener("close", () => { d.remove(); done(out); });
        d.querySelector("#rpNo").onclick = () => d.close();
        d.querySelector("[data-fill]").onclick = () => { box.value = A().t("All the changes are made.") + (box.value.trim() ? "\n" + box.value : ""); box.focus(); };
        d.querySelector("#rpF").onsubmit = e => {
          e.preventDefault();
          if (!box.value.trim()){ box.focus(); return; }
          out = box.value.trim(); d.close();
        };
        d.showModal(); box.focus();
      });
    },
    // an admin sends it back with a note (what to change)
    sendBack(kind, id, after){
      const d = document.createElement("dialog");
      d.className = "cm-dialog";
      d.innerHTML = `<form method="dialog" id="sbF"><h2>Send back to the editor</h2>
        <p class="small muted">${esc(A().t(kind === "course" ? "The course stays a draft. Tell the editor what to change:" : kind === "sim" ? "The simulator stays a draft. Tell the editor what to change:" : kind === "challenge" ? "The challenge stays a draft. Tell the editor what to change:" : "The article stays a draft. Tell the editor what to change:"))}</p>
        <label for="sbN" class="sr-only">What to change</label><textarea id="sbN" rows="4" maxlength="1000" required></textarea>
        <div class="row" style="margin-top:.8rem;justify-content:flex-end"><button type="button" class="ghost" id="sbNo">Cancel</button><button id="sbYes">Send back</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener("close", () => d.remove());
      d.querySelector("#sbNo").onclick = () => d.close();
      d.querySelector("#sbF").onsubmit = async e => {
        e.preventDefault();
        try { await A().api("POST", "/api/admin/approvals", { kind, id, note:d.querySelector("#sbN").value.trim() }); await A().loadApprovals();
          d.close(); toast(A().t("Sent back to the editor")); if (after) after(); }
        catch(err){ toast(err.message); }
      };
      d.showModal(); d.querySelector("#sbN").focus();
    }
  };
  window.AXflow = flow;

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
      const lab = i => { const d = new Date(series[i].date + "T00:00:00"); return d.toLocaleDateString(loc(), { day:"numeric", month:"short" }); };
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
        showTip(`<b>${esc(new Date(d.date + "T00:00:00").toLocaleDateString(loc(), { weekday:"short", day:"numeric", month:"short" }))}</b><br>${num(d.visitors)} visitors<br>${num(d.views)} page views`, e.clientX, e.clientY);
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
        <div class="bar-row" tabindex="0" data-tip="${esc(`<b${opts.own ? ' translate="no"' : ""}>${esc(r.label)}</b><br><span>${num(r.count)} ${opts.unit || ""}</span>${r.extra ? "<br><span>" + esc(r.extra) + "</span>" : ""}`)}">
          <span class="bar-label" title="${esc(r.label)}"${opts.own ? ' translate="no"' : ""}>${esc(r.label)}</span>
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
      <div class="small muted">${delta}${delta && sub ? " · " : ""}${sub ? `<span>${sub}</span>` : ""}</div></div>`;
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
      if ((m = p.match(/^\/sim\/([\w-]+)/))) return "Simulator: " + simName(m[1]);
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
        ${bars("Courses opened", d.courses.map(r => ({ label:courseName(r.key), count:r.count, extra:`${num(r.visitors)} different visitors` })), { unit:"opens", own:true })}
        ${bars("Simulators used", d.sims.map(r => ({ label:simName(r.key), count:r.count })), { unit:"sessions", own:true })}
        ${bars("News articles shared", (d.shared || []).map(r => ({ label:r.title || r.key, count:r.count })), { unit:"shares", sub:"Share buttons on the article pages", own:true })}
        ${bars("Shared on", (d.shareNets || []).map(r => ({ label:({ linkedin:"LinkedIn", x:"X", facebook:"Facebook", whatsapp:"WhatsApp", email:"E-mail", copy:"Link copied", more:"Device share menu" })[r.key] || r.key, count:r.count })), { unit:"shares" })}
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
      if (u.source === "coupon") return `<span class="tag premium">⭐ Coupon</span><div class="small muted">${u.until ? A().t("until {0}", day(u.until)) : "no end date"}</div>`;
      return `<span class="tag">Free</span>`;
    };
    // what the admins allowed: an ordinary member, read only, or an editor of some parts of this site (server/roles.py)
    const RIGHT_NAMES = { courses:"Courses", sims:"Simulators", challenges:"Challenges", news:"News" };
    const roleCell = u => {
      const r = u.access || { role:"member", rights:[] };
      const tag = r.role === "admin" ? `<span class="tag premium">Admin</span>`
        : r.role === "reader" ? `<span class="tag warn">📖 Read only</span>`
        : r.role === "editor" ? `<span class="tag free">✏️ Editor</span><div class="small muted">${r.rights.map(x => `<span>${RIGHT_NAMES[x]}</span>`).join(" · ")}</div>`
        : `<span class="small muted">Member</span>`;
      return tag + (r.role === "admin" ? "" : `<div><button type="button" class="linklike small" data-role="${esc(u.email)}">Change…</button></div>`);
    };
    const roleDialog = u => {
      const r = u.access || { role:"member", rights:[] }, d = document.createElement("dialog");
      d.className = "cm-dialog role-dialog";
      d.setAttribute("aria-labelledby", "rlH");
      const opt = (v, title, what) => `<label class="role-opt"><input type="radio" name="rl" value="${v}" ${r.role === v ? "checked" : ""}>
        <span><b>${title}</b><span class="small muted">${what}</span></span></label>`;
      d.innerHTML = `<form method="dialog" id="rlF"><h2 id="rlH">What this member can do</h2>
        <p class="small"><b translate="no">${esc(u.name || "")}</b> <span class="muted" translate="no">${esc(u.email)}</span></p>
        <fieldset class="role-opts"><legend class="sr-only">Role</legend>
          ${opt("member", "Member", "Learns, takes part in the community, comments and reviews.")}
          ${opt("reader", "📖 Read only", "Learns, uses the simulators and keeps private notes, but cannot post, comment, like or review.")}
          ${opt("editor", "✏️ Editor", "Also works in the admin site on the parts ticked below. Never publishes: an admin approves their work first.")}
          <div class="role-rights">${Object.entries(RIGHT_NAMES).map(([k, n]) =>
            `<label class="check"><input type="checkbox" name="rr" value="${k}" ${r.rights.includes(k) ? "checked" : ""}> <span>${n}</span></label>`).join("")}</div>
        </fieldset>
        <p class="small bad-text" id="rlErr" role="alert"></p>
        <div class="row" style="margin-top:.6rem;justify-content:flex-end"><button type="button" class="ghost" id="rlNo">Cancel</button><button id="rlYes">Save</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener("close", () => d.remove());
      const sync = () => { const ed = d.querySelector("[name=rl]:checked").value === "editor";
        d.querySelectorAll("[name=rr]").forEach(x => x.disabled = !ed); d.querySelector(".role-rights").classList.toggle("off", !ed); };
      d.querySelectorAll("[name=rl]").forEach(x => x.onchange = sync); sync();
      d.querySelector("#rlNo").onclick = () => d.close();
      d.querySelector("#rlF").onsubmit = async e => {
        e.preventDefault();
        const role = d.querySelector("[name=rl]:checked").value, rights = [...d.querySelectorAll("[name=rr]:checked")].map(x => x.value);
        try { data = await A().api("POST", "/api/admin/roles", { email:u.email, role, rights }); d.close(); toast(A().t("Saved")); draw(); }
        catch(err){ d.querySelector("#rlErr").textContent = err.message; }
      };
      d.showModal();
    };
    // an admin deletes a member's account for good: the same clean-up as when members delete their own (server.py delete_member)
    const delDialog = u => {
      const d = document.createElement("dialog");
      d.className = "cm-dialog del-dialog";
      d.setAttribute("aria-labelledby", "udH");
      d.innerHTML = `<form method="dialog" id="udF"><h2 id="udH">Delete this account?</h2>
        <p class="small"><b translate="no">${esc(u.name || "")}</b> <span class="muted" translate="no">${esc(u.email)}</span></p>
        <ul class="small"><li>Their profile, course progress, points, badges and notes</li><li>Their certificates: they can no longer be checked</li>
          <li>Their reviews; their full access and their role</li><li>Their community posts and news comments stay, shown as written by a deleted member</li></ul>
        <p class="small"><b>This cannot be undone.</b> <span>They can sign up again later as a new member.</span></p>
        <label for="udE" class="small">Type their e-mail address to confirm</label><input id="udE" type="email" autocomplete="off" required>
        <p class="small bad-text" id="udErr" role="alert"></p>
        <div class="row" style="margin-top:.6rem;justify-content:flex-end"><button type="button" class="ghost" id="udNo" autofocus>Cancel</button><button class="danger" id="udYes">Delete the account</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener("close", () => d.remove());
      d.querySelector("#udNo").onclick = () => d.close();
      d.querySelector("#udF").onsubmit = async e => {
        e.preventDefault();
        const err = d.querySelector("#udErr"), yes = d.querySelector("#udYes");
        if (d.querySelector("#udE").value.trim().toLowerCase() !== u.email.toLowerCase()){ err.textContent = A().t("The e-mail address does not match."); return; }
        yes.disabled = true;
        try {
          const r = await A().api("DELETE", "/api/admin/users?email=" + encodeURIComponent(u.email));
          data = r; d.close(); draw();
          toast(A().t("The account of {0} was deleted.", u.email));
          if (!r.supabase) alert(A().t("The account was deleted on AUTOLAXY, but its sign-in could not be removed from Supabase (service_role_key missing or Supabase unreachable). Remove the user in the Supabase dashboard too: Authentication › Users."));
        } catch(ex){ yes.disabled = false; err.textContent = ex.message; }
      };
      d.showModal();
    };
    const action = u => u.source === "admin" ? `<span class="small muted">set in config</span>`
      : u.source === "list" ? `<button class="ghost small" data-off="${esc(u.email)}">Remove full access</button>`
      : `<button class="small" data-on="${esc(u.email)}">${u.source === "coupon" ? "Make permanent" : "Give full access"}</button>`;
    const draw = () => {
      const list = data.users.filter(u => !q || [u.email, u.name, u.country, u.country && country(u.country), u.role, u.role && A().t(u.role)].join(" ").toLowerCase().includes(q));
      const full = data.users.filter(u => u.fullAccess).length;
      document.getElementById("uCount").textContent = `${num(data.users.length)} accounts · ${num(full)} with full access`;
      document.getElementById("uList").innerHTML = list.length ? `<div class="table-wrap"><table>
        <tr><th>Person</th><th>Signed in with</th><th>Profile</th><th>Last visit</th><th class="num">Visits</th><th>Access</th><th>Role</th><th></th></tr>
        ${list.map(u => `<tr>
          <td><div class="row" style="gap:.5rem;flex-wrap:nowrap">${u.picture ? `<img src="${esc(u.picture)}" alt="" width="28" height="28" referrerpolicy="no-referrer" style="border-radius:50%">` : `<span class="avatar-ph">${esc((u.name || u.email)[0].toUpperCase())}</span>`}
            <span><b translate="no">${esc(u.name || "—")}</b>${u.confirmed ? ` <span class="small" style="color:var(--green)" title="The member checked and confirmed their name">✓ name confirmed</span>` : u.role ? ` <span class="small muted" title="Has not confirmed their name yet: gets no certificate">not confirmed</span>` : ""}<br><span class="small muted" translate="no">${esc(u.email)}</span></span></div></td>
          <td>${u.provider ? esc(({ google:"Google", github:"GitHub", email:"E-mail", linkedin:"LinkedIn" })[u.provider] || u.provider) : `<span class="muted small">not signed in yet</span>`}</td>
          <td class="small">${[u.role, u.level].filter(Boolean).map(x => `<span>${esc(x)}</span>`).concat(u.country ? [`<span translate="no">${esc(country(u.country))}</span>`] : []).join(" · ") || `<span class="muted">—</span>`}</td>
          <td class="small"><span>${ago(u.last_seen)}</span>${u.first_seen ? `<div class="muted">${A().t("joined {0}", day(u.first_seen))}</div>` : ""}</td>
          <td class="num">${u.visits ? num(u.visits) : "—"}</td>
          <td>${accessCell(u)}</td>
          <td>${roleCell(u)}</td>
          <td style="text-align:right">${action(u)}${u.source === "admin" || !u.provider ? "" : `<div><button type="button" class="linklike small danger-text" data-udel="${esc(u.email)}">Delete account…</button></div>`}</td></tr>`).join("")}</table></div>`
        : `<p class="muted">${data.users.length ? "No account matches the search." : "No one has signed in yet."}</p>`;
      el.querySelectorAll("[data-on]").forEach(b => b.onclick = () => change("POST", b.dataset.on));
      el.querySelectorAll("[data-off]").forEach(b => b.onclick = () => { if (confirm(A().t("Remove full access for {0}?", b.dataset.off))) change("DELETE", b.dataset.off); });
      el.querySelectorAll("[data-role]").forEach(b => b.onclick = () => roleDialog(data.users.find(u => u.email === b.dataset.role)));
      el.querySelectorAll("[data-udel]").forEach(b => b.onclick = () => delDialog(data.users.find(u => u.email === b.dataset.udel)));
    };
    const change = async (method, email) => {
      try {
        data = method === "POST" ? await A().api("POST", "/api/admin/access", { email }) : await A().api("DELETE", "/api/admin/access?email=" + encodeURIComponent(email));
        toast(A().t(method === "POST" ? "{0} now has full access" : "Full access removed for {0}", email)); draw();
      } catch(e){ toast(e.message); }
    };
    try { data = await A().api("GET", "/api/admin/users"); } catch(e){ return fail(el, e); }
    el.innerHTML = `
      <div class="grid two" style="align-items:start">
        <form class="card" id="addF"><h3>Give full access by e-mail</h3>
          <p class="small muted">Works before the person has signed up: they are unlocked as soon as they sign in with this e-mail address (Google, GitHub or e-mail link).</p>
          <div class="row"><input id="addE" type="email" required placeholder="name@gmail.com" style="flex:1;min-width:12rem" aria-label="E-mail to give full access"><button>Give full access</button></div>
          <p class="small" id="addMsg"></p></form>
        <div class="card"><h3>Admins</h3><p class="small muted">Admins always have full access and see this area.</p>
          ${data.admins.map(a => `<span class="skill-chip" translate="no">${esc(a)}</span>`).join("")}</div>
      </div>
      <div class="row" style="justify-content:space-between;margin:1.2rem 0 .6rem">
        <input id="uQ" placeholder="Search name, e-mail, country or role" aria-label="Search accounts" style="max-width:22rem">
        <span class="small muted" id="uCount"></span>
      </div>
      <div class="card" id="uList" style="padding:.4rem"></div>`;
    document.getElementById("uQ").oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
    document.getElementById("addF").onsubmit = async e => {
      e.preventDefault(); const inp = document.getElementById("addE"), m = document.getElementById("addMsg");
      try { data = await A().api("POST", "/api/admin/access", { email:inp.value }); m.textContent = A().t("{0} now has full access", inp.value) + "."; m.style.color = "var(--green)"; inp.value = ""; draw(); }
      catch(err){ m.textContent = err.message; m.style.color = "var(--red)"; }
    };
    draw();
  }

  /* ================================================================ courses */
  const MAX_HOME = 8;   // the most courses (and news) on the home page; also datastore.MAX_HOME
  /* How the home page sets out n cards (js/app.js homeRows, same rule): up to 6 in rows of 3 (4 alone: one row of 4),
     7 and 8 in rows of 4: 6 = 3 + 3, 7 = 4 + 3, 8 = 4 + 4. Also used by js/admin-news.js. */
  const homeRows = n => { const per = n === 4 || n >= 7 ? 4 : 3, out = []; for (let i = n; i > 0; i -= per) out.push(Math.min(per, i)); return out; };
  window.AXhomeRows = homeRows;
  async function courses(){
    const el = shell("courses");
    let list, home, count;
    try { const r = await A().api("GET", "/api/admin/courses"); list = r.courses; home = r.home; count = r.homeCount || 6; } catch(e){ return fail(el, e); }
    if (!Array.isArray(home)) home = [];   // never picked: the home page shows the newest published courses
    // counts are those of the course's main version (the first language it has); every version is listed
    list = list.map(c => { const vs = c.versions || { en:c }, l = LANGS.map(x => x[0]).find(x => vs[x]) || Object.keys(vs)[0];
      return { ...c, title:vs[l].title, chapters:vs[l].chapters || [], langs:LANGS.map(x => x[0]).filter(x => vs[x]) }; });
    const lessons = c => c.chapters.reduce((n, ch) => n + ch.lessons.length, 0);
    const quizzes = c => c.chapters.reduce((n, ch) => n + (ch.quizzes || []).length, 0);
    const admin = A().isAdmin();   // an editor: no home page settings; drafts only; asks an admin to publish (AXflow)
    const asked = c => { const a = A().approval("course", c.id); return a && a.state === "pending"; };
    el.innerHTML = `
      <div class="row" style="justify-content:space-between;margin-bottom:1rem">
        <p class="muted" style="margin:0">${admin ? "Courses you create here appear in the Academy once published, for learners whose language has a version of the course. Drafts are only visible to admins."
          : "You write courses as drafts. When one is ready, ask an admin to publish it: it appears in the Academy once they approve it."}</p>
        <a class="btn" href="#/course/new">＋ New course</a>
      </div>
      ${list.length && admin ? `<div class="card home-pick" id="homePick"></div>` : ""}
      <div class="card" style="padding:.4rem">${list.length ? `<div class="table-wrap"><table>
        <tr><th>Course</th>${admin ? "<th>Home page</th>" : ""}<th>Status</th><th>Languages</th><th>Level</th><th>Access</th><th class="num">Chapters</th><th class="num">Lessons</th><th class="num">Quizzes</th><th>Updated</th><th></th></tr>
        ${list.map(c => `<tr>
          <td><b translate="no">${esc(c.icon)} ${esc(c.title)}</b><div class="small muted" translate="no">${esc(c.category)}</div></td>
          ${admin ? `<td><label class="home-check"><input type="checkbox" data-home="${esc(c.id)}"> <span class="small">Show</span></label></td>` : ""}
          <td>${flow.tag("course", c.id, c.published)}</td>
          <td>${c.langs.map(l => `<span class="tag" title="${esc(langName(l))}">${l.toUpperCase()}</span>`).join(" ")}</td>
          <td>${esc(c.level)}</td><td>${c.premium ? "Premium" : "Free"}</td>
          <td class="num">${c.chapters.length}</td><td class="num">${lessons(c)}</td><td class="num">${quizzes(c)}</td><td class="small">${day(c.updated)}</td>
          <td style="text-align:right;white-space:nowrap"><a class="btn ghost small" href="/#/course/${esc(c.id)}" target="_blank" rel="noopener">View ↗</a>
            <a class="btn small" href="#/course/${esc(c.id)}">${flow.canChange(c.published) ? "Edit" : "Open"}</a>
            ${!admin && !c.published && !asked(c) ? `<button class="small" data-ask="${esc(c.id)}">Ask to publish</button>` : ""}
            ${flow.canChange(c.published) ? `<button class="ghost small" data-del="${esc(c.id)}" data-t="${esc(c.title)}">Delete</button>` : ""}</td></tr>`).join("")}</table></div>`
        : `<p class="muted" style="padding:1rem">You have not created a course yet. <a href="#/course/new">Create the first one</a>.</p>`}</div>`;
    /* The courses of the home page: ticked in the table, ordered here (top = first on the home page). Saved at once. */
    const byId = id => list.find(c => c.id === id);
    /* What the home page shows: the picked courses that are published, then the newest published ones, up to the number. */
    const shown = () => {
      const picked = home.map(byId).filter(c => c && c.published);
      const newest = list.filter(c => c.published && !home.includes(c.id)).sort((a, b) => (b.created || 0) - (a.created || 0));
      return [...picked.map(c => ({ c, picked:true })), ...newest.map(c => ({ c }))].slice(0, count);
    };
    const preview = () => {
      const s = shown(); let i = 0;
      if (!s.length) return `<p class="small muted" style="margin:0">No published course yet: the home page shows no course section.</p>`;
      return `<div class="hp-prev" aria-label="How the home page sets them out">${homeRows(s.length).map(n => `<div class="hp-row">${s.slice(i, i += n).map(x =>
        `<span class="hp-card${x.picked ? " on" : ""}" title="${esc(x.c.title)}"><b>${esc(x.c.icon)}</b><span>${esc(x.c.title)}</span><small>${x.picked ? "picked" : "newest"}</small></span>`).join("")}</div>`).join("")}</div>
        ${s.length < count ? `<p class="small muted" style="margin:.4rem 0 0">Only ${s.length} published course${s.length > 1 ? "s" : ""}: the home page shows ${s.length > 1 ? "them all" : "it"}.</p>` : ""}`;
    };
    const drawHome = () => {
      const box = document.getElementById("homePick"); if (!box) return;
      const rows = homeRows(count).join(" + ");
      box.innerHTML = `<div class="row" style="justify-content:space-between;align-items:baseline">
          <h3 style="margin:0">🏠 Courses on the home page</h3>
          <label class="hp-count">Show <select id="homeCount" aria-label="Number of courses on the home page">${Array.from({ length:MAX_HOME }, (_, k) =>
            `<option value="${k + 1}" ${k + 1 === count ? "selected" : ""}>${k + 1}</option>`).join("")}</select> course${count > 1 ? "s" : ""}
            <span class="small muted">${count > 3 ? `(${rows} a row)` : "(one row)"}</span></label></div>
        <p class="small muted" style="margin:.3rem 0 .7rem">Pick up to ${count} course${count > 1 ? "s" : ""} to show first, with the menu below or by ticking them in the table, and arrange them here (the first is shown first). The other places get the newest published courses. Below the cards, the home page has a “See all courses” link to the Academy.</p>
        ${home.length ? `<ol class="home-list">${home.map((id, i) => { const c = byId(id); return `<li>
            <span><b>${esc(c.icon)} ${esc(c.title)}</b>${c.published ? "" : ` <span class="tag" title="Drafts are not shown on the home page">Draft: not shown</span>`}</span>
            <span class="row" style="gap:.3rem"><button type="button" class="ghost small" data-hmv="${i}" data-d="-1" ${i ? "" : "disabled"} aria-label="Move up">↑</button>
              <button type="button" class="ghost small" data-hmv="${i}" data-d="1" ${i < home.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button>
              <button type="button" class="ghost small" data-hrm="${esc(id)}" aria-label="Remove from the home page">✕</button></span></li>`; }).join("")}</ol>`
          : `<p class="small muted" style="margin:0">No course picked: the home page shows the newest published courses.</p>`}
        ${(() => { const rest = list.filter(c => !home.includes(c.id)), full = home.length >= count;
          return rest.length ? `<div class="home-add">
            <select id="homeAddSel" aria-label="Course to add to the home page" ${full ? "disabled" : ""}><option value="">${full ? `All ${count} places are picked: show more courses, or remove one` : "Choose a course to add…"}</option>
              ${rest.map(c => `<option value="${esc(c.id)}">${esc(c.icon)} ${esc(c.title)}${c.published ? "" : " (draft)"}</option>`).join("")}</select>
            <button type="button" id="homeAdd" disabled>＋ Add to the home page</button></div>` : ""; })()}
        <h4 class="hp-h">Preview</h4>${preview()}`;
      box.querySelector("#homeCount").onchange = e => saveCount(+e.target.value);
      const sel = box.querySelector("#homeAddSel"), add = box.querySelector("#homeAdd");
      if (sel){
        sel.onchange = () => { add.disabled = !sel.value; };
        add.onclick = () => { if (!sel.value || home.length >= count) return; home = [...home, sel.value]; saveHome(); };
      }
      el.querySelectorAll("[data-home]").forEach(x => { x.checked = home.includes(x.dataset.home); x.disabled = !x.checked && home.length >= count;
        x.title = x.disabled ? `The home page shows ${count} course${count > 1 ? "s" : ""}: all are picked` : ""; });
      box.querySelectorAll("[data-hmv]").forEach(b => b.onclick = () => { const i = +b.dataset.hmv, j = i + +b.dataset.d; [home[i], home[j]] = [home[j], home[i]]; saveHome(); });
      box.querySelectorAll("[data-hrm]").forEach(b => b.onclick = () => { home = home.filter(x => x !== b.dataset.hrm); saveHome(); });
    };
    const saveHome = async () => {
      const before = home.slice(); drawHome();
      try { home = (await A().api("POST", "/api/admin/courses", { home })).home; toast("Home page updated"); }
      catch(e){ home = before; toast(e.message); }   // not saved: show the list as it still is
      drawHome();
    };
    const saveCount = async n => {
      const cut = home.slice(n);
      if (cut.length && !confirm(`The home page will show ${n} course${n > 1 ? "s" : ""}: ${cut.map(id => "“" + byId(id).title + "”").join(", ")} will be taken off the picked list. Continue?`)){ drawHome(); return; }
      try { const r = await A().api("POST", "/api/admin/courses", { homeCount:n }); count = r.homeCount; if (Array.isArray(r.home)) home = r.home; toast("Home page updated"); }
      catch(e){ toast(e.message); }
      drawHome();
    };
    el.querySelectorAll("[data-home]").forEach(x => x.onchange = () => {
      home = x.checked ? [...home, x.dataset.home].slice(0, count) : home.filter(id => id !== x.dataset.home); saveHome();
    });
    drawHome();
    el.querySelectorAll("[data-ask]").forEach(b => b.onclick = async () => { b.disabled = true; if (await flow.ask("course", b.dataset.ask)) courses(); else b.disabled = false; });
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
    const pct = (a, b) => b ? (a / b).toLocaleString(loc(), { style:"percent" }) : "—";
    const draw = () => {
      const c = d.courses.find(x => key(x) === learnSel);
      const max = Math.max(1, ...c.items.map(i => i.done));
      el.innerHTML = `
        <div class="row" style="justify-content:space-between;margin-bottom:1rem">
          <label class="row" style="margin:0;gap:.5rem">Course <select id="lnSel" style="width:auto;max-width:32rem">${d.courses.map(x =>
            `<option translate="no" value="${esc(key(x))}" ${key(x) === learnSel ? "selected" : ""}>${esc(x.icon)} ${esc(x.title)} · ${esc(langIn(x.lang))}${x.published ? "" : " " + esc(A().t("(draft)"))}</option>`).join("")}</select></label>
          <span class="small muted"><span>${A().t(d.learners === 1 ? "{0} member has saved progress." : "{0} members have saved progress.", num(d.learners))}</span> <span>A lesson counts once marked complete; a quiz once passed (70%).</span></span>
        </div>
        <div class="stats">
          ${tile("Learners who started", c.started, undefined, A().t("{0} active in the last 30 days", num(c.active)))}
          ${tile("Finished (certificate)", c.finished, undefined, A().t("{0} of those who started", pct(c.finished, c.started)))}
          ${tile("Certificates issued", c.certificates, undefined, c.examAvg != null ? A().t("average exam score {0}", c.examAvg.toLocaleString(loc(), { style:"percent" })) : "no exam scores yet")}
          ${tile("Rating", c.rating ? c.rating.avg : 0, undefined, c.rating ? A().t(c.rating.count === 1 ? "{0} review (all languages)" : "{0} reviews (all languages)", num(c.rating.count)) : "no reviews yet")}
        </div>
        <div class="card viz-card" style="margin-top:1rem">
          <h3>Where learners get to</h3>
          <p class="small muted" style="margin-top:-.4rem">Bars: learners who completed each step. “Stopped here”: learners without a certificate whose last completed step is this one.</p>
          ${c.items.length ? `<div class="table-wrap"><table class="learn-table">
            <tr><th>Step</th><th style="width:40%">Completed by</th><th class="num">Quiz attempts</th><th class="num">Pass rate</th><th class="num">Stopped here</th></tr>
            ${c.items.map((it, i) => `<tr${it.stopped && it.stopped === Math.max(...c.items.map(x => x.stopped)) ? ` class="hot"` : ""}>
              <td><span class="small muted">${A().t(it.kind === "quiz" ? "Chapter {0} · 📝 quiz" : "Chapter {0} · lesson", it.chapter)}</span><br><span translate="no">${esc(it.title)}</span></td>
              <td><div class="bar-track" title="${esc(A().t("{0} of {1} learners", num(it.done), num(c.started)))}"><span class="bar" style="width:max(2px, calc(${(it.done / max * 100).toFixed(1)}% - 3rem))"></span><span class="bar-val">${num(it.done)} <span class="muted small">(${pct(it.done, c.started)})</span></span></div></td>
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
  const blankVersion = () => ({ title:"", bio:"", desc:"", chapters:[blankChapter()], exam:[] });   // exam: the admin's own final exam, optional
  /* Languages a course can be written in. Learners only see the versions that exist: nothing is machine-translated. */
  const LANGS = [["en", "English", "🇬🇧"], ["es", "Español", "🇪🇸"], ["fr", "Français", "🇫🇷"], ["de", "Deutsch", "🇩🇪"]];
  const langName = l => (LANGS.find(x => x[0] === l) || [l, l])[1];
  // a language named in the admin's language ("alemán", "German"…), for messages and statistics
  const langIn = l => { try { return new Intl.DisplayNames([window.I18N ? I18N.lang : "en"], { type:"language" }).of(l) || l; } catch(e){ return langName(l); } };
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
    const root = path => ["title", "bio", "desc", "chapters", "exam"].includes(path.split(".")[0]) ? V : c;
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
          <button type="button" class="ghost" id="ceCert" title="See the certificate learners get, with the title of the course">🎓 Certificate</button>
          <button type="button" class="ghost" id="ceSave">Save</button>
          <button type="button" id="cePub"></button>
        </div>
        <div id="ceMsg" class="small" role="status"></div>
        <div id="ceAppr" class="appr-box"></div>
      </div>
      <div class="ce-langs" id="ceLangs" role="tablist" aria-label="Course language"></div>
      <div class="ce-grid">
        <nav class="card ce-outline" id="ceOutline" aria-label="Course outline"></nav>
        <section id="cePane" class="ce-pane"></section>
      </div>`);

    function status(){
      document.getElementById("ceTitle").textContent = `${c.icon || ""} ${V.title || "New course"}`.trim();
      document.getElementById("ceStatus").innerHTML = `${flow.tag("course", origId, c.published)}
        ${dirty ? `<span class="unsaved">Unsaved changes</span>` : `<span class="muted">All changes saved</span>`}`;
      const pub = document.getElementById("cePub"), admin = A().isAdmin(), a = origId && A().approval("course", origId);
      // an editor never publishes: "Ask to publish" (saves the draft first); a published course is not theirs to change
      pub.textContent = admin ? (c.published ? "Move to drafts" : a && a.state === "pending" ? "Approve and publish" : "Publish")
        : a && a.state === "pending" && !dirty ? "Waiting for approval" : a ? "Ask again" : "Ask to publish";
      pub.className = c.published ? "ghost" : "";
      pub.hidden = !admin && c.published;
      pub.disabled = !admin && !!a && a.state === "pending" && !dirty;
      document.getElementById("ceSave").hidden = !flow.canChange(c.published);
      const box = document.getElementById("ceAppr");
      box.innerHTML = flow.bar("course", origId, c.published);
      flow.bindBar(box, "course", origId, status);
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
          <label>Bio in ${esc(langName(lang))} <span class="muted small">(one or two sentences, on the course card and under the title of the course page)</span><textarea data-p="bio" rows="2" maxlength="160" placeholder="e.g. Learn how cars see the road, from sensors to safety.">${esc(V.bio)}</textarea></label>
          <p class="small muted ce-count" data-count="bio"></p>
          <label>Description in ${esc(langName(lang))} <span class="muted small">(the full presentation, on the course page only; leave an empty line between paragraphs)</span><textarea data-p="desc" rows="7" maxlength="3000">${esc(V.desc)}</textarea></label>
          <p class="small muted ce-count" data-count="desc"></p>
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
      // "42 / 160 characters" under the bio and the description
      p.querySelectorAll("[data-count]").forEach(out => {
        const inp = p.querySelector(`[data-p="${out.dataset.count}"]`);
        const show = () => { out.textContent = `${inp.value.length} / ${inp.maxLength} characters`; };
        inp.addEventListener("input", show); show();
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
    const toServer = v => ({ title:v.title, bio:v.bio, desc:v.desc, exam:v.exam.map(questionOut), chapters: v.chapters.map(ch => ({ title:ch.title, lessons:ch.lessons.map(l => ({ title:l.title, html:l.html })),
      quizzes: ch.quizzes.map(qz => ({ title:qz.title, questions: qz.questions.map(questionOut) })) })) });
    const fromServer = v => ({ title:v.title, bio:v.bio || "", desc:v.desc || "", exam:(v.exam || []).map(questionIn), chapters:(v.chapters || []).map(ch => ({ title:ch.title, lessons:ch.lessons.map(l => ({ title:l.title, html:l.html || "" })),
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
      // a published course is about to change: announce it in News & Announcements? (server: community.course_changes)
      let announce = false;
      if (publish){
        m.textContent = "Checking what changed…"; m.className = "small";
        try {
          const pv = (await A().api("POST", "/api/admin/courses", { ...body, preview:true })).preview;
          if (pv){
            const v0 = versions.en || Object.values(versions)[0];
            const ans = await AdminCommunity.askAnnounce({ kind:"course", event:pv.event, name:v0.title, desc:v0.bio, items:pv.items,
              told:pv.told, id:origId || "c-" + c.id, publishing:!c.published });
            if (!ans){ m.textContent = "Not saved."; btns.forEach(b => b.disabled = false); return false; }
            announce = ans === "yes";
          }
        } catch(err){ m.textContent = err.message; m.className = "small bad-text"; btns.forEach(b => b.disabled = false); return false; }
      }
      m.textContent = "Saving…"; m.className = "small";
      try {
        const r = await A().api("POST", "/api/admin/courses", { ...body, announce });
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
        await Promise.all([A().loadCourses(), A().loadApprovals()]);
        const langsNow = Object.keys(c.versions).map(langName).join(", ");
        m.textContent = (r.course.published ? `Saved. The course is live in the Academy (${langsNow}) with all its chapters.` : A().isAdmin() ? `Saved as a draft (${langsNow}). Only admins can see it.` : `Saved as a draft (${langsNow}).`)
          + (r.announced ? " Announced in News & Announcements." : "");
        m.className = "small ok-text";
        render();
        return true;
      } catch(err){ m.textContent = err.message; m.className = "small bad-text"; return false; }
      finally { btns.forEach(b => b.disabled = false); }
    }
    /* The certificate learners get, for each language version (sample name, today's date): the admin checks that the
       course title fits the template. Shown before publishing, with "publish" as the last step. */
    function certPreview(publishing){
      commit();
      const langs = LANGS.map(l => l[0]).filter(l => c.versions[l] && c.versions[l].title.trim());
      if (!langs.length){ const m = document.getElementById("ceMsg"); m.textContent = "Give the course a title first: it is printed on the certificate."; m.className = "small bad-text"; return; }
      let at = langs.includes(lang) ? lang : langs[0];
      const dlg = document.createElement("dialog"); dlg.className = "rte-dialog cert-dialog"; dlg.setAttribute("aria-labelledby", "cpH");
      const draw = () => {
        const v = c.versions[at], title = v.title.trim(), n = title.length;
        const fit = n > 95 ? ["bad-text", "very long: it is printed in a much smaller font. A shorter title would read better."]
          : n > 60 ? ["warn-text", "long: it is printed in a smaller font, on up to two lines."] : ["ok-text", "it fits at full size."];
        dlg.innerHTML = `<h3 id="cpH">${publishing ? "Check the certificate before publishing" : "Certificate preview"}</h3>
          <p class="small muted" style="margin-top:0">What a learner gets after finishing this course: sample name and today's date. It prints on one A4 page, in landscape.${langs.length > 1 ? " Each language version has its own title." : ""}</p>
          ${langs.length > 1 ? `<div class="row cp-langs" role="group" aria-label="Language version">${langs.map(l => `<button type="button" class="small ${l === at ? "" : "ghost"}" data-cl="${l}" aria-pressed="${l === at}">${esc(langName(l))}</button>`).join("")}</div>` : ""}
          <div class="cp-sheet">${AXCert.html({ name:"Alex Morgan", title, level:c.level,
            date:new Date().toLocaleDateString("en-GB", { day:"numeric", month:"long", year:"numeric" }), hours:c.hours, id:"AX-SAMP-LE00", link:location.origin + "/#/verify/AX-SAMP-LE00" })}</div>
          <p class="small ${fit[0]}" style="margin:.6rem 0"><b>Title: ${n} characters</b> — ${fit[1]}</p>
          <div class="row" style="justify-content:flex-end;gap:.5rem">
            <button type="button" class="ghost" id="cpPrint">🖨 Print a test page</button>
            <button type="button" class="ghost" id="cpClose">${publishing ? "Cancel" : "Close"}</button>
            ${publishing ? `<button type="button" id="cpPub">The certificate looks right: publish</button>` : ""}
          </div>`;
        dlg.querySelectorAll("[data-cl]").forEach(b => b.onclick = () => { at = b.dataset.cl; draw(); dlg.querySelector(`[data-cl="${at}"]`).focus(); });
        dlg.querySelector("#cpPrint").onclick = () => { if (!AXCert.print(dlg.querySelector(".cert-wrap"))) alert("The browser blocked the print window. Allow pop-ups for this site and try again."); };
        dlg.querySelector("#cpClose").onclick = () => dlg.close();
        if (publishing) dlg.querySelector("#cpPub").onclick = () => { dlg.close(); save(true); };
      };
      draw();
      dlg.addEventListener("close", () => { dlg.remove(); document.getElementById(publishing ? "cePub" : "ceCert").focus(); });
      document.body.appendChild(dlg); dlg.showModal();
    }
    document.getElementById("ceCert").onclick = () => certPreview(false);
    document.getElementById("ceSave").onclick = () => save(c.published);
    document.getElementById("cePub").onclick = async () => {
      if (!A().isAdmin()){   // an editor: save the draft, then ask an admin to publish it
        if (await save(false) && await flow.ask("course", origId)) status();
        return;
      }
      if (c.published){ if (confirm("Move this course to drafts? Learners will no longer see it.")) save(false); return; }
      certPreview(true);   // publishing: the certificate is checked first
    };
    // Preview opens the course on the platform in the language being edited
    document.getElementById("cePreview").onclick = async () => {
      if (!flow.canChange(c.published)){ window.open(`/#/course/${origId}?lang=${lang}`, "_blank", "noopener"); return; }   // nothing to save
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
          <td><span class="mono"><b>${esc(c.code)}</b></span> <button type="button" class="ghost small" data-copy="${esc(c.code)}" aria-label="${esc(A().t("Copy {0}", c.code))}">Copy</button></td>
          <td>${c.days ? A().t(c.days === 1 ? "{0} day of full access" : "{0} days of full access", num(c.days)) : "Full access, no end date"}</td>
          <td class="num">${c.uses.length ? `<button type="button" class="linklike" data-who="${esc(c.code)}">${num(c.uses.length)}</button>` : "0"}${c.max_uses ? ` / ${num(c.max_uses)}` : ""}</td>
          <td>${c.expires ? esc(new Date(c.expires + "T00:00").toLocaleDateString(loc(), { day:"numeric", month:"short", year:"numeric" })) : `<span class="muted">no limit</span>`}</td>
          <td><span class="tag ${s === "Active" ? "free" : ""}">${i} <span>${s}</span></span></td>
          <td class="small" translate="no">${esc(c.note)}</td>
          <td style="text-align:right;white-space:nowrap"><button type="button" class="ghost small" data-tog="${esc(c.code)}" data-on="${c.active ? 0 : 1}">${c.active ? "Pause" : "Resume"}</button>
            <button type="button" class="ghost small" data-del="${esc(c.code)}">Delete</button></td></tr>
          <tr id="who-${esc(c.code)}" hidden><td colspan="7" class="small" translate="no">${c.uses.map(u => `${esc(u.email)} <span class="muted">· ${day(u.at)}</span>`).join("<br>")}</td></tr>`; }).join("")}</table></div>`
        : `<p class="muted" style="padding:1rem">No coupons yet. Create one with the form above.</p>`;
      el.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => toast(A().t("Copied {0}", b.dataset.copy)), () => toast(b.dataset.copy)));
      el.querySelectorAll("[data-who]").forEach(b => b.onclick = () => { const r = document.getElementById("who-" + b.dataset.who); r.hidden = !r.hidden; });
      el.querySelectorAll("[data-tog]").forEach(b => b.onclick = async () => {
        try { list = (await A().api("POST", "/api/admin/coupons", { code:b.dataset.tog, toggle:b.dataset.on === "1" })).coupons; draw(); } catch(e){ toast(e.message); }
      });
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
        if (!confirm(A().t("Delete coupon {0}? People who already redeemed it keep their access until it ends.", b.dataset.del))) return;
        try { list = (await A().api("DELETE", "/api/admin/coupons?code=" + encodeURIComponent(b.dataset.del))).coupons; toast(A().t("Coupon deleted")); draw(); } catch(e){ toast(e.message); }
      });
    };
    el.innerHTML = `
      <form class="card" id="cpNew" style="max-width:52rem"><h3>Create a coupon</h3>
        <p class="small muted">A signed-in member types the code on the Pricing or Profile page and gets full access — every course, simulator and unlimited AI — for the time you choose.</p>
        <div class="form-grid">
          <label>Code<span class="row" style="gap:.4rem;flex-wrap:nowrap"><input id="cCode" required maxlength="24" pattern="[A-Za-z0-9\\-]{3,24}" style="text-transform:uppercase;flex:1;min-width:0;width:auto" placeholder="e.g. STUDENT2027"><button type="button" class="ghost small" id="cGen" style="flex:0 0 auto">Generate</button></span></label>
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
        m.textContent = A().t("Coupon {0} created.", f.cCode.value.toUpperCase()); m.style.color = "var(--green)"; f.cCode.value = ""; f.cNote.value = ""; draw();
      } catch(err){ m.textContent = err.message; m.style.color = "var(--red)"; }
    };
    draw();
  }

  /* ================================================================ approvals: what editors ask the admins to publish
     Admins: #/approvals (waiting, sent back, answered). Editors: #/requests, their own requests and the admins' answers.
     ?k=<kind>:<id> (the link of a notification, js/notify.js) shows that request first and marks it. */
  const RQ_KIND = { course:["🎓", "Course", "#/course/"], sim:["🖥️", "Simulator", "#/sim/"], challenge:["🏆", "Challenge", "#/challenge/"], news:["📰", "Article", "#/article/"] };
  const rqKey = () => new URLSearchParams(location.hash.split("?")[1] || "").get("k") || "";
  // the steps of a request, oldest first: asked, sent back (with the note), approved, deleted
  function rqLog(a, mine){
    const who = l => l.name && l.name !== "—" ? l.name : A().t("An admin");
    const line = l => {
      const txt = l.what === "asked" && l.note ? (mine ? A().t("You answered and asked again") : A().t("{0} answered and asked again", who(l)))
        : l.what === "asked" ? (mine ? A().t("You asked to publish it") : A().t("{0} asked to publish it", who(l)))
        : l.what === "back" ? A().t("{0} sent it back", who(l))
        : l.what === "approved" ? A().t("{0} approved and published it", who(l))
        : A().t("{0} deleted it", who(l));
      return `<li class="rq-step is-${esc(l.what)}"><span class="small muted">${esc(when(l.t))}</span> <span class="rq-what">${esc(txt)}</span>${l.note
        ? `<div class="rq-note${l.what === "asked" ? " rq-reply" : ""}" translate="no">${esc(l.note)}</div>` : ""}</li>`;
    };
    return (a.log || []).length ? `<details class="rq-log"><summary class="small">${esc(A().t("History ({0})", a.log.length))}</summary><ol>${a.log.map(line).join("")}</ol></details>` : "";
  }
  const rqState = a => a.state === "pending" ? `<span class="tag warn">⏳ Waiting for approval</span>`
    : a.state === "changes" ? `<span class="tag bad">↩ Sent back</span>`
    : a.state === "approved" ? `<span class="tag free">✓ Approved</span>` : `<span class="tag">🗑 Deleted</span>`;
  // the marked request (a notification's link): in view, its history open
  function rqMark(el){
    const k = rqKey();
    const hit = k && [...el.querySelectorAll("[data-k]")].find(r => r.dataset.k === k);
    if (!hit) return;
    hit.classList.add("rq-hit");
    const d = hit.querySelector("details"); if (d) d.open = true;
    setTimeout(() => hit.scrollIntoView({ block:"center", behavior:"smooth" }), 50);
  }

  async function approvals(){
    const el = shell("approvals");
    let list;
    try { list = await A().loadApprovals(); } catch(e){ return fail(el, e); }
    const draw = () => {
      const wait = list.filter(a => a.state === "pending"), back = list.filter(a => a.state === "changes"),
        done = list.filter(a => a.state === "approved" || a.state === "deleted").slice(0, 40);
      const row = a => `<tr data-k="${esc(a.kind + ":" + a.id)}">
          <td><span class="small muted">${RQ_KIND[a.kind][0]} <span>${RQ_KIND[a.kind][1]}</span></span><br><b translate="no">${esc(a.icon)} ${esc(a.title)}</b>${rqLog(a, false)}</td>
          <td><b translate="no">${esc(a.name || "—")}</b><div class="small muted" translate="no">${esc(a.by)}</div></td>
          <td class="small">${esc(when(a.at))}</td>
          <td class="small">${rqState(a)}${a.state === "pending" && a.reply ? flow.thread(a, true) : a.state === "changes" ? `<div class="rq-note" translate="no">${esc(a.note)}</div>`
            : a.state !== "pending" ? `<div class="muted"><span translate="no">${esc(a.nname || "—")}</span> · <span>${esc(when(a.nat))}</span></div>` : ""}</td>
          <td style="text-align:right;white-space:nowrap">${a.gone ? "" : `<a class="btn small${a.state === "pending" ? "" : " ghost"}" href="${RQ_KIND[a.kind][2]}${esc(a.id)}">${a.state === "pending" ? "Open to check" : "Open"}</a>`}
            ${a.state === "pending" ? `<button type="button" class="ghost small" data-back="${esc(a.kind)}" data-id="${esc(a.id)}">Send back…</button>` : ""}</td></tr>`;
      const table = (rows, third) => `<div class="table-wrap"><table><tr><th>What</th><th>Editor</th><th>${third}</th><th>Status</th><th></th></tr>${rows.map(row).join("")}</table></div>`;
      el.innerHTML = `
        <div class="card"><h3>Waiting for you</h3>
          <p class="small muted">Open each one and check it. Publishing it is your approval; or send it back with what to change.</p>
          ${wait.length ? table(wait, "Asked on") : `<p class="muted" style="margin:0">Nothing waits for your approval.</p>`}</div>
        ${back.length ? `<div class="card" style="margin-top:1rem"><h3>Sent back to the editors</h3>
          <p class="small muted">The editor was told. When they ask again, it comes back to “Waiting for you”.</p>${table(back, "Asked on")}</div>` : ""}
        ${done.length ? `<div class="card" style="margin-top:1rem"><h3>Answered requests</h3>${table(done, "Asked on")}</div>` : ""}
        <p class="small muted" style="margin-top:1rem"><span>Editors are given in Users & access: they work on drafts only, and only in the parts you allow them.</span> <span>You get a notification (the bell) when one of them asks.</span></p>`;
      el.querySelectorAll("[data-back]").forEach(b => b.onclick = () => flow.sendBack(b.dataset.back, b.dataset.id, async () => { list = await A().loadApprovals(); draw(); }));
      rqMark(el);
    };
    draw();
  }

  // an editor: what they asked, and what the admins answered (the sent-back ones first: they have something to do)
  async function requests(){
    const el = shell("requests");
    let list;
    try { list = (await A().loadApprovals()).filter(a => a.mine); } catch(e){ return fail(el, e); }
    const back = list.filter(a => a.state === "changes"), wait = list.filter(a => a.state === "pending"),
      done = list.filter(a => a.state === "approved" || a.state === "deleted");
    const item = a => {
      const k = RQ_KIND[a.kind], admin = a.nname || A().t("An admin");
      const say = a.state === "changes" ? A().t("Sent back by {0} on {1}.", admin, when(a.nat))
        : a.state === "pending" ? A().t("Asked on {0}. An admin checks it, then publishes it or sends it back.", when(a.at))
        : a.state === "approved" ? A().t("Approved and published by {0} on {1}.", admin, when(a.nat))
        : A().t("Deleted by {0} on {1}.", admin, when(a.nat));
      const open = a.gone ? "" : a.state === "changes" ? `<a class="btn ghost small" href="${k[2]}${esc(a.id)}">Open to change</a><button type="button" class="small" data-answer="${esc(a.kind)}" data-id="${esc(a.id)}">Answer and ask again…</button>`
        : `<a class="btn ghost small" href="${k[2]}${esc(a.id)}">Open</a>`;
      return `<article class="rq-item is-${esc(a.state)}" data-k="${esc(a.kind + ":" + a.id)}">
        <div class="rq-top"><div><span class="small muted">${k[0]} <span>${k[1]}</span></span>
          <h4 translate="no">${esc(a.icon)} ${esc(a.title)}</h4></div><div class="row">${rqState(a)}${open}</div></div>
        <p class="small" style="margin:.3rem 0 0">${esc(say)}</p>
        ${a.state === "changes" ? `<div class="rq-note" translate="no">${esc(a.note)}</div>
          <p class="small muted" style="margin:.4rem 0 0">Make the changes in the editor, then answer the note. You can also explain why you did not change something.</p>` : ""}
        ${a.state === "pending" ? flow.thread(a, false) : ""}
        ${rqLog(a, true)}</article>`;
    };
    const part = (title, sub, rows) => rows.length ? `<section class="card rq-part"><h3>${title} <span class="tag">${rows.length}</span></h3>${sub ? `<p class="small muted">${sub}</p>` : ""}${rows.map(item).join("")}</section>` : "";
    el.innerHTML = list.length ? part("Sent back to you", "An admin asks you to change something before publishing it.", back)
        + part("Waiting for an admin", "", wait) + part("Answered requests", "", done)
        + `<p class="small muted" style="margin-top:1rem">You get a notification (the bell) when an admin answers.</p>`
      : `<div class="card"><p class="muted" style="margin:0">You have not asked to publish anything yet. Write a draft, then press “Ask to publish” in its editor.</p></div>`;
    el.querySelectorAll("[data-answer]").forEach(b => b.onclick = async () => { if (await flow.ask(b.dataset.answer, b.dataset.id)) requests(); });
    rqMark(el);
  }

  /* ================================================================ contact messages */
  function unread(list){
    const n = list.filter(m => !m.read).length, el = document.getElementById("msgNew");
    if (el){ el.hidden = !n; el.textContent = n; el.title = A().t("{0} unread", n); }
  }
  async function messages(){
    const el = shell("messages");
    let list;
    try { list = (await A().api("GET", "/api/admin/messages")).messages; } catch(e){ return fail(el, e); }
    const draw = () => {
      unread(list);
      el.innerHTML = list.length ? list.map(m => `<article class="card msg-card ${m.read ? "" : "new"}">
        <div class="row" style="justify-content:space-between"><div><b translate="no">${esc(m.name)}</b> <a href="mailto:${esc(m.email)}" translate="no">${esc(m.email)}</a> ${m.read ? "" : `<span class="tag free">Unread</span>`}
          <div class="small muted"><span>${esc(m.topic)}</span> · <span translate="no">${esc(langIn(m.lang))}</span> · <span>${day(m.t)}</span></div></div>
          <div class="row"><a class="btn small" href="mailto:${esc(m.email)}?subject=${encodeURIComponent("Re: " + m.topic + " (AUTOLAXY)")}">Reply by e-mail</a>
            <button type="button" class="ghost small" data-read="${esc(m.id)}" data-v="${m.read ? 0 : 1}">${m.read ? "Mark as unread" : "Mark as read"}</button>
            <button type="button" class="ghost small" data-del="${esc(m.id)}">Delete</button></div></div>
        <p style="white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink);margin-bottom:0" translate="no">${esc(m.text)}</p></article>`).join("")
        : `<div class="card"><p class="muted" style="margin:0 0 .6rem">No messages yet. They arrive here when a visitor uses the contact form.</p><a class="btn ghost small" href="/contact.html" target="_blank" rel="noopener">Open the contact page ↗</a></div>`;
      el.querySelectorAll("[data-read]").forEach(b => b.onclick = async () => {
        try { list = (await A().api("POST", "/api/admin/messages", { id:b.dataset.read, read:b.dataset.v === "1" })).messages; draw(); } catch(e){ toast(e.message); }
      });
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
        if (!confirm(A().t("Delete this message? This cannot be undone."))) return;
        try { list = (await A().api("DELETE", "/api/admin/messages?id=" + encodeURIComponent(b.dataset.del))).messages; toast(A().t("Message deleted")); draw(); } catch(e){ toast(e.message); }
      });
    };
    draw();
  }

  /* ================================================================ information pages (about, contact, privacy… and new ones) */
  /* Where a page is shown: "top" = the top menu, a footer column's id, or "" = in no menu (only its address). */
  const DEFAULT_COLUMNS = [{ id:"company", names:{ en:"Company" } }, { id:"legal", names:{ en:"Legal" } }];
  const placesOf = cols => [["top", "Top menu"], ...cols.map(c => [c.id, "Footer › " + (c.names.en || c.id)]), ["", "No menu (only its address)"]];
  const pageTitle = p => (p.versions.en || Object.values(p.versions)[0] || {}).title || p.id;
  async function loadPages(){
    const r = await A().api("GET", "/api/admin/pages");
    return { list:r.pages || [], missing:r.missing || [], columns:r.columns || DEFAULT_COLUMNS, menu:r.menu || [], old:!r.menu };
  }
  async function pages(){
    const el = shell("pages");
    let list, missing, columns, menu, old;
    try { ({ list, missing, columns, menu, old } = await loadPages()); } catch(e){ return fail(el, e); }
    let cols = JSON.parse(JSON.stringify(columns)), colsDirty = false;   // the columns being edited
    const NEEDED = { privacy:"Google AdSense asks for a privacy policy. ", contact:"Google AdSense asks for a way to contact you. " };
    const take = r => { list = r.pages || list; missing = r.missing || missing; menu = r.menu || menu; if (r.columns){ columns = r.columns; if (!colsDirty) cols = JSON.parse(JSON.stringify(columns)); } };
    /* The order of the list is the order in the menus: a page moves among the pages of the same place. */
    const arrange = async (next, msg) => {
      el.querySelectorAll("#pgPlaces button, #pgPlaces select").forEach(b => b.disabled = true);
      try { take(await A().api("POST", "/api/admin/pages", { arrange: next.map(p => ({ id:p.id, group:p.group })) })); toast(msg); }
      catch(e){ toast(e.message); }
      draw();
    };
    /* Top menu: the platform's links and the pages placed there, sorted together (first = leftmost), saved as a list of keys. */
    const NAV = { "#academy":"Academy", "#simulators":"Simulators", "#news":"News", "#community":"Community", "#ai":"AI Assistant",
      "#jobs":"Jobs", "#challenges":"Challenges", "#pricing":"Pricing" };
    const arrows = (attr, key, label, i, n) => `<td style="white-space:nowrap"><button type="button" class="ghost small" ${attr}="${esc(key)}:-1" ${i ? "" : "disabled"} aria-label="Move ${esc(label)} ${attr === "data-tmv" ? "left" : "up"}">↑</button>
        <button type="button" class="ghost small" ${attr}="${esc(key)}:1" ${i < n - 1 ? "" : "disabled"} aria-label="Move ${esc(label)} ${attr === "data-tmv" ? "right" : "down"}">↓</button></td>`;
    const navRow = (k, i, n) => `<tr class="pg-nav">${arrows("data-tmv", k, NAV[k], i, n)}
      <td><b>${esc(NAV[k])}</b><br><span class="small muted">platform link · /#/${esc(k.slice(1))}</span></td>
      <td class="muted small">all</td><td class="small muted">Top menu (always)</td><td><span class="tag free">● Shown</span></td><td></td>
      <td style="text-align:right"><a class="btn ghost small" href="/#/${esc(k.slice(1))}" target="_blank" rel="noopener">View ↗</a></td></tr>`;
    const row = (p, i, n, places, top) => `<tr>
      ${arrows(top ? "data-tmv" : "data-mv", p.id, pageTitle(p), i, n)}
      <td><a href="#/page/${esc(p.id)}"><b>${esc(pageTitle(p))}</b></a><br><span class="small muted">/${esc(p.id)}.html${p.kind === "faq" ? " · questions and answers" : p.kind === "contact" ? " · with the contact form" : ""}</span></td>
      <td>${LANGS.filter(([l]) => p.versions[l]).map(([l, name, flag]) => `<span title="${name}">${flag}</span>`).join(" ")}</td>
      <td><select class="pg-colsel" data-place="${esc(p.id)}" aria-label="Where to show ${esc(pageTitle(p))}">${places.map(([v, t]) => `<option value="${esc(v)}" ${v === p.group ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></td>
      <td>${p.published ? `<span class="tag free">● Published</span>` : `<span class="tag">○ Hidden</span>`}</td>
      <td class="small">${day(p.updated)}</td>
      <td style="text-align:right;white-space:nowrap"><a class="btn ghost small" href="#/page/${esc(p.id)}">Edit</a>
        <a class="btn ghost small" href="/${esc(p.id)}.html" target="_blank" rel="noopener">View ↗</a>
        <button type="button" class="ghost small danger-text" data-del="${esc(p.id)}">Delete</button></td></tr>`;
    function draw(){
      const places = placesOf(columns);
      const lost = list.filter(p => !places.some(([v]) => v === p.group));   // a place that no longer exists: shown with "No menu"
      el.innerHTML = `${old ? `<div class="notice bad">The server is still running an older version. Stop the python server on port 8000 (closing <code>npm run dev</code> is not enough when the server was started on its own) and start <code>npm run dev</code> again, to arrange the menus.</div>` : ""}
        <p><a class="btn" href="#/page/new">＋ New page</a></p>
        <p class="small muted">Choose where each page appears: in the top menu, in a column at the bottom of the site, or in no menu. Use ↑ ↓ to set the order inside the menu or column.</p>
        <div id="pgPlaces">${places.map(([g, label]) => {
          if (g === "top"){
            const keys = menu.filter(k => NAV[k] || list.some(p => p.id === k && p.group === "top"));
            return `<h2 class="pg-col">Top menu <span class="small muted">(${keys.length} links, from left to right)</span></h2>
            <div class="card" style="padding:.4rem"><div class="table-wrap"><table>
            <tr><th style="width:5.5rem">Order</th><th>Link</th><th>Languages</th><th>Shown in</th><th>Status</th><th>Changed</th><th></th></tr>
            ${keys.map((k, i) => NAV[k] ? navRow(k, i, keys.length) : row(list.find(p => p.id === k), i, keys.length, places, true)).join("")
              || `<tr><td colspan="7" class="muted small">Restart the server to see the top menu here.</td></tr>`}
            </table></div></div>`;
          }
          const rows = list.filter(p => p.group === g || (g === "" && lost.includes(p)));
          return `<h2 class="pg-col">${esc(label)} <span class="small muted">(${rows.length})</span></h2>
          <div class="card" style="padding:.4rem"><div class="table-wrap"><table>
          <tr><th style="width:5.5rem">Order</th><th>Page</th><th>Languages</th><th>Shown in</th><th>Status</th><th>Changed</th><th></th></tr>
          ${rows.length ? rows.map((p, i) => row(p, i, rows.length, places)).join("") : `<tr><td colspan="7" class="muted small">No page here yet. Pick this place in the “Shown in” menu of a page.</td></tr>`}
          </table></div></div>`; }).join("")}</div>
        <div class="card" style="margin-top:1.4rem" id="pgCols">
          <h2 style="margin:0 0 .3rem;font-size:1.05rem">Footer columns</h2>
          <p class="small muted" style="margin:0 0 .8rem">The columns at the bottom of the site, from left to right, with their name in each language (English is required; a missing name shows the English one). A column without a published page is not shown.</p>
          <div class="table-wrap"><table>
            <tr><th style="width:5.5rem">Order</th>${LANGS.map(([l, name, flag]) => `<th>${flag} ${esc(name)}</th>`).join("")}<th></th></tr>
            ${cols.map((c, i) => `<tr>
              <td style="white-space:nowrap"><button type="button" class="ghost small" data-cmv="${i}:-1" ${i ? "" : "disabled"} aria-label="Move column left">↑</button>
                <button type="button" class="ghost small" data-cmv="${i}:1" ${i < cols.length - 1 ? "" : "disabled"} aria-label="Move column right">↓</button></td>
              ${LANGS.map(([l, name]) => `<td><input data-cname="${i}:${l}" value="${esc(c.names[l] || "")}" maxlength="40" aria-label="Column ${i + 1} name in ${esc(name)}" ${l === "en" ? `placeholder="Required"` : `placeholder="${esc(c.names.en || "")}"`}></td>`).join("")}
              <td><button type="button" class="ghost small danger-text" data-cdel="${i}">Delete</button></td></tr>`).join("")
              || `<tr><td colspan="${LANGS.length + 2}" class="muted small">No footer column. Add one to show pages at the bottom of the site.</td></tr>`}
          </table></div>
          <div class="row" style="margin-top:.8rem"><button type="button" class="ghost" id="colAdd" ${cols.length >= 6 ? "disabled" : ""}>＋ Add a column</button>
            <button type="button" id="colSave" ${colsDirty ? "" : "disabled"}>Save the columns</button>
            <button type="button" class="ghost" id="colUndo" ${colsDirty ? "" : "disabled"}>Cancel the changes</button>
            <span class="unsaved small" id="colState">${colsDirty ? "Unsaved changes" : ""}</span></div>
        </div>
        ${missing.length ? `<div class="card" style="margin-top:1.2rem"><h2 style="margin:0 0 .3rem;font-size:1.05rem">Deleted original pages</h2>
          <p class="small muted" style="margin:0 0 .6rem">Bring one back with its original text.</p>
          <div class="row">${missing.map(m => `<button type="button" class="ghost small" data-back="${esc(m.id)}">↺ ${esc(m.title)}</button>`).join("")}</div></div>` : ""}`;

      el.querySelectorAll("[data-mv]").forEach(b => b.onclick = () => {
        const [id, d] = b.dataset.mv.split(":"), p = list.find(x => x.id === id);
        const known = places.some(([v]) => v === p.group), same = list.filter(x => known ? x.group === p.group : lost.includes(x));
        const other = same[same.indexOf(p) + +d], next = list.slice(), i = next.indexOf(p), j = next.indexOf(other);
        [next[i], next[j]] = [next[j], next[i]];
        arrange(next, "Order saved");
      });
      el.querySelectorAll("[data-tmv]").forEach(b => b.onclick = async () => {
        const keys = menu.filter(k => NAV[k] || list.some(p => p.id === k && p.group === "top"));
        const [k, d] = [b.dataset.tmv.slice(0, b.dataset.tmv.lastIndexOf(":")), +b.dataset.tmv.slice(b.dataset.tmv.lastIndexOf(":") + 1)];
        const i = keys.indexOf(k); [keys[i], keys[i + d]] = [keys[i + d], keys[i]];
        el.querySelectorAll("#pgPlaces button, #pgPlaces select").forEach(x => x.disabled = true);
        try { menu = (await A().api("POST", "/api/admin/pages", { menu:keys })).menu; toast("Top menu saved"); } catch(e){ toast(e.message); }
        draw();
      });
      el.querySelectorAll("[data-place]").forEach(s => s.onchange = () => {   // goes to the end of its new place
        const p = list.find(x => x.id === s.dataset.place);
        arrange([...list.filter(x => x !== p), { ...p, group:s.value }], "Page moved");
      });
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
        const p = list.find(x => x.id === b.dataset.del);
        if (!confirm(`${NEEDED[p.id] || ""}Delete the page “${pageTitle(p)}” in all its languages?${p.builtin ? " You can bring it back later with its original text, but your changes to it will be lost." : " This cannot be undone."}`)) return;
        try { take(await A().api("DELETE", "/api/admin/pages?id=" + encodeURIComponent(p.id))); toast("Page deleted"); draw(); } catch(e){ toast(e.message); }
      });
      el.querySelectorAll("[data-back]").forEach(b => b.onclick = async () => {
        try { await A().api("POST", "/api/admin/pages", { restore:b.dataset.back }); ({ list, missing, columns, menu, old } = await loadPages()); toast("Page brought back"); draw(); }
        catch(e){ toast(e.message); }
      });

      /* footer columns: changed here, saved with "Save the columns" */
      const colsTouch = () => { colsDirty = true; draw(); };
      el.querySelectorAll("[data-cname]").forEach(inp => inp.oninput = () => {
        const [i, l] = inp.dataset.cname.split(":"); cols[+i].names[l] = inp.value;
        colsDirty = true; $("colSave").disabled = $("colUndo").disabled = false; $("colState").textContent = "Unsaved changes";
      });
      el.querySelectorAll("[data-cmv]").forEach(b => b.onclick = () => {
        const [i, d] = b.dataset.cmv.split(":").map(Number); [cols[i], cols[i + d]] = [cols[i + d], cols[i]]; colsTouch();
      });
      el.querySelectorAll("[data-cdel]").forEach(b => b.onclick = () => {
        const c = cols[+b.dataset.cdel], n = list.filter(p => p.group === c.id).length;
        if (n && !confirm(`The column “${c.names.en || c.id}” holds ${n} page${n > 1 ? "s" : ""}. After saving, ${n > 1 ? "they" : "it"} will be in no menu. Delete the column?`)) return;
        cols.splice(+b.dataset.cdel, 1); colsTouch();
      });
      $("colAdd").onclick = () => {
        cols.push({ id:"col-" + Date.now().toString(36), names:{ en:"" } }); colsTouch();
        const inputs = el.querySelectorAll(`[data-cname$=":en"]`); inputs[inputs.length - 1].focus();
      };
      $("colUndo").onclick =() => { cols = JSON.parse(JSON.stringify(columns)); colsDirty = false; draw(); };
      $("colSave").onclick = async () => {
        const send = cols.map(c => ({ id:c.id, names:Object.fromEntries(Object.entries(c.names).map(([l, v]) => [l, v.trim()]).filter(([, v]) => v)) }));
        try { const r = await A().api("POST", "/api/admin/pages", { columns:send }); colsDirty = false; take(r); toast("Columns saved"); draw(); }
        catch(e){ toast(e.message); }
      };
    }
    const $ = i => document.getElementById(i);
    draw();
  }

  async function pageEditor(id){
    A().setTitle("Page editor");
    A().render(`<p class="muted">Loading…</p>`);
    const blank = () => p.kind === "faq" ? { title:"", desc:"", html:"", items:[{ q:"", a:"" }] } : { title:"", desc:"", html:"" };
    const copyOf = o => JSON.parse(JSON.stringify(o));
    const plain = h => (new DOMParser().parseFromString(h || "", "text/html").body.textContent || "").replace(/\s+/g, " ").trim();   // nothing is loaded or run
    let origId = id === "new" ? "" : id, p, list, columns;
    try { ({ list, columns } = await loadPages()); } catch(e){ A().render(`<div class="notice bad">${esc(e.message)}</div>`); return; }
    if (!origId){ p = { id:"", kind:"page", builtin:false, group:columns.length ? columns[0].id : "", published:false, showDate:false, versions:{} }; p.versions.en = blank(); }
    else {
      p = list.find(x => x.id === id);
      if (!p){ A().render(A().head("Page not found", `<a href="#/pages">Back to the pages</a>`)); return; }
    }
    const places = placesOf(columns);
    if (!places.some(([v]) => v === p.group)) p.group = "";
    let lang = LANGS.map(l => l[0]).find(l => p.versions[l]) || "en", ed = null, dirty = false, idTouched = !!origId;
    let at = 0;   // questions and answers page: the number of the question whose answer is in the text editor (null: none)
    const $ = i => document.getElementById(i);
    const commit = () => {
      if (!ed) return;
      const v = p.versions[lang];
      if (p.kind !== "faq") v.html = ed.html();
      else if (v.items[at]) v.items[at].a = ed.html();
    };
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
        ${origId ? (p.kind === "faq" ? `<p class="small muted" style="margin:0 0 .6rem">Questions and answers page: visitors open each answer and can search the questions.</p>` : "")
          : `<label>Kind of page<select id="pgKind"><option value="page">Text page</option><option value="faq" ${p.kind === "faq" ? "selected" : ""}>Questions and answers (FAQ)</option></select></label>`}
        <label>Address<input id="pgId" value="${esc(p.id)}" maxlength="40" placeholder="filled in from the title" ${p.builtin ? "disabled" : ""}></label>
        <p class="small muted" style="margin:.2rem 0 .6rem">/<span id="pgIdShow"></span>.html</p>
        <label>Shown in<select id="pgGroup">${places.map(([v, t]) => `<option value="${esc(v)}" ${v === p.group ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <p class="small muted" style="margin:.2rem 0 .6rem">The order and the footer columns are set in <a href="#/pages">Pages</a>.</p>
        ${p.kind === "contact" ? `<p class="small muted">The contact form is always shown below your text.</p>`
          : `<label class="check" style="margin-top:.8rem"><input type="checkbox" id="pgDate" ${p.showDate ? "checked" : ""}> Show the date of the last change</label>`}
        ${p.builtin ? `<button type="button" class="ghost small" id="pgRestore" style="margin-top:1rem">Restore the original text</button>` : ""}`;
      const showId = () => { $("pgIdShow").textContent = p.id || "…"; }; showId();
      $("pgId").oninput = e => { idTouched = true; p.id = e.target.value.trim().toLowerCase(); showId(); touch(); };
      $("pgGroup").onchange = e => { p.group = e.target.value; touch(); };
      if ($("pgKind")) $("pgKind").onchange = e => {   // only before the first save; a questions page keeps no text of its own
        closeEd(); p.kind = e.target.value;
        Object.values(p.versions).forEach(v => { if (p.kind === "faq" && !v.items) v.items = [{ q:"", a:"" }]; });
        at = p.kind === "faq" ? 0 : null; touch(); pane();
      };
      if ($("pgDate")) $("pgDate").onchange = e => { p.showDate = e.target.checked; touch(); };
      if ($("pgRestore")) $("pgRestore").onclick = async () => {
        if (!confirm("Put the original text back in every language? Your own text of this page will be lost.")) return;
        try { const r = await A().api("POST", "/api/admin/pages", { restore:origId }); if (ed){ ed.destroy(); ed = null; }
          p = r.page; dirty = false; at = 0; if (!p.versions[lang]) lang = "en"; draw(); say("The original text is back.", "ok-text"); } catch(e){ say(e.message, "bad-text"); }
      };
    }
    function langTabs(){
      $("pgLangs").innerHTML = LANGS.map(([l, name, flag]) => `<button type="button" role="tab" aria-selected="${l === lang}" class="ce-lang ${l === lang ? "on" : ""} ${p.versions[l] ? "" : "missing"}" data-lang="${l}">
          ${flag} ${name} <span class="small">${p.versions[l] ? "✓" : "＋"}</span></button>`).join("")
        + `<span class="small muted ce-lang-note">Visitors see the language they chose. Where a language is missing, they see the English text.</span>`;
      $("pgLangs").querySelectorAll("[data-lang]").forEach(b => b.onclick = () => { if (b.dataset.lang === lang) return; closeEd(); lang = b.dataset.lang; at = 0; langTabs(); pane(); });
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
      const faq = p.kind === "faq";
      if (faq && !v.items) v.items = [];
      if (faq && !(at < v.items.length)) at = null;
      const part = (key, head, text) => `<li class="faq-ed-item ${at === key ? "open" : ""}">${head}
          ${at === key ? `<div id="rteHost"></div>` : `<p class="small muted faq-ed-prev">${esc(plain(text).slice(0, 180)) || "No answer yet."}</p>`}</li>`;
      const body = !faq ? `<div id="rteHost"></div>` : `
          <h3 style="margin:.4rem 0 .2rem">Questions and answers <span class="muted small">(${v.items.length})</span></h3>
          <p class="small muted" style="margin:0 0 .6rem">Write each question, then click “Answer” to write its answer. Visitors see them in this order.</p>
          <ol class="faq-ed">${v.items.map((it, i) => part(i, `<div class="faq-ed-head"><span class="faq-ed-n">${i + 1}</span>
              <input class="faq-ed-q" data-q="${i}" value="${esc(it.q)}" maxlength="300" placeholder="Question" aria-label="Question ${i + 1}">
              <button type="button" class="ghost small" data-open="${i}" aria-expanded="${at === i}">${at === i ? "Close" : "Answer"}</button>
              <button type="button" class="ghost small" data-mvq="${i}:-1" ${i ? "" : "disabled"} aria-label="Move up">↑</button>
              <button type="button" class="ghost small" data-mvq="${i}:1" ${i < v.items.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button>
              <button type="button" class="ghost small danger-text" data-rmq="${i}" aria-label="Delete question ${i + 1}">✕</button></div>`, it.a)).join("")}</ol>
          <button type="button" class="ghost" id="faqAdd" style="margin-top:.6rem">＋ Add a question</button>`;
      box.innerHTML = `<div class="card ce-lesson">
          <input class="ce-lesson-title" id="pgT" value="${esc(v.title)}" maxlength="120" placeholder="Page title in ${name}" aria-label="Page title">
          ${body}
          <label style="margin-top:1rem">Short description for Google <span class="muted small">(optional)</span><input id="pgD" value="${esc(v.desc)}" maxlength="200"></label>
          ${Object.keys(p.versions).length > 1 ? `<button type="button" class="ghost small danger-text" id="pgDelV" style="margin-top:.8rem">Delete the ${name} text</button>` : ""}</div>`;
      if (faq){
        const redo = next => { closeEd(); at = next; pane(); };
        box.querySelectorAll("[data-q]").forEach(inp => inp.oninput = () => { v.items[+inp.dataset.q].q = inp.value; touch(); });
        box.querySelectorAll("[data-open]").forEach(b => b.onclick = () => {
          const k = +b.dataset.open; redo(at === k ? null : k);
        });
        box.querySelectorAll("[data-mvq]").forEach(b => b.onclick = () => {
          closeEd(); const [i, d] = b.dataset.mvq.split(":").map(Number), a = v.items;   // the answer is saved before the order changes
          [a[i], a[i + d]] = [a[i + d], a[i]];
          at = at === i ? i + d : at === i + d ? i : at; touch(); pane();
        });
        box.querySelectorAll("[data-rmq]").forEach(b => b.onclick = () => {
          commit(); const i = +b.dataset.rmq, it = v.items[i];
          if ((it.q.trim() || plain(it.a)) && !confirm(`Delete the question “${it.q.trim() || i + 1}” and its answer?`)) return;
          closeEd();
          v.items.splice(i, 1); touch(); at = at === i ? null : typeof at === "number" && at > i ? at - 1 : at; pane();
        });
        $("faqAdd").onclick = () => {
          closeEd(); v.items.push({ q:"", a:"" }); at = v.items.length - 1; touch(); pane();
          box.querySelector(`[data-q="${at}"]`).focus();
        };
      }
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
      if ($("rteHost")){ ed = AXRich.editor($("rteHost"), faq ? v.items[at].a : v.html, { upload: A().upload }); ed.onChange(touch); }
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
    page(tab){ ({ dashboard, users, courses, learning, coupons, messages, pages, approvals, requests })[tab](); },
    editor, pageEditor, unread
  };
})();
