/* Admin site: plans and access (admin.html#/plans?show=soon|paying|free|ended|all), from /api/admin/plans (server/plans.py): the
   PayPal payments members announced (an admin compares them with the PayPal account, then confirms or refuses), the two offers with
   their prices and the PayPal address, who has a plan, since when, and how many days are left. A plan can also be given by hand.
   Coupons and full access are listed too (they are changed in Coupons and in Users & access). */
window.AdminPlans = (function(){
  const A = () => window.AXapp, V = window.AXviz, U = () => Admin.util, D = () => AdminDashboard;
  const esc = s => A().esc(s), T = (s, ...a) => A().t(s, ...a), num = n => U().num(n);
  const NAME = { premium:"Premium", pro:"Professional" };   // "pro": a plan of an earlier version
  const OFFER = { month:"Premium for 1 month", life:"Premium for good" };
  const money = n => Number(n).toLocaleString(U().loc(), { style:"currency", currency:"USD", currencyDisplay:"narrowSymbol", minimumFractionDigits:Number.isInteger(n) ? 0 : 2 });
  const date = t => new Date(t * 1000).toLocaleDateString(U().loc(), { day:"numeric", month:"short", year:"numeric", timeZone:"UTC" });   // a plan ends at the end of its last day (UTC)
  const iso = d => d.toISOString().slice(0, 10);
  // the same day n months later (31 January + 1 month: the last day of February)
  const addMonths = (d, n) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)), last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); x.setUTCDate(Math.min(d.getUTCDate(), last)); return x; };

  async function page(){
    A().setTitle("Plans");
    A().render(A().head("Plans", "Who has a plan, who pays, and how much time is left.") + `<div id="adm"><p class="muted">Loading…</p></div>`);
    const el = document.getElementById("adm"), q0 = new URLSearchParams(location.hash.split("?")[1] || "");
    let data, show = q0.get("show") || "all", q = "", open = null;
    try { data = await A().api("GET", "/api/admin/plans"); } catch(e){ if (el.isConnected) el.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`; return; }
    if (!el.isConnected) return;
    const soon = r => r.state === "active" && r.until && r.until <= data.limit && !r.list && !(r.then === 0 || r.then > data.limit);   // same rule as plans._soon
    const SHOW = {
      all:["All", () => true], soon:["Ends within 15 days", soon], paying:["Paying", r => r.type === "plan" && r.state === "active" && r.amount > 0],
      free:["Free access", r => r.state === "active" && (r.type === "coupon" || r.type === "list" || r.type === "plan" && !r.amount)],
      ended:["Ended", r => r.state === "ended"] };
    if (!SHOW[show]) show = "all";

    const what = r => r.type === "plan" ? `<span class="tag premium">${NAME[r.plan]}</span>` : r.type === "coupon" ? `<span class="tag">🏷️ <span>Coupon</span></span><div class="small muted mono" translate="no">${esc(r.code)}</div>`
      : `<span class="tag">⭐ <span>Full access</span></span>`;
    const paid = r => r.type !== "plan" ? `<span class="small muted">free</span>` : r.amount ? `<b>${esc(money(r.amount))}</b>${r.paid > r.amount ? `<div class="small muted">${esc(T("{0} in all", money(r.paid)))}</div>` : ""}` : `<span class="small muted">free</span>`;
    const end = r => {
      if (!r.until) return `<span class="muted small">no end date</span>`;
      const n = D().dayLeft(r.until), fmt = r.type === "plan" ? date : U().day;
      if (r.state === "ended") return `${esc(fmt(r.until))}<div><span class="tag">⌛ <span>ended</span></span></div>`;
      return `${esc(fmt(r.until))}<div><span class="tag ${n <= 5 ? "bad" : n <= data.soon ? "warn" : ""}">⏳ <span>${esc(D().left(n))}</span></span></div>
        ${r.list || r.then === 0 ? `<div class="small muted">then full access</div>` : r.then ? `<div class="small muted">${esc(T("then a coupon until {0}", U().day(r.then)))}</div>` : ""}`;
    };
    const WHAT = { given:"Given", renewed:"Renewed", changed:"Changed", ended:"Stopped" };
    const history = r => `<tr class="pl-log"><td colspan="7"><b class="small">History of the plan</b><ul class="small">${r.log.map(x => `<li><span>${esc(U().day(x.t))}</span> · <b>${WHAT[x.what]}</b> · <span>${NAME[x.plan]}</span>${x.what === "ended" ? "" : ` · <span>${x.until ? esc(T("until {0}", date(x.until))) : "no end date"}</span> · <span>${x.amount ? esc(money(x.amount)) : "free"}</span>`}
        ${x.note ? ` · <span translate="no">${esc(x.note)}</span>` : ""} <span class="muted" translate="no">${esc(x.by || "")}</span></li>`).join("")}</ul></td></tr>`;

    const draw = () => {
      const t = data.totals, words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const list = data.rows.filter(SHOW[show][1]).filter(r => { const s = [r.name, r.username, r.email, r.code, r.note, NAME[r.plan]].join(" ").toLowerCase(); return words.every(w => s.includes(w)); });
      el.querySelector("#plTiles").innerHTML = V.tile("Paying members", num(t.paying), `<span>${esc(T("Payments to check: {0}", num(t.orders)))}</span>`)
        + V.tile("Ends within 15 days", num(t.soon), `<span>${t.soon ? "Write to them before it ends" : "Nobody for now"}</span>`)
        + V.tile("Free access", num(t.gifts + t.coupon + t.list), `<span>${esc(T("Free plans: {0} · Coupons: {1} · Full access: {2}", num(t.gifts), num(t.coupon), num(t.list)))}</span>`)
        + V.tile("Received this month", esc(money(t.month)), `<span>${esc(T("{0} in all", money(t.money)))}</span>`);
      el.querySelector("#plShow").innerHTML = Object.entries(SHOW).map(([k, [n, f]]) => `<button type="button" class="${k === show ? "on" : ""}" data-show="${k}" aria-pressed="${k === show}"><span>${n}</span> <span class="count">${num(data.rows.filter(f).length)}</span></button>`).join("");
      el.querySelector("#plNote").innerHTML = show === "ended" ? `<p class="small muted">Their plan or coupon is over: a good list for a comeback offer.</p>` : "";
      el.querySelector("#plList").innerHTML = list.length ? `<div class="table-wrap"><table class="db-table"><tr><th>Person</th><th>Plan</th><th>Paid</th><th>Since</th><th>Ends</th><th>Last visit</th><th></th></tr>
        ${list.map(r => `<tr><td><b translate="no">${esc(r.name || "—")}</b>${r.username ? ` <span class="small muted" translate="no">@${esc(r.username)}</span>` : ""}<div class="small muted" translate="no">${esc(r.email)}</div>${r.member ? "" : `<span class="small muted">not signed up yet</span>`}${r.note ? `<div class="small" translate="no">📝 ${esc(r.note)}</div>` : ""}</td>
          <td>${what(r)}</td><td>${paid(r)}</td><td class="small">${r.since ? esc(U().day(r.since)) : "—"}</td><td>${end(r)}</td><td class="small"><span>${U().ago(r.seen)}</span></td>
          <td class="pl-act"><a class="btn ghost small" href="mailto:${encodeURIComponent(r.email)}" title="Write an e-mail">✉️ <span>Write</span></a>
            <button type="button" class="small" data-give="${esc(r.email)}">${r.type === "plan" && r.state === "active" ? "Renew or change" : "Give a plan"}</button>
            ${r.log ? `<button type="button" class="linklike small" data-log="${esc(r.email)}" aria-expanded="${open === r.email}">History</button>` : ""}
            ${r.type === "plan" && r.state === "active" ? `<button type="button" class="linklike small danger-text" data-stop="${esc(r.email)}">Stop the plan</button>` : ""}</td></tr>${r.log && open === r.email ? history(r) : ""}`).join("")}</table></div>`
        : `<p class="muted" style="padding:1rem">${q ? "Nobody matches the search." : show === "soon" ? "No plan or access ends in the next 15 days." : show === "all" ? "Nobody has a plan yet. Enter the first one with “Give a plan”." : "Nobody here."}</p>`;
      el.querySelectorAll("[data-show]").forEach(b => b.onclick = () => { show = b.dataset.show; open = null; window.history.replaceState(null, "", "#/plans" + (show === "all" ? "" : "?show=" + show)); draw(); });
      el.querySelectorAll("[data-give]").forEach(b => b.onclick = () => dialog(data.rows.find(r => r.email === b.dataset.give)));
      el.querySelectorAll("[data-log]").forEach(b => b.onclick = () => { open = open === b.dataset.log ? null : b.dataset.log; draw(); });
      el.querySelectorAll("[data-stop]").forEach(b => b.onclick = async () => {
        if (!confirm(T("Stop the plan of {0} now? They lose the access it gives.", b.dataset.stop))) return;
        try { data = await A().api("DELETE", "/api/admin/plans?email=" + encodeURIComponent(b.dataset.stop)); toast(T("Plan stopped")); changed(); } catch(e){ toast(e.message); }
      });
    };
    const changed = () => { draw(); orders(); chart(); dispatchEvent(new CustomEvent("ax-plans", { detail:data.totals })); };

    /* The payments members announced: nothing opens before an admin confirms. */
    function orders(){
      const box = el.querySelector("#plOrders"), l = data.orders, by = o => `<b translate="no">${esc(o.name || o.email)}</b>${o.username ? ` <span class="small muted" translate="no">@${esc(o.username)}</span>` : ""}<div class="small muted" translate="no">${esc(o.email)}</div>`;
      box.hidden = !l.length && !data.answered.length;
      box.innerHTML = `<h2>Payments to check</h2>${l.length ? `<p class="small muted">Look for the transaction ID in your PayPal account and compare the amount and the currency. Confirm only what you really received.</p>
        <div class="table-wrap"><table class="db-table"><tr><th>Person</th><th>Offer</th><th>Amount</th><th>Transaction ID</th><th>Order number</th><th>Sent</th><th></th></tr>${l.map(o => `<tr><td>${by(o)}</td><td><span>${OFFER[o.offer]}</span></td><td><b>${esc(money(o.amount))}</b></td><td class="mono" translate="no">${esc(o.tx)}</td><td class="mono small" translate="no">${esc(o.id)}</td><td class="small">${esc(U().day(o.sent))}</td>
          <td class="pl-act"><button type="button" class="small" data-yes="${esc(o.id)}">Confirm</button><button type="button" class="ghost small del" data-no="${esc(o.id)}">Refuse…</button></td></tr>`).join("")}</table></div>` : `<p class="muted">No payment is waiting.</p>`}
        ${data.answered.length ? `<details class="pl-old"><summary class="small">Answered payments</summary><div class="table-wrap"><table class="db-table"><tr><th>Person</th><th>Offer</th><th>Amount</th><th>Transaction ID</th><th>Answer</th></tr>${data.answered.map(o => `<tr><td>${by(o)}</td><td><span>${OFFER[o.offer]}</span></td><td>${esc(money(o.amount))}</td><td class="mono small" translate="no">${esc(o.tx)}</td>
          <td><span class="tag ${o.state === "ok" ? "free" : "bad"}">${o.state === "ok" ? "Payment confirmed" : "Refused"}</span> <span class="small">${esc(U().day(o.done))}</span>${o.note ? `<div class="small" translate="no">${esc(o.note)}</div>` : ""}</td></tr>`).join("")}</table></div></details>` : ""}`;
      const answer = async (id, ok, note) => { try { data = await A().api("POST", "/api/admin/plans", { order:id, ok, note }); toast(T(ok ? "Confirmed: Premium is open" : "Refused: the member was told")); changed(); } catch(e){ toast(T(e.message)); } };
      box.querySelectorAll("[data-yes]").forEach(b => { b.onclick = () => { const o = l.find(x => x.id === b.dataset.yes); if (confirm(T("Did you receive {0} from {1} in PayPal? This opens Premium for them.", money(o.amount), o.name || o.email))) answer(o.id, true, ""); }; });
      box.querySelectorAll("[data-no]").forEach(b => { b.onclick = () => { const note = prompt(T("Why? The member reads it.")); if (note !== null) answer(b.dataset.no, false, note.trim()); }; });
    }

    /* Give, renew or change a plan. A renewal starts where the plan that is running ends. */
    function dialog(r){
      const live = r && r.type === "plan" && r.state === "active" ? r : null, d = document.createElement("dialog");
      d.className = "cm-dialog pl-dialog";
      d.setAttribute("aria-labelledby", "pdH");
      d.innerHTML = `<form method="dialog" id="pdF"><h2 id="pdH">${live ? "Renew or change the plan" : "Give a plan"}</h2>
        ${live && live.until ? `<p class="small muted">${esc(T("The plan now runs until {0}.", date(live.until)))}</p>` : ""}
        <label for="pdE">E-mail address of the member</label><input id="pdE" type="email" required autocomplete="off" list="pdM" value="${esc(r ? r.email : "")}"${r ? " readonly" : ""}>
        <datalist id="pdM" translate="no">${data.members.map(m => `<option value="${esc(m.email)}">${esc(m.name)}</option>`).join("")}</datalist>
        <div class="form-grid"><label>For<select id="pdL"><option value="1">1 month</option><option value="3">3 months</option><option value="6">6 months</option><option value="12">12 months</option><option value="date">Until a date…</option><option value="none">For good (no end date)</option>${live ? `<option value="keep">Keep the same end</option>` : ""}</select></label>
          <label>Last day<input id="pdD" type="date" min="${iso(new Date())}" required></label></div>
        <div class="form-grid"><label>Amount received ($)<input id="pdA" type="number" min="0" max="100000" step="0.01" inputmode="decimal"></label>
          <label><span>Note</span> <span class="muted small">(optional)</span><input id="pdN" maxlength="200" value=""></label></div>
        <p class="small muted">Write what the member paid you outside this page (bank transfer…). 0 = a free plan.</p>
        <p class="small bad-text" id="pdErr" role="alert"></p>
        <div class="row" style="margin-top:.6rem;justify-content:flex-end"><button type="button" class="ghost" id="pdNo">Cancel</button><button id="pdYes">Save</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener("close", () => d.remove());
      const $ = id => d.querySelector("#" + id);
      const start = live && live.until ? new Date(live.until * 1000) : new Date();
      let typed = false; $("pdA").oninput = () => { typed = true; };
      const sync = () => {
        const v = $("pdL").value, n = +v || 0;
        $("pdD").disabled = v !== "date"; $("pdD").required = v === "date";
        if (n) $("pdD").value = iso(addMonths(start, n)); else if (v === "none") $("pdD").value = ""; else if (v === "keep") $("pdD").value = live.until ? iso(start) : "";
        if (!typed) $("pdA").value = n ? (data.offers.month * n).toFixed(2) : v === "none" ? data.offers.life.toFixed(2) : "0";
      };
      $("pdL").onchange = sync; sync();
      $("pdNo").onclick = () => d.close();
      $("pdF").onsubmit = async e => {
        e.preventDefault();
        const email = $("pdE").value.trim().toLowerCase(); $("pdYes").disabled = true;
        try {
          data = await A().api("POST", "/api/admin/plans", { email, plan:live ? live.plan : "premium", until:$("pdD").value, amount:$("pdA").value || 0, note:$("pdN").value.trim() });
          d.close(); toast(T("The plan of {0} is saved.", email)); if (show !== "all" && !data.rows.some(x => x.email === email && SHOW[show][1](x))) show = "all"; changed();
        } catch(err){ $("pdErr").textContent = err.message; $("pdYes").disabled = false; }
      };
      d.showModal(); if (r) $("pdL").focus();
    }

    el.innerHTML = `<div class="db-tiles" id="plTiles"></div>
      <section class="card" id="plOrders" hidden></section>
      <section class="card" id="plSell"${data.selling ? "" : " hidden"}><h2>Prices and PayPal</h2><p class="small muted">Members pay on PayPal and send you the transaction ID. Premium opens only after you confirmed the payment on this page.</p>
        <form id="plOff"><div class="form-grid"><label>1 month ($)<input name="month" type="number" min="0.5" max="10000" step="0.01" required></label><label>For good ($)<input name="life" type="number" min="0.5" max="10000" step="0.01" required></label></div>
          <label>Your PayPal.me link or PayPal e-mail address<input name="paypal" maxlength="120" autocomplete="off" placeholder="paypal.me/yourname" translate="no"></label>
          <p class="small muted">Empty: the Pricing page shows the prices, but nobody can pay yet. Members can see this address when they pay.</p>
          <div class="row"><button>Save</button><span class="small bad-text" role="alert"></span></div></form></section>
      <section class="card"><div class="item-top"><div class="seg pl-show" role="group" aria-label="Show" id="plShow"></div><button type="button" id="plNew">＋ Give a plan</button></div>
        <div class="row pl-tools"><input id="plQ" type="search" placeholder="Search a name, an e-mail or a coupon" aria-label="Search the plans"><button type="button" class="ghost small" id="plCsv">Download (CSV)</button></div>
        <div id="plNote"></div><div id="plList"></div></section>
      <section class="card viz-card" id="plMoney" hidden><h2>Received per month</h2><div id="plChart"></div></section>`;
    let stop = null;
    const chart = () => {
      const box = el.querySelector("#plMoney"); box.hidden = !data.totals.money; if (stop) stop(); stop = null;
      if (box.hidden) return;
      const name = (m, o) => new Date(m + "-01T00:00:00Z").toLocaleDateString(U().loc(), { ...o, timeZone:"UTC" });
      stop = V.keepDrawn([V.timeChart(el.querySelector("#plChart"), data.money.map(m => ({ v:m.amount, label:name(m.month, { month:"short", year:"numeric" }),
        tip:`<b translate="no">${esc(name(m.month, { month:"long", year:"numeric" }))}</b><br>${esc(money(m.amount))}` })), { type:"cols", height:170, name:T("Received per month"), fmt:money })]);
    };
    A().setCleanup(() => { if (stop) stop(); });
    el.querySelector("#plQ").oninput = e => { q = e.target.value.trim(); draw(); };
    el.querySelector("#plNew").onclick = () => dialog(null);
    el.querySelector("#plCsv").onclick = () => { const f = r => SHOW[show][1](r);
      V.csv("plans", [["Name", "Username", "E-mail", "Country", "Role", "Type", "Plan", "Status", "Since", "Ends", "Paid for the period ($)", "Paid in all ($)", "Note"].map(x => T(x)),
        ...data.rows.filter(f).map(r => [r.name, r.username, r.email, r.country, r.role, T({ plan:"Plan", coupon:"Coupon", list:"Full access" }[r.type]), r.plan ? NAME[r.plan] : r.code || "", T(r.state === "active" ? "active" : "ended"),
          r.since ? iso(new Date(r.since * 1000)) : "", r.until ? iso(new Date(r.until * 1000)) : "", r.amount || 0, r.paid || 0, r.note || ""])]); };
    const off = el.querySelector("#plOff"), fill = () => ["month", "life", "paypal"].forEach(k => { off.elements[k].value = data.offers[k]; });
    fill();
    off.onsubmit = async e => { e.preventDefault(); const say = off.querySelector("[role=alert]"); say.textContent = "";
      try { data = await A().api("POST", "/api/admin/plans", { offers:Object.fromEntries(new FormData(off)) }); fill(); toast(T("Saved")); } catch(err){ say.textContent = T(err.message); } };
    changed();
  }
  return { page };
})();
