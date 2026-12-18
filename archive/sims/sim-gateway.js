/* ECU Communication / Gateway Simulator.
   Two CAN networks (Powertrain 500 kbit/s, Body 125 kbit/s) joined by a central gateway.
   The learner edits the routing table so each ECU gets the signals it needs,
   without overloading the slower body bus. */
(function(){
  const hex = n => n.toString(16).toUpperCase().padStart(3, "0");
  const BUSES = { PT:{ name:"Powertrain CAN", kbit:500, color:"#F2B53A", y:70 }, BODY:{ name:"Body CAN", kbit:125, color:"#5AA8F0", y:250 } };
  const MSGS = [
    { id:0x0C0, name:"EngineData",   bus:"PT",   from:"ECM", cycle:10,  dlc:8 },
    { id:0x1B0, name:"WheelSpeeds",  bus:"PT",   from:"ABS", cycle:20,  dlc:8 },
    { id:0x1C0, name:"GearInfo",     bus:"PT",   from:"TCU", cycle:100, dlc:2 },
    { id:0x1D0, name:"BrakeStatus",  bus:"PT",   from:"ABS", cycle:20,  dlc:4 },
    { id:0x6F0, name:"EngineDebug",  bus:"PT",   from:"ECM", cycle:2,   dlc:8 },
    { id:0x3A0, name:"DoorStatus",   bus:"BODY", from:"BCM", cycle:100, dlc:2 },
    { id:0x3B0, name:"LightStatus",  bus:"BODY", from:"BCM", cycle:100, dlc:2 },
    { id:0x3C0, name:"ClimateReq",   bus:"BODY", from:"HVAC",cycle:200, dlc:4 }
  ];
  const NODES = [
    { k:"ECM", bus:"PT", x:120, name:"Engine ECU" }, { k:"TCU", bus:"PT", x:300, name:"Transmission" }, { k:"ABS", bus:"PT", x:480, name:"ABS / ESC" },
    { k:"BCM", bus:"BODY", x:120, name:"Body control" }, { k:"IC", bus:"BODY", x:300, name:"Instrument cluster" }, { k:"HVAC", bus:"BODY", x:480, name:"Climate" }
  ];
  const NEEDS = [
    { node:"IC",  msg:"EngineData",  why:"to show engine speed" },
    { node:"IC",  msg:"WheelSpeeds", why:"to show vehicle speed" },
    { node:"IC",  msg:"GearInfo",    why:"to show the selected gear" },
    { node:"IC",  msg:"BrakeStatus", why:"to show the brake warning lamp" },
    { node:"ECM", msg:"ClimateReq",  why:"to raise idle speed when the A/C compressor runs" },
    { node:"ABS", msg:"DoorStatus",  why:"(not needed — a trap: routing it wastes bandwidth)", trap:true }
  ];
  let root, R, raf, last, pulses = [], running = false;   // traffic moves once the learner presses Start

  const frameBits = dlc => (47 + 8*dlc) * 1.12;
  function loads(){
    const l = { PT:0, BODY:0 };
    MSGS.forEach(m => { l[m.bus] += frameBits(m.dlc) * (1000/m.cycle); });
    R.forEach(r => { if (!r.on) return; const m = MSGS.find(x => x.id === r.id); if (m && m.bus !== r.to) l[r.to] += frameBits(m.dlc) * (1000/m.cycle); });
    return { PT: l.PT / (BUSES.PT.kbit*1000) * 100, BODY: l.BODY / (BUSES.BODY.kbit*1000) * 100 };
  }
  function received(node, msgName){
    const n = NODES.find(x => x.k === node), m = MSGS.find(x => x.name === msgName);
    if (m.bus === n.bus) return true;
    return R.some(r => r.on && r.id === m.id && r.to === n.bus);
  }

  function render(){
    root.innerHTML = `
<div class="sim-grid"><div>
  <svg class="bus-svg" viewBox="0 0 800 330" role="img" aria-label="Two CAN networks connected by a gateway">
    ${Object.entries(BUSES).map(([k,b]) => `<line x1="40" y1="${b.y}" x2="620" y2="${b.y}" stroke="${b.color}" stroke-width="5"/>
      <text x="40" y="${b.y + (k==='PT'?-50:52)}" fill="${b.color}" font-size="13" font-weight="700">${b.name} · ${b.kbit} kbit/s</text>
      <text x="40" y="${b.y + (k==='PT'?-34:68)}" fill="#9DAEBB" font-size="12" font-family="JetBrains Mono" id="ld-${k}"></text>`).join("")}
    ${NODES.map(n => { const b = BUSES[n.bus], up = n.bus === "PT"; return `
      <line x1="${n.x}" y1="${b.y}" x2="${n.x}" y2="${up ? b.y+30 : b.y-30}" stroke="${b.color}" stroke-width="3"/>
      <rect class="ecu-box" x="${n.x-60}" y="${up ? b.y+30 : b.y-80}" width="120" height="50" rx="8"/>
      <text x="${n.x}" y="${up ? b.y+52 : b.y-58}" text-anchor="middle" fill="#ECF2F5" font-weight="700" font-size="14">${n.k}</text>
      <text x="${n.x}" y="${up ? b.y+69 : b.y-41}" text-anchor="middle" fill="#9DAEBB" font-size="11">${n.name}</text>`; }).join("")}
    <line x1="700" y1="${BUSES.PT.y}" x2="620" y2="${BUSES.PT.y}" stroke="${BUSES.PT.color}" stroke-width="5"/>
    <line x1="700" y1="${BUSES.BODY.y}" x2="620" y2="${BUSES.BODY.y}" stroke="${BUSES.BODY.color}" stroke-width="5"/>
    <rect x="650" y="110" width="110" height="100" rx="10" fill="#1C232D" stroke="#1DE9C3" stroke-width="2"/>
    <line x1="705" y1="${BUSES.PT.y}" x2="705" y2="110" stroke="${BUSES.PT.color}" stroke-width="4"/>
    <line x1="705" y1="210" x2="705" y2="${BUSES.BODY.y}" stroke="${BUSES.BODY.color}" stroke-width="4"/>
    <text x="705" y="155" text-anchor="middle" fill="#1DE9C3" font-weight="800" font-size="15">GATEWAY</text>
    <text x="705" y="175" text-anchor="middle" fill="#9DAEBB" font-size="11" id="gwCount"></text>
    <g id="gPulses"></g>
  </svg>
  <div class="row" style="margin-top:.5rem"><button class="small" id="gRun">▶ Start traffic</button></div>
  <div class="card" style="margin-top:1rem">
    <div class="row" style="justify-content:space-between"><h3 style="margin:0">Routing table</h3><button class="small" id="gAdd">+ Add route</button></div>
    <table class="small" style="margin-top:.6rem"><thead><tr><th>On</th><th>Message</th><th>From</th><th>To</th><th>Frames/s</th><th></th></tr></thead><tbody id="gRows"></tbody></table>
    <p class="small muted">The gateway copies every frame with that ID from its own bus to the other bus. Each route adds traffic to the destination bus.</p>
  </div>
</div>
<div>
  <div class="card"><h3>Goals</h3><ul class="msg-list" id="gGoals"></ul><div id="gDone"></div></div>
  <div class="card" style="margin-top:1rem"><h3>Messages on the networks</h3>
    <table class="small"><tr><th>ID</th><th>Name</th><th>Bus</th><th>Cycle</th></tr>
    ${MSGS.map(m => `<tr><td class="mono">0x${hex(m.id)}</td><td>${m.name}</td><td>${BUSES[m.bus].name.split(" ")[0]}</td><td>${m.cycle} ms</td></tr>`).join("")}</table></div>
</div></div>`;
    root.querySelector("#gRun").onclick = e => { running = !running; e.target.textContent = running ? "⏸ Pause traffic" : "▶ Start traffic"; };
    root.querySelector("#gAdd").onclick = () => { R.push({ id:MSGS[0].id, to:"BODY", on:true }); rows(); };
    rows();
  }

  function rows(){
    const tb = root.querySelector("#gRows");
    tb.innerHTML = R.map((r, i) => { const m = MSGS.find(x => x.id === r.id); return `<tr>
      <td><input type="checkbox" data-on="${i}" ${r.on?'checked':''} aria-label="Route enabled"></td>
      <td><select data-id="${i}">${MSGS.map(x => `<option value="${x.id}" ${x.id===r.id?'selected':''}>0x${hex(x.id)} ${x.name}</option>`).join("")}</select></td>
      <td>${BUSES[m.bus].name.split(" ")[0]}</td>
      <td>${m.bus === "PT" ? "Body" : "Powertrain"}</td>
      <td class="mono">${r.on ? 1000/m.cycle : 0}</td>
      <td><button class="ghost small" data-del="${i}" aria-label="Delete route">✕</button></td></tr>`; }).join("") || `<tr><td colspan="6" class="muted">No routes yet: the two networks cannot see each other.</td></tr>`;
    tb.querySelectorAll("[data-on]").forEach(c => c.onchange = () => { R[+c.dataset.on].on = c.checked; rows(); });
    tb.querySelectorAll("[data-id]").forEach(s => s.onchange = () => { const r = R[+s.dataset.id]; r.id = +s.value; r.to = MSGS.find(x => x.id === r.id).bus === "PT" ? "BODY" : "PT"; rows(); });
    tb.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { R.splice(+b.dataset.del, 1); rows(); });
    R.forEach(r => r.to = MSGS.find(x => x.id === r.id).bus === "PT" ? "BODY" : "PT");
    goals();
  }

  function goals(){
    const l = loads();
    const items = NEEDS.map(n => {
      const ok = received(n.node, n.msg);
      return n.trap ? { txt:`${n.node} does not need ${n.msg} ${n.why}`, ok:!ok }
                    : { txt:`${n.node} receives ${n.msg} ${n.why}`, ok };
    });
    items.push({ txt:`Body CAN load below 70% (now ${l.BODY.toFixed(0)}%)`, ok:l.BODY < 70 });
    root.querySelector("#gGoals").innerHTML = items.map(i => `<li style="cursor:default"><span>${i.ok ? "✅" : "⬜"} ${i.txt}</span></li>`).join("");
    const all = items.every(i => i.ok);
    root.querySelector("#gDone").innerHTML = all ? `<div class="notice ok">All goals met. This is how network architects design gateway routing: route only what each ECU needs.</div>`
      : l.BODY >= 100 ? `<div class="notice bad">The body bus is overloaded (${l.BODY.toFixed(0)}%). Frames are delayed and lost. Something with a very short cycle time is being routed to it.</div>` : "";
    if (all){ Store.get().flags.gatewayDone = true; Store.save(); }
  }

  function loop(now){
    if (!root || !root.isConnected) return;
    const dt = Math.min(100, now - (last || now)); last = now;
    const l = loads();
    ["PT","BODY"].forEach(k => {
      const el = root.querySelector("#ld-"+k);
      el.textContent = `bus load ${l[k].toFixed(1)}%`; el.setAttribute("fill", l[k] >= 100 ? "#F0675A" : l[k] >= 70 ? "#F2B53A" : "#9DAEBB");
    });
    const routed = R.filter(r => r.on).reduce((n, r) => n + 1000/MSGS.find(x => x.id === r.id).cycle, 0);
    root.querySelector("#gwCount").textContent = `${routed} frames/s routed`;
    // visual pulses: a frame occasionally travels from a node, through the gateway
    if (running && Math.random() < dt/120){
      const m = MSGS[Math.floor(Math.random()*MSGS.length)], n = NODES.find(x => x.k === m.from);
      const r = R.find(x => x.on && x.id === m.id);
      pulses.push({ x0:n.x, bus:m.bus, routed:!!r, t:now });
    }
    pulses = pulses.filter(p => now - p.t < 1400);
    root.querySelector("#gPulses").innerHTML = pulses.map(p => {
      const a = (now - p.t)/1400, b = BUSES[p.bus], other = BUSES[p.bus === "PT" ? "BODY" : "PT"];
      if (a < .5 || !p.routed){
        const x = p.x0 + (705 - p.x0) * Math.min(1, a/.5);
        return a < .5 ? `<circle cx="${x}" cy="${b.y}" r="6" fill="${b.color}"/>` : "";
      }
      const y = b.y + (other.y - b.y) * Math.min(1, (a-.5)/.2), x = a > .7 ? 705 - (705-80)*((a-.7)/.3) : 705;
      return `<circle cx="${x}" cy="${a > .7 ? other.y : y}" r="6" fill="#1DE9C3"/>`;
    }).join("");
    raf = requestAnimationFrame(loop);
  }

  window.GatewaySim = {
    mount(el){ root = el; R = []; pulses = []; last = 0; running = false; render(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); },
    unmount(){ cancelAnimationFrame(raf); root = null; }
  };
})();
