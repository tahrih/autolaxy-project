/* AUTOLAXY admin: the community (admin.html#/community?tab=). Review queue (posts held because of a link, banned words,
   a new member, or reports), reports, every post, the communities (and members' proposals), members (restrict, trust)
   and the moderation settings. Server: GET|POST /api/admin/community (server/community.py: admin_all, moderate).
   askAnnounce: the question the course and simulator editors ask before publishing a change (News & Announcements). */
window.AdminCommunity = (function(){
  const A = () => window.AXapp;
  const esc = s => A().esc(s);
  const $ = i => document.getElementById(i);
  const TABS = [["queue", "Review queue"], ["reports", "Reports"], ["posts", "Posts"], ["spaces", "Communities"], ["members", "Members"], ["settings", "Settings"]];
  const WHY = { link:["🔗", "Contains a link"], words:["🤬", "Banned words"], new:["🆕", "First post of a new member"], reports:["⚑", "Hidden after reports"] };
  const REASON = { offensive:"Offensive language", spam:"Spam / advertising", harassment:"Harassment", misinformation:"False information", offtopic:"Off-topic", other:"Other" };
  const KIND = { question:"❓ Question", discussion:"💬 Discussion", news:"📰 News & updates", resource:"📎 Resource", project:"🚀 Project", announcement:"📣 Announcement" };
  // only the members who joined a community post in it (server/community.py _may_post_in); "members" is the old name of "all"
  const POST = { all:"Members who joined", admins:"Admins only" };
  const postOf = s => s.post === "admins" ? "admins" : "all";
  const COLORS = ["Teal", "Blue", "Amber", "Green", "Violet", "Red", "Pink", "Orange", "Indigo", "Cyan"];   // classes cc0…cc9 (style.css)
  const LANGS = [["es", "Español"], ["fr", "Français"], ["de", "Deutsch"]];
  const ago = t => {
    if (!t) return "—";
    const s = Date.now() / 1000 - t;
    return s < 90 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " days ago";
  };
  const until = t => t ? new Date(t * 1000).toLocaleString("en-GB", { day:"numeric", month:"short", hour:"2-digit", minute:"2-digit" }) : "for good";
  let data = null, tab = "queue", filt = { q:"", space:"", status:"" }, editing = null;

  const spaceOf = id => (data.spaces.find(s => s.id === id) || { name:id, icon:"" });
  // the text of a held post, with the links and words that held it marked
  function marked(text, hits){
    let h = esc(text);
    (hits || []).filter(Boolean).sort((a, b) => b.length - a.length).forEach(x => {
      const re = new RegExp(esc(x).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      h = h.replace(re, m => `<mark>${m}</mark>`);
    });
    return h;
  }

  async function call(body, msg){
    try { data = await A().api("POST", "/api/admin/community", body); if (msg) toast(msg); badge(); draw(); return true; }
    catch(e){ toast(e.message); return false; }
  }
  function badge(){
    const n = data.counts.queue + data.counts.reported + data.counts.proposals, b = $("cmNew");
    if (b){ b.hidden = !n; b.textContent = n; }
  }
  window.addEventListener("ax-cm-counts", e => { const b = $("cmNew"), n = e.detail; if (b){ b.hidden = !n; b.textContent = n; } });

  async function page(){
    const want = (location.hash.split("?")[1] || "").replace("tab=", "");
    tab = TABS.some(t => t[0] === want) ? want : "queue";
    A().setTitle("Community");
    A().render(A().head("Community", "Moderate the posts, answer reports, manage the communities and choose the rules.") +
      `<div class="nw-tabs" role="tablist" aria-label="Community" id="cmTabs"></div><div id="adm"><p class="muted">Loading…</p></div>`);
    try { data = await A().api("GET", "/api/admin/community"); } catch(e){ $("adm").innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
    badge(); draw();
  }

  function drawTabs(){
    const n = { queue:data.counts.queue, reports:data.counts.reported, spaces:data.counts.proposals };
    $("cmTabs").innerHTML = TABS.map(([k, t]) => `<button type="button" role="tab" class="nw-tab ${k === tab ? "on" : ""}" aria-selected="${k === tab}" data-tab="${k}">${t}${n[k] ? ` <span class="tag ${k === "queue" || k === "reports" ? "warn" : "free"}">${n[k]}</span>` : ""}</button>`).join("");
    $("cmTabs").querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { tab = b.dataset.tab; editing = null; history.replaceState(null, "", "#/community" + (tab === "queue" ? "" : "?tab=" + tab)); draw(); });
  }
  function draw(){
    drawTabs();
    ({ queue:drawQueue, reports:drawReports, posts:drawPosts, spaces:drawSpaces, members:drawMembers, settings:drawSettings })[tab]();
  }

  /* ---------- a held or reported post, with what can be done */
  function item(p, mode){
    const s = spaceOf(p.space);
    return `<article class="card cma-item" data-t="${esc(p.tid)}" data-r="${esc(p.rid)}">
      <div class="cma-why">${(p.why || []).map(w => `<span class="tag warn">${(WHY[w] || ["", w])[0]} ${(WHY[w] || ["", w])[1]}</span>`).join("")}
        ${p.reports.length ? `<span class="tag warn">⚑ ${p.reports.length} report${p.reports.length > 1 ? "s" : ""}</span>` : ""}
        <span class="small muted">${esc(s.icon)} ${esc(s.name)} · ${KIND[p.kind] || p.kind} · ${p.rid ? "answer" : "post"} · ${ago(p.t)}${p.edited ? " · edited" : ""}</span></div>
      <h3>${p.rid ? `<span class="muted small">Answer in</span> ` : ""}<a href="/#/thread/${esc(p.tid)}${p.rid ? "?r=" + esc(p.rid) : ""}" target="_blank" rel="noopener">${esc(p.title)}</a></h3>
      <div class="cma-body">${marked(p.body, p.hits)}</div>
      ${p.hits.length ? `<p class="small muted">Found: ${p.hits.map(h => `<code>${esc(h)}</code>`).join(" ")}</p>` : ""}
      ${p.reports.length ? `<ul class="cma-reports">${p.reports.map(r => `<li><b>${esc(REASON[r.reason] || r.reason)}</b> <span class="muted small">by ${esc(r.name)} · ${ago(r.t)}</span>${r.note ? `<br><span class="small">“${esc(r.note)}”</span>` : ""}</li>`).join("")}</ul>` : ""}
      <div class="cma-foot">
        <div class="small"><b>${esc(p.author)}</b> ${p.email ? `<span class="muted">${esc(p.email)}</span>` : ""} · ${p.rep} pts
          ${p.muted ? `<span class="tag warn">Restricted</span>` : ""}${p.trusted ? `<span class="tag free">Trusted</span>` : ""}</div>
        <div class="row cma-act">
          ${mode === "queue" ? `<button type="button" data-a="approve">✓ Approve</button><button type="button" class="ghost danger-text" data-a="reject">✕ Reject…</button>`
            : `<button type="button" data-a="dismiss">Keep it</button><button type="button" class="ghost danger-text" data-a="remove">Remove…</button>`}
          ${p.email && !p.muted ? `<button type="button" class="ghost" data-mute="${esc(p.email)}" data-name="${esc(p.author)}">Restrict the author…</button>` : ""}
          ${p.email && !p.trusted && (p.why || []).includes("link") ? `<button type="button" class="ghost" data-trust="${esc(p.email)}" title="Their links are no longer held for review">Trust the author</button>` : ""}
        </div></div></article>`;
  }
  function bindItems(el){
    el.querySelectorAll("[data-a]").forEach(b => b.onclick = async () => {
      const box = b.closest(".cma-item"), a = b.dataset.a;
      let note = "";
      if (a === "reject" || a === "remove"){ note = prompt("Why? The author receives this reason in a notification (you can leave it empty).", ""); if (note === null) return; }
      b.disabled = true;
      if (!await call({ action:a, thread:box.dataset.t, reply:box.dataset.r, note }, { approve:"Approved: everyone can see it", reject:"Rejected", remove:"Removed", dismiss:"Kept: the reports are closed" }[a])) b.disabled = false;
    });
    el.querySelectorAll("[data-mute]").forEach(b => b.onclick = () => restrict(b.dataset.mute, b.dataset.name));
    el.querySelectorAll("[data-trust]").forEach(b => b.onclick = () => call({ action:"trust", email:b.dataset.trust }, "Trusted: their links are no longer held"));
  }

  function drawQueue(){
    const el = $("adm"), s = data.settings;
    el.innerHTML = `<p class="small muted">Posts and answers that wait for you before members can see them.
        Held now: ${[s.linkReview && "posts with links", s.words.length && `banned words (${s.wordAction === "block" ? "refused" : "held"})`, s.reviewNew && "first posts of new members", s.hideAfter && `posts reported by ${s.hideAfter} members`].filter(Boolean).join(", ") || "nothing"}.
        <a href="#/community?tab=settings" data-go="settings">Change this</a></p>
      ${data.queue.map(p => item(p, "queue")).join("") || `<div class="card"><p class="muted">Nothing to review. 🎉</p></div>`}`;
    bindItems(el);
    el.querySelectorAll("[data-go]").forEach(a => a.onclick = e => { e.preventDefault(); tab = a.dataset.go; history.replaceState(null, "", "#/community?tab=" + tab); draw(); });
  }

  function drawReports(){
    const el = $("adm");
    const rv = data.reviews || [];   // reported course reviews (js/app.js drawReviews, server/datastore.py report_review)
    el.innerHTML = `${rv.length ? `<h2 class="nw-h">Course reviews</h2><p class="small muted">Reviews that members reported. They stay visible until you decide.</p>${rv.map(r => `
      <article class="card cma-item" data-c="${esc(r.course)}" data-r="${esc(r.id)}"><div class="cma-why"><span class="tag">★ ${r.stars} / 5</span><span class="tag warn">⚑ ${r.reports.length} report${r.reports.length > 1 ? "s" : ""}</span></div>
        <h3><a href="/#/course/${esc(r.course)}" target="_blank" rel="noopener" translate="no">${esc(r.title)}</a></h3>
        <div class="cma-body" translate="no">${esc(r.text) || "—"}</div>
        <ul class="cma-reports">${r.reports.map(x => `<li><b>${esc(REASON[x.reason] || x.reason)}</b> <span class="muted small">by ${esc(x.name)} · ${ago(x.t)}</span>${x.note ? `<br><span class="small">“${esc(x.note)}”</span>` : ""}</li>`).join("")}</ul>
        <div class="cma-foot"><span class="small muted">Written by <b translate="no">${esc(r.name)}</b> (${esc(r.email)}) on ${esc(r.date)}</span>
          <div class="row cma-act"><button type="button" class="ghost" data-rv="review-keep">Keep it</button><button type="button" class="danger" data-rv="review-delete">Delete the review</button></div></div></article>`).join("")}
      <h2 class="nw-h" style="margin-top:1.5rem">Posts</h2>` : ""}<p class="small muted">Published posts that members reported. Posts reported by ${data.settings.hideAfter || "—"} different members are hidden and wait in the review queue.</p>
      ${data.reported.map(p => item(p, "reports")).join("") || `<div class="card"><p class="muted">No open report.</p></div>`}
      ${data.handled.length ? `<h2 class="nw-h" style="margin-top:1.5rem">Handled reports</h2><div class="card" style="padding:.4rem"><div class="table-wrap"><table>
        <tr><th>Post</th><th>Reason</th><th>Reported by</th><th>When</th><th>Decision</th></tr>
        ${data.handled.map(r => `<tr><td><a href="/#/thread/${esc(r.tid)}${r.rid ? "?r=" + esc(r.rid) : ""}" target="_blank" rel="noopener">${esc(r.title)}</a>${r.rid ? ` <span class="small muted">(answer)</span>` : ""}</td>
          <td class="small">${esc(REASON[r.reason] || r.reason)}${r.note ? `<br><span class="muted">“${esc(r.note)}”</span>` : ""}</td><td class="small">${esc(r.name)}</td><td class="small">${ago(r.t)}</td>
          <td><span class="tag ${r.action === "removed" ? "warn" : "free"}">${r.action === "removed" ? "Removed" : "Kept"}</span></td></tr>`).join("")}</table></div></div>` : ""}`;
    bindItems(el);
    el.querySelectorAll("[data-rv]").forEach(b => b.onclick = async () => {
      const x = b.closest("[data-c]"), a = b.dataset.rv;
      if (a === "review-delete" && !confirm("Delete this review? The member can then write another one.")) return;
      b.disabled = true;
      if (!await call({ action:a, course:x.dataset.c, id:x.dataset.r }, a === "review-keep" ? "Kept: the reports are closed" : "Review deleted")) b.disabled = false;
    });
  }

  /* ---------- every post */
  function drawPosts(){
    const el = $("adm"), q = filt.q.trim().toLowerCase();
    const rows = data.threads.filter(t => (!q || (t.title + " " + t.author + " " + t.email).toLowerCase().includes(q))
      && (!filt.space || t.space === filt.space) && (!filt.status || t.status === filt.status || (filt.status === "pinned" && t.pinned) || (filt.status === "locked" && t.locked)));
    const st = t => t.status === "published" ? `<span class="tag free">● Published</span>` : t.status === "pending" ? `<span class="tag warn">⏳ Waiting</span>` : `<span class="tag">Removed</span>`;
    el.innerHTML = `<div class="row nw-bar"><input type="search" id="cmQ" placeholder="Search title or author" value="${esc(filt.q)}" aria-label="Search the posts">
        <select id="cmS" aria-label="Community"><option value="">Every community</option>${data.spaces.map(s => `<option value="${esc(s.id)}" ${filt.space === s.id ? "selected" : ""}>${esc(s.icon)} ${esc(s.name)}</option>`).join("")}</select>
        <select id="cmSt" aria-label="Status"><option value="">Every status</option>${[["published", "Published"], ["pending", "Waiting for review"], ["removed", "Removed"], ["pinned", "Pinned"], ["locked", "Closed"]].map(([v, t]) => `<option value="${v}" ${filt.status === v ? "selected" : ""}>${t}</option>`).join("")}</select>
        <span class="small muted">${rows.length} of ${data.threads.length} posts</span></div>
      <div class="card" style="padding:.4rem"><div class="table-wrap"><table class="nw-table">
        <tr><th>Post</th><th>Community</th><th>Status</th><th>Answers</th><th>Activity</th><th></th></tr>
        ${rows.slice(0, 300).map(t => `<tr data-t="${esc(t.id)}"><td><a href="/#/thread/${esc(t.id)}" target="_blank" rel="noopener"><b>${esc(t.title)}</b></a>
            ${t.pinned ? " 📌" : ""}${t.locked ? " 🔒" : ""}<br><span class="small muted">${KIND[t.kind] || t.kind} · ${esc(t.author)}${t.email ? " · " + esc(t.email) : ""}</span>${t.note ? `<br><span class="small">Reason: ${esc(t.note)}</span>` : ""}</td>
          <td class="small"><select data-move aria-label="Move to another community">${data.spaces.map(s => `<option value="${esc(s.id)}" ${s.id === t.space ? "selected" : ""}>${esc(s.icon)} ${esc(s.name)}</option>`).join("")}</select></td>
          <td>${st(t)}</td><td class="small">${t.replies} · ▲${t.votes}</td><td class="small" style="white-space:nowrap">${ago(t.last)}</td>
          <td style="text-align:right;white-space:nowrap">
            <button type="button" class="ghost small" data-a="pin">${t.pinned ? "Unpin" : "Pin"}</button>
            <button type="button" class="ghost small" data-a="lock">${t.locked ? "Reopen" : "Close"}</button>
            ${t.status === "removed" ? `<button type="button" class="ghost small" data-a="restore">Put back</button>` : t.status === "pending" ? `<button type="button" class="ghost small" data-a="approve">Approve</button>` : `<button type="button" class="ghost small del" data-a="remove">Remove</button>`}
            <button type="button" class="ghost small danger-text" data-a="delete">Delete</button></td></tr>`).join("")
          || `<tr><td colspan="6" class="muted small">No post matches.</td></tr>`}
      </table></div>${rows.length > 300 ? `<p class="small muted">The first 300 are shown. Search to find the others.</p>` : ""}</div>`;
    $("cmQ").oninput = e => { filt.q = e.target.value; const pos = e.target.selectionStart; drawPosts(); $("cmQ").focus(); $("cmQ").setSelectionRange(pos, pos); };
    $("cmS").onchange = e => { filt.space = e.target.value; drawPosts(); };
    $("cmSt").onchange = e => { filt.status = e.target.value; drawPosts(); };
    el.querySelectorAll("[data-move]").forEach(s => s.onchange = () => call({ action:"move", thread:s.closest("tr").dataset.t, space:s.value }, "Moved"));
    el.querySelectorAll("tr [data-a]").forEach(b => b.onclick = async () => {
      const a = b.dataset.a, tid = b.closest("tr").dataset.t, t = data.threads.find(x => x.id === tid);
      let note = "";
      if (a === "delete" && !confirm(`Delete “${t.title}” and its ${t.replies} answers for good? This cannot be undone. (“Remove” hides it and can be undone.)`)) return;
      if (a === "remove"){ note = prompt("Why? The author receives this reason in a notification (you can leave it empty).", ""); if (note === null) return; }
      call({ action:a, thread:tid, note }, { pin:"Done", lock:"Done", restore:"Put back", approve:"Approved", remove:"Removed", delete:"Deleted" }[a]);
    });
  }

  /* ---------- the communities */
  function drawSpaces(){
    const el = $("adm");
    if (editing) return drawSpaceEditor();
    const prop = data.spaces.filter(s => s.status === "pending"), rest = data.spaces.filter(s => s.status !== "pending");
    el.innerHTML = `
      ${prop.length ? `<h2 class="nw-h">Proposed by members</h2>${prop.map(s => `<div class="card cma-space"><span class="cma-ic">${esc(s.icon)}</span>
          <div><b>${esc(s.name)}</b> <span class="small muted">by ${esc(s.byName || s.by)} · ${ago(s.t)}</span><p class="small">${esc(s.desc)}</p></div>
          <div class="row"><button type="button" data-open="${esc(s.id)}">✓ Open it</button><button type="button" class="ghost" data-edit="${esc(s.id)}">Edit first</button>
            <button type="button" class="ghost danger-text" data-del="${esc(s.id)}">Decline</button></div></div>`).join("")}` : ""}
      <div class="row nw-bar"><button type="button" id="cmNewSpace">＋ New community</button><span class="small muted">The order here is the order on the Community page.</span></div>
      <div class="card" style="padding:.4rem"><div class="table-wrap"><table>
        <tr><th></th><th>Community</th><th>Who can post</th><th>Who can read</th><th>Posts</th><th>Members</th><th>Status</th><th></th></tr>
        ${rest.map((s, i) => `<tr data-s="${esc(s.id)}"><td style="white-space:nowrap">${s.builtin ? "" : `<button type="button" class="ghost small" data-up ${i && !rest[i - 1].builtin ? "" : "disabled"} aria-label="Up">↑</button><button type="button" class="ghost small" data-down ${i < rest.length - 1 ? "" : "disabled"} aria-label="Down">↓</button>`}</td>
          <td><span class="cma-ic sm cc${s.color % 10}">${esc(s.icon)}</span> <b>${esc(s.name)}</b><br><span class="small muted">${esc(s.desc)}</span></td>
          <td class="small">${POST[postOf(s)]}</td><td class="small">${s.builtin || s.open ? "Everyone" : "🔒 Members only"}</td><td class="small">${s.threads}${s.pending ? ` <span class="tag warn">${s.pending} waiting</span>` : ""}</td><td class="small">${s.builtin ? "Everyone" : s.members}</td>
          <td>${s.status === "active" ? `<span class="tag free">Open</span>` : `<span class="tag">Closed</span>`}${s.builtin ? ` <span class="tag" title="Every member belongs to it and cannot leave it; only admins post in it; it cannot be changed, closed or deleted">Built in</span>` : ""}</td>
          <td style="text-align:right;white-space:nowrap"><a class="btn ghost small" href="/#/space/${esc(s.id)}" target="_blank" rel="noopener">View ↗</a>
            ${s.builtin ? "" : `<button type="button" class="ghost small" data-edit="${esc(s.id)}">Edit</button>
            <button type="button" class="ghost small" data-arch="${esc(s.id)}">${s.status === "active" ? "Close" : "Reopen"}</button>
            <button type="button" class="ghost small danger-text" data-del="${esc(s.id)}">Delete</button>`}</td></tr>`).join("")}
      </table></div></div>
      <p class="small muted">A closed community stays readable, but nobody can post or answer in it.</p>`;
    $("cmNewSpace").onclick = () => { editing = { id:"", icon:"💬", name:"", desc:"", texts:{}, color:0, post:"all", open:true, rules:"", isNew:true }; drawSpaceEditor(); };
    el.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => { editing = JSON.parse(JSON.stringify(data.spaces.find(s => s.id === b.dataset.edit))); drawSpaceEditor(); });
    el.querySelectorAll("[data-open]").forEach(b => b.onclick = () => call({ action:"spaceStatus", id:b.dataset.open, status:"active" }, "The community is open; its author was told"));
    el.querySelectorAll("[data-arch]").forEach(b => { const s = data.spaces.find(x => x.id === b.dataset.arch);
      b.onclick = () => call({ action:"spaceStatus", id:s.id, status:s.status === "active" ? "archived" : "active" }, s.status === "active" ? "Closed" : "Reopened"); });
    el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
      const s = data.spaces.find(x => x.id === b.dataset.del), others = data.spaces.filter(x => x.id !== s.id && x.status !== "pending");
      if (!s.threads && !s.pending && !data.threads.some(t => t.space === s.id)){
        if (confirm(`Delete the community “${s.name}”?`)) call({ action:"spaceDelete", id:s.id }, "Deleted");
        return;
      }
      const into = prompt(`“${s.name}” has posts. Type the address of the community that receives them:\n${others.map(o => o.id).join(", ")}`, others[0] ? others[0].id : "");
      if (into) call({ action:"spaceDelete", id:s.id, into:into.trim() }, "Deleted; its posts were moved");
    });
    const order = rest.map(s => s.id), move = (id, d) => { const i = order.indexOf(id); order.splice(i, 1); order.splice(i + d, 0, id);
      call({ action:"spaceOrder", order:[...order, ...prop.map(s => s.id)] }); };
    el.querySelectorAll("[data-up]").forEach(b => b.onclick = () => move(b.closest("tr").dataset.s, -1));
    el.querySelectorAll("[data-down]").forEach(b => b.onclick = () => move(b.closest("tr").dataset.s, 1));
  }
  // emojis to choose from for a community (any other can be typed in the box next to them)
  const EMOJIS = ["💬", "📣", "🚗", "🏎️", "🚙", "🛞", "🔋", "⚡", "🔌", "🧩", "💻", "🖥️", "🛠️", "🔧", "📡", "🛰️", "🤖", "🧠",
    "🚀", "📚", "🎓", "💼", "🌍", "🧪", "📈", "🛡️", "🏁", "❓"];
  function drawSpaceEditor(){
    const s = editing, el = $("adm");
    const slug = v => v.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    const more = !!(s.rules || Object.keys(s.texts || {}).length);   // the optional part opens when it holds something
    el.innerHTML = `<form class="card cma-edit" id="spF">
      <h2 class="nw-h">${s.isNew ? "New community" : "Edit “" + esc(s.name) + "”"}</h2>
      <div class="cma-fields">
        <div class="cma-f"><label for="spName">Name (English)</label><input id="spName" name="name" required maxlength="60" value="${esc(s.name)}" placeholder="e.g. Motorsport"></div>
        <div class="cma-f"><label for="spId">Address</label><input id="spId" name="id" required pattern="[a-z0-9-]{2,40}" value="${esc(s.id)}" class="mono" placeholder="motorsport">
          <span class="small muted">/#/space/<span id="spSlug">${esc(s.id)}</span></span></div>
        <div class="cma-f"><label for="spDesc">Short description (English)</label><input id="spDesc" name="desc" maxlength="240" value="${esc(s.desc)}" placeholder="One sentence: what members talk about here"></div>
        <div class="cma-f"><label for="spPost">Who can post</label><select id="spPost" name="post">${Object.entries(POST).map(([k, t]) => `<option value="${k}" ${postOf(s) === k ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        <div class="cma-f wide"><label class="cma-check"><input type="checkbox" name="open" ${s.open !== false ? "checked" : ""}> Members who did not join can read its posts</label>
          <span class="small muted">Unticked: only its members read its posts; the others see its name and the Join button. Members always join before they post or answer.</span></div>
        <fieldset class="cma-f wide cma-colors"><legend>Color</legend>
          <div class="cma-color-list">${COLORS.map((c, i) => `<label class="cc${i}"><input type="radio" name="color" value="${i}" ${s.color % 10 === i ? "checked" : ""}><span class="cma-sw" aria-hidden="true"></span>${c}</label>`).join("")}</div></fieldset>
        <fieldset class="cma-f wide cma-emo"><legend>Emoji</legend>
          <div class="cma-emo-row"><span class="cma-emo-now cc${s.color % 10}" id="spNow" aria-hidden="true">${esc(s.icon)}</span>
            <div class="cma-emo-list" role="group" aria-label="Suggested emojis">${EMOJIS.map(e => `<button type="button" class="${e === s.icon ? "on" : ""}" data-emo="${e}" aria-pressed="${e === s.icon}">${e}</button>`).join("")}</div>
            <label class="cma-emo-own">Or your own<input name="icon" maxlength="8" value="${esc(s.icon)}" aria-label="Your own emoji"></label></div></fieldset>
      </div>
      <details class="cma-more" ${more ? "open" : ""}><summary>More options: rules and translations</summary>
        <div class="cma-f wide"><label for="spRules">Rules of this community <span class="small muted">(optional, shown on its page under the general rules)</span></label><textarea id="spRules" name="rules" rows="3" maxlength="2000">${esc(s.rules || "")}</textarea></div>
        <p class="small muted" style="margin:.8rem 0 .2rem">Translations: leave a field empty to show the English text.</p>
        <div class="cma-tr">${LANGS.map(([l, n]) => `<span class="cma-tr-lang">${n}</span><input name="n_${l}" maxlength="60" value="${esc((s.texts[l] || {}).name || "")}" placeholder="Name" aria-label="${n}: name">
          <input name="d_${l}" maxlength="240" value="${esc((s.texts[l] || {}).desc || "")}" placeholder="Description" aria-label="${n}: description">`).join("")}</div>
      </details>
      <div class="row" style="margin-top:1.2rem"><button>Save</button><button type="button" class="ghost" id="spCancel">Cancel</button></div></form>`;
    const f = $("spF");
    const pick = e => { f.elements.icon.value = e; $("spNow").textContent = e;
      f.querySelectorAll("[data-emo]").forEach(b => { const on = b.dataset.emo === e; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }); };
    f.querySelectorAll("[data-emo]").forEach(b => b.onclick = () => pick(b.dataset.emo));
    f.elements.icon.oninput = () => pick(f.elements.icon.value.trim());
    f.querySelectorAll("[name=color]").forEach(r => r.onchange = () => { $("spNow").className = "cma-emo-now cc" + r.value; });
    if (s.isNew) f.elements.name.oninput = () => { if (!f.dataset.touched){ f.elements.id.value = slug(f.elements.name.value); $("spSlug").textContent = f.elements.id.value; } };
    f.elements.id.oninput = () => { f.dataset.touched = 1; $("spSlug").textContent = f.elements.id.value; };
    $("spCancel").onclick = () => { editing = null; drawSpaces(); };
    f.onsubmit = async e => {
      e.preventDefault();
      const v = n => f.elements[n].value.trim();
      const texts = {}; LANGS.forEach(([l]) => { if (v("n_" + l) || v("d_" + l)) texts[l] = { name:v("n_" + l), desc:v("d_" + l) }; });
      const space = { id:v("id"), icon:v("icon"), name:v("name"), desc:v("desc"), color:+v("color"), post:v("post"), open:f.elements.open.checked, rules:f.elements.rules.value.trim(), texts };
      const ok = await call({ action:"space", space, originalId:s.isNew ? null : s.id }, "Saved");
      if (ok){ editing = null; draw(); }
    };
  }

  /* ---------- members */
  function drawMembers(){
    const el = $("adm"), q = filt.q.trim().toLowerCase();
    const rows = data.members.filter(m => !q || (m.name + " " + m.email).toLowerCase().includes(q));
    el.innerHTML = `<div class="row nw-bar"><input type="search" id="cmQ" placeholder="Search a member" value="${esc(filt.q)}" aria-label="Search a member">
        <span class="small muted">Members who posted, were reported, are restricted or trusted.</span></div>
      <div class="card" style="padding:.4rem"><div class="table-wrap"><table>
        <tr><th>Member</th><th>Reputation</th><th>Posts</th><th>Answers</th><th>Waiting</th><th>Removed</th><th>Reported</th><th>Status</th><th></th></tr>
        ${rows.map(m => `<tr><td><b>${esc(m.name)}</b>${m.admin ? ` <span class="tag free">Admin</span>` : ""}<br><span class="small muted">${esc(m.email)} · active ${ago(m.last)}</span></td>
          <td class="small">${m.rep} · ${esc(m.level)}</td><td class="small">${m.threads}</td><td class="small">${m.replies}</td><td class="small">${m.pending || ""}</td>
          <td class="small ${m.removed ? "bad-text" : ""}">${m.removed || ""}</td><td class="small ${m.reported ? "bad-text" : ""}">${m.reported || ""}</td>
          <td class="small">${m.muted ? `<span class="tag warn">Restricted ${m.muted.until ? "until " + until(m.muted.until) : "for good"}</span>${m.muted.reason ? `<br>${esc(m.muted.reason)}` : ""}` : ""}${m.trusted ? `<span class="tag free">Trusted</span>` : ""}</td>
          <td style="text-align:right;white-space:nowrap">${m.admin ? "" : m.muted ? `<button type="button" class="ghost small" data-unmute="${esc(m.email)}">Lift the restriction</button>`
            : `<button type="button" class="ghost small danger-text" data-mute="${esc(m.email)}" data-name="${esc(m.name)}">Restrict…</button>`}
            ${m.admin ? "" : `<button type="button" class="ghost small" data-trust="${esc(m.email)}" title="Trusted members' links are not held for review">${m.trusted ? "Untrust" : "Trust"}</button>`}</td></tr>`).join("")
          || `<tr><td colspan="9" class="muted small">No member yet.</td></tr>`}
      </table></div></div>`;
    $("cmQ").oninput = e => { filt.q = e.target.value; const pos = e.target.selectionStart; drawMembers(); $("cmQ").focus(); $("cmQ").setSelectionRange(pos, pos); };
    el.querySelectorAll("[data-mute]").forEach(b => b.onclick = () => restrict(b.dataset.mute, b.dataset.name));
    el.querySelectorAll("[data-unmute]").forEach(b => b.onclick = () => call({ action:"unmute", email:b.dataset.unmute }, "Restriction lifted"));
    el.querySelectorAll("[data-trust]").forEach(b => b.onclick = () => call({ action:"trust", email:b.dataset.trust }, "Saved"));
  }
  // restrict a member: they can read, but not post, answer, vote or report, for a time or for good
  function restrict(email, name){
    const d = document.createElement("dialog");
    d.className = "rte-dialog";
    d.innerHTML = `<form id="muF"><h3>Restrict ${esc(name || email)}</h3>
      <p class="small muted">${esc(email)} can still read, but cannot post, answer, vote, report or propose communities. They see the reason and the end date.</p>
      <label>For how long<select name="days"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="30">30 days</option><option value="365">1 year</option><option value="0">For good</option></select></label>
      <label>Reason (shown to the member)<input name="note" maxlength="300" placeholder="e.g. Advertising links after a warning"></label>
      <label class="row" style="gap:.4rem;margin-top:.6rem"><input type="checkbox" name="hide" checked style="width:auto"> Also reject their posts waiting for review</label>
      <div class="row" style="margin-top:1rem;justify-content:flex-end"><button type="button" class="ghost" id="muNo">Cancel</button><button class="danger">Restrict</button></div></form>`;
    document.body.appendChild(d);
    d.addEventListener("close", () => d.remove());
    d.querySelector("#muNo").onclick = () => d.close();
    d.querySelector("#muF").onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      if (await call({ action:"mute", email, days:+f.days.value, note:f.note.value.trim(), hide:f.hide.checked }, "Restricted")) d.close();
    };
    d.showModal();
  }

  /* ---------- settings */
  function drawSettings(){
    const s = data.settings, el = $("adm");
    el.innerHTML = `<form class="card cma-set" id="stF">
      <h2 class="nw-h">Links</h2>
      <label class="cma-check"><input type="checkbox" name="linkReview" ${s.linkReview ? "checked" : ""}> Posts and answers with a link (web address, domain name or e-mail address) wait for an admin</label>
      <label>Sites that are always allowed <span class="small muted">(one per line or separated by commas; their sub-domains too. The platform's own address is always allowed.)</span>
        <textarea name="allowDomains" rows="3" placeholder="github.com&#10;youtube.com">${esc(s.allowDomains.join("\n"))}</textarea></label>
      <p class="small muted">Members you mark as <b>Trusted</b> (Members tab) can post links without review.</p>
      <h2 class="nw-h">Words</h2>
      <label>Banned words <span class="small muted">(one per line; accents and capitals do not matter; end with * for every word that starts with it, e.g. <code>idiot*</code>)</span>
        <textarea name="words" rows="7">${esc(s.words.join("\n"))}</textarea></label>
      <label>A post with a banned word<select name="wordAction"><option value="review" ${s.wordAction === "review" ? "selected" : ""}>waits for an admin</option><option value="block" ${s.wordAction === "block" ? "selected" : ""}>is refused (the member is asked to rephrase it)</option></select></label>
      <h2 class="nw-h">Reports and new members</h2>
      <label>Hide a post when it is reported by <input type="number" name="hideAfter" min="0" max="50" value="${s.hideAfter}" style="width:5rem;display:inline-block"> different members <span class="small muted">(0: never hide; it stays in Reports)</span></label>
      <label class="cma-check"><input type="checkbox" name="reviewNew" ${s.reviewNew ? "checked" : ""}> The first post of every member waits for an admin</label>
      <label class="cma-check"><input type="checkbox" name="proposals" ${s.proposals ? "checked" : ""}> Members can propose new communities</label>
      <h2 class="nw-h">News & Announcements</h2>
      <p class="small muted">Built in: every member belongs to it and cannot leave it, only admins post in it, and it cannot be changed or deleted. When you publish or change a course or a simulator, you are asked whether to announce it there; members read the announcement in their own language and get a notification (something new: every member; a changed course: its learners, those who saved it as a favourite and, for a new language version, the members who read that language; a changed simulator: every member).</p>
      <h2 class="nw-h">Community rules</h2>
      <label>One rule per line, shown on the community pages <span class="small muted">(empty: the built-in rules, shown in the visitor's language)</span>
        <textarea name="rules" rows="6" placeholder="Be respectful: no insults, hate speech or personal attacks.">${esc(s.rules.join("\n"))}</textarea></label>
      <div class="row" style="margin-top:1rem"><button>Save the settings</button></div></form>`;
    $("stF").onsubmit = e => {
      e.preventDefault(); const f = e.target;
      call({ action:"settings", settings:{ linkReview:f.linkReview.checked, allowDomains:f.allowDomains.value, words:f.words.value, wordAction:f.wordAction.value,
        hideAfter:+f.hideAfter.value, reviewNew:f.reviewNew.checked, proposals:f.proposals.checked, rules:f.rules.value } }, "Settings saved");
    };
  }

  /* Asked before a course or simulator change is published: post it in News & Announcements? o: {kind "course"|"sim",
     event "new"|"update", name, desc, items (server: community.course_changes), id (for the links), told (members
     notified, or null: every member), publishing}. Resolves "yes", "no" or null (cancelled: nothing is saved). */
  const ITEM = { chapter:"New chapter: ", lesson:"New lesson: ", lang:"Now available in " };
  const LANG = { en:"English", es:"Spanish", fr:"French", de:"German" };
  function askAnnounce(o){
    return new Promise(done => {
      const course = o.kind === "course", fresh = o.event === "new";
      const title = (fresh ? (course ? "New course: " : "New simulator: ") : (course ? "Course updated: " : "Simulator updated: ")) + o.name;
      const line = fresh ? (course ? "A new course is now available in the Academy." : "A new simulator is ready to try.")
        : (course ? "This course has new or improved content." : "This simulator has been improved.");
      const pick = t => (t && (t.en || Object.values(t)[0])) || "";
      const link = it => it.k === "lesson" ? `/#/lesson/${encodeURIComponent(o.id)}/${it.ci}/${it.li}` : it.k === "chapter" ? `/#/course/${encodeURIComponent(o.id)}` : "";
      const items = (o.items || []).map(it => `<li class="${it.in ? "in" : ""}">${ITEM[it.k]}${it.k === "lang" ? esc(LANG[it.l] || it.l)
        : `<a href="${link(it)}" target="_blank" rel="noopener">${esc(pick(it.t))}</a>`}</li>`).join("");
      const who = o.told == null ? "Every member gets a notification." : `${o.told} member${o.told === 1 ? "" : "s"} get${o.told === 1 ? "s" : ""} a notification${course && !fresh ? ": the learners of this course, those who saved it as a favourite" + ((o.items || []).some(it => it.k === "lang") ? " and the members who read its new language" : "") : ""}.`;
      const verb = o.publishing ? "Publish" : "Save";
      const d = document.createElement("dialog");
      d.className = "rte-dialog cma-ann"; d.setAttribute("aria-labelledby", "annH");
      d.innerHTML = `<h3 id="annH">📣 Announce this in News & Announcements?</h3>
        <p class="small muted" style="margin-top:0">The post is written for you; every member reads it in their own language. ${esc(who)}</p>
        <div class="cma-ann-post"><span class="small muted">AUTOLAXY team · Announcement</span><b>${esc(title)}</b><p>${esc(line)}</p>
          ${items ? `<ul>${items}</ul>` : ""}${o.desc ? `<p class="muted">${esc(o.desc)}</p>` : ""}</div>
        ${!fresh && course && !items ? `<p class="small muted">No new chapter, lesson or language: the post only says that the course was improved.</p>` : ""}
        <div class="row" style="justify-content:flex-end;gap:.5rem;margin-top:1rem">
          <button type="button" class="ghost" data-a="">Cancel</button>
          <button type="button" class="ghost" data-a="no">${verb} without announcing</button>
          <button type="button" data-a="yes">${verb} and announce</button></div>`;
      let answer = null;
      d.querySelectorAll("[data-a]").forEach(b => b.onclick = () => { answer = b.dataset.a || null; d.close(); });
      d.addEventListener("close", () => { d.remove(); done(answer); });
      document.body.appendChild(d); d.showModal();
      d.querySelector('[data-a="yes"]').focus();
    });
  }

  return { page, askAnnounce };
})();
