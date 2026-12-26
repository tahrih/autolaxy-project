/* Admin: every course review the members published (admin.html#/reviews), for the admins and the sub-admins. Both can
   search and filter them; only admins see who wrote them (name and e-mail) and who reported them, keep a reported
   review or delete one. GET /api/admin/reviews (server/datastore.py all_reviews) sends each side what it may see. */
window.AdminReviews = (() => {
  const STEP = 20;
  const REASON = { offensive:"Offensive or hateful language", spam:"Spam or advertising", harassment:"Harassment or a personal attack",
    misinformation:"False or dangerous information", offtopic:"Off-topic", other:"Something else" };   // as members see them (app.js CM_REASONS)
  const $ = id => document.getElementById(id);
  const norm = t => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const bar = n => `<span class="rv-stars" style="--p:${n * 20}%" role="img" aria-label="${n.toLocaleString(I18N.locale(), { maximumFractionDigits:1 })} / 5">★★★★★</span>`;
  const SORT = { new:["Newest", (a, b) => b.date.localeCompare(a.date)], low:["Lowest rating first", (a, b) => a.stars - b.stars], up:["Most helpful first", (a, b) => b.up - a.up] };

  async function page(){
    const { esc, api, head, t, isAdmin } = AXapp, admin = isAdmin();   // made by admin-app.js, which loads after this file
    const top = head("Reviews", admin ? "What members say about the courses. Only admins can delete a review." : "What members say about the courses.");
    AXapp.setTitle("Reviews");
    AXapp.render(top + `<div id="adm"><p class="muted">Loading…</p></div>`);
    const box = $("adm");
    let list;
    try { list = (await api("GET", "/api/admin/reviews")).reviews; }
    catch(e){ if (box.isConnected) box.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
    if (!box.isConnected) return;   // another page was opened in the meantime
    const q = { text:"", course:"", star:0, sort:"new", reported:false, shown:STEP };
    const langName = l => { try { return new Intl.DisplayNames([I18N.lang], { type:"language" }).of(l); } catch(e){ return l; } };
    const day = d => new Date(d + "T00:00:00").toLocaleDateString(I18N.locale(), { day:"numeric", month:"short", year:"numeric" });
    const inCourse = () => list.filter(r => !q.course || r.course === q.course);
    const title = r => r.title ? `<a href="/#/course/${encodeURIComponent(r.course)}" target="_blank" rel="noopener" translate="no">${esc(r.title)}</a>` : `<span class="muted">Deleted course</span>`;

    function draw(){   // the frame: the course list and the number of reports follow a deletion
      if (!list.length){ box.innerHTML = `<div class="card"><p class="muted" style="margin:0">No reviews yet.</p></div>`; return; }
      const cs = new Map(); list.forEach(r => cs.set(r.course, { title:r.title, n:((cs.get(r.course) || {}).n || 0) + 1 }));
      if (!cs.has(q.course)) q.course = "";
      const rep = list.filter(r => (r.reports || []).length).length; if (!rep) q.reported = false;
      box.innerHTML = `<section class="card" id="arSum"></section>
        <section class="card"><div class="rv-tools arv-tools">
          <label>Search reviews<span class="rv-find"><svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg><input type="search" id="arQ" maxlength="80" placeholder="Search reviews" value="${esc(q.text)}"></span></label>
          <label>Course<select id="arC"><option value="">All courses</option>${[...cs].sort((a, b) => String(a[1].title).localeCompare(String(b[1].title))).map(([id, c]) => `<option value="${esc(id)}" ${id === q.course ? "selected" : ""} translate="no">${esc(c.title || t("Deleted course"))} (${c.n})</option>`).join("")}</select></label>
          <label>Filter ratings<select id="arStar"><option value="0">All ratings</option>${[5,4,3,2,1].map(k => `<option value="${k}">${k === 1 ? "1 star" : `${k} stars`}</option>`).join("")}</select></label>
          <label>Sort<select id="arSort">${Object.entries(SORT).map(([k, [name]]) => `<option value="${k}" ${k === q.sort ? "selected" : ""}>${name}</option>`).join("")}</select></label></div>
          ${rep ? `<label class="arv-rep"><input type="checkbox" id="arRep" ${q.reported ? "checked" : ""}> <span>${`Only the reported ones (${rep})`}</span></label>` : ""}
          <div id="arList"></div></section>`;
      const set = (id, ev, fn) => { const e = $(id); if (e) e[ev] = () => { fn(e); q.shown = STEP; rows(); }; };
      set("arQ", "oninput", e => q.text = e.value.trim()); set("arC", "onchange", e => { q.course = e.value; summary(); });
      set("arStar", "onchange", e => q.star = +e.value); set("arSort", "onchange", e => q.sort = e.value); set("arRep", "onchange", e => q.reported = e.checked);
      summary(); rows();
    }
    function summary(){
      const l = inCourse(), n = l.length, avg = l.reduce((a, r) => a + r.stars, 0) / n;
      $("arSum").innerHTML = `<div class="rv-sum" style="margin:0"><div class="rv-avg"><b>${avg.toLocaleString(I18N.locale(), { minimumFractionDigits:1, maximumFractionDigits:1 })}</b>${bar(avg)}<span>${q.course ? "Course rating" : "All courses"}</span><span class="small muted">${n === 1 ? "1 review" : `${n} reviews`}</span></div>
        <div class="rv-bars" role="group" aria-label="Filter ratings">${[5,4,3,2,1].map(k => { const has = l.filter(r => r.stars === k).length, p = Math.round(has * 100 / n);
          return `<button type="button" class="rv-bar" data-star="${k}" ${has ? "" : "disabled"} aria-label="${k === 1 ? `1 star: ${p}% of the reviews` : `${k} stars: ${p}% of the reviews`}"><span class="rv-track" aria-hidden="true"><i style="width:${has * 100 / n}%"></i></span><span class="rv-stars" style="--p:${k * 20}%" aria-hidden="true">★★★★★</span><span class="rv-pct" aria-hidden="true">${p}%</span></button>`; }).join("")}</div></div>`;
      $("arSum").querySelectorAll(".rv-bar").forEach(b => b.onclick = () => { q.star = q.star === +b.dataset.star ? 0 : +b.dataset.star; q.shown = STEP; rows(); });
    }
    const item = r => { const reps = r.reports || [];
      return `<article class="rv" data-c="${esc(r.course)}" data-r="${esc(r.id)}"><div class="rv-in"><div class="item-top"><h3>${title(r)}</h3>
          ${admin ? `<span class="item-act">${reps.length ? `<button type="button" class="ghost small" data-keep>Keep it</button>` : ""}<button type="button" class="ghost small del" data-rdel>Delete</button></span>` : ""}</div>
        <p class="rv-when">${bar(r.stars)} <b translate="no">${esc(r.name)}</b>${r.email ? ` <span class="small muted" translate="no">${esc(r.fullName)} · ${esc(r.email)}</span>` : ""}
          <time class="small muted" datetime="${esc(r.date)}" translate="no">${esc(day(r.date))}</time> <span class="tag" translate="no">${esc(langName(r.lang))}</span></p>
        ${r.text ? `<p class="rv-text" translate="no">${esc(r.text)}</p>` : `<p class="muted small">Stars only, without a text.</p>`}
        ${r.up || r.down ? `<p class="small muted">${`Helpful: ${r.up} · Not helpful: ${r.down}`}</p>` : ""}
        ${reps.length ? `<div class="notice bad small"><b>Reported by members</b><ul>${reps.map(x => `<li><span>${REASON[x.reason] || REASON.other}</span> <span class="muted" translate="no">— ${esc(x.name)}${x.note ? `: “${esc(x.note)}”` : ""}</span></li>`).join("")}</ul></div>` : ""}</div></article>`; };
    function rows(){
      const hit = inCourse().filter(r => (!q.star || r.stars === q.star) && (!q.reported || (r.reports || []).length)
        && (!q.text || norm([r.name, r.fullName || "", r.email || "", r.title || "", r.text].join(" ")).includes(norm(q.text)))).sort(SORT[q.sort][1]);
      $("arStar").value = q.star; box.querySelectorAll(".rv-bar").forEach(b => b.setAttribute("aria-pressed", +b.dataset.star === q.star));
      $("arList").innerHTML = hit.slice(0, q.shown).map(item).join("") + (hit.length ? "" : `<p class="muted">No review matches.</p>`)
        + (hit.length > q.shown ? `<button type="button" class="ghost" id="arMore">${`Show more (${hit.length - q.shown})`}</button>` : "");
      if ($("arMore")) $("arMore").onclick = () => { q.shown += STEP; rows(); };
      const of = b => b.closest("[data-r]").dataset;
      const act = async (b, fn, msg) => { b.disabled = true;
        try { await fn(); list = (await api("GET", "/api/admin/reviews")).reviews; toast(t(msg)); if (box.isConnected) draw();
          const c = await api("GET", "/api/admin/community?counts=1"); dispatchEvent(new CustomEvent("ax-cm-counts", { detail:c.queue + c.reports + c.proposals })); }   // the number next to Community
        catch(e){ b.disabled = false; toast(e.message); } };
      box.querySelectorAll("[data-keep]").forEach(b => b.onclick = () => { const x = of(b); act(b, () => api("POST", "/api/admin/community", { action:"review-keep", course:x.c, id:x.r }), "Kept: the reports are closed"); });
      box.querySelectorAll("[data-rdel]").forEach(b => b.onclick = () => { const x = of(b);
        if (confirm(t("Delete this review? The member can then write another one."))) act(b, () => api("DELETE", `/api/reviews?course=${encodeURIComponent(x.c)}&id=${encodeURIComponent(x.r)}`), "Review deleted"); });
    }
    draw();
  }
  return { page };
})();
