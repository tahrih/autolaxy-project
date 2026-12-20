/* Charts, tooltip and CSV files of the admin site (window.AXviz), used by js/admin-dashboard.js, js/admin-plans.js and
   js/admin.js. Every chart has its numbers as text or in a table. Labels from members or admins are escaped here; rows
   with own:true are not translated. */
window.AXviz = (function(){
  const A = () => window.AXapp, U = () => Admin.util;
  const esc = s => A().esc(s);

  /* One tooltip for every chart: elements with data-tip (its HTML) show it on hover and on keyboard focus. */
  function showTip(html, x, y){
    let t = document.getElementById("vizTip");
    if (!t){ t = document.createElement("div"); t.id = "vizTip"; t.className = "viz-tip"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    if (t._h !== html){ t.innerHTML = html; t._h = html; }
    t.style.display = "block";
    t.style.left = Math.min(innerWidth - t.offsetWidth - 8, Math.max(8, x + 14)) + "px";
    t.style.top = Math.max(8, y - t.offsetHeight - 12) + "px";
  }
  const hideTip = () => { const t = document.getElementById("vizTip"); if (t){ t.style.display = "none"; t._h = null; } };
  function bindTips(root){
    root.querySelectorAll("[data-tip]").forEach(r => {
      r.onmousemove = e => showTip(r.dataset.tip, e.clientX, e.clientY);
      r.onmouseleave = r.onblur = hideTip;
      r.onfocus = () => { if (!r.matches(":focus-visible")) return; const b = r.getBoundingClientRect(); showTip(r.dataset.tip, b.left + b.width / 2, b.top); };
    });
  }

  /* Round axis maximum and step (1, 2, 5 × 10^k). */
  function niceScale(max, ticks){
    if (max <= 0) return { max:ticks, step:1 };
    const raw = max / ticks, p = Math.pow(10, Math.floor(Math.log10(raw))), s = Math.max(1, [1, 2, 5, 10].map(m => m * p).find(x => x >= raw));
    return { max:Math.ceil(max / s) * s, step:s };
  }

  /* One series over time: a line (with a light area) or columns, with a tooltip on the nearest point.
     points: [{v, label (axis), tip (HTML)}]; opts: {type line|cols, height, name (for screen readers), fmt} */
  function timeChart(el, points, opts){
    const draw = () => {
      const W = Math.max(220, el.clientWidth), H = opts.height || 220, n = points.length, fmt = opts.fmt || U().num;
      const { max, step } = niceScale(Math.max(...points.map(p => p.v)), H > 180 ? 4 : 2);
      const ticks = []; for (let v = 0; v <= max; v += step) ticks.push(v);
      const m = { l:14 + 7 * Math.max(...ticks.map(v => fmt(v).length)), r:12, t:12, b:24 }, iw = W - m.l - m.r, ih = H - m.t - m.b, cols = opts.type === "cols";
      const band = iw / n, x = i => cols ? m.l + (i + .5) * band : m.l + (n === 1 ? iw / 2 : i * iw / (n - 1)), y = v => m.t + ih - v / max * ih;
      const grid = ticks.map(v => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" class="${v ? "viz-grid" : "viz-base"}"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end" class="viz-tick">${esc(fmt(v))}</text>`).join("");
      const at = n > 2 ? [0, Math.floor((n - 1) / 2), n - 1] : n === 2 ? [0, 1] : [0];
      const axis = at.map((i, k) => {
        const first = at.length > 1 && !k, end = at.length > 1 && k === at.length - 1;
        return `<text x="${first ? m.l : end ? W - m.r : x(i)}" y="${H - 6}" text-anchor="${first ? "start" : end ? "end" : "middle"}" class="viz-tick">${esc(points[i].label)}</text>`;
      }).join("");
      let marks;
      if (cols){
        const w = Math.max(1, Math.min(24, band - 2));
        marks = points.map((p, i) => {
          if (!p.v) return "";
          const t = y(p.v), r = Math.min(4, w / 2, y(0) - t), l = x(i) - w / 2;
          return `<path d="M${l},${y(0)}V${t + r}Q${l},${t} ${l + r},${t}H${l + w - r}Q${l + w},${t} ${l + w},${t + r}V${y(0)}Z" class="viz-col" data-i="${i}"/>`;
        }).join("");
      } else {
        const line = points.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + "," + y(p.v).toFixed(1)).join("");
        marks = `<path d="${line}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z" class="viz-area"/><path d="${line}" class="viz-line"/>
          <circle cx="${x(n - 1)}" cy="${y(points[n - 1].v)}" r="4" class="viz-dot"/>`;
      }
      el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(opts.name)}">${grid}${axis}${marks}
        <g class="viz-x" style="display:none"><line y1="${m.t}" y2="${m.t + ih}" class="viz-cross"/>${cols ? "" : `<circle r="4" class="viz-dot"/>`}</g>
        <rect x="${m.l}" y="0" width="${iw}" height="${H}" fill="transparent" class="viz-hit"/></svg>`;
      const hit = el.querySelector(".viz-hit"), g = el.querySelector(".viz-x"), l = g.querySelector("line"), c = g.querySelector("circle");
      hit.onpointermove = hit.onpointerdown = e => {
        const r = hit.getBoundingClientRect(), f = (e.clientX - r.left) / r.width, i = Math.max(0, Math.min(n - 1, cols ? Math.floor(f * n) : Math.round(f * (n - 1))));
        g.style.display = ""; l.setAttribute("x1", x(i)); l.setAttribute("x2", x(i));
        if (c){ c.setAttribute("cx", x(i)); c.setAttribute("cy", y(points[i].v)); }
        else el.querySelectorAll(".viz-col").forEach(b => b.classList.toggle("dim", +b.dataset.i !== i));
        showTip(points[i].tip, e.clientX, e.clientY);
      };
      hit.onpointerleave = () => { g.style.display = "none"; el.querySelectorAll(".dim").forEach(b => b.classList.remove("dim")); hideTip(); };
    };
    draw();
    return draw;
  }
  /* Draws the charts again when the window changes size; call what it returns when the page is left. */
  function keepDrawn(list){
    let t; const again = () => { clearTimeout(t); t = setTimeout(() => list.forEach(f => f()), 120); };
    addEventListener("resize", again);
    return () => { clearTimeout(t); removeEventListener("resize", again); hideTip(); };
  }

  const pct = (a, b) => (b ? a / b : 0).toLocaleString(U().loc(), { style:"percent", maximumFractionDigits:0 });
  /* ▲ 12% against the period before; nothing when nobody came then (known = false: there is nothing to compare with). */
  function delta(now, prev, known = true){
    if (!known || (!prev && !now)) return "";
    if (!prev) return `<span class="delta up">▲ new</span>`;
    const p = Math.round((now - prev) / prev * 100);
    return p === 0 ? `<span class="delta">= same</span>` : `<span class="delta ${p > 0 ? "up" : "down"}">${p > 0 ? "▲" : "▼"} ${U().num(Math.abs(p))}%</span>`;
  }
  const tile = (label, value, extra = "", href = "") => `<${href ? `a href="${href}"` : "div"} class="card db-tile"><span class="muted small">${label}</span>
    <span class="stat">${value}</span><span class="small muted db-sub">${extra}</span></${href ? "a" : "div"}>`;

  /* Ranked bars: one colour, the number at the end. rows: [{label, count, sub, own (not translated)}]; unit: "{0} people" */
  function bars(title, rows, { unit, sub = "", empty = "No data for this period yet." }){
    const top = Math.max(...rows.map(r => r.count), 1);
    return `<section class="card viz-card"><h3>${title}</h3>${sub ? `<p class="small muted db-note">${sub}</p>` : ""}${!rows.length ? `<p class="muted small">${empty}</p>` : `<div class="bars">${rows.map(r => `
      <div class="bar-row" tabindex="0" data-tip="${esc(`<b${r.own ? ' translate="no"' : ""}>${esc(r.label)}</b><br><span>${esc(A().t(unit, U().num(r.count)))}</span>${r.sub ? `<br><span>${esc(r.sub)}</span>` : ""}`)}">
        <span class="bar-label"${r.own ? ' translate="no"' : ""}>${esc(r.label)}</span>
        <span class="bar-track"><span class="bar" style="width:calc((100% - 3.2rem) * ${(r.count / top).toFixed(3)})"></span><span class="bar-val">${U().num(r.count)}</span></span>
      </div>`).join("")}</div>`}</section>`;
  }
  /* A thin bar inside a table cell, with its number. */
  const cellBar = (v, top) => `<span class="cell-bar">${v ? `<span class="bar" style="width:calc((100% - 3rem) * ${(v / top).toFixed(3)})"></span>` : ""}<span class="bar-val">${U().num(v)}</span></span>`;

  /* A CSV file (opens in Excel and Google Sheets). Cells that start like a formula are made plain text. */
  function csv(name, rows){
    const cell = v => {
      let s = String(v ?? "");
      if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(cell).join(",")).join("\r\n")], { type:"text/csv;charset=utf-8" }));
    a.download = `autolaxy-${name}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return { showTip, hideTip, bindTips, timeChart, keepDrawn, pct, delta, tile, bars, cellBar, csv };
})();
