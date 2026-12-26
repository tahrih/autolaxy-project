/* AUTOLAXY admin: news (admin.html#/news, editor #/article/:id).
   Articles are written here with the lesson editor (pictures, tables, charts, YouTube/Vimeo videos, PDFs, sizes),
   sent by automation tools (n8n, Make, Zapier…) to /api/v1/news with an API key, or imported from RSS, Atom and JSON
   feeds that the server reads on its own (server/news.py). */
window.AdminNews = (function(){
  const A = () => window.AXapp;
  const esc = s => A().esc(s);
  const $ = i => document.getElementById(i);
  const LANGS = [["en", "English", "🇬🇧"], ["es", "Español", "🇪🇸"], ["fr", "Français", "🇫🇷"], ["de", "Deutsch", "🇩🇪"]];
  const flag = l => (LANGS.find(x => x[0] === l) || ["", "", l])[2];
  const day = d => d ? new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day:"numeric", month:"short", year:"numeric" }) : "—";
  const ago = t => {
    if (!t) return "never";
    const s = Date.now() / 1000 - t;
    return s < 90 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : Math.round(s / 86400) + " days ago";
  };
  const EVERY = [[15, "every 15 minutes"], [30, "every 30 minutes"], [60, "every hour"], [180, "every 3 hours"], [360, "every 6 hours"], [720, "twice a day"], [1440, "once a day"]];
  const state = a => a.status !== "published" ? ["draft", "○ Draft"] : a.date > today ? ["sched", "◷ Scheduled"] : ["pub", "● Published"];
  const origin = a => a.origin === "api" ? `API · ${esc(a.via || "key")}` : a.origin === "feed" ? `Feed · ${esc(a.via || "")}` : a.origin === "sample" ? "Sample" : "Written here";
  let today = new Date().toISOString().slice(0, 10), tab = "articles";
  let filt = { q:"", status:"", origin:"" }, shown = 50;

  function head(){
    A().setTitle("News");
    A().render(A().head("News", "Articles for the News page: write them here, let a tool such as n8n send them, or import them from news feeds.") +
      `<div class="nw-tabs" role="tablist" aria-label="News">${[["articles", "Articles"], ...(A().isAdmin() ? [["auto", "Automation (API)"], ["feeds", "News feeds"]] : [])].map(([k, t]) =>
        `<button type="button" role="tab" class="nw-tab ${k === tab ? "on" : ""}" aria-selected="${k === tab}" data-tab="${k}">${t}</button>`).join("")}</div>
      <div id="adm"><p class="muted">Loading…</p></div>`);
    document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { tab = b.dataset.tab; history.replaceState(null, "", "#/news" + (tab === "articles" ? "" : "?" + tab)); list(); });
  }

  /* ================================================================ list, keys and feeds */
  async function list(){
    const want = (location.hash.split("?")[1] || "");
    tab = ["auto", "feeds"].includes(want) && A().isAdmin() ? want : "articles";   // an editor: the articles only
    head();
    const el = $("adm");
    let data;
    try { data = await A().api("GET", "/api/admin/news"); } catch(e){ el.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
    today = data.today || today;
    const take = r => { if (r && r.articles) data = { ...data, ...r }; };
    let secret = null, editFeed = null, preview = null;

    function draw(){
      if (tab === "articles") drawArticles(); else if (tab === "auto") drawAuto(); else drawFeeds();
    }

    function drawArticles(){
      const arts = data.articles, samples = arts.filter(a => a.origin === "sample").length;
      const q = filt.q.trim().toLowerCase();
      const admin = A().isAdmin(), flow = window.AXflow, pub = a => a.status === "published";   // an editor: drafts only (AXflow)
      const asked = a => { const x = A().approval("news", a.id); return x && x.state === "pending"; };
      const rows = arts.filter(a => (!q || (a.title + " " + a.summary + " " + a.cat).toLowerCase().includes(q))
        && (!filt.status || state(a)[0] === filt.status) && (!filt.origin || (a.origin || "admin") === filt.origin));
      const drafts = arts.filter(a => a.status !== "published").length;
      el.innerHTML = `
        <div class="row nw-bar"><a class="btn" href="#/article/new">＋ Write an article</a>
          <input type="search" id="nwQ" placeholder="Search the articles" value="${esc(filt.q)}" aria-label="Search the articles">
          <select id="nwS" aria-label="Status"><option value="">Every status</option>${[["pub", "Published"], ["sched", "Scheduled"], ["draft", "Drafts"]].map(([v, t]) => `<option value="${v}" ${filt.status === v ? "selected" : ""}>${t}</option>`).join("")}</select>
          <select id="nwO" aria-label="Where it comes from"><option value="">Every source</option>${[["admin", "Written here"], ["api", "Automation (API)"], ["feed", "News feeds"], ["sample", "Samples"]].map(([v, t]) => `<option value="${v}" ${filt.origin === v ? "selected" : ""}>${t}</option>`).join("")}</select>
          <span class="small muted">${arts.length} articles${drafts ? ` · <b>${drafts}</b> draft${drafts > 1 ? "s" : ""} waiting` : ""}</span></div>
        ${!admin ? "" : `<div class="card nw-home"><label class="hp-count">🏠 The home page shows the <select id="nwHome" aria-label="Number of articles on the home page">${Array.from({ length:8 }, (_, k) =>
            `<option value="${k + 1}" ${k + 1 === data.homeCount ? "selected" : ""}>${k + 1}</option>`).join("")}</select> newest published article${data.homeCount > 1 ? "s" : ""}</label>
          <span class="small muted">${data.homeCount > 3 ? `set out ${window.AXhomeRows(data.homeCount).join(" + ")}, ` : ""}with a link to the News page (English articles for every visitor, the others for visitors using their language)</span></div>`}
        ${samples && admin ? `<div class="notice small">${samples} sample article${samples > 1 ? "s are" : " is"} shown on the News page (marked “Sample”), so that it is not empty. <button type="button" class="ghost small danger-text" id="nwSamples">Delete the samples</button></div>` : ""}
        <div class="card" style="padding:.4rem"><div class="table-wrap"><table class="nw-table">
          <tr><th></th><th>Article</th><th>Category</th><th>Status</th><th>Date</th><th>From</th><th></th></tr>
          ${rows.slice(0, shown).map(a => { const [k, t] = state(a); return `<tr>
            <td class="nw-cover">${a.image ? `<img src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span aria-hidden="true">📰</span>`}</td>
            <td><a href="#/article/${esc(a.id)}"><b>${esc(a.title)}</b></a> <span title="Language">${flag(a.lang)}</span><br><span class="small muted nw-sum">${esc(a.summary)}</span></td>
            <td class="small">${esc(a.cat)}</td>
            <td>${pub(a) ? `<span class="tag ${k === "pub" ? "free" : ""}">${t}</span>` : flow.tag("news", a.id, false)}</td>
            <td class="small" style="white-space:nowrap">${day(a.date)}</td>
            <td class="small">${origin(a)}</td>
            <td style="text-align:right;white-space:nowrap"><a class="btn ghost small" href="#/article/${esc(a.id)}">${flow.canChange(pub(a)) ? "Edit" : "Open"}</a>
              ${admin ? `<button type="button" class="ghost small" data-pub="${esc(a.id)}">${a.status === "published" ? "Unpublish" : "Publish"}</button>`
                : !pub(a) && !asked(a) ? `<button type="button" class="small" data-ask="${esc(a.id)}">Ask to publish</button>` : ""}
              <a class="btn ghost small" href="/news/${esc(a.id)}" target="_blank" rel="noopener">View ↗</a>
              ${flow.canChange(pub(a)) ? `<button type="button" class="ghost small danger-text" data-del="${esc(a.id)}">Delete</button>` : ""}</td></tr>`; }).join("")
            || `<tr><td colspan="7" class="muted small">${arts.length ? "No article matches." : "No article yet. Write one, or connect a tool or a news feed."}</td></tr>`}
        </table></div>
        ${rows.length > shown ? `<p style="text-align:center"><button type="button" class="ghost" id="nwMore">Show more (${rows.length - shown})</button></p>` : ""}</div>`;
      const refilter = () => { shown = 50; drawArticles(); };
      $("nwQ").oninput = e => { filt.q = e.target.value; const pos = e.target.selectionStart; refilter(); $("nwQ").focus(); $("nwQ").setSelectionRange(pos, pos); };
      $("nwS").onchange = e => { filt.status = e.target.value; refilter(); };
      el.querySelectorAll("[data-ask]").forEach(b => b.onclick = async () => { b.disabled = true; if (await flow.ask("news", b.dataset.ask)) drawArticles(); else b.disabled = false; });
      if ($("nwHome")) $("nwHome").onchange = async e => {
        try { take(await A().api("POST", "/api/admin/news", { homeCount:+e.target.value })); toast("Home page updated"); } catch(err){ toast(err.message); }
        drawArticles();
      };
      $("nwO").onchange = e => { filt.origin = e.target.value; refilter(); };
      if ($("nwMore")) $("nwMore").onclick = () => { shown += 50; drawArticles(); };
      if ($("nwSamples")) $("nwSamples").onclick = async () => {
        if (!confirm("Delete every sample article? Visitors will only see your own articles.")) return;
        try { take(await A().api("DELETE", "/api/admin/news?samples=1")); toast("Samples deleted"); drawArticles(); } catch(e){ toast(e.message); }
      };
      el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
        const a = arts.find(x => x.id === b.dataset.del);
        if (!confirm(`Delete the article “${a.title}”? This cannot be undone.`)) return;
        try { take(await A().api("DELETE", "/api/admin/news?id=" + encodeURIComponent(a.id))); toast("Article deleted"); drawArticles(); } catch(e){ toast(e.message); }
      });
      el.querySelectorAll("[data-pub]").forEach(b => b.onclick = async () => {
        b.disabled = true;
        try {
          const full = (await A().api("GET", "/api/admin/news?id=" + encodeURIComponent(b.dataset.pub))).article;
          const on = full.status !== "published";   // published: dated today at the earliest
          await A().api("POST", "/api/admin/news", { article:{ ...full, status:on ? "published" : "draft", date:on && full.date < today ? today : full.date }, originalId:full.id });
          take(await A().api("GET", "/api/admin/news")); toast(on ? "Published" : "Moved back to the drafts"); drawArticles();
        } catch(e){ toast(e.message); b.disabled = false; }
      });
    }

    /* ---------- automation: API keys and how to use them */
    function drawAuto(){
      const base = location.origin, ep = base + "/api/v1/news";
      const sample = JSON.stringify({ title:"Euro NCAP adds new ADAS tests", markdown:"## What changes\n\nThe new protocol tests **lane keeping** at night.\n\nhttps://www.youtube.com/watch?v=VIDEO_ID", summary:"Short text for the news card (optional).", category:"ADAS", image:"https://example.com/cover.jpg", external_id:"rss-guid-or-any-unique-id", source_name:"Euro NCAP", source_url:"https://example.com/original-article", lang:"en" }, null, 2);
      el.innerHTML = `
        ${secret ? `<div class="notice ok nw-secret"><b>Your new key — copy it now.</b> It is shown only this once; the server keeps only a fingerprint of it.
          <div class="row" style="margin-top:.5rem"><input readonly id="nwSecret" class="mono" value="${esc(secret)}" aria-label="New API key"><button type="button" id="nwCopy">Copy</button></div></div>` : ""}
        <div class="card"><h2 class="nw-h">API keys</h2>
          <p class="small muted">A tool (n8n, Make, Zapier, a script…) sends articles with a key. Make one key per tool, so that you can delete one without stopping the others.</p>
          <div class="table-wrap"><table>
            <tr><th>Name</th><th>Key</th><th>Articles it sends</th><th>Made</th><th>Last used</th><th></th></tr>
            ${data.keys.map(k => `<tr><td><b>${esc(k.name)}</b></td><td class="mono small">axk_…${esc(k.tail)}</td>
              <td><select data-kpub="${esc(k.id)}" aria-label="What happens to the articles of ${esc(k.name)}"><option value="0">are saved as drafts</option><option value="1" ${k.publish ? "selected" : ""}>are published at once</option></select></td>
              <td class="small">${ago(k.created)}</td><td class="small">${ago(k.used)}</td>
              <td style="text-align:right"><button type="button" class="ghost small danger-text" data-kdel="${esc(k.id)}">Delete</button></td></tr>`).join("")
              || `<tr><td colspan="6" class="muted small">No key yet.</td></tr>`}
          </table></div>
          <form class="row nw-keyform" id="nwKey" style="margin-top:.8rem">
            <label>Name<input name="name" maxlength="60" placeholder="e.g. n8n" required></label>
            <label>Articles it sends<select name="publish"><option value="0">are saved as drafts (you check them first)</option><option value="1">are published at once</option></select></label>
            <button>＋ Make a key</button></form></div>

        <div class="card"><h2 class="nw-h">Send an article</h2>
          <p><b>POST</b> <span class="mono">${esc(ep)}</span> <button type="button" class="ghost small" data-copy="${esc(ep)}">Copy</button></p>
          <p class="small">Header <span class="mono">Authorization: Bearer &lt;your key&gt;</span> (or <span class="mono">X-API-Key: &lt;your key&gt;</span>) and a JSON body:</p>
          <pre class="nw-code">${esc(sample)}</pre>
          <div class="table-wrap"><table class="small">
            <tr><th>Field</th><th>What it is</th></tr>
            <tr><td class="mono">title</td><td><b>Required.</b> Up to 200 characters.</td></tr>
            <tr><td class="mono">html</td><td>The text as HTML: paragraphs, headings, lists, tables, pictures (<span class="mono">https://</span>), links. YouTube and Vimeo <span class="mono">&lt;iframe&gt;</span> players are kept as videos; scripts and other embeds are removed.</td></tr>
            <tr><td class="mono">markdown</td><td>Or the text as Markdown (what AI nodes usually write): # headings, **bold**, lists, | tables |, ![pictures](https://…), and a YouTube or Vimeo link alone on a line becomes a video.</td></tr>
            <tr><td class="mono">text</td><td>Or plain text: paragraphs separated by an empty line.</td></tr>
            <tr><td class="mono">summary</td><td>Up to 300 characters, shown on the news cards. Made from the text when missing.</td></tr>
            <tr><td class="mono">category</td><td>e.g. ADAS, Electric Vehicles. “News” when missing.</td></tr>
            <tr><td class="mono">image</td><td>Cover picture: an <span class="mono">https://</span> address, or one returned by <span class="mono">POST ${esc(base)}/api/v1/upload</span> (send the picture's bytes as the body).</td></tr>
            <tr><td class="mono">external_id</td><td>Your own id for the article (e.g. the id of the item in the source). Sending the same <span class="mono">external_id</span> again <b>changes</b> that article instead of adding a new one, so a workflow that runs twice makes no duplicates.</td></tr>
            <tr><td class="mono">status</td><td><span class="mono">draft</span> or <span class="mono">published</span>. A key set to “drafts” always saves drafts. Without it: what the key is set to.</td></tr>
            <tr><td class="mono">date</td><td><span class="mono">2026-12-31</span> or an ISO date-time. A later date publishes it on that day.</td></tr>
            <tr><td class="mono">lang</td><td><span class="mono">en</span>, <span class="mono">es</span>, <span class="mono">fr</span> or <span class="mono">de</span>. English articles are shown to every visitor; the others only to visitors using that language.</td></tr>
            <tr><td class="mono">author, source_name, source_url</td><td>Shown under the title and at the end of the article (“Source: …”).</td></tr>
          </table></div>
          <p class="small muted">Answer: <span class="mono">201 {"id", "status", "created": true, "url"}</span> for a new article, <span class="mono">200</span> when it changed one. Up to 50 articles can be sent at once as a JSON list.
            Also: <span class="mono">GET /api/v1/news</span> (the newest articles), <span class="mono">DELETE /api/v1/news/&lt;id&gt;</span> or <span class="mono">DELETE /api/v1/news?external_id=…</span> (only articles that came through the API).</p>
        </div>

        <div class="card"><h2 class="nw-h">With n8n</h2>
          <ol class="nw-steps">
            <li>Make a key above, named “n8n”.</li>
            <li>In n8n, add an <b>HTTP Request</b> node at the end of your workflow (after an RSS Read, an AI Agent or a Schedule Trigger, for example).</li>
            <li>Method <b>POST</b>, URL <span class="mono">${esc(ep)}</span>.</li>
            <li>Authentication: <b>Generic Credential Type</b> → <b>Header Auth</b>. Name <span class="mono">Authorization</span>, Value <span class="mono">Bearer axk_…</span> (your key).</li>
            <li>Send Body: on, Body Content Type <b>JSON</b>, Specify Body <b>Using Fields Below</b>: add <span class="mono">title</span>, <span class="mono">markdown</span> (or <span class="mono">html</span>), <span class="mono">external_id</span>… and drag the values from the previous node.</li>
            <li>Run the node once: the article appears in the list (as a draft if the key saves drafts).</li>
          </ol>
          <p class="small muted">n8n must be able to reach this site. With n8n on this computer: <span class="mono">${esc(base)}</span>; with n8n in Docker: <span class="mono">http://host.docker.internal:${esc(location.port || "80")}</span>; with n8n Cloud, Make or Zapier: the site must be online (its public https:// address).</p>
          <p class="small">curl test:</p>
          <pre class="nw-code">curl -X POST ${esc(ep)} \\
  -H "Authorization: Bearer axk_…" -H "Content-Type: application/json" \\
  -d '{"title":"Test from curl","text":"Hello","status":"draft"}'</pre>
        </div>`;
      if ($("nwCopy")) $("nwCopy").onclick = () => { $("nwSecret").select(); navigator.clipboard.writeText(secret).then(() => toast("Key copied"), () => toast("Select the key and copy it")); };
      el.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => toast("Copied")));
      $("nwKey").onsubmit = async e => {
        e.preventDefault(); const f = e.target;
        try { const r = await A().api("POST", "/api/admin/news", { key:{ name:f.name.value, publish:f.publish.value === "1" } }); take(r); secret = r.secret; drawAuto(); toast("Key made"); }
        catch(err){ toast(err.message); }
      };
      el.querySelectorAll("[data-kpub]").forEach(s => s.onchange = async () => {
        try { take(await A().api("POST", "/api/admin/news", { keyPublish:{ id:s.dataset.kpub, publish:s.value === "1" } })); toast("Saved"); } catch(e){ toast(e.message); drawAuto(); }
      });
      el.querySelectorAll("[data-kdel]").forEach(b => b.onclick = async () => {
        const k = data.keys.find(x => x.id === b.dataset.kdel);
        if (!confirm(`Delete the key “${k.name}”? Tools that use it can no longer send articles. Their articles stay.`)) return;
        try { take(await A().api("DELETE", "/api/admin/news?key=" + encodeURIComponent(k.id))); secret = null; toast("Key deleted"); drawAuto(); } catch(e){ toast(e.message); }
      });
    }

    /* ---------- news feeds (RSS, Atom, JSON APIs) read by the server */
    const blankFeed = () => ({ id:"", name:"", url:"", path:"", every:60, cat:"", lang:"en", publish:false, full:false, active:true, headerName:"", headerSet:false });
    function drawFeeds(){
      const f = editFeed;
      el.innerHTML = `
        <div class="card"><h2 class="nw-h">News feeds</h2>
          <p class="small muted">The server reads these sources on its own and adds the new articles: RSS and Atom feeds of news sites and blogs, news APIs that answer JSON (NewsAPI, GNews, The Guardian…), WordPress sites (<span class="mono">/wp-json/wp/v2/posts?_embed</span>) and JSON Feed.</p>
          <div class="table-wrap"><table>
            <tr><th>Source</th><th>Read</th><th>New articles</th><th>Last read</th><th>Taken</th><th></th></tr>
            ${data.feeds.map(x => `<tr>
              <td><b>${esc(x.name)}</b>${x.active ? "" : ` <span class="tag">paused</span>`}<br><span class="small muted nw-url">${esc(x.url)}</span></td>
              <td class="small">${esc((EVERY.find(e => e[0] === x.every) || EVERY[2])[1])}</td>
              <td class="small">${x.publish ? "published" : "drafts"} · ${x.full ? "full text" : "summary + link"}${x.cat ? ` · ${esc(x.cat)}` : ""} · ${flag(x.lang)}</td>
              <td class="small">${ago(x.last)}${x.error ? `<br><span class="bad-text">${esc(x.error)}</span>` : x.last ? `<br><span class="muted">${x.found} items in the feed</span>` : ""}</td>
              <td class="small">${x.count || 0}</td>
              <td style="text-align:right;white-space:nowrap"><button type="button" class="ghost small" data-fetch="${esc(x.id)}">Read now</button>
                <button type="button" class="ghost small" data-fedit="${esc(x.id)}">Edit</button>
                <button type="button" class="ghost small danger-text" data-fdel="${esc(x.id)}">Delete</button></td></tr>`).join("")
              || `<tr><td colspan="6" class="muted small">No source yet.</td></tr>`}
          </table></div>
          ${f ? "" : `<p style="margin-top:.8rem"><button type="button" id="fAdd">＋ Add a source</button></p>`}</div>
        ${f ? `<form class="card nw-feed" id="fForm"><h2 class="nw-h">${f.id ? "Change the source" : "New source"}</h2>
          <div class="nw-fgrid">
            <label>Name<input name="name" maxlength="80" required value="${esc(f.name)}" placeholder="e.g. Electrek"></label>
            <label class="wide">Address of the feed or API<input name="url" type="url" maxlength="1000" required value="${esc(f.url)}" placeholder="https://example.com/feed/"></label>
            <label>Read it<select name="every">${EVERY.map(([v, t]) => `<option value="${v}" ${+f.every === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
            <label>Category <span class="muted small">(empty: the one of each item)</span><input name="cat" maxlength="40" list="nwCats" value="${esc(f.cat)}"></label>
            <label>Language of the articles<select name="lang">${LANGS.map(([l, n]) => `<option value="${l}" ${f.lang === l ? "selected" : ""}>${n}</option>`).join("")}</select></label>
            <label>New articles<select name="publish"><option value="0">are saved as drafts (you check them first)</option><option value="1" ${f.publish ? "selected" : ""}>are published at once</option></select></label>
            <label class="wide">Text taken<select name="full"><option value="0">the summary, with a link to the original article (recommended)</option><option value="1" ${f.full ? "selected" : ""}>the full text, when the feed has it</option></select></label>
          </div>
          <p class="small muted">Take the full text only from sources that allow it (your own sites, free licences): news sites' articles are protected by copyright.</p>
          <details ${f.path || f.headerName ? "open" : ""}><summary class="small"><b>For JSON APIs</b></summary>
            <div class="nw-fgrid" style="margin-top:.6rem">
              <label>Path of the list <span class="muted small">(optional)</span><input name="path" maxlength="100" value="${esc(f.path)}" placeholder="found on its own, e.g. data.items"></label>
              <label>Key header name <span class="muted small">(optional)</span><input name="headerName" maxlength="60" value="${esc(f.headerName)}" placeholder="e.g. X-Api-Key"></label>
              <label>Key header value<input name="headerValue" type="password" maxlength="500" autocomplete="off" placeholder="${f.headerSet ? "saved — leave empty to keep it" : "the API's key"}"></label>
            </div>
            <p class="small muted">A key can also be part of the address (<span class="mono">?apiKey=…</span>) when the API allows it.</p></details>
          <label class="check"><input type="checkbox" name="active" ${f.active ? "checked" : ""}> Read this source automatically</label>
          <datalist id="nwCats">${data.cats.map(c => `<option value="${esc(c)}">`).join("")}</datalist>
          <div class="row" style="margin-top:.8rem"><button type="button" class="ghost" id="fTest">Test</button><button>Save and read now</button>
            <button type="button" class="ghost" id="fCancel">Cancel</button><span class="small" id="fMsg" role="status"></span></div>
          ${preview ? `<div class="nw-preview">${preview.error ? `<p class="bad-text">${esc(preview.error)}</p>` : `<p class="small"><b>${preview.found}</b> items found. The first ones:</p>
            <ul>${preview.items.map(i => `<li>${i.image ? `<img src="${esc(i.image)}" alt="" referrerpolicy="no-referrer">` : ""}<div><b>${esc(i.title)}</b> <span class="small muted">${esc(i.date)}</span><br><span class="small">${esc(i.summary)}</span></div></li>`).join("")}</ul>`}</div>` : ""}
        </form>` : ""}`;
      if ($("fAdd")) $("fAdd").onclick = () => { editFeed = blankFeed(); preview = null; drawFeeds(); $("fForm").name.focus(); };
      el.querySelectorAll("[data-fedit]").forEach(b => b.onclick = () => { editFeed = { ...data.feeds.find(x => x.id === b.dataset.fedit) }; preview = null; drawFeeds(); $("fForm").scrollIntoView({ block:"start" }); });
      el.querySelectorAll("[data-fetch]").forEach(b => b.onclick = async () => {
        b.disabled = true; b.textContent = "Reading…";
        try { const r = await A().api("POST", "/api/admin/news", { fetch:b.dataset.fetch }); take(r);
          toast(r.result.error ? r.result.error : r.result.added ? `${r.result.added} new article${r.result.added > 1 ? "s" : ""}` : "Nothing new"); }
        catch(e){ toast(e.message); }
        drawFeeds();
      });
      el.querySelectorAll("[data-fdel]").forEach(b => b.onclick = async () => {
        const x = data.feeds.find(y => y.id === b.dataset.fdel);
        if (!confirm(`Delete the source “${x.name}”?`)) return;
        const all = x.count && confirm(`Also delete the articles taken from “${x.name}”?\n\nOK: delete them. Cancel: keep them.`);
        try { take(await A().api("DELETE", `/api/admin/news?feed=${encodeURIComponent(x.id)}${all ? "&articles=1" : ""}`)); if (editFeed && editFeed.id === x.id) editFeed = null; toast("Source deleted"); drawFeeds(); }
        catch(e){ toast(e.message); }
      });
      if (!f) return;
      const form = $("fForm"), msg = (t, bad) => { $("fMsg").textContent = t; $("fMsg").className = "small " + (bad ? "bad-text" : ""); };
      const read = () => ({ id:f.id, name:form.name.value, url:form.url.value.trim(), every:+form.every.value, cat:form.cat.value, lang:form.lang.value,
        publish:form.publish.value === "1", full:form.full.value === "1", path:form.path.value.trim(), headerName:form.headerName.value.trim(),
        headerValue:form.headerValue.value, active:form.active.checked });
      const keep = () => { editFeed = { ...read(), headerSet:f.headerSet }; };
      $("fCancel").onclick = () => { editFeed = null; preview = null; drawFeeds(); };
      $("fTest").onclick = async () => {
        if (!form.reportValidity()) return;
        msg("Reading the source…");
        try { preview = await A().api("POST", "/api/admin/news", { preview:read() }); } catch(e){ preview = { error:e.message }; }
        keep(); drawFeeds();
      };
      form.onsubmit = async e => {
        e.preventDefault(); msg("Saving…");
        try {
          const r = await A().api("POST", "/api/admin/news", { feed:read() }); take(r);
          const got = await A().api("POST", "/api/admin/news", { fetch:r.feed.id }); take(got);
          editFeed = null; preview = null; drawFeeds();
          toast(got.result.error ? "Saved, but: " + got.result.error : `Saved · ${got.result.added} new article${got.result.added === 1 ? "" : "s"}`);
        } catch(err){ msg(err.message, true); }
      };
    }
    draw();
  }

  /* ================================================================ article editor */
  async function editor(id){
    A().setTitle("Article");
    A().render(`<p class="muted">Loading…</p>`);
    let origId = id === "new" ? "" : id, a, cats = [], ed = null, dirty = false, idTouched = !!origId;
    try {
      const all = await A().api("GET", "/api/admin/news"); cats = all.cats; today = all.today || today;
      a = origId ? (await A().api("GET", "/api/admin/news?id=" + encodeURIComponent(origId))).article
        : { id:"", title:"", summary:"", html:"", cat:"", image:"", lang:"en", status:"draft", date:today, author:"", source:null, origin:"admin" };
    } catch(e){ A().render(A().head("Article not found", `<a href="#/news">Back to the news</a>`) + `<p class="muted">${esc(e.message)}</p>`); return; }
    a.source = a.source || { name:"", url:"" };
    let saved = { status:a.status, date:a.date };   // as on the server: an article already published may keep its date
    const onLeave = e => { if (dirty){ e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", onLeave);
    const guard = () => A().setGuard(() => !dirty || confirm("You have unsaved changes. Leave without saving?")); guard();
    A().setCleanup(() => { window.removeEventListener("beforeunload", onLeave); if (ed) ed.destroy(); });

    A().render(`
      <div class="ce-top">
        <div><div class="crumbs"><a href="#/news">News</a> › Article</div><h1 id="arTitle"></h1></div>
        <div class="ce-actions"><span id="arStatus" class="small"></span>
          <a class="btn ghost" id="arView" target="_blank" rel="noopener">Preview ↗</a>
          <button type="button" class="ghost" id="arSave">Save</button><button type="button" id="arPub"></button></div>
        <div id="ceMsg" class="small" role="status"></div>
        <div id="arAppr" class="appr-box"></div>
      </div>
      <div class="nw-edit">
        <section class="card ce-lesson">
          ${a.origin === "api" ? `<div class="notice small" style="margin-top:0">Sent by an automation tool (${esc(a.via || "API")}). If the tool sends this article again, its text replaces yours.</div>`
            : a.origin === "feed" ? `<div class="notice small" style="margin-top:0">Imported from the feed “${esc(a.via)}”.</div>` : ""}
          <input class="ce-lesson-title" id="arT" value="${esc(a.title)}" maxlength="200" placeholder="Title of the article" aria-label="Title">
          <div id="rteHost"></div>
          <details class="ar-check" id="arCheck" ${(a.quiz || []).length ? "open" : ""}><summary><b>💎 <span>Knowledge check</span></b> <span class="small muted" id="arCheckN"></span></summary>
            <p class="small muted">Up to 5 questions under the article. A member who answers all of them correctly earns the Diamonds of an article, once. Without questions the article gives nothing. Write them in the language of the article.</p>
            <div id="arQs"></div><button type="button" class="ghost small" id="arQAdd">＋ Add a question</button></details>
        </section>
        <aside class="nw-side">
          <div class="card"><div class="item-top"><h2 class="nw-h">Publishing</h2>
              <button type="button" class="ghost small danger-text" id="arDel" aria-label="Delete this article" title="Delete this article" ${origId ? "" : "hidden"}>Delete</button></div>
            <label>Date<input type="date" id="arDate" value="${esc(a.date)}"></label>
            <p class="small muted" id="arWhen" style="margin:.2rem 0 .6rem"></p>
            <label>Address<input id="arId" value="${esc(a.id)}" maxlength="80" placeholder="filled in from the title"></label>
            <p class="small muted" style="margin:.2rem 0 .6rem;word-break:break-all">/news/<span id="arIdShow"></span></p>
            <label>Language<select id="arLang">${LANGS.map(([l, n, f]) => `<option value="${l}" ${a.lang === l ? "selected" : ""}>${f} ${n}</option>`).join("")}</select></label>
            <p class="small muted" style="margin:.2rem 0 0">English articles are shown to every visitor; the others only to visitors using that language.</p></div>
          <div class="card"><h2 class="nw-h">Cover picture</h2>
            <div class="ce-thumb-box nw-coverbox" id="arCover"></div>
            <input type="file" id="arFile" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
            <div class="row" style="margin-top:.5rem"><button type="button" class="ghost small" id="arUp">Upload a picture</button>
              <button type="button" class="ghost small danger-text" id="arNoImg">Remove</button></div>
            <label style="margin-top:.5rem">or its address<input id="arImg" value="${esc(a.image)}" maxlength="1000" placeholder="https://…"></label>
            <p class="small" id="arImgMsg" role="status"></p></div>
          <div class="card"><h2 class="nw-h">Details</h2>
            <label>Category<input id="arCat" value="${esc(a.cat)}" list="arCats" maxlength="40" placeholder="choose or type a new one"></label>
            <datalist id="arCats">${[...new Set([...cats, ...AX.categories])].map(c => `<option value="${esc(c)}">`).join("")}</datalist>
            <label>Summary <span class="muted small">(news cards and Google)</span><textarea id="arSum" rows="4" maxlength="300" placeholder="Empty: the beginning of the text">${esc(a.summary)}</textarea></label>
            <p class="small muted ce-count" style="margin-top:.2rem"><span id="arSumN"></span> / 300</p>
            <label>Author <span class="muted small">(optional)</span><input id="arAuthor" value="${esc(a.author)}" maxlength="80"></label>
            <label>Source <span class="muted small">(optional: an article from elsewhere)</span><input id="arSrcN" value="${esc(a.source.name)}" maxlength="80" placeholder="Name, e.g. Euro NCAP"></label>
            <input id="arSrcU" value="${esc(a.source.url)}" maxlength="1000" placeholder="https://… address of the original" aria-label="Address of the original article" style="margin-top:.4rem"></div>
        </aside>
      </div>`);

    const touch = () => { dirty = true; status(); };
    /* the questions of the knowledge check (a.quiz; server/diamonds.py pays, the answers never leave the server) */
    a.quiz = a.quiz || [];
    function questions(){
      $("arQs").innerHTML = a.quiz.map((q, k) => `<div class="sub-edit"><div class="item-top"><b class="small">Question ${k + 1}</b><button type="button" class="ghost small del" data-qdel="${k}">Remove</button></div>
          <input data-q="${k}" value="${esc(q.q)}" maxlength="300" placeholder="Question" aria-label="Question ${k + 1}"><fieldset class="opts"><legend class="small">Answers — select the correct one</legend>${[0, 1, 2, 3].map(o => `<div class="row" style="gap:.5rem;flex-wrap:nowrap">
            <input type="radio" name="arA${k}" data-qa="${k}" value="${o}" ${q.a === o ? "checked" : ""} aria-label="Answer ${o + 1} is correct"><input data-qo="${k}:${o}" value="${esc(q.options[o] || "")}" maxlength="200" placeholder="Answer ${o + 1}${o > 1 ? " (optional)" : ""}"></div>`).join("")}</fieldset>
          <input data-qw="${k}" value="${esc(q.why || "")}" maxlength="300" placeholder="Explanation shown after answering (optional)" aria-label="Explanation shown after answering (optional)"></div>`).join("");
      $("arCheckN").textContent = a.quiz.length ? `${a.quiz.length} / 5` : ""; $("arQAdd").disabled = a.quiz.length >= 5;
      const on = (sel, f) => $("arQs").querySelectorAll(sel).forEach(i => { i.oninput = i.onchange = () => { f(i); touch(); }; });
      on("[data-q]", i => { a.quiz[+i.dataset.q].q = i.value; }); on("[data-qw]", i => { a.quiz[+i.dataset.qw].why = i.value; }); on("[data-qa]", i => { a.quiz[+i.dataset.qa].a = +i.value; });
      on("[data-qo]", i => { const [k, o] = i.dataset.qo.split(":"); a.quiz[k].options[o] = i.value; });
      $("arQs").querySelectorAll("[data-qdel]").forEach(b => { b.onclick = () => { a.quiz.splice(+b.dataset.qdel, 1); touch(); questions(); }; });
    }
    $("arQAdd").onclick = () => { a.quiz.push({ q:"", options:["", "", "", ""], a:0, why:"" }); touch(); questions(); $("arQs").lastElementChild.querySelector("input").focus(); };
    questions();
    function status(){
      $("arTitle").textContent = a.title.trim() || (origId ? "Article" : "New article");
      const [k, t] = state(a);
      $("arStatus").innerHTML = `<span class="tag ${k === "pub" ? "free" : ""}">${t}</span> ${dirty ? `<span class="unsaved">Unsaved changes</span>` : `<span class="muted">All changes saved</span>`}`;
      const admin = A().isAdmin(), flow = window.AXflow, live = saved.status === "published", req = origId && A().approval("news", origId);
      // an editor never publishes: "Ask to publish" (saves the draft first); a published article is not theirs to change
      $("arPub").textContent = admin ? (a.status === "published" ? "Unpublish" : req && req.state === "pending" ? (a.date > today ? "Approve and schedule" : "Approve and publish") : a.date > today ? "Schedule" : "Publish")
        : req && req.state === "pending" && !dirty ? "Waiting for approval" : req ? "Ask again" : "Ask to publish";
      $("arPub").className = a.status === "published" ? "ghost" : "";
      $("arPub").hidden = !admin && live;
      $("arPub").disabled = !admin && !!req && req.state === "pending" && !dirty;
      $("arSave").hidden = !flow.canChange(live);
      $("arDel").hidden = !origId || !flow.canChange(live);
      $("arAppr").innerHTML = flow.bar("news", origId, live);
      flow.bindBar($("arAppr"), "news", origId, status);
      $("arView").hidden = !origId; $("arView").href = `/news/${origId}`;
      // a published article is dated today or later; one that is already published may keep its own date
      $("arDate").min = saved.status === "published" && saved.date < today ? saved.date : today;
      $("arWhen").textContent = a.date > today ? `Later than today: visitors see it from ${day(a.date)}${a.status === "published" ? "" : ", once you schedule it"}.` : "";
      $("arIdShow").textContent = a.id || "…";
      $("arSumN").textContent = a.summary.length;
    }
    function cover(){
      $("arCover").innerHTML = a.image ? `<img src="${esc(a.image)}" alt="Cover picture" referrerpolicy="no-referrer">` : "No cover picture";
      $("arNoImg").hidden = !a.image;
    }
    const slug = t => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-|-$/g, "");
    $("arT").oninput = e => { a.title = e.target.value; if (!idTouched){ a.id = slug(a.title); $("arId").value = a.id; } touch(); };
    $("arId").oninput = e => { idTouched = true; a.id = e.target.value.trim().toLowerCase(); touch(); };
    $("arDate").onchange = e => { a.date = e.target.value || today; touch(); };
    $("arDate").onblur = e => { if (a.date < e.target.min){ a.date = e.target.value = e.target.min; touch(); } };
    $("arLang").onchange = e => { a.lang = e.target.value; touch(); };
    $("arCat").oninput = e => { a.cat = e.target.value; touch(); };
    $("arSum").oninput = e => { a.summary = e.target.value; touch(); };
    $("arAuthor").oninput = e => { a.author = e.target.value; touch(); };
    $("arSrcN").oninput = e => { a.source.name = e.target.value; touch(); };
    $("arSrcU").oninput = e => { a.source.url = e.target.value.trim(); touch(); };
    const imgMsg = (t, bad) => { $("arImgMsg").textContent = t; $("arImgMsg").className = "small " + (bad ? "bad-text" : ""); };
    $("arImg").onchange = e => {
      const v = e.target.value.trim();
      if (v && !/^(\/uploads\/[\w.-]+|https:\/\/\S+)$/.test(v)){ imgMsg("Use an https:// address, or upload the picture.", true); return; }
      imgMsg(""); a.image = v; touch(); cover();
    };
    $("arUp").onclick = () => $("arFile").click();
    $("arFile").onchange = async () => {
      const f = $("arFile").files[0]; $("arFile").value = ""; if (!f) return;
      if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return imgMsg("Choose a PNG, JPEG, GIF or WebP picture.", true);
      if (f.size > 8 * 1024 * 1024) return imgMsg("The picture is larger than 8 MB.", true);
      imgMsg("Uploading…");
      try { a.image = await A().upload(f); $("arImg").value = a.image; imgMsg(""); touch(); cover(); } catch(err){ imgMsg(err.message, true); }
    };
    $("arNoImg").onclick = () => { a.image = ""; $("arImg").value = ""; touch(); cover(); };
    $("arDel").onclick = async () => {
      if (!confirm(`Delete the article “${a.title}”? This cannot be undone.`)) return;
      try { await A().api("DELETE", "/api/admin/news?id=" + encodeURIComponent(origId)); dirty = false; toast("Article deleted"); location.hash = "#/news"; } catch(e){ say(e.message, "bad-text"); }
    };
    ed = AXRich.editor($("rteHost"), a.html || "", { upload: A().upload });
    ed.onChange(touch);

    function say(t, cls = ""){ $("ceMsg").textContent = t; $("ceMsg").className = "small " + cls; }
    async function save(want){
      a.html = ed.html();
      const btns = document.querySelectorAll(".ce-actions button"); btns.forEach(b => b.disabled = true); say("Saving…");
      try {
        const r = await A().api("POST", "/api/admin/news", { article:{ ...a, status:want, source:a.source.name || a.source.url ? a.source : null }, originalId:origId });
        const html = a.html;
        a = { ...r.article, source:r.article.source || { name:"", url:"" }, quiz:r.article.quiz || [] }; questions();
        origId = a.id; idTouched = true; dirty = false; saved = { status:a.status, date:a.date };
        history.replaceState(null, "", "#/article/" + origId); guard();
        if (a.html !== html){ ed.destroy(); ed = AXRich.editor($("rteHost"), a.html, { upload: A().upload }); ed.onChange(touch); }
        $("arSum").value = a.summary; $("arId").value = a.id;
        await A().loadApprovals();
        status();
        say(a.status !== "published" ? (A().isAdmin() ? "Saved as a draft: only admins can open it." : "Saved as a draft.") : a.date > today ? `Saved. Visitors see it from ${day(a.date)}.` : "Saved. It is on the News page.", "ok-text");

      } catch(e){ say(e.message, "bad-text"); }
      btns.forEach(b => b.disabled = false);
    }
    $("arSave").onclick = () => save(a.status);
    $("arPub").onclick = async () => {
      if (!A().isAdmin()){   // an editor: save the draft, then ask an admin to publish it
        await save("draft");
        if (!dirty && origId && await window.AXflow.ask("news", origId)) status();
        return;
      }
      if (a.status === "published"){ if (confirm("Unpublish this article? Visitors can no longer open it.")) save("draft"); return; }
      if (a.date < today){ a.date = $("arDate").value = today; }   // published today at the earliest
      save("published");
    };
    cover(); status();
  }

  return { list, editor };
})();
