/* Admin: the platform's social media links (admin.html#/social). The admin adds a network (Facebook, Instagram, …),
   pastes the address, orders the links by dragging them or with ↑ ↓, and saves: the footer of every page shows them
   as icons in that order (server/social.py, <!--SOCIAL--> in index.html). The networks and their icons come from the
   server (GET /api/admin/social), so the footer and this page always draw the same icons. */
window.AdminSocial = (() => {
  const HINT = {
    facebook:"https://www.facebook.com/yourpage", instagram:"https://www.instagram.com/yourname", x:"https://x.com/yourname",
    linkedin:"https://www.linkedin.com/company/yourcompany", youtube:"https://www.youtube.com/@yourchannel",
    tiktok:"https://www.tiktok.com/@yourname", snapchat:"https://www.snapchat.com/add/yourname", github:"https://github.com/yourname",
    discord:"https://discord.gg/yourinvite", telegram:"https://t.me/yourchannel", whatsapp:"https://wa.me/15551234567",
    pinterest:"https://www.pinterest.com/yourname", reddit:"https://www.reddit.com/r/yourcommunity",
    threads:"https://www.threads.net/@yourname", twitch:"https://www.twitch.tv/yourname", website:"https://www.example.com",
    email:"contact@example.com", other:"https://www.example.com/page"
  };

  async function page(){
    const { esc, api, head } = AXapp;   // made by admin-app.js, which loads after this file
    AXapp.setTitle("Social media");
    AXapp.render(head("Social media", "The links shown as icons in the footer of every page, in this order. Add a network, paste the address of your page, then drag the links into the order you want.")
      + `<div class="card"><p class="muted">Loading…</p></div>`);
    let data;
    try { data = await api("GET", "/api/admin/social"); }
    catch(e){ AXapp.render(head("Social media") + `<div class="notice bad">${esc(e.message)}</div>`); return; }
    const NETS = Object.fromEntries(data.networks.map(n => [n.id, n]));
    let links = data.links.map(l => ({ ...l })), saved = JSON.stringify(links), dragFrom = null;
    const dirty = () => JSON.stringify(links) !== saved;
    AXapp.setGuard(() => !dirty() || confirm("Leave without saving your changes to the social media links?"));

    AXapp.render(head("Social media", "The links shown as icons in the footer of every page, in this order. Add a network, paste the address of your page, then drag the links into the order you want.") + `
      <div class="soc-layout">
        <section class="card">
          <h2>Your links</h2>
          <ol class="soc-list" id="socList"></ol>
          <div class="soc-bar"><button type="button" id="socSave">Save</button><span class="small muted" id="socState" aria-live="polite"></span></div>
        </section>
        <aside>
          <section class="card">
            <h2>Add a link</h2>
            <div class="soc-add">${data.networks.map(n => `<button type="button" class="ghost small" data-add="${n.id}">${n.svg}<span>${esc(n.name)}</span></button>`).join("")}</div>
          </section>
          <section class="card soc-preview-card">
            <h2>In the footer</h2>
            <div class="soc-preview" data-theme="dark" id="socPrev"></div>
          </section>
        </aside>
      </div>`);
    const list = document.getElementById("socList"), state = document.getElementById("socState");

    function draw(focus){
      list.innerHTML = links.length ? links.map((l, i) => {
        const n = NETS[l.net];
        return `<li class="soc-row" data-i="${i}">
          <span class="soc-grip" draggable="true" title="Drag to move" aria-hidden="true">⠿</span>
          <span class="soc-ic" title="${esc(n.name)}">${n.svg}</span>
          <div class="soc-fields">
            <label class="soc-net" for="socU${i}">${esc(n.name)}</label>
            ${l.net === "other" ? `<input class="soc-name" data-f="name" data-i="${i}" maxlength="30" placeholder="Name shown on the icon" value="${esc(l.name)}" aria-label="Name of link ${i + 1}">` : ""}
            <input id="socU${i}" data-f="url" data-i="${i}" ${l.net === "email" ? `type="email"` : `type="url"`} maxlength="500" placeholder="${esc(HINT[l.net] || "")}" value="${esc(l.net === "email" ? l.url.replace(/^mailto:/, "") : l.url)}" spellcheck="false">
          </div>
          <span class="soc-act">
            <button type="button" class="ghost small" data-mv="${i}" data-d="-1" ${i ? "" : "disabled"} aria-label="Move ${esc(n.name)} up">↑</button>
            <button type="button" class="ghost small" data-mv="${i}" data-d="1" ${i < links.length - 1 ? "" : "disabled"} aria-label="Move ${esc(n.name)} down">↓</button>
            <button type="button" class="ghost small soc-del" data-del="${i}" aria-label="Remove ${esc(n.name)}">Remove</button>
          </span></li>`;
      }).join("") : `<li class="soc-empty muted">No links yet. Choose a network under “Add a link”.</li>`;
      preview(); status();
      if (focus != null){ const el = document.getElementById("socU" + focus); if (el) el.focus(); }
    }
    function preview(){
      const shown = links.filter(l => l.url.trim());
      document.getElementById("socPrev").innerHTML = shown.length
        ? `<ul class="foot-social">${shown.map(l => `<li><a href="#" tabindex="-1" title="${esc(l.net === "other" ? l.name : NETS[l.net].name)}">${NETS[l.net].svg}</a></li>`).join("")}</ul>`
        : `<p class="small muted" style="margin:0">Nothing is shown in the footer until a link has an address.</p>`;
    }
    const status = () => { state.textContent = dirty() ? "Unsaved changes" : "Saved"; };
    function move(from, to){
      if (to < 0 || to >= links.length || from === to) return;
      const [l] = links.splice(from, 1); links.splice(to, 0, l);
      draw();
      const b = list.querySelector(`[data-mv="${to}"][data-d="${to > from ? 1 : -1}"]`) || list.querySelector(`[data-mv="${to}"]`);
      if (b && !b.disabled) b.focus();
    }

    list.addEventListener("input", e => {
      const f = e.target.dataset.f; if (!f) return;
      links[+e.target.dataset.i][f] = e.target.value; preview(); status();
    });
    list.addEventListener("click", e => {
      const mv = e.target.closest("[data-mv]"), del = e.target.closest("[data-del]");
      if (mv) move(+mv.dataset.mv, +mv.dataset.mv + +mv.dataset.d);
      if (del){ links.splice(+del.dataset.del, 1); draw(); }
    });
    // dragging a row by its handle
    list.addEventListener("dragstart", e => {
      const row = e.target.closest(".soc-row"); if (!row) return;
      dragFrom = +row.dataset.i; row.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(dragFrom));
      e.dataTransfer.setDragImage(row, 20, 20);
    });
    list.addEventListener("dragover", e => {
      const row = e.target.closest(".soc-row"); if (dragFrom == null || !row) return;
      e.preventDefault();
      list.querySelectorAll(".drop").forEach(r => r.classList.remove("drop"));
      row.classList.add("drop");
    });
    list.addEventListener("drop", e => {
      const row = e.target.closest(".soc-row"); if (dragFrom == null || !row) return;
      e.preventDefault(); const from = dragFrom; dragFrom = null; move(from, +row.dataset.i);
    });
    list.addEventListener("dragend", () => { dragFrom = null; list.querySelectorAll(".dragging,.drop").forEach(r => r.classList.remove("dragging", "drop")); });

    document.querySelectorAll("[data-add]").forEach(b => b.onclick = () => {
      if (links.length >= 20) return toast("The footer shows at most 20 links.");
      links.push({ net:b.dataset.add, url:"", name:"" }); draw(links.length - 1);
    });
    document.getElementById("socSave").onclick = async ev => {
      const btn = ev.currentTarget, empty = links.findIndex(l => !l.url.trim());
      if (empty >= 0){ toast(`Add the address of ${NETS[links[empty].net].name}, or remove it.`); document.getElementById("socU" + empty).focus(); return; }
      btn.disabled = true;
      try {
        links = (await api("POST", "/api/admin/social", { links })).links.map(l => ({ ...l }));
        saved = JSON.stringify(links); draw(); toast("Saved. The footer shows the new links.");
      } catch(e){ toast(e.message); }
      btn.disabled = false;
    };
    draw();
  }
  return { page };
})();
