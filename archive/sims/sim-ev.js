/* Electric Vehicle Simulator: energy use, range and a simulated trip.
   Simplified road-load model: aerodynamic drag + rolling resistance + auxiliaries,
   with stop-and-go losses and regenerative braking for city driving. */
(function(){
  const G = 9.81, RHO = 1.2;
  const CARS = {
    compact:{ name:"Compact hatchback", mass:1600, cda:0.60, crr:0.009, kwh:58 },
    sedan:  { name:"Aerodynamic sedan", mass:1850, cda:0.50, crr:0.008, kwh:75 },
    suv:    { name:"Large SUV",          mass:2400, cda:0.90, crr:0.011, kwh:95 }
  };
  let root, P, timer;

  function consumption(p, speedKmh){
    const c = CARS[p.car], m = c.mass + p.load, v = speedKmh/3.6;
    const eta = 0.88;
    const aero = 0.5*RHO*c.cda*v*v*v/eta;
    const roll = c.crr*m*G*v/eta;
    let hvac = 0;
    if (p.hvac){ if (p.temp < 20) hvac = Math.min(4500, (20-p.temp)*(p.heatpump ? 55 : 130)); else if (p.temp > 24) hvac = (p.temp-24)*140; }
    const aux = 250 + hvac;
    const perKm = w => w / Math.max(speedKmh, 1); // W ÷ km/h = Wh/km
    let stops = 0;
    if (p.mode === "city"){
      const stopsPerKm = 2, ke = 0.5*m*v*v/3600; // Wh per stop
      stops = stopsPerKm * ke * (1 - (p.regen ? 0.65 : 0)) / eta;
    }
    const parts = { aero:perKm(aero), roll:perKm(roll), aux:perKm(aux), stops };
    const total = parts.aero + parts.roll + parts.aux + parts.stops;
    return { parts, total };
  }

  function usableKwh(p){
    const c = CARS[p.car];
    const cold = p.temp < 10 ? 1 - (10 - p.temp)*0.007 : 1; // reduced usable capacity in the cold
    return c.kwh * cold;
  }

  function render(){
    root.innerHTML = `
<div class="sim-grid">
  <div>
    <div class="stats" style="margin-bottom:1rem">
      <div class="card"><div class="stat" id="eCons"></div><div class="muted small">Wh/km at current settings</div></div>
      <div class="card"><div class="stat" id="eRange"></div><div class="muted small">Estimated range (km)</div></div>
      <div class="card"><div class="stat" id="eSoc"></div><div class="muted small">Battery state of charge</div></div>
      <div class="card"><div class="stat" id="eKm"></div><div class="muted small">Trip distance (km)</div></div>
    </div>
    <h3>Consumption versus speed</h3>
    <canvas class="chart" id="eChart" width="900" height="260" aria-label="Chart of energy consumption against speed"></canvas>
    <h3 style="margin-top:1rem">Where the energy goes</h3>
    <div id="eParts"></div>
    <div class="notice small" style="margin-top:1rem">Simplified teaching model. Real cars add drivetrain efficiency maps, battery heating, elevation and wind.</div>
  </div>
  <div class="card">
    <h3>Vehicle and conditions</h3>
    <label>Vehicle</label>
    <select id="pCar">${Object.entries(CARS).map(([k,c])=>`<option value="${k}">${c.name} — ${c.kwh} kWh</option>`).join("")}</select>
    <label>Speed: <span id="vSpeed"></span> km/h</label><input type="range" id="pSpeed" min="10" max="180" step="5">
    <label>Driving</label>
    <select id="pMode"><option value="steady">Steady speed (motorway)</option><option value="city">City — stop and go</option></select>
    <label>Outside temperature: <span id="vTemp"></span> °C</label><input type="range" id="pTemp" min="-20" max="40" step="1">
    <label>Extra load: <span id="vLoad"></span> kg</label><input type="range" id="pLoad" min="0" max="500" step="25">
    <div class="row" style="margin:.7rem 0">
      <label class="row" style="margin:0"><input type="checkbox" id="pHvac"> Climate control</label>
      <label class="row" style="margin:0"><input type="checkbox" id="pHp"> Heat pump</label>
      <label class="row" style="margin:0"><input type="checkbox" id="pRegen"> Regenerative braking</label>
    </div>
    <hr style="border-color:var(--line)">
    <h3>Trip</h3>
    <p class="small">Drive at these settings until the battery reaches 5%. Time runs 600× faster.</p>
    <div class="row"><button id="pDrive">▶ Start trip</button><button class="ghost" id="pCharge">Recharge to 100%</button></div>
    <div class="progress" style="margin-top:.8rem"><span id="pBar"></span></div>
    <p class="small muted" id="pMsg"></p>
  </div>
</div>`;
    const $ = id => root.querySelector("#"+id);
    const set = () => {
      P.car = $("pCar").value; P.speed = +$("pSpeed").value; P.mode = $("pMode").value; P.temp = +$("pTemp").value;
      P.load = +$("pLoad").value; P.hvac = $("pHvac").checked; P.heatpump = $("pHp").checked; P.regen = $("pRegen").checked;
      update();
    };
    $("pCar").value = P.car; $("pSpeed").value = P.speed; $("pMode").value = P.mode; $("pTemp").value = P.temp;
    $("pLoad").value = P.load; $("pHvac").checked = P.hvac; $("pHp").checked = P.heatpump; $("pRegen").checked = P.regen;
    root.querySelectorAll("input,select").forEach(el => el.addEventListener("input", set));
    $("pDrive").onclick = () => timer ? stopTrip("Trip paused.") : startTrip();
    $("pCharge").onclick = () => { stopTrip(""); P.soc = 1; P.km = 0; update(); };
    update();
  }

  function update(){
    const $ = id => root.querySelector("#"+id);
    $("vSpeed").textContent = P.speed; $("vTemp").textContent = P.temp; $("vLoad").textContent = P.load;
    const c = consumption(P, P.speed), kwh = usableKwh(P);
    $("eCons").textContent = Math.round(c.total);
    $("eRange").textContent = Math.round(kwh*1000*Math.max(0,P.soc-0.05)/c.total);
    $("eSoc").textContent = Math.round(P.soc*100) + "%";
    $("eKm").textContent = P.km.toFixed(1);
    $("pBar").style.width = (P.soc*100) + "%";
    const labels = { aero:"Aerodynamic drag", roll:"Rolling resistance", aux:"Climate & electronics", stops:"Stop-and-go losses" };
    $("eParts").innerHTML = Object.entries(c.parts).filter(([,v]) => v > 0.05).map(([k,v]) => `
      <div style="margin:.35rem 0"><div class="row" style="justify-content:space-between"><span>${labels[k]}</span><span class="mono small">${v.toFixed(0)} Wh/km · ${(v/c.total*100).toFixed(0)}%</span></div>
      <div class="progress"><span style="width:${v/c.total*100}%"></span></div></div>`).join("");
    drawChart();
  }

  function drawChart(){
    const cv = root.querySelector("#eChart"), ctx = cv.getContext("2d"), W = cv.width, H = cv.height;
    const pad = { l:56, r:20, t:16, b:40 };
    ctx.clearRect(0,0,W,H);
    const xs = []; for (let s = 10; s <= 180; s += 5) xs.push(s);
    const ys = xs.map(s => consumption(P, s).total), yMax = Math.max(400, Math.ceil(Math.max(...ys)/100)*100);
    const X = s => pad.l + (s-10)/170*(W-pad.l-pad.r), Y = v => H-pad.b - v/yMax*(H-pad.t-pad.b);
    ctx.font = "13px Archivo, sans-serif"; ctx.fillStyle = "#9DAEBB"; ctx.strokeStyle = "#3A4757"; ctx.lineWidth = 1;
    for (let v = 0; v <= yMax; v += yMax/4){ ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(W-pad.r, Y(v)); ctx.stroke(); ctx.fillText(Math.round(v), 12, Y(v)+4); }
    for (let s = 20; s <= 180; s += 20) ctx.fillText(s, X(s)-8, H-pad.b+20);
    ctx.fillText("km/h", W-pad.r-34, H-6); ctx.fillText("Wh/km", 8, 12);
    ctx.strokeStyle = "#1DE9C3"; ctx.lineWidth = 3; ctx.beginPath();
    xs.forEach((s,i) => i ? ctx.lineTo(X(s), Y(ys[i])) : ctx.moveTo(X(s), Y(ys[i]))); ctx.stroke();
    const cur = consumption(P, P.speed).total;
    ctx.fillStyle = "#F2B53A"; ctx.beginPath(); ctx.arc(X(P.speed), Y(cur), 7, 0, 7); ctx.fill();
    ctx.fillText(`${P.speed} km/h → ${Math.round(cur)} Wh/km`, Math.min(X(P.speed)+10, W-200), Y(cur)-12);
  }

  function startTrip(){
    if (P.soc <= 0.05){ root.querySelector("#pMsg").textContent = "Battery at reserve. Recharge first."; return; }
    root.querySelector("#pDrive").textContent = "⏸ Pause trip";
    Store.get().flags.evRun = true; Store.save();
    timer = setInterval(() => {
      const hours = 0.1*600/3600; // 100 ms real × 600
      const km = P.speed * hours, wh = consumption(P, P.speed).total * km;
      P.soc -= wh/1000/usableKwh(P); P.km += km;
      if (P.soc <= 0.05){ P.soc = 0.05; stopTrip(`Reserve reached after ${P.km.toFixed(0)} km. Try a lower speed or a warmer day.`); }
      update();
    }, 100);
  }
  function stopTrip(msg){
    clearInterval(timer); timer = null;
    if (root){ root.querySelector("#pDrive").textContent = "▶ Start trip"; root.querySelector("#pMsg").textContent = msg; }
  }

  window.EvSim = {
    mount(el){ root = el; P = { car:"compact", speed:110, mode:"steady", temp:15, load:75, hvac:true, heatpump:false, regen:true, soc:1, km:0 }; render(); },
    unmount(){ clearInterval(timer); timer = null; root = null; }
  };
})();
