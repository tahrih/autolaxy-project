/* The bell in the top bar (index.html, and the pages made by server/pages.py): replies to and likes of the member's
   comments on news articles, and the community (server/community.py: kinds f…): answers in discussions they follow,
   upvotes, accepted answers, new posts in the communities they belong to (fpost, cid = the community; muted ones not), posts an admin approved or removed, a proposed community that opened, the team's posts
   about new and changed courses and simulators (fann, cid = "course-new" …, community.announce), and the editors'
   requests to publish (server/roles.py: aask to the admins (areply: asked again, with the answer to their note), who go to admin.html#/approvals; aback, aok, adel to the
   editor, who goes to admin.html#/requests; aid = "<kind>:<id>", cid = course|sim|news). Also in the admin site's sidebar.
   A finished course (cert, aid = the course, cid = the certificate ID, "" = not taken yet: the course page gives it).
   (GET/POST /api/notifications, datastore.notifications). Shown to signed-in members only;
   checked again every minute while the page is open and in view. window.AXNotify.refresh() after a sign-in or out. */
(function(){
  const $ = id => document.getElementById(id);
  const wrap = $("ntWrap"), btn = $("ntBtn"), panel = $("ntPanel"), badge = $("ntBadge");
  if (!wrap || !btn) return;
  const ESC = { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" };
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ESC[c]);
  const T = (s, ...a) => (window.I18N ? I18N.t(s) : s).replace(/\{(\d)\}/g, (m, i) => a[i]);
  const locale = () => window.I18N ? I18N.locale() : "en";
  let data = { items:[], unread:0 }, member = false;

  const call = (method, body) => fetch("/api/notifications", { method, credentials:"same-origin",
    headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" }, body: body ? JSON.stringify(body) : undefined })
    .then(r => r.status === 401 ? null : r.ok ? r.json() : Promise.reject(r));

  const ago = t => {
    const s = Date.now() / 1000 - t, rtf = new Intl.RelativeTimeFormat(locale(), { numeric:"auto" });
    for (const [u, n] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]])
      if (s >= n) return rtf.format(-Math.floor(s / n), u);
    return rtf.format(0, "second");
  };
  const ICON = {
    reply: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 8V4.5L3.5 11 10 17.5V14c4.6 0 7.8 1.4 10.5 5-1-5.2-4-10.2-10.5-11z"/></svg>`,
    like: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3 4.6 13a4.6 4.6 0 0 1 6.5-6.5l.9.9.9-.9a4.6 4.6 0 0 1 6.5 6.5z"/></svg>`,
    fvote: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 4 14h5v6h6v-6h5z"/></svg>`,
    faccept: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4.5 12.5 5 5 10-11"/></svg>`,
    fok: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6zM8.5 12l2.5 2.5 4.5-5"/></svg>`,
    fno: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6zM9.5 9.5l5 5m0-5-5 5"/></svg>`,
    fann: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 10v4h3l6 4.5v-13l-6 4.5zM16 9a4 4 0 0 1 0 6m2.5-8.5a7.5 7.5 0 0 1 0 11"/></svg>`,
    fspace: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="9" r="3"/><circle cx="16.5" cy="9" r="2.5"/><path d="M2.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5m.5-4.6c.8-.3 1.6-.4 2.5-.4 2.3 0 4 1.4 4.5 5"/></svg>`,
  };
  ICON.aask = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h8.5L19 8v12.5H6zM14 3.5V8h5M9 13.5l2.2 2.2 4.3-4.4"/></svg>`;
  ICON.aok = ICON.faccept;
  ICON.areply = ICON.reply;
  ICON.fpost = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h14v11H9.5L5 19.5zM8.5 8.5h7m-7 3.5h4.5"/></svg>`;
  ICON.aback = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 6 4.5 11l5 5M4.5 11H14a5.5 5.5 0 0 1 0 11h-2"/></svg>`;
  ICON.adel = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 6.5h15M9.5 6.5V4h5v2.5m-8 0 1 14h9l1-14M10 10.5v6m4-6v6"/></svg>`;
  ICON.freply = ICON.reply;
  ICON.cert = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 9.5 12 5l9.5 4.5L12 14zM6.5 11.5V16c1.5 1.6 3.3 2.3 5.5 2.3s4-.7 5.5-2.3v-4.5M21.5 9.5V15"/></svg>`;
  ICON.badge = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="5.5"/><path d="m8.7 13.6-1.7 7 5-2.6 5 2.6-1.7-7"/></svg>`;
  ICON.paynew = ICON.payok = ICON.payno = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v12.5H3zM3 10h18M6.5 15h4"/></svg>`;   // Premium paid with PayPal (server/plans.py; aid = the order, excerpt = why it was refused)
  ICON.gem = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4h11L21.5 9.5 12 20.5 2.5 9.5zM2.5 9.5h19M12 20.5 8 9.5 12 4l4 5.5z"/></svg>`;
  // Diamonds (server/diamonds.py: aid = why, title = the post, or an admin's reason, excerpt = how many)
  const GEM = { post:"Your post was useful to others: {0} Diamonds", reply:"Your answer earned {0} Diamonds", answer:"Your answer was accepted: {0} Diamonds", votes:"Members liked what you wrote: {0} Diamonds",
    back:"A reward was taken back: {0} Diamonds", weekly:"Weekly challenge completed: {0} Diamonds", achievement:"New achievement: {0} Diamonds" };
  const WHAT = { reply:"replied to your comment", like:"liked your comment", freply:"answered in a discussion you follow",
    fvote:"upvoted your post", faccept:"accepted your answer", fok:"approved your post", fno:"removed your post",
    fspace:"opened the community you proposed", fpost:"posted in a community you joined",
    paynew:"paid for Premium: please check the payment", payok:"confirmed your payment. Premium is open!", payno:"could not confirm your payment" };
  const ANN = { "course-new":"added a new course", "course-update":"updated a course you are taking",
    "sim-new":"added a new simulator", "sim-update":"updated a simulator" };
  // the editors' requests to publish (cid = what it is)
  const ASK = {
    aask: { course:"asks you to approve a course", sim:"asks you to approve a simulator", challenge:"asks you to approve a challenge", news:"asks you to approve an article" },
    areply: { course:"answered your note and asks again to approve the course", sim:"answered your note and asks again to approve the simulator", challenge:"answered your note and asks again to approve the challenge", news:"answered your note and asks again to approve the article" },
    aback: { course:"sent your course back with changes to make", sim:"sent your simulator back with changes to make", challenge:"sent your challenge back with changes to make", news:"sent your article back with changes to make" },
    aok: { course:"approved and published your course", sim:"approved and published your simulator", challenge:"approved and published your challenge", news:"approved and published your article" },
    adel: { course:"deleted the course you asked to publish", sim:"deleted the simulator you asked to publish", challenge:"deleted the challenge you asked to publish", news:"deleted the article you asked to publish" }
  };
  const what = n => n.kind === "gem" ? T(GEM[n.aid] || (+n.excerpt < 0 ? "An admin took Diamonds: {0}" : "You received {0} Diamonds"), +n.excerpt > 0 ? "+" + n.excerpt : n.excerpt) : n.kind === "badge" ? "You completed this challenge and earned its badge." : n.kind === "cert" ? n.cid ? "You completed this course. Your certificate is ready." : "You completed this course. You can get your certificate now."
    : n.kind === "fann" ? ANN[n.cid] || "posted an announcement"
    : n.kind === "fpost" && n.cid === "announcements" ? "posted in News & Announcements"
    : ASK[n.kind] ? ASK[n.kind][n.cid] || ASK[n.kind].course : WHAT[n.kind] || WHAT.reply;
  // where a notification leads: the comment under a news article, or the post in the community
  const href = n => n.kind === "paynew" ? "/admin.html#/plans" : n.kind === "payok" || n.kind === "payno" ? "/#/pricing" : n.kind === "gem" ? "/#/diamonds?tab=history" : n.kind === "badge" ? `/#/badge/${encodeURIComponent(n.aid)}` : n.kind === "cert" ? `/#/${n.cid ? "certificate" : "course"}/${encodeURIComponent(n.aid)}`
    : n.kind === "aask" || n.kind === "areply" ? `/admin.html#/approvals?k=${encodeURIComponent(n.aid)}`
    : ASK[n.kind] ? `/admin.html#/requests?k=${encodeURIComponent(n.aid)}`
    : n.kind === "fspace" ? `/#/space/${encodeURIComponent(n.cid)}`
    : n.kind === "fann" || n.kind === "fpost" ? `/#/thread/${encodeURIComponent(n.aid)}`
    : n.kind[0] === "f" ? `/#/thread/${encodeURIComponent(n.aid)}?r=${encodeURIComponent(n.cid)}`
    : `/news/${encodeURIComponent(n.aid)}#c-${encodeURIComponent(n.cid)}`;

  function drawBadge(){
    const n = data.unread;
    badge.hidden = !n; badge.textContent = n > 9 ? "9+" : String(n);
    const label = n ? T("Notifications ({0} new)", n) : T("Notifications");
    btn.setAttribute("aria-label", label); btn.title = label;
  }
  function drawPanel(){
    const item = n => `<li><a class="nt-item kind-${n.kind}${n.read ? "" : " new"}" href="${href(n)}" data-id="${esc(n.id)}">
        <span class="nt-ic" aria-hidden="true">${ICON[n.kind] || ""}</span>
        <span class="nt-txt">
          <span class="nt-what">${n.kind === "gem" ? "" : n.kind === "cert" || n.kind === "badge" ? `<b>${esc(T("Congratulations!"))}</b>` : n.by === "AUTOLAXY team" || n.by === "Anonymous member" ? `<b>${esc(T(n.by))}</b>` : `<b translate="no">${esc(n.by)}</b>`}${n.others ? ` <span>${esc(T(n.others === 1 ? "and 1 other" : "and {0} others", n.others))}</span>` : ""}
            <span>${esc(T(what(n)))}</span></span>
          ${n.excerpt && n.kind !== "gem" ? `<span class="nt-ex" translate="no">${n.kind === "fno" || n.kind === "payno" ? `${esc(T("Reason:"))} ` : n.kind === "aback" ? `${esc(T("Note:"))} ` : ""}“${esc(n.excerpt)}”</span>` : ""}
          <span class="nt-meta">${n.title ? `<span translate="no">${esc(n.title)}</span> · ` : ""}<time>${esc(ago(n.t))}</time></span>
        </span>${n.read ? "" : `<span class="nt-dot"><span class="sr-only">${esc(T("New"))}</span></span>`}</a></li>`;
    panel.innerHTML = `<div class="nt-head"><b>${esc(T("Notifications"))}</b>
        ${data.unread ? `<button type="button" class="nt-all">${esc(T("Mark all as read"))}</button>` : ""}</div>
      ${data.items.length ? `<ul class="nt-list">${data.items.map(item).join("")}</ul>`
        : `<p class="nt-empty">${esc(T("No notifications yet. Answers in the discussions you follow, upvotes, and replies to your comments on news articles will show up here."))}</p>`}`;
  }
  const show = d => { if (d){ data = d; if (window.AXDiamonds) AXDiamonds.balance(d.diamonds); drawBadge(); if (!panel.hidden) drawPanel(); } };

  async function refresh(){
    let d = null;
    try { d = await call("GET"); } catch(e){ return; }   // offline or server error: keep what is shown
    member = !!d;
    wrap.hidden = !member;
    if (!member){ close(); data = { items:[], unread:0 }; return; }
    show(d);
  }
  function open(){
    drawPanel(); panel.hidden = false; btn.setAttribute("aria-expanded", "true");
    const first = panel.querySelector("a, button"); if (first) first.focus({ preventScroll:true });
  }
  function close(){
    if (panel.hidden) return;
    panel.hidden = true; btn.setAttribute("aria-expanded", "false");
  }

  btn.addEventListener("click", e => { e.stopPropagation(); panel.hidden ? open() : close(); });
  document.addEventListener("click", e => { if (!wrap.contains(e.target)) close(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden){ close(); btn.focus(); } });
  panel.addEventListener("click", e => {
    const all = e.target.closest(".nt-all");
    if (all){ call("POST", { read:"all" }).then(show).catch(() => {}); return; }
    const a = e.target.closest("a.nt-item");
    if (!a) return;
    // marked as read on the way (keepalive: the request still goes when the page changes)
    if (a.classList.contains("new")) fetch("/api/notifications", { method:"POST", keepalive:true, credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" }, body: JSON.stringify({ read:[a.dataset.id] }) }).catch(() => {});
    close();
    // already on this article: go to the comment without reloading
    const url = new URL(a.href);
    if (url.pathname === location.pathname){ e.preventDefault(); history.replaceState(null, "", url.hash); window.dispatchEvent(new HashChangeEvent("hashchange")); setTimeout(refresh, 400); }
  });

  const tick = () => { if (member && document.visibilityState === "visible") refresh(); };
  setInterval(tick, 60000);
  document.addEventListener("visibilitychange", tick);
  window.addEventListener("ax-lang", () => { drawBadge(); if (!panel.hidden) drawPanel(); });

  window.AXNotify = { refresh };
  refresh();
})();
