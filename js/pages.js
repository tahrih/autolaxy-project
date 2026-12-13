/* The information pages (about, contact, privacy… and those added in the admin site), sent by server/pages.py.
   Each holds its text in every language it was written in (<article class="legal" lang="…">). */
(function(){
  const $ = id => document.getElementById(id);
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
  const news = $("artBody");
  if (news) AXRich.render(news);   // videos, charts and PDF documents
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
  fetch("/api/me", { credentials:"same-origin" }).then(r => r.json()).then(me => {
    if (!me.user) return;
    const name = (me.profile && me.profile.name) || me.user.name || "", chip = $("profileChip");
    chip.textContent = name.split(" ")[0] || me.user.email; chip.setAttribute("translate", "no"); fit();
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
