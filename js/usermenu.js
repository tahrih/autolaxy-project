/* The account button at the right of the top bar (#profileChip, in index.html and the pages made by server/pages.py).
   Signed out: a "Sign in" link and the "Get started" button (the account form, #/get-started). Signed in: the member's picture (or initial), first name and points; it opens a menu
   with Profile, Dashboard, Settings, Help (Admin area for admins) and Sign out.
   The page tells it who is signed in: AXUserMenu.set({name, email, picture, points, full, paid (the plan's name), admin, member}) or set(null)
   (js/app.js updateChip, js/pages.js). AXUserMenu.onSignOut(fn) replaces the default sign-out (log out, then home). */
(function(){
  const chip = document.getElementById("profileChip"), panel = document.getElementById("umPanel");
  if (!chip || !panel) return;
  const wrap = chip.parentElement;
  // signed out: Sign in, before the Get started button (in the page's HTML; made here for an older copy of it)
  let guest = wrap.previousElementSibling;
  if (!guest || !guest.classList.contains("um-guest")){
    guest = document.createElement("span"); guest.className = "um-guest"; wrap.parentElement.insertBefore(guest, wrap);
  }
  const ESC = { "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" };
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ESC[c]);
  const T = (s, ...a) => (window.I18N ? I18N.t(s) : s).replace(/\{(\d)\}/g, (m, i) => a[i]);
  // the platform's pages are hash routes of index.html; from the other pages they are reached through "/"
  const base = /^\/(index\.html)?$/.test(location.pathname) ? "#/" : "/#/";
  const svg = d => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const IC = {
    profile: svg('<circle cx="12" cy="8.2" r="3.8"/><path d="M4.5 20.2c.9-3.7 3.9-5.6 7.5-5.6s6.6 1.9 7.5 5.6"/>'),
    dashboard: svg('<rect x="3.5" y="3.5" width="7" height="8.5" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="5" rx="1.5"/><rect x="13.5" y="11.5" width="7" height="9" rx="1.5"/><rect x="3.5" y="15" width="7" height="5.5" rx="1.5"/>'),
    settings: svg('<path d="M18.83 9.43 L21.41 10.09 L21.41 13.91 L18.83 14.57 L18.65 15.01 L20.00 17.30 L17.30 20.00 L15.01 18.65 L14.57 18.83 L13.91 21.41 L10.09 21.41 L9.43 18.83 L8.99 18.65 L6.70 20.00 L4.00 17.30 L5.35 15.01 L5.17 14.57 L2.59 13.91 L2.59 10.09 L5.17 9.43 L5.35 8.99 L4.00 6.70 L6.70 4.00 L8.99 5.35 L9.43 5.17 L10.09 2.59 L13.91 2.59 L14.57 5.17 L15.01 5.35 L17.30 4.00 L20.00 6.70 L18.65 8.99z"/><circle cx="12" cy="12" r="3"/>'),   // a gear
    gems: svg('<path d="M6.5 4h11L21.5 9.5 12 20.5 2.5 9.5zM2.5 9.5h19M12 20.5 8 9.5 12 4l4 5.5z"/>'),
    help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.4 9.3a2.7 2.7 0 0 1 5.2 1c0 1.8-2.6 2.3-2.6 4"/><path d="M12 17.4v.2"/>'),
    admin: svg('<path d="M12 3 4.5 6v5.5c0 4.4 3.1 8.2 7.5 9.5 4.4-1.3 7.5-5.1 7.5-9.5V6z"/><path d="m9 12 2.2 2.2L15.3 10"/>'),
    out: svg('<path d="M14 4.5h4.2a1.8 1.8 0 0 1 1.8 1.8v11.4a1.8 1.8 0 0 1-1.8 1.8H14"/><path d="M10 8 6 12l4 4M6 12h9.5"/>'),
  };
  const CHEV = '<svg class="ax-ic um-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  let me = null, signOut = null;
  const G = window.AXDiamonds, gems = () => G && G.on() && me.member !== false ? G.get().balance : null;   // the Diamonds (js/diamonds.js)

  const first = n => String(n || "").trim().split(/\s+/)[0];
  const avatar = (m, cls) => m.picture
    ? `<img class="${cls}" src="${esc(m.picture)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="${cls}" aria-hidden="true">${esc((first(m.name) || m.email || "?").charAt(0).toUpperCase())}</span>`;

  function drawChip(){
    chip.setAttribute("translate", "no");
    if (!me){
      chip.removeAttribute("role"); chip.removeAttribute("aria-haspopup"); chip.removeAttribute("aria-expanded");
      chip.removeAttribute("aria-controls"); chip.removeAttribute("title");
      chip.classList.remove("signed");
      chip.removeAttribute("translate");
      const here = location.hash.split("?")[0];
      const cur = h => /^#/.test(base) && here === h.slice(1) ? ' aria-current="page"' : "";
      guest.hidden = false;
      guest.innerHTML = `<a href="${base}profile"${cur("#/profile")}>${esc(T("Sign in"))}</a>`;
      chip.href = base + "get-started"; chip.classList.add("go");
      chip.innerHTML = esc(T("Get started"));
      close();
      return;
    }
    guest.hidden = true; guest.innerHTML = "";
    chip.href = base + "profile"; chip.classList.remove("go");
    chip.classList.add("signed");
    chip.setAttribute("role", "button"); chip.setAttribute("aria-haspopup", "menu"); chip.setAttribute("aria-controls", "umPanel");
    chip.setAttribute("aria-expanded", String(!panel.hidden));
    chip.title = T("Account menu");
    chip.innerHTML = `${avatar(me, "um-av")}<span class="um-name">${esc(first(me.name) || me.email)}</span>`
      + (gems() != null ? `<span class="um-gem" title="${esc(T("Diamonds"))}">${G.gem()}${G.num(gems())}<span class="sr-only"> ${esc(T("Diamonds"))}</span></span>`
        : me.points != null ? `<span class="um-pts">${esc(T("{0} pts", me.points))}</span>` : "")
      + (me.full ? `<span class="um-star" title="${esc(T(me.paid || "Full access"))}">⭐</span>` : "") + CHEV;
  }

  function drawPanel(){
    const here = location.pathname === "/" || /index\.html$/.test(location.pathname) ? (location.hash.split("?")[0] || "#/") : "";
    const item = (href, ic, label, extra = "") => `<a role="menuitem" class="um-item" href="${href}"${here && href === here ? ' aria-current="page"' : ""}${extra}>${IC[ic]}<span>${esc(T(label))}</span></a>`;
    panel.innerHTML = `
      <div class="um-head">${avatar(me, "um-av big")}
        <div class="um-who"><b translate="no">${esc(me.name || me.email)}</b><span class="um-mail" translate="no">${esc(me.email)}</span>
          <span class="um-tags">${me.full ? `<span class="tag premium">⭐ ${esc(T(me.admin ? "Admin" : me.paid || "Full access"))}</span>` : ""}
            ${me.points != null ? `<span class="tag">${esc(T("{0} pts", me.points))}</span>` : ""}${gems() != null ? `<span class="tag gm-tag">${G.gem()} ${G.num(gems())}</span>` : ""}</span></div></div>
      <div class="um-list" role="none">
        ${item(base + "profile", "profile", "Profile")}
        ${item(base + "dashboard", "dashboard", "Dashboard")}
        ${gems() != null ? item(base + "diamonds", "gems", "Rewards & Diamonds") : ""}
        ${item(base + "settings", "settings", "Settings")}
        ${item(base + "help", "help", "Help")}
        ${me.admin || me.staff ? item("/admin.html", "admin", "Admin area ↗", ' target="_blank" rel="noopener"') : ""}
      </div>
      <div class="um-list um-foot" role="none"><button type="button" role="menuitem" class="um-item um-out">${IC.out}<span>${esc(T("Sign out"))}</span></button></div>`;
  }
  const items = () => [...panel.querySelectorAll("[role=menuitem]")];
  function open(focusFirst){
    drawPanel(); panel.hidden = false; chip.setAttribute("aria-expanded", "true"); wrap.classList.add("open");
    if (focusFirst) items()[0].focus({ preventScroll:true });
  }
  function close(back){
    if (panel.hidden) return;
    panel.hidden = true; chip.setAttribute("aria-expanded", "false"); wrap.classList.remove("open");
    if (back) chip.focus();
  }

  chip.addEventListener("click", e => {
    if (!me) return;   // signed out: the link goes to the log-in page
    e.preventDefault(); e.stopPropagation();
    panel.hidden ? open(e.detail === 0) : close();   // detail 0: opened with the keyboard, so the focus goes into the menu
  });
  chip.addEventListener("keydown", e => {
    if (!me) return;
    if (e.key === " " || e.key === "ArrowDown"){ e.preventDefault(); open(true); }
    else if (e.key === "ArrowUp"){ e.preventDefault(); open(false); const l = items(); l[l.length - 1].focus(); }
  });
  panel.addEventListener("keydown", e => {
    const l = items(), at = l.indexOf(document.activeElement);
    const go = i => { e.preventDefault(); l[(i + l.length) % l.length].focus(); };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(l.length - 1);
    else if (e.key === "Escape"){ e.preventDefault(); close(true); }
    else if (e.key === "Tab") close();
    else if (e.key === " " && document.activeElement && document.activeElement.tagName === "A"){ e.preventDefault(); document.activeElement.click(); }
  });
  panel.addEventListener("click", async e => {
    const a = e.target.closest(".um-item"); if (!a) return;
    close();
    if (!a.classList.contains("um-out")) return;
    if (signOut) return signOut();
    try { await fetch("/auth/logout", { method:"POST", credentials:"same-origin", headers:{ "X-Requested-With":"autolaxy" } }); } catch(err){}
    location.href = "/";
  });
  document.addEventListener("click", e => { if (!wrap.contains(e.target)) close(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden){ close(true); } });
  window.addEventListener("hashchange", () => { close(); if (!me) drawChip(); });
  window.addEventListener("ax-gems", () => { if (!me) return; drawChip(); if (!panel.hidden) drawPanel(); });
  window.addEventListener("ax-lang", () => { drawChip(); if (!panel.hidden) drawPanel(); });

  /* The top bar as it is when the page is left (reload, link, closed tab): the script at the end of <header> in
     index.html puts it back before the next page is drawn, so nothing in the bar moves while the scripts start. */
  let known = false;   // saved only once the page knows who is signed in (set)
  function saveTop(){
    if (!known) return;
    try {
      const d = document.documentElement, top = document.querySelector(".topbar"), nt = document.getElementById("ntWrap");
      const lang = document.getElementById("langSel"), theme = top && top.querySelector("[data-theme-toggle]");
      let langHtml = "";
      if (lang){   // the picker closed
        const c = lang.cloneNode(true);
        c.querySelectorAll("[aria-expanded]").forEach(x => x.setAttribute("aria-expanded", "false"));
        c.querySelectorAll("[role=listbox]").forEach(x => { x.hidden = true; });
        langHtml = c.innerHTML;
      }
      localStorage.setItem("ax_top", JSON.stringify({
        guest: d.classList.contains("ax-guest"),
        chip: { cls: chip.className, html: chip.innerHTML }, sign: guest.hidden ? "" : guest.innerHTML,
        nt: !!(nt && !nt.hidden), lang: langHtml,
        theme: theme ? theme.innerHTML : "", themeFor: d.getAttribute("data-theme"),
        compact: top ? { w: window.innerWidth, on: top.classList.contains("compact") } : null }));
    } catch(e){}
  }
  window.addEventListener("pagehide", saveTop);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveTop(); });

  window.AXUserMenu = {
    set(m){
      known = true;
      me = m && (m.email || m.name) ? m : null;
      // visitors who are not members (signed out, or the account not created yet): the top menu hides the links
      // marked data-members (server/pages.py MEMBERS_ONLY); those pages ask them to log in (js/app.js GUEST_PAGES)
      document.documentElement.classList.toggle("ax-guest", !me || me.member === false);
      drawChip(); if (me && !panel.hidden) drawPanel();
    },
    onSignOut(fn){ signOut = fn; },
    close
  };
})();
