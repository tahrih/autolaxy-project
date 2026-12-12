/* Vehicle Architecture Simulator.
   Compares distributed, domain and zonal E/E architectures on a top view of a car:
   ECU count, wiring length and weight, and the cost of adding a new feature.
   Simplified teaching model: numbers are relative, not real vehicle data. */
(function(){
  /* Car top view: 260 × 520 px ≈ 1.9 m × 4.6 m → ~0.0089 m/px */
  const M_PER_PX = 0.0089, KG_PER_M = 0.045, WIRES_PER_LINK = 3, BACKBONE_KG_PER_M = 0.03;
  const OX = 60, OY = 20;
  const DOM = { pt:"Powertrain", ch:"Chassis", body:"Body", adas:"ADAS", info:"Infotainment" };
  const COLORS = { pt:"#F2B53A", ch:"#F0675A", body:"#5AA8F0", adas:"#1DE9C3", info:"#B48CF0" };
  /* components: x,y in the car frame, domain, the distributed ECU they belong to */
  const BASE = [
    ["Motor / engine",130,90,"pt","ECM"],["Gearbox",130,150,"pt","TCU"],["HV battery",130,320,"pt","BMS"],
    ["Brake FL",30,110,"ch","ABS"],["Brake FR",230,110,"ch","ABS"],["Brake RL",30,420,"ch","ABS"],["Brake RR",230,420,"ch","ABS"],
    ["Steering",90,190,"ch","EPS"],["Airbags",130,260,"ch","ACU"],
    ["Headlamp L",40,30,"body","LCU"],["Headlamp R",220,30,"body","LCU"],["Tail lamp L",40,505,"body","RLCU"],["Tail lamp R",220,505,"body","RLCU"],
    ["Door FL",10,250,"body","DFL"],["Door FR",250,250,"body","DFR"],["Door RL",10,350,"body","DRL"],["Door RR",250,350,"body","DRR"],
    ["Seats",130,300,"body","SEAT"],["Climate",130,215,"body","HVAC"],
    ["Front radar",130,10,"adas","RADAR"],["Windscreen camera",130,185,"adas","CAM"],
    ["Display",160,210,"info","HU"],["Cluster",80,210,"info","IC"]
  ];
  const EXTRA = [
    { id:"rearcam", name:"Rear camera", comp:["Rear camera",130,512,"adas","RCAM"] },
    { id:"park", name:"Parking sensors", comp:["Parking sensors",130,500,"adas","PDC"] },
    { id:"amb", name:"Ambient lighting", comp:["Ambient lights",130,280,"body","AMB"] },
    { id:"heat", name:"Heated steering wheel", comp:["Heated wheel",90,200,"body","HSW"] }
  ];
  /* ECU placements for distributed */
  const DIST_ECU = { ECM:[130,120], TCU:[150,160], BMS:[130,340], ABS:[170,130], EPS:[80,175], ACU:[130,245], LCU:[130,55], RLCU:[130,480],
    DFL:[30,255], DFR:[230,255], DRL:[30,355], DRR:[230,355], SEAT:[150,310], HVAC:[110,225], RADAR:[130,40], CAM:[150,180],
    HU:[175,225], IC:[70,225], RCAM:[150,470], PDC:[110,470], AMB:[150,280], HSW:[70,195], GW:[130,230] };
  const DOM_ECU = { pt:[130,130], ch:[130,270], body:[110,235], adas:[150,195], info:[160,235] };
  const ZONES = { FL:[55,140], FR:[205,140], RL:[55,430], RR:[205,430] };
  const CENTRAL = [130,270];

  let root, A, extras;

  const dist = (a, b) => Math.abs(a[0]-b[0]) + Math.abs(a[1]-b[1]); // harness follows the body: Manhattan
  function build(){
    const comps = BASE.concat(EXTRA.filter(e => extras[e.id]).map(e => e.comp));
    const ecus = [], links = [], backbone = [];
    if (A === "distributed"){
      const used = [...new Set(comps.map(c => c[4]))];
      used.forEach(k => ecus.push({ k, p:DIST_ECU[k], d:comps.find(c => c[4] === k)[3] }));
      comps.forEach(c => links.push([[c[1],c[2]], DIST_ECU[c[4]], c[3]]));
      ecus.push({ k:"GW", p:DIST_ECU.GW, d:"gw" });
      used.forEach(k => backbone.push([DIST_ECU[k], DIST_ECU.GW]));
    } else if (A === "domain"){
      Object.entries(DOM_ECU).forEach(([d,p]) => ecus.push({ k:DOM[d].slice(0,4).toUpperCase(), p, d }));
      // door modules and lamp modules stay as small ECUs in a domain architecture
      ["DFL","DFR","DRL","DRR"].forEach(k => ecus.push({ k, p:DIST_ECU[k], d:"body" }));
      comps.forEach(c => { const local = c[4].startsWith("D") && c[3] === "body" && DIST_ECU[c[4]]; links.push([[c[1],c[2]], local || DOM_ECU[c[3]], c[3]]); });
      ["DFL","DFR","DRL","DRR"].forEach(k => backbone.push([DIST_ECU[k], DOM_ECU.body]));
      Object.values(DOM_ECU).forEach(p => backbone.push([p, CENTRAL]));
    } else {
      Object.entries(ZONES).forEach(([k,p]) => ecus.push({ k:"Z-"+k, p, d:"zone" }));
      ecus.push({ k:"HPC", p:CENTRAL, d:"central" });
      comps.forEach(c => {
        const z = Object.values(ZONES).sort((a,b) => dist([c[1],c[2]], a) - dist([c[1],c[2]], b))[0];
        links.push([[c[1],c[2]], z, c[3]]);
      });
      Object.values(ZONES).forEach(p => backbone.push([p, CENTRAL]));
    }
    const wireM = links.reduce((s, [a,b]) => s + dist(a,b), 0) * M_PER_PX * WIRES_PER_LINK;
    const bbM = backbone.reduce((s, [a,b]) => s + dist(a,b), 0) * M_PER_PX * 2;
    const kg = wireM * KG_PER_M + bbM * BACKBONE_KG_PER_M;
    const ota = { distributed:25, domain:60, zonal:90 }[A];
    return { comps, ecus, links, backbone, wireM: wireM + bbM, kg, ota };
  }

  function render(){
    const r = build();
    const ref = (() => { const s = A, out = {}; ["distributed","domain","zonal"].forEach(a => { A = a; out[a] = build(); }); A = s; return out; })();
    root.innerHTML = `
<div class="sim-grid"><div class="card" style="display:flex;justify-content:center">
  <svg viewBox="0 0 380 560" style="width:100%;max-width:400px;height:auto" role="img" aria-label="Top view of a car with its E/E architecture">
    <rect x="${OX}" y="${OY}" width="260" height="520" rx="70" fill="#232B37" stroke="#3A4757" stroke-width="3"/>
    <rect x="${OX+40}" y="${OY+170}" width="180" height="40" rx="10" fill="#2F3A48" opacity=".6"/>
    <text x="${OX+130}" y="${OY-5}" text-anchor="middle" fill="#9DAEBB" font-size="11">FRONT</text>
    ${r.backbone.map(([a,b]) => `<path d="M${OX+a[0]} ${OY+a[1]} H${OX+b[0]} V${OY+b[1]}" stroke="#ECF2F5" stroke-width="3" fill="none" opacity=".55"/>`).join("")}
    ${r.links.map(([a,b,d]) => `<path d="M${OX+a[0]} ${OY+a[1]} H${OX+b[0]} V${OY+b[1]}" stroke="${COLORS[d]}" stroke-width="1.4" fill="none" opacity=".8"/>`).join("")}
    ${r.comps.map(c => `<circle cx="${OX+c[1]}" cy="${OY+c[2]}" r="5" fill="${COLORS[c[3]]}"><title>${c[0]}</title></circle>`).join("")}
    ${r.ecus.map(e => `<g><rect x="${OX+e.p[0]-17}" y="${OY+e.p[1]-9}" width="34" height="18" rx="4" fill="#1C232D" stroke="${COLORS[e.d] || '#1DE9C3'}" stroke-width="2"/>
      <text x="${OX+e.p[0]}" y="${OY+e.p[1]+4}" text-anchor="middle" fill="#ECF2F5" font-size="8" font-family="JetBrains Mono">${e.k}</text></g>`).join("")}
  </svg>
</div>
<div>
  <div class="card">
    <h3>Architecture</h3>
    <div class="row">${["distributed","domain","zonal"].map(a => `<button class="pill ${a===A?'on':''}" data-a="${a}">${a[0].toUpperCase()+a.slice(1)}</button>`).join("")}</div>
    <p class="small" style="margin-top:.6rem">${{ distributed:"One ECU per function, connected through a central gateway.", domain:"One controller per domain, linked by an Ethernet backbone. Door modules remain.", zonal:"Zone controllers by location, one central high-performance computer (HPC)." }[A]}</p>
    <div class="row small">${Object.entries(DOM).map(([k,v]) => `<span><span class="dot" style="background:${COLORS[k]}"></span> ${v}</span>`).join("")}<span><span class="dot" style="background:#ECF2F5"></span> Network backbone</span></div>
  </div>
  <div class="card" style="margin-top:1rem">
    <h3>Comparison</h3>
    <table class="small"><tr><th></th>${["distributed","domain","zonal"].map(a => `<th style="${a===A?'color:var(--teal)':''}">${a}</th>`).join("")}</tr>
      <tr><td>ECUs / controllers</td>${["distributed","domain","zonal"].map(a => `<td>${ref[a].ecus.length}</td>`).join("")}</tr>
      <tr><td>Wiring (model, m)</td>${["distributed","domain","zonal"].map(a => `<td>${ref[a].wireM.toFixed(0)}</td>`).join("")}</tr>
      <tr><td>Harness weight (model, kg)</td>${["distributed","domain","zonal"].map(a => `<td>${ref[a].kg.toFixed(1)}</td>`).join("")}</tr>
      <tr><td>Functions updatable over the air</td>${["distributed","domain","zonal"].map(a => `<td>~${ref[a].ota}%</td>`).join("")}</tr></table>
    <p class="small muted">Simplified model with ${r.comps.length} components. A real harness has 1,500+ wires and weighs 40–60 kg; use the numbers to compare, not as real values.</p>
  </div>
  <div class="card" style="margin-top:1rem">
    <h3>Add a new feature</h3>
    <p class="small">Tick a feature and watch what it costs in each architecture.</p>
    ${EXTRA.map(e => `<label class="row" style="margin:.3rem 0;color:var(--ink);font-weight:500"><input type="checkbox" data-x="${e.id}" ${extras[e.id]?'checked':''}> ${e.name}</label>`).join("")}
    <div id="aDelta" class="small"></div>
  </div>
</div></div>`;
    root.querySelectorAll("[data-a]").forEach(b => b.onclick = () => { A = b.dataset.a; render(); });
    root.querySelectorAll("[data-x]").forEach(c => c.onchange = () => {
      const before = {}; ["distributed","domain","zonal"].forEach(a => { const s = A; A = a; before[a] = build(); A = s; });
      extras[c.dataset.x] = c.checked; render();
      const after = {}; ["distributed","domain","zonal"].forEach(a => { const s = A; A = a; after[a] = build(); A = s; });
      if (c.checked){
        root.querySelector("#aDelta").innerHTML = `<table style="margin-top:.5rem"><tr><th>Change</th><th>ECUs</th><th>Wiring</th></tr>${["distributed","domain","zonal"].map(a =>
          `<tr><td>${a}</td><td>+${after[a].ecus.length - before[a].ecus.length}</td><td>+${(after[a].wireM - before[a].wireM).toFixed(1)} m</td></tr>`).join("")}</table>
          <p class="muted">In zonal designs the new function is mostly software on the HPC, plus a short wire to the nearest zone.</p>`;
        Store.get().flags.archFeature = true; Store.save();
      }
    });
  }

  window.ArchSim = {
    mount(el){ root = el; A = "distributed"; extras = {}; render(); },
    unmount(){ root = null; }
  };
})();
