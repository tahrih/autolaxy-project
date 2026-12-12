/* Functional Safety Simulator.
   Part 1: HARA / ASIL calculator (ISO 26262-3 table: S+E+C sum rule).
   Part 2: Electric power steering failure scenarios with safety mechanisms and FTTI. */
(function(){
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const S_ = ["S0 — No injuries","S1 — Light and moderate injuries","S2 — Severe injuries, survival probable","S3 — Life-threatening or fatal injuries"];
  const E_ = ["E0 — Incredible","E1 — Very low probability","E2 — Low probability","E3 — Medium probability","E4 — High probability"];
  const C_ = ["C0 — Controllable in general","C1 — Simply controllable","C2 — Normally controllable","C3 — Difficult to control or uncontrollable"];
  const PRESETS = [
    { item:"Electric power steering", mal:"Unintended steering torque", sit:"Motorway at 130 km/h", s:3, e:4, c:3 },
    { item:"Electric power steering", mal:"Loss of steering assist", sit:"Parking manoeuvre", s:1, e:4, c:1 },
    { item:"Brake-by-wire", mal:"Unintended full braking", sit:"Motorway, dense traffic", s:3, e:4, c:3 },
    { item:"Brake-by-wire", mal:"Reduced braking force", sit:"City at 50 km/h", s:2, e:4, c:2 },
    { item:"Power window", mal:"Window closes on a hand", sit:"Child in the rear seat", s:1, e:3, c:2 },
    { item:"Headlamps", mal:"Both headlamps off", sit:"Unlit country road at night", s:3, e:2, c:2 },
    { item:"Infotainment", mal:"Radio volume jumps to maximum", sit:"Any driving", s:0, e:4, c:1 }
  ];
  const asil = (s,e,c) => { if (!s || !e || !c) return "QM"; return {10:"D",9:"C",8:"B",7:"A"}[s+e+c] || "QM"; };
  const ASIL_TXT = {
    QM:"Quality management is enough. No ISO 26262 safety requirements.",
    A:"Lowest ASIL. Basic safety requirements and reviews.",
    B:"Moderate rigour, e.g. hardware metrics SPFM ≥ 90%, LFM ≥ 60%.",
    C:"High rigour, e.g. SPFM ≥ 97%, LFM ≥ 80%.",
    D:"Highest rigour, e.g. SPFM ≥ 99%, LFM ≥ 90%, independent assessment."
  };

  /* Power steering faults: which mechanism detects them and how fast (ms). */
  const FAULTS = [
    { id:"drift", name:"Torque sensor drifts (reads +4 Nm too much)", hazard:"Unintended steering torque", by:{ plaus:8 } },
    { id:"bitflip", name:"Calculation error in the main CPU (bit flip)", hazard:"Wrong motor torque command", by:{ lockstep:1 } },
    { id:"hang", name:"Software hangs in an endless loop", hazard:"Motor torque frozen at last value", by:{ watchdog:20, lockstep:null } },
    { id:"short", name:"Short circuit in the motor driver", hazard:"Uncontrolled motor torque", by:{ current:3 } },
    { id:"supply", name:"ECU power supply fails", hazard:"Sudden loss of steering assist", by:{ voltage:2 }, failSilent:true }
  ];
  const MECHS = [
    ["plaus","Redundant torque sensor + plausibility check"],
    ["lockstep","Lockstep CPU cores (compare every instruction)"],
    ["watchdog","External watchdog (20 ms window)"],
    ["current","Motor current monitoring"],
    ["voltage","Supply voltage monitoring + warning lamp"]
  ];
  const FTTI = 50, REACT = 15;
  let root, H, F;

  function render(){
    root.innerHTML = `
<div class="tabs" role="tablist"><button class="on" data-t="hara">1 · Hazard analysis (HARA)</button><button data-t="fail">2 · Failure scenarios</button></div>
<div id="fsBody"></div>`;
    root.querySelectorAll("[data-t]").forEach(b => b.onclick = () => {
      root.querySelectorAll("[data-t]").forEach(x => x.classList.toggle("on", x === b));
      b.dataset.t === "hara" ? hara() : fail();
    });
    hara();
  }

  function hara(){
    const body = root.querySelector("#fsBody");
    body.innerHTML = `
<div class="sim-grid"><div class="card">
  <label for="hPre">Start from an example</label>
  <select id="hPre">${PRESETS.map((p,i) => `<option value="${i}">${esc(p.item)}: ${esc(p.mal)} — ${esc(p.sit)}</option>`).join("")}</select>
  <div class="field-grid">
    <div><label for="hItem">Item</label><input id="hItem"></div>
    <div><label for="hMal">Malfunction</label><input id="hMal"></div>
    <div><label for="hSit">Driving situation</label><input id="hSit"></div>
  </div>
  <label for="hS">Severity</label><select id="hS">${S_.map((t,i)=>`<option value="${i}">${t}</option>`).join("")}</select>
  <label for="hE">Exposure</label><select id="hE">${E_.map((t,i)=>`<option value="${i}">${t}</option>`).join("")}</select>
  <label for="hC">Controllability</label><select id="hC">${C_.map((t,i)=>`<option value="${i}">${t}</option>`).join("")}</select>
  <button id="hAdd" style="margin-top:.8rem">Add to HARA table</button>
</div>
<div class="card"><h3>Result</h3><div id="hOut"></div></div></div>
<div class="card" style="margin-top:1rem"><h3>Your HARA table</h3><div id="hTable"></div>
<p class="small muted">Rule used (ISO 26262-3, Table 4): with S1–S3, E1–E4, C1–C3, the sum S+E+C of 10 gives ASIL D, 9 C, 8 B, 7 A, and less is QM. Any class 0 gives QM.</p></div>`;
    const $ = id => body.querySelector("#"+id);
    const load = i => { const p = PRESETS[i]; $("hItem").value = p.item; $("hMal").value = p.mal; $("hSit").value = p.sit; $("hS").value = p.s; $("hE").value = p.e; $("hC").value = p.c; out(); };
    const out = () => {
      const s = +$("hS").value, e = +$("hE").value, c = +$("hC").value, a = asil(s,e,c);
      const color = { QM:"var(--muted)", A:"var(--green)", B:"var(--teal)", C:"var(--amber)", D:"var(--red)" }[a];
      $("hOut").innerHTML = `<div class="stat" style="color:${color};font-size:3rem">${a === "QM" ? "QM" : "ASIL " + a}</div>
        <p class="mono small">S${s} + E${e} + C${c}${s&&e&&c ? " = " + (s+e+c) : " (a class is 0)"}</p><p>${ASIL_TXT[a]}</p>
        ${a !== "QM" ? `<h3>Safety goal</h3><p>Avoid “${esc($("hMal").value.toLowerCase())}” of the ${esc($("hItem").value.toLowerCase())} (ASIL ${a}).</p>` : ""}`;
    };
    ["hS","hE","hC","hItem","hMal"].forEach(id => $(id).addEventListener("input", out));
    $("hPre").onchange = e => load(+e.target.value);
    $("hAdd").onclick = () => { H.push({ item:$("hItem").value, mal:$("hMal").value, sit:$("hSit").value, s:+$("hS").value, e:+$("hE").value, c:+$("hC").value }); table(); };
    const table = () => {
      $("hTable").innerHTML = H.length ? `<table class="small"><tr><th>Item</th><th>Malfunction</th><th>Situation</th><th>S</th><th>E</th><th>C</th><th>ASIL</th><th></th></tr>
        ${H.map((r,i) => `<tr><td>${esc(r.item)}</td><td>${esc(r.mal)}</td><td>${esc(r.sit)}</td><td>S${r.s}</td><td>E${r.e}</td><td>C${r.c}</td><td><b>${asil(r.s,r.e,r.c)}</b></td><td><button class="ghost small" data-x="${i}" aria-label="Remove">✕</button></td></tr>`).join("")}</table>`
        : `<p class="small muted">Add hazards to build a table. The highest ASIL for an item decides its safety goals.</p>`;
      $("hTable").querySelectorAll("[data-x]").forEach(b => b.onclick = () => { H.splice(+b.dataset.x, 1); table(); });
    };
    load(0); table();
  }

  function fail(){
    const body = root.querySelector("#fsBody");
    body.innerHTML = `
<p>Item: <b>Electric power steering</b>. Safety goal: <b>avoid unintended steering torque (ASIL D)</b>. Fault tolerant time interval (FTTI): <b>${FTTI} ms</b> — after that, the driver can no longer correct the car.</p>
<div class="sim-grid"><div>
  <svg class="bus-svg" viewBox="0 0 700 230" role="img" aria-label="Power steering system diagram">
    ${box(20,30,"Torque sensor A","plaus","drift")}${box(20,130,"Torque sensor B","plaus",null,!F.mech.plaus)}
    ${box(250,30,"Main CPU core","lockstep","bitflip hang")}${box(250,130,"Checker core","lockstep",null,!F.mech.lockstep)}
    ${box(480,30,"Motor driver","current","short")}${box(480,130,"Assist motor",null,null)}
    <rect x="250" y="195" width="160" height="28" rx="6" class="ecu-box ${F.fault==='supply'?'busoff':''}"/><text x="330" y="214" text-anchor="middle" fill="#ECF2F5" font-size="12">Power supply 12 V</text>
    <path d="M180 55 H250 M180 155 H215 V70 H250 M410 55 H480 M560 80 V130" stroke="#9DAEBB" stroke-width="2" fill="none"/>
    ${F.mech.watchdog ? `<rect x="430" y="195" width="110" height="28" rx="6" class="ecu-box"/><text x="485" y="214" text-anchor="middle" fill="#1DE9C3" font-size="12">Watchdog</text>` : ""}
  </svg>
  <h3 style="margin-top:1rem">Timeline</h3>
  <div id="fTime"></div>
  <div id="fOut"></div>
</div>
<div class="card">
  <h3>1. Choose a fault</h3>
  ${FAULTS.map(f => `<label class="row" style="margin:.35rem 0;color:var(--ink);font-weight:500"><input type="radio" name="flt" value="${f.id}" ${F.fault===f.id?'checked':''}> ${f.name}</label>`).join("")}
  <h3 style="margin-top:1rem">2. Enable safety mechanisms</h3>
  ${MECHS.map(([k,t]) => `<label class="row" style="margin:.35rem 0;color:var(--ink);font-weight:500"><input type="checkbox" data-m="${k}" ${F.mech[k]?'checked':''}> ${t}</label>`).join("")}
  <p class="small muted">Safe state: switch off steering assist and turn on the warning lamp. The driver still steers mechanically. Reaction time ${REACT} ms.</p>
  <h3>Score</h3><p class="small" id="fScore"></p>
</div></div>`;
    body.querySelectorAll("[name=flt]").forEach(r => r.onchange = () => { F.fault = r.value; fail(); });
    body.querySelectorAll("[data-m]").forEach(c => c.onchange = () => { F.mech[c.dataset.m] = c.checked; fail(); });
    evaluate(body);
  }

  function box(x, y, label, mech, faults, dim){
    const broken = faults && faults.split(" ").includes(F.fault);
    return `<g opacity="${dim ? .25 : 1}"><rect x="${x}" y="${y}" width="160" height="50" rx="8" class="ecu-box ${broken ? 'busoff' : ''}"/>
      <text x="${x+80}" y="${y+24}" text-anchor="middle" fill="#ECF2F5" font-size="13" font-weight="700">${label}</text>
      <text x="${x+80}" y="${y+41}" text-anchor="middle" fill="${broken ? '#F0675A' : '#9DAEBB'}" font-size="11">${broken ? "FAULT" : dim ? "not fitted" : mech && F.mech[mech] ? "monitored" : ""}</text></g>`;
  }

  function outcome(f){
    const det = Object.entries(f.by).filter(([m, t]) => t && F.mech[m]).map(([m, t]) => t);
    const t = det.length ? Math.min(...det) : null;
    if (f.failSilent){
      return t !== null ? { cls:"ok", t, title:"Safe: loss of assist detected and signalled", text:"The ECU stops on its own (fail-silent). Voltage monitoring turns on the warning lamp, so the driver knows steering will be heavy. Loss of assist is controllable (C1–C2), so this is acceptable." }
        : { cls:"", t:null, title:"Degraded: assist lost without warning", text:"The steering suddenly becomes heavy and the driver is not warned. No unintended torque, so the ASIL D goal is not violated — but this violates the lower-ASIL goal “avoid loss of assist without warning”." };
    }
    if (t === null) return { cls:"bad", t:null, title:"HAZARD: safety goal violated", text:`${f.hazard}. No mechanism detects this fault, so the system keeps acting on wrong data. The car can steer itself into another lane.` };
    const total = t + REACT;
    if (total <= FTTI) return { cls:"ok", t, title:`Safe state reached in ${total} ms (FTTI ${FTTI} ms)`, text:`Detected after ${t} ms, assist switched off ${REACT} ms later. The driver keeps control.` };
    return { cls:"bad", t, title:`Too slow: ${total} ms > FTTI ${FTTI} ms`, text:"The fault is detected, but the safe state comes too late to prevent the hazard." };
  }

  function evaluate(body){
    const f = FAULTS.find(x => x.id === F.fault), o = outcome(f);
    const W = 100 / 80;
    body.querySelector("#fTime").innerHTML = `
      <div style="position:relative;height:56px;background:var(--bg2);border:1px solid var(--line);border-radius:8px;margin:.4rem 0 1rem">
        <div style="position:absolute;left:${FTTI*W}%;top:0;bottom:0;border-left:2px dashed var(--amber)"></div>
        <div class="small mono" style="position:absolute;left:calc(${FTTI*W}% + 4px);top:2px;color:var(--amber)">FTTI ${FTTI} ms</div>
        <div class="small mono" style="position:absolute;left:4px;top:2px;color:var(--red)">fault at 0 ms</div>
        ${o.t !== null ? `<div style="position:absolute;left:0;width:${o.t*W}%;bottom:8px;height:14px;background:var(--amber);border-radius:4px" title="Detection"></div>
          <div style="position:absolute;left:${o.t*W}%;width:${REACT*W}%;bottom:8px;height:14px;background:var(--teal);border-radius:4px" title="Reaction"></div>
          <div class="small mono" style="position:absolute;left:calc(${(o.t+REACT)*W}% + 4px);bottom:6px">safe state</div>`
        : `<div style="position:absolute;left:0;right:0;bottom:8px;height:14px;background:repeating-linear-gradient(90deg,var(--red) 0 10px,transparent 10px 16px);border-radius:4px"></div>`}
      </div>`;
    body.querySelector("#fOut").innerHTML = `<div class="notice ${o.cls}"><b>${o.title}</b><br>${o.text}</div>`;
    const safeCount = FAULTS.filter(x => outcome(x).cls === "ok").length;
    body.querySelector("#fScore").innerHTML = `${safeCount} of ${FAULTS.length} faults reach a safe state with your mechanisms.${safeCount === FAULTS.length ? " <b style='color:var(--green)'>All covered — well done!</b>" : ""}`;
    if (safeCount === FAULTS.length){ Store.get().flags.fusaAll = true; Store.save(); }
  }

  window.FusaSim = {
    mount(el){ root = el; H = []; F = { fault:"drift", mech:{ plaus:false, lockstep:false, watchdog:false, current:false, voltage:false } }; render(); },
    unmount(){ root = null; }
  };
})();
