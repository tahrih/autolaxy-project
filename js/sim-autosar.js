/* AUTOSAR Simulator (Classic Platform).
   1. Connect SWC ports (sender-receiver) and generate the RTE (type + connection checks).
   2. Map runnables to OS tasks and run a preemptive, priority-based schedule over 100 ms
      to see CPU load, response times and deadline misses. */
(function(){
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const IF = { VehicleSpeed:"If_Speed (float32 km/h)", TorqueRequest:"If_Torque (float32 Nm)", DoorState:"If_Door (uint8)" };
  const SWCS = [
    { k:"WheelSpeedSensor", prov:["VehicleSpeed"], req:[], run:"RE_ReadWheels", exec:0.6 },
    { k:"DoorMonitor", prov:["DoorState"], req:[], run:"RE_ReadDoors", exec:0.4 },
    { k:"CruiseControl", prov:["TorqueRequest"], req:["VehicleSpeed"], run:"RE_CruiseCtrl", exec:1.5 },
    { k:"EngineTorque", prov:[], req:["TorqueRequest"], run:"RE_TorqueArb", exec:1.5 },
    { k:"Dashboard", prov:[], req:["VehicleSpeed","DoorState"], run:"RE_UpdateDisplay", exec:4 },
    { k:"Logger", prov:[], req:["VehicleSpeed"], run:"RE_LogData", exec:12 }
  ];
  const TASKS = { T5:{ p:5, prio:4 }, T10:{ p:10, prio:3 }, T20:{ p:20, prio:2 }, T50:{ p:50, prio:1 }, T100:{ p:100, prio:0 } };
  let root, C, M, X, gen;

  function fresh(){
    C = {}; SWCS.forEach(s => s.req.forEach(r => C[s.k + "." + r] = ""));
    M = { WheelSpeedSensor:"T10", DoorMonitor:"T100", CruiseControl:"T10", EngineTorque:"T10", Dashboard:"T20", Logger:"T100" };
    X = Object.fromEntries(SWCS.map(s => [s.k, s.exec]));
    gen = null;
  }
  const providers = () => SWCS.flatMap(s => s.prov.map(p => ({ id:s.k + "." + p, swc:s.k, port:p })));

  function check(){
    const errs = [], warns = [];
    SWCS.forEach(s => s.req.forEach(r => {
      const to = C[s.k + "." + r];
      if (!to) errs.push(`Required port ${s.k}.${r} is not connected.`);
      else { const pp = to.split(".")[1]; if (pp !== r) errs.push(`Type mismatch: ${s.k}.${r} expects ${IF[r]} but is connected to ${to} (${IF[pp]}).`); }
    }));
    // data consumers running faster than producers read stale data
    SWCS.forEach(s => s.req.forEach(r => {
      const to = C[s.k + "." + r]; if (!to) return;
      const prod = to.split(".")[0];
      if (TASKS[M[s.k]].p < TASKS[M[prod]].p) warns.push(`${s.k} runs every ${TASKS[M[s.k]].p} ms but ${prod} only updates ${r} every ${TASKS[M[prod]].p} ms: it re-reads the same value.`);
    }));
    return { errs, warns };
  }

  /* Simulate 100 ms of preemptive fixed-priority scheduling, 0.1 ms resolution. */
  function schedule(){
    const tasks = Object.entries(TASKS).map(([k,t]) => ({ k, ...t, exec: SWCS.filter(s => M[s.k] === k).reduce((a,s) => a + X[s.k], 0) })).filter(t => t.exec > 0);
    const step = 0.1, trace = [], jobs = [], misses = [], resp = {};
    for (let i = 0; i < 1000; i++){
      const t = +(i*step).toFixed(1);
      tasks.forEach(tk => {
        if (Math.abs(t % tk.p) < 1e-6){
          const open = jobs.find(j => j.k === tk.k && j.left > 1e-6);
          if (open){ misses.push({ k:tk.k, t }); open.left = 0; } // overrun: activation lost
          jobs.push({ k:tk.k, rel:t, left:tk.exec, prio:tk.prio });
        }
      });
      const ready = jobs.filter(j => j.left > 1e-6).sort((a,b) => b.prio - a.prio);
      const j = ready[0];
      trace.push(j ? j.k : null);
      if (j){ j.left -= step; if (j.left <= 1e-6){ const r = t + step - j.rel; resp[j.k] = Math.max(resp[j.k] || 0, r); } }
    }
    const load = tasks.reduce((a,t) => a + t.exec / t.p, 0) * 100;
    return { tasks, trace, misses, resp, load };
  }

  function render(){
    root.innerHTML = `
<div class="sim-grid"><div>
  <div class="card"><h3>1 · Connect the ports (sender–receiver)</h3>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(15rem,1fr))">${SWCS.map(s => `
      <div style="background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:.7rem">
        <b>${s.k}</b><div class="small mono muted">${s.run}()</div>
        ${s.prov.map(p => `<div class="small" style="color:var(--green)">▶ provides <b>${p}</b></div>`).join("")}
        ${s.req.map(r => `<label class="small" for="c-${s.k}-${r}">◀ requires ${r}</label>
          <select id="c-${s.k}-${r}" data-c="${s.k}.${r}"><option value="">— not connected —</option>${providers().map(p => `<option value="${p.id}" ${C[s.k+"."+r]===p.id?'selected':''}>${p.id}</option>`).join("")}</select>`).join("")}
      </div>`).join("")}</div>
    <div class="row" style="margin-top:.8rem"><button id="xGen">⚙ Generate RTE</button></div>
    <div id="xGenOut"></div>
  </div>
  <div class="card" style="margin-top:1rem"><h3>3 · Run the ECU for 100 ms</h3>
    <canvas id="xGantt" width="900" height="230" style="width:100%;height:auto;background:#141A22;border-radius:8px" aria-label="Task schedule"></canvas>
    <div id="xRun"></div>
  </div>
</div>
<div class="card"><h3>2 · Map runnables to OS tasks</h3>
  <p class="small">Shorter period = higher priority (rate-monotonic). Higher-priority tasks preempt lower ones.</p>
  <table class="small"><tr><th>Runnable</th><th>Task</th><th>Exec (ms)</th></tr>
  ${SWCS.map(s => `<tr><td>${s.run}</td>
    <td><select data-m="${s.k}" aria-label="Task for ${s.run}">${Object.keys(TASKS).map(k => `<option ${M[s.k]===k?'selected':''}>${k}</option>`).join("")}</select></td>
    <td><input type="number" data-x="${s.k}" min="0.1" max="40" step="0.1" value="${X[s.k]}" style="width:4.5rem" aria-label="Execution time of ${s.run}"></td></tr>`).join("")}</table>
  <div id="xLoad" style="margin-top:.8rem"></div>
  <p class="small muted">Try: move RE_LogData into T10, or raise RE_UpdateDisplay to 15 ms, and watch deadlines break.</p>
</div></div>`;
    root.querySelectorAll("[data-c]").forEach(s => s.onchange = () => { C[s.dataset.c] = s.value; gen = null; root.querySelector("#xGenOut").innerHTML = ""; });
    root.querySelectorAll("[data-m]").forEach(s => s.onchange = () => { M[s.dataset.m] = s.value; run(); });
    root.querySelectorAll("[data-x]").forEach(s => s.onchange = () => { X[s.dataset.x] = Math.max(0.1, Math.min(40, +s.value || 0.1)); run(); });
    root.querySelector("#xGen").onclick = generate;
    run();
  }

  function generate(){
    const { errs, warns } = check(), out = root.querySelector("#xGenOut");
    if (errs.length){ gen = null; out.innerHTML = `<div class="notice bad"><b>RTE generation failed</b><ul>${errs.map(e => `<li>${esc(e)}</li>`).join("")}</ul></div>`; return; }
    gen = true;
    const code = SWCS.map(s => `/* Rte_${s.k}.h */\n` +
      s.req.map(r => `Std_ReturnType Rte_Read_${r}_value(${r === "DoorState" ? "uint8" : "float32"}* data);  /* from ${C[s.k+"."+r]} */`).concat(
      s.prov.map(p => `Std_ReturnType Rte_Write_${p}_value(${p === "DoorState" ? "uint8" : "float32"} data);`)).join("\n") + `\nvoid ${s.run}(void);  /* mapped to ${M[s.k]} */`).join("\n\n");
    out.innerHTML = `<div class="notice ok"><b>RTE generated.</b> Every SWC now reads and writes data only through these generated functions.</div>
      ${warns.length ? `<div class="notice small">${warns.map(esc).join("<br>")}</div>` : ""}
      <pre class="hexio" style="white-space:pre;min-height:0">${esc(code)}</pre>`;
    Store.get().flags.autosarGen = true; Store.save();
    run();
  }

  function run(){
    const r = schedule(), ok = !r.misses.length;
    root.querySelector("#xLoad").innerHTML = `<div class="row" style="justify-content:space-between"><b>CPU load</b><span class="mono">${r.load.toFixed(0)}%</span></div>
      <div class="progress"><span style="width:${Math.min(100, r.load)}%;${r.load > 100 ? 'background:var(--red)' : r.load > 75 ? 'background:var(--amber)' : ''}"></span></div>
      <table class="small" style="margin-top:.6rem"><tr><th>Task</th><th>Period</th><th>Load</th><th>Worst response</th></tr>
      ${r.tasks.map(t => `<tr><td>${t.k}</td><td>${t.p} ms</td><td>${t.exec.toFixed(1)} ms</td><td style="color:${(r.resp[t.k]||Infinity) > t.p ? 'var(--red)' : 'inherit'}">${r.resp[t.k] ? r.resp[t.k].toFixed(1) + " ms" : "—"}</td></tr>`).join("")}</table>`;
    drawGantt(r);
    root.querySelector("#xRun").innerHTML = !gen ? `<p class="small muted">Generate the RTE first to see the data flow. The schedule below already shows timing.</p>` :
      ok ? `<div class="notice ok">All tasks met their deadlines in 100 ms. CPU load ${r.load.toFixed(0)}%.</div>`
         : `<div class="notice bad"><b>${r.misses.length} deadline miss(es)</b>: ${[...new Set(r.misses.map(m => m.k))].join(", ")} could not finish before its next activation. On a real ECU this means stale data or an OS error hook.</div>`;
  }

  function drawGantt(r){
    const cv = root.querySelector("#xGantt"), c = cv.getContext("2d"), W = cv.width, H = cv.height, L = 60, rowH = 34;
    c.clearRect(0,0,W,H);
    const colors = { T5:"#F0675A", T10:"#F2B53A", T20:"#1DE9C3", T50:"#5AA8F0", T100:"#B48CF0" };
    const rows = r.tasks.map(t => t.k);
    c.font = "12px JetBrains Mono"; c.fillStyle = "#9DAEBB";
    rows.forEach((k, i) => c.fillText(k, 8, 20 + i*rowH + 14));
    const X = t => L + t/100 * (W - L - 10);
    for (let t = 0; t <= 100; t += 10){ c.fillStyle = "#3A4757"; c.fillRect(X(t), 10, 1, rows.length*rowH); c.fillStyle = "#9DAEBB"; c.fillText(t + "", X(t) - 6, rows.length*rowH + 26); }
    r.trace.forEach((k, i) => { if (!k) return; const row = rows.indexOf(k); c.fillStyle = colors[k]; c.fillRect(X(i*0.1), 16 + row*rowH, Math.max(1, X(0.1) - X(0) + .5), rowH - 12); });
    r.tasks.forEach((t, row) => { for (let a = 0; a < 100; a += t.p){ c.fillStyle = "#ECF2F5"; c.fillRect(X(a), 12 + row*rowH, 2, 6); } });
    r.misses.forEach(m => { const row = rows.indexOf(m.k); c.fillStyle = "#F0675A"; c.font = "bold 16px Archivo"; c.fillText("✕", X(m.t) - 5, 12 + row*rowH + 24); });
    c.fillStyle = "#9DAEBB"; c.font = "12px Archivo"; c.fillText("ms", W - 30, rows.length*rowH + 26);
  }

  window.AutosarSim = {
    mount(el){ root = el; fresh(); render(); },
    unmount(){ root = null; }
  };
})();
