/* The information pages (about, contact, privacy… and those added in the admin site), sent by server/pages.py.
   Each holds its text in every language it was written in (<article class="legal" lang="…">). */
(function(){
  const $ = id => document.getElementById(id);
  if (window.AXVisit) AXVisit.track("page_view", { path:location.pathname, ...AXVisit.entry() });   // articles and information pages count too
  const arts = [...document.querySelectorAll("article.legal")];
  /* Questions and answers page: a search box above the list of the language shown. It is inside an article marked
     translate="no", so its texts are translated here. */
  let faq = null;
  if (document.querySelector(".faq-list")){
    faq = document.createElement("div"); faq.className = "faq-tools";
    faq.innerHTML = `<input type="search" class="faq-search" maxlength="80"><p class="muted faq-none" role="status" hidden></p>`;
    const q = faq.querySelector("input");
    q.oninput = () => {
      const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean), list = faq.parentElement.querySelector(".faq-list");
      let n = 0;
      list.querySelectorAll(".faq-item").forEach(d => {
        const text = d.textContent.toLowerCase(), hit = words.every(w => text.includes(w));
        d.hidden = !hit; n += hit;
        if (words.length && hit && !d.open){ d.open = true; d.dataset.auto = "1"; }   // opened by the search: closed again when it is cleared
        if (!words.length && d.dataset.auto){ d.open = false; delete d.dataset.auto; }
      });
      faq.querySelector(".faq-none").hidden = n > 0;
    };
  }
  /* News articles (/news/<id>, server/news.py): one language; dates are written in the visitor's language. */
  ["artHero", "artBody"].forEach(id => { if ($(id)) AXRich.render($(id)); });   // videos, charts and PDF documents

  /* Sharing (buttons made by server/news.py): social networks open in a small window, "Copy link" copies the address,
     "Other apps" opens the device's own share menu where there is one. Each share is counted (news_share, admin dashboard). */
  const art = document.querySelector("article.nw-article[data-url]");
  if (art){
    const url = art.dataset.url, title = (art.querySelector("h1") || {}).textContent || document.title;
    const track = net => {
      if (window.AXVisit) AXVisit.track("news_share", { id:art.dataset.id, net, title:title.slice(0, 80) });
    };
    const said = document.querySelector(".nw-copied");
    const tell = text => { if (!said) return; said.textContent = I18N.t(text); clearTimeout(tell.t); tell.t = setTimeout(() => { said.textContent = ""; }, 3000); };
    art.querySelectorAll("[data-net]").forEach(a => a.addEventListener("click", e => {
      track(a.dataset.net);
      if (a.dataset.net === "email" || a.dataset.net === "whatsapp" || matchMedia("(max-width:700px)").matches) return;   // their own app / phones: a normal link
      e.preventDefault();
      const w = 620, h = 640, left = screenX + (outerWidth - w) / 2, top = screenY + (outerHeight - h) / 2;
      const win = window.open(a.href, "axshare", `width=${w},height=${h},left=${left},top=${top}`);   // ("noopener" here would hide whether it opened)
      if (win) win.opener = null; else window.open(a.href, "_blank", "noopener");   // pop-ups blocked: a new tab
    }));
    art.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(url); }
      catch(err){   // older browsers, or a page that is not https
        const t = document.createElement("textarea"); t.value = url; t.style.position = "fixed"; t.style.opacity = "0";
        document.body.append(t); t.select(); document.execCommand("copy"); t.remove();
      }
      track("copy"); tell("Link copied");
      b.classList.add("done"); setTimeout(() => b.classList.remove("done"), 1600);
    }));
    if (navigator.share) art.querySelectorAll("[data-native]").forEach(b => {
      b.hidden = false;
      b.addEventListener("click", () => navigator.share({ title, url }).then(() => track("more")).catch(() => {}));
    });
  }
  const dates = () => document.querySelectorAll("time[data-d]").forEach(t => {
    t.textContent = new Date(t.dataset.d + "T12:00:00").toLocaleDateString(I18N.locale(), { day:"numeric", month:"short", year:"numeric" });
  });
  const show = () => {
    dates();
    if (!arts.length) return;
    const a = arts.find(x => x.lang === I18N.lang) || arts.find(x => x.lang === "en") || arts[0];   // not written in this language: English
    arts.forEach(x => { x.hidden = x !== a; });
    AXRich.render(a);   // charts, videos and PDF documents
    document.title = a.querySelector("h1").textContent + " — AUTOLAXY";
    if (faq){
      const q = faq.querySelector("input"), label = I18N.t("Search the questions");
      q.placeholder = label; q.setAttribute("aria-label", label);
      faq.querySelector(".faq-none").textContent = I18N.t("No question matches your search.");
      a.querySelector(".faq-list").before(faq); q.oninput();
    }
  };
  window.addEventListener("ax-lang", show); show();

  $("backBtn").onclick = () => { if (history.length > 1 && document.referrer.startsWith(location.origin)) history.back(); else location.href = "/"; };

  /* Top menu: on one line when it fits, otherwise behind the menu button (as in js/app.js). */
  const bar = document.querySelector(".topbar"), nav = $("mainNav"), inner = bar.querySelector(".topbar-inner");
  const fit = () => { if (nav.classList.contains("open")) return; bar.classList.remove("compact");
    if (nav.scrollWidth > nav.clientWidth + 1 || inner.scrollWidth > inner.clientWidth + 1) bar.classList.add("compact"); };
  window.addEventListener("resize", fit); window.addEventListener("ax-lang", () => requestAnimationFrame(fit));
  document.addEventListener("DOMContentLoaded", fit); if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit); fit();
  $("menuBtn").onclick = e => { const open = nav.classList.toggle("open"); e.target.setAttribute("aria-expanded", String(open)); };

  const form = $("ctF");
  const meP = fetch("/api/me", { credentials:"same-origin" }).then(r => r.json()).catch(() => ({}));
  /* Members: the language saved with the account is used here too, and a change made here is saved with it
     (as on the platform's pages, js/app.js), so it comes back at the next log-in. */
  meP.then(me => {
    if (!me.user || !me.profile) return;
    if (me.profile.lang && me.profile.lang !== I18N.lang) I18N.set(me.profile.lang);
    window.addEventListener("ax-lang", () => fetch("/api/profile", { method:"POST", credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" }, body:JSON.stringify({ lang:I18N.lang }) }).catch(() => {}));
  });

  /* Comments under a news article (section made by server/news.py; data from /api/news/<id>/comments).
     Everyone reads them; signed-in members write, reply (one level: an answer to a reply joins the same thread,
     addressed to its author), like, and delete their own (admins: any). Texts are members' words: escaped, never translated. */
  const comBox = $("comBox"), artId = art && art.dataset.id;
  if (comBox && artId){
    const ESC = { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" };
    const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ESC[c]);
    const T = (s, ...a) => I18N.t(s).replace(/\{(\d)\}/g, (m, i) => a[i]);
    const api = (method, path, body) => fetch(path, { method, credentials:"same-origin",
      headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" }, body: body ? JSON.stringify(body) : undefined })
      .then(async r => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || T("Something went wrong. Please try again.")); return j; });
    const base = `/api/news/${encodeURIComponent(artId)}/comments`;
    const PAGE = 10;
    let me = null, data = { comments:[], count:0 }, shown = PAGE, replyTo = null, busy = false;

    const hue = name => [...String(name)].reduce((s, c) => (s * 31 + c.codePointAt(0)) % 360, 7);
    const avatar = name => name ? `<span class="cm-av" style="--h:${hue(name)}" aria-hidden="true">${esc(name.trim()[0].toUpperCase())}</span>`
      : `<span class="cm-av gone" aria-hidden="true"></span>`;
    const ago = t => {   // "5 minutes ago", in the visitor's language
      const s = Date.now() / 1000 - t, rtf = new Intl.RelativeTimeFormat(I18N.locale(), { numeric:"auto" });
      for (const [u, n] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]])
        if (s >= n) return rtf.format(-Math.floor(s / n), u);
      return rtf.format(0, "second");
    };
    const full = t => new Date(t * 1000).toLocaleString(I18N.locale(), { dateStyle:"long", timeStyle:"short" });
    const ICON = {
      like: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3 4.6 13a4.6 4.6 0 0 1 6.5-6.5l.9.9.9-.9a4.6 4.6 0 0 1 6.5 6.5z"/></svg>`,
      reply: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 8V4.5L3.5 11 10 17.5V14c4.6 0 7.8 1.4 10.5 5-1-5.2-4-10.2-10.5-11z"/></svg>`,
    };

    const composer = (kind, to) => me && me.registered && !me.readOnly ? `
      <form class="cm-form" data-kind="${kind}">${avatar(me.name)}
        <div class="cm-field">
          ${to ? `<p class="cm-to-line"><span>${T("Replying to")}</span> <b translate="no">${esc(to)}</b></p>` : ""}
          <textarea name="body" rows="${kind === "new" ? 3 : 2}" maxlength="2000" required
            placeholder="${esc(T(kind === "new" ? "Add a comment…" : "Write a reply…"))}" aria-label="${esc(T(kind === "new" ? "Add a comment…" : "Write a reply…"))}"></textarea>
          <div class="cm-row"><span class="cm-left" aria-live="polite"></span>
            ${kind === "reply" ? `<button type="button" class="ghost small" data-cancel>${T("Cancel")}</button>` : ""}
            <button type="submit" class="small">${T(kind === "new" ? "Post comment" : "Reply")}</button></div>
          <p class="cm-err" role="alert"></p>
        </div></form>` : "";

    const one = (c, reply) => {
      if (c.deleted) return `<li class="cm gone" id="c-${esc(c.id)}">${avatar("")}<div class="cm-main"><p class="cm-del-note">${T("This comment was deleted.")}</p>${reply ? "" : thread(c)}</div></li>`;
      return `<li class="cm${c.mine ? " mine" : ""}" id="c-${esc(c.id)}">${avatar(c.author)}
        <div class="cm-main">
          <div class="item-top"><p class="cm-head"><b translate="no">${esc(c.author)}</b>${c.mine ? `<span class="cm-you">${T("You")}</span>` : ""}
            <time datetime="${new Date(c.t * 1000).toISOString()}" title="${esc(full(c.t))}">${esc(ago(c.t))}</time></p>
            ${c.canDelete ? `<button type="button" class="cm-act cm-del" data-del="${esc(c.id)}">${T("Delete")}</button>` : ""}</div>
          <p class="cm-body" translate="no">${c.to ? `<span class="cm-to" translate="no">@${esc(c.to)}</span> ` : ""}${esc(c.body)}</p>
          <div class="cm-acts">
            <button type="button" class="cm-act cm-like${c.liked ? " on" : ""}" data-like="${esc(c.id)}" aria-pressed="${c.liked}"
              aria-label="${esc(T(c.liked ? "Unlike" : "Like"))}">${ICON.like}<span>${c.likes || T("Like")}</span></button>
            <button type="button" class="cm-act" data-reply="${esc(c.id)}" data-name="${esc(c.author)}">${ICON.reply}<span>${T("Reply")}</span></button>
          </div>
          ${replyTo && replyTo.id === c.id ? composer("reply", replyTo.name) : ""}
          ${reply ? "" : thread(c)}
        </div></li>`;
    };
    // the replies of a comment; the reply form for a reply sits under that reply
    const thread = c => (c.replies && c.replies.length) ? `<ol class="cm-replies">${c.replies.map(r => one(r, true)).join("")}</ol>` : "";

    const draw = () => {
      const h = $("comH");
      if (h) h.innerHTML = `${T("Comments")}${data.count ? ` <span class="nw-cn">${data.count}</span>` : ""}`;
      const link = document.querySelector(".nw-clink span");
      if (link) link.textContent = !data.count ? T("Comment") : data.count === 1 ? T("1 comment") : T("{0} comments", data.count);
      const top = !me || !me.user ? `<div class="cm-login"><p>${T("Log in to comment, reply and like comments.")}</p><a class="btn small" href="/#/profile" data-login>${T("Log in")}</a></div>`
        : !me.registered ? `<div class="cm-login"><p>${T("Finish creating your account to comment.")}</p><a class="btn small" href="/#/profile" data-login>${T("Finish my account")}</a></div>`
        : me.readOnly ? `<div class="cm-login"><p>${T("Your account can only read: you can learn, but not post, comment, like or review.")}</p></div>`   // given by the admins
        : composer("new");
      const list = data.comments.slice(0, shown);
      comBox.innerHTML = top + (!data.comments.length ? `<p class="cm-empty">${T("No comments yet. Start the conversation.")}</p>`
        : `<ol class="cm-list">${list.map(c => one(c)).join("")}</ol>`
          + (data.comments.length > shown ? `<button type="button" class="ghost cm-more" data-more>${T("Show more comments ({0})", data.comments.length - shown)}</button>` : ""));
    };

    // #c-<id> (a notification, a shared link): the comment is shown, scrolled to and highlighted
    const focusComment = () => {
      const m = location.hash.match(/^#c-(\w{1,20})$/);
      if (!m) return;
      const at = data.comments.findIndex(c => c.id === m[1] || (c.replies || []).some(r => r.id === m[1]));
      if (at < 0) return;
      if (at >= shown){ shown = at + 1; draw(); }
      const el = document.getElementById("c-" + m[1]);
      if (!el) return;
      el.scrollIntoView({ block:"center", behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" });
      el.classList.remove("hl"); void el.offsetWidth; el.classList.add("hl");
    };
    window.addEventListener("hashchange", focusComment);
    const load = () => api("GET", base).then(d => { data = d; draw(); focusComment(); })
      .catch(() => { comBox.innerHTML = `<p class="cm-empty">${T("The comments could not be loaded.")}</p>`; });

    comBox.addEventListener("click", async e => {
      const b = e.target.closest("button, a[data-login]");
      if (!b || busy) return;
      if (b.matches("[data-login]")){ sessionStorage.setItem("ax_return", JSON.stringify({ to: location.pathname + "#comments", t: Date.now() })); return; }
      if (b.matches("[data-more]")){ shown += PAGE; draw(); return; }
      if (b.matches("[data-cancel]")){ replyTo = null; draw(); return; }
      if (b.matches("[data-reply]") || b.matches("[data-like]")){
        if (me && me.readOnly){ comBox.querySelector(".cm-login").scrollIntoView({ block:"center", behavior:"smooth" }); return; }   // reads only
      }
      if (b.matches("[data-reply]")){
        if (!me || !me.user || !me.registered){ comBox.querySelector(".cm-login").scrollIntoView({ block:"center", behavior:"smooth" }); return; }
        replyTo = { id:b.dataset.reply, name:b.dataset.name }; draw();
        const f = comBox.querySelector('.cm-form[data-kind="reply"] textarea'); if (f) f.focus();
        return;
      }
      if (b.matches("[data-like]")){
        if (!me || !me.user || !me.registered){ comBox.querySelector(".cm-login").scrollIntoView({ block:"center", behavior:"smooth" }); return; }
        busy = true;
        try { data = await api("POST", `${base}/${encodeURIComponent(b.dataset.like)}/like`); draw(); } catch(err){ alert(err.message); }
        busy = false; return;
      }
      if (b.matches("[data-del]")){
        if (!confirm(T("Delete this comment?"))) return;
        busy = true;
        try { data = await api("DELETE", `${base}/${encodeURIComponent(b.dataset.del)}`); draw(); } catch(err){ alert(err.message); }
        busy = false;
      }
    });
    comBox.addEventListener("input", e => {   // characters left, shown near the limit
      const t = e.target.closest("textarea"); if (!t) return;
      const left = 2000 - t.value.length, out = t.closest(".cm-field").querySelector(".cm-left");
      out.textContent = left <= 200 ? T("{0} characters left", left) : "";
    });
    comBox.addEventListener("keydown", e => {   // Ctrl/⌘ + Enter sends
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.matches(".cm-form textarea")) e.target.form.requestSubmit();
    });
    comBox.addEventListener("submit", async e => {
      e.preventDefault();
      const f = e.target, text = f.body.value.trim(), btn = f.querySelector('button[type="submit"]'), err = f.querySelector(".cm-err");
      if (text.length < 2){ err.textContent = T("Write your comment first."); return; }
      btn.disabled = true; err.textContent = ""; busy = true;
      try {
        const reply = f.dataset.kind === "reply" ? replyTo : null;
        data = await api("POST", base, { body:text, parent: reply ? reply.id : "" });
        replyTo = null;
        if (!reply) shown = Math.max(shown, PAGE);
        draw();
        const mineNew = comBox.querySelector(".cm.mine");   // newest first: a new comment is at the top
        if (!reply && mineNew) mineNew.classList.add("fresh");
      } catch(ex){ err.textContent = ex.message; btn.disabled = false; }
      busy = false;
    });
    window.addEventListener("ax-lang", () => { if (data) draw(); });

    meP.then(m => {
      me = m && m.user ? { user:m.user, registered:!!m.registered, readOnly:!!m.readOnly, name:(m.profile && m.profile.username) || "Member" } : null;
      load();
    });
    if (location.hash === "#comments") setTimeout(() => $("comments").scrollIntoView(), 300);
  }

  meP.then(me => {
    if (window.AXDiamonds){   // Diamonds (js/diamonds.js), and the knowledge check under an article
      if (me.user) AXDiamonds.set(me.diamonds, me.user.email);
      if ($("checkBox") && art) AXDiamonds.checkBox($("checkBox"), art, me);
    }
    if (!me.user){ if (window.AXUserMenu){ AXUserMenu.set(null); fit(); } return; }   // signed out: Sign in, Get started
    const name = (me.profile && me.profile.name) || me.user.name || "";
    // the account button and its menu (js/usermenu.js); the points are only known on the platform's own pages
    if (window.AXUserMenu) AXUserMenu.set({ name, email:me.user.email, picture:me.user.picture, full:!!me.fullAccess, paid:me.source === "plan" ? (me.plan === "pro" ? "Professional" : "Premium") : "", admin:!!me.admin, staff:!!(me.admin || (me.editor || []).length), member:!!(me.profile || me.admin) });
    fit();
    if (form){ form.ctName.value = form.ctName.value || name; form.ctMail.value = form.ctMail.value || me.user.email; }
  }).catch(() => {});

  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const b = form.querySelector("button"), out = $("ctOut"); b.disabled = true; out.textContent = "";
    try {
      const r = await fetch("/api/contact", { method:"POST", credentials:"same-origin", headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" },
        body: JSON.stringify({ name:form.ctName.value, email:form.ctMail.value, topic:form.ctTopic.value, message:form.ctMsg.value, website:form.ctWeb.value, lang:I18N.lang }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Your message could not be sent. Please try again later.");
      form.ctMsg.value = ""; out.style.color = "var(--green)"; out.textContent = "Thank you! Your message has been sent.";
    } catch(err){ out.style.color = "var(--red)"; out.textContent = err instanceof TypeError ? "Your message could not be sent. Please try again later." : err.message; }
    b.disabled = false;
  };
})();
