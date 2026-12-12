/* ADAS Simulator: radar + camera, object-level fusion, ACC and AEB.
   Longitudinal model with simple sensor limits per weather condition. */
(function(){
  const WEATHER = {
    clear:{ name:"Clear day", radar:200, cam:120 },
    rain: { name:"Heavy rain", radar:160, cam:60 },
    fog:  { name:"Dense fog", radar:170, cam:30 },
    night:{ name:"Night, unlit road", radar:200, cam:55 },
    glare:{ name:"Low sun glare", radar:200, cam:12 }
  };
  const SCEN = {
    brake:{ name:"Lead car brakes hard", ego:90, set:90, obj:{ type:"car", x:45, v:90, lat:0 }, events:[{ t:3, brake:-8 }] },
    stat: { name:"Stationary car ahead", ego:80, set:80, obj:{ type:"car", x:160, v:0, lat:0 } },
    cutin:{ name:"Car cuts in", ego:100, set:100, obj:{ type:"car", x:28, v:75, lat:3.5 }, events:[{ t:2, cut:true }] },
    ped:  { name:"Pedestrian crossing", ego:50, set:50, obj:{ type:"ped", x:55, v:0, lat:-5 }, events:[{ t:0.5, walk:1.6 }] },
    acc:  { name:"Slower traffic (ACC)", ego:110, set:110, obj:{ type:"car", x:90, v:70, lat:0 } }
  };
  const kmh = v => v * 3.6, ms = v => v / 3.6;
  let root, P, S, raf, last;

  function reset(){
    const sc = SCEN[P.scen];
    S = { t:0, ego:{ x:0, v:ms(sc.ego) }, obj:{ ...sc.obj, x:sc.obj.x, v:ms(sc.obj.v), a:0, latV:0 }, set:ms(P.setKmh || sc.set), state:"Cruise",
      warnAt:null, driverBrake:false, done:false, result:null, log:[], minTtc:Infinity, events:(sc.events||[]).map(e => ({...e})) };
    log(`Scenario: ${sc.name}. ${WEATHER[P.weather].name}.`);
  }
  function log(t){ S.log.push(`[${S.t.toFixed(1)} s] ${t}`); }

  function inPath(o){ return Math.abs(o.lat) < (o.type === "ped" ? 1.1 : 1.9); }

  function sense(){
    const o = S.obj, d = o.x - S.ego.x, w = WEATHER[P.weather];
    const relevant = inPath(o) && d > 0;
    const rRange = o.type === "ped" ? w.radar * 0.25 : w.radar;
    const radar = P.radar && d > 0 && d <= rRange && Math.abs(o.lat) < 4;
    const cam = P.camera && d > 0 && d <= w.cam && Math.abs(o.lat) < 6;
    let conf = 0;
    if (radar && cam) conf = 0.95;
    else if (cam) conf = 0.8;
    // stationary radar-only targets are unreliable, unless the radar tracked them while they were moving
    else if (radar) conf = o.type === "ped" ? 0.4 : (o.v >= 0.5 || o.seenMoving) ? 0.7 : 0.4;
    if (radar && o.v >= 0.5) o.seenMoving = true;
    return { d, radar, cam, conf, relevant };
  }

  function step(dt){
    const o = S.obj, e = S.ego;
    S.events.forEach(ev => {
      if (ev.done || S.t < ev.t) return; ev.done = true;
      if (ev.brake){ o.a = ev.brake; log("Lead car brakes hard."); }
      if (ev.cut){ o.latV = -2.3; log("Car starts cutting into your lane."); }
      if (ev.walk){ o.latV = ev.walk; log("Pedestrian steps onto the road."); }
    });
    o.v = Math.max(0, o.v + o.a*dt); o.x += o.v*dt;
    if (o.latV){ o.lat += o.latV*dt; if (o.type === "car" && o.lat <= 0){ o.lat = 0; o.latV = 0; } if (o.type === "ped" && o.lat > 5) o.latV = 0; }

    const s = sense(), closing = e.v - o.v, ttc = s.relevant && closing > 0.1 ? s.d / closing : Infinity;
    if (s.relevant) S.minTtc = Math.min(S.minTtc, ttc);
    let acc = 0, state = "Cruise";
    // ACC
    if (P.acc){
      if (s.relevant && s.conf >= 0.5 && o.type === "car"){
        const want = e.v * P.gap + 7, err = s.d - want; // 7 m centre-to-centre ≈ 2.5 m standstill gap
        acc = Math.max(-3.5, Math.min(1.5, 0.25*err - 0.7*closing));
        if (e.v > S.set) acc = Math.min(acc, -0.5);
        state = "Following";
      } else acc = Math.max(-1.5, Math.min(1.5, (S.set - e.v)));
    }
    // AEB: time to collision plus the deceleration needed to stop in time
    // (accounts for a lead vehicle that is itself braking)
    const margin = o.type === "ped" ? 2.5 : 6.5;
    let aReq = 0;
    if (s.relevant){
      const room = s.d - margin;
      if (o.a < -0.5 && o.v > 0.1) aReq = e.v*e.v / (2*Math.max(0.5, room + o.v*o.v/(2*-o.a)));
      else if (closing > 0) aReq = closing*closing / (2*Math.max(0.5, room));
    }
    S.aReq = aReq;
    if (P.aeb && s.relevant && s.conf >= 0.5){
      if (ttc < 2.6 || aReq > 3){ state = "Collision warning"; if (S.warnAt === null){ S.warnAt = S.t; log(`⚠ Forward collision warning (TTC ${isFinite(ttc) ? ttc.toFixed(1) : "–"} s, needs ${aReq.toFixed(1)} m/s², ${sensorTxt(s)}).`); } }
      if (s.conf >= 0.7 && (ttc < 1.6 || aReq > 3.5)){ acc = Math.min(acc, -Math.min(9, Math.max(4, aReq*1.25))); state = "AEB partial braking"; }
      if (s.conf >= 0.7 && (ttc < 0.9 || aReq > 6)){ acc = -9; state = "AEB full braking"; }
      if (s.conf < 0.7 && (ttc < 1.6 || aReq > 3.5) && !S.lowConfLogged){ S.lowConfLogged = true; log("Only one uncertain sensor sees the object: AEB will not brake hard (avoids false braking)."); }
    }
    // driver: reacts 1.2 s after a warning; without a warning system, notices the danger late (TTC < 2 s, +1.2 s)
    if (s.relevant && (ttc < 2 || aReq > 4) && S.seeAt == null) S.seeAt = S.t;
    const cue = S.warnAt !== null ? S.warnAt : S.seeAt;
    if (P.driver && cue != null && S.t - cue >= 1.2){
      if (!S.driverBrake){ S.driverBrake = true; log("Driver reacts and brakes."); }
      acc = Math.min(acc, -7); state = state.startsWith("AEB") ? state : "Driver braking";
    }
    if (state !== S.state && (state.startsWith("AEB") || state === "Following")) log(`${state}.`);
    S.state = state;
    e.v = Math.max(0, e.v + acc*dt); e.x += e.v*dt; S.acc = acc; S.sense = s; S.ttc = ttc;

    // outcomes
    const gap = o.x - e.x;
    if (inPath(o) && gap <= (o.type === "ped" ? 1 : 4.5) && gap > -5){
      S.done = true; S.result = { ok:false, text:`💥 Collision at ${kmh(e.v - o.v).toFixed(0)} km/h relative speed.` }; log(S.result.text);
    } else if (e.v < 0.1 && s.relevant){
      S.done = true; S.result = { ok:true, text:`✅ Stopped ${Math.max(0, gap - (o.type==='ped'?1:4.5)).toFixed(1)} m before the ${o.type === "ped" ? "pedestrian" : "car"}.` }; log(S.result.text);
    } else if (S.t > 25 || (o.type === "ped" && o.lat > 3 && gap < 0)){
      S.done = true; S.result = { ok:true, text:"✅ Scenario passed without collision." }; log(S.result.text);
    }
    S.t += dt;
  }
  const sensorTxt = s => [s.radar && "radar", s.cam && "camera"].filter(Boolean).join(" + ") || "no sensor";

  function render(){
    root.innerHTML = `
<div class="sim-grid"><div>
  <canvas id="aCv" width="900" height="300" style="width:100%;height:auto;background:#141A22;border-radius:10px;border:1px solid var(--line)" aria-label="Road view with ego car and target"></canvas>
  <div class="stats" style="margin-top:.8rem">
    <div class="card"><div class="stat" id="aV">0</div><div class="muted small">Your speed (km/h)</div></div>
    <div class="card"><div class="stat" id="aD">–</div><div class="muted small">Distance to object (m)</div></div>
    <div class="card"><div class="stat" id="aT">–</div><div class="muted small">Time to collision (s)</div></div>
    <div class="card"><div class="stat" id="aS" style="font-size:1.1rem">–</div><div class="muted small">System state</div></div>
  </div>
  <div class="row" style="margin:.8rem 0"><button id="aRun">▶ Run scenario</button><button class="ghost" id="aReset">↺ Reset</button><span id="aRes"></span></div>
  <div class="hexio" id="aLog" style="min-height:8rem"></div>
</div>
<div class="card">
  <label for="pScen">Scenario</label><select id="pScen">${Object.entries(SCEN).map(([k,s]) => `<option value="${k}">${s.name}</option>`).join("")}</select>
  <label for="pW">Weather</label><select id="pW">${Object.entries(WEATHER).map(([k,w]) => `<option value="${k}">${w.name} — radar ${w.radar} m, camera ${w.cam} m</option>`).join("")}</select>
  <h3 style="margin-top:1rem">Sensors</h3>
  <label class="row" style="margin:.3rem 0;color:var(--ink);font-weight:500"><input type="checkbox" id="pRadar"> 77 GHz radar</label>
  <label class="row" style="margin:.3rem 0;color:var(--ink);font-weight:500"><input type="checkbox" id="pCam"> Front camera</label>
  <h3 style="margin-top:1rem">Functions</h3>
  <label class="row" style="margin:.3rem 0;color:var(--ink);font-weight:500"><input type="checkbox" id="pAcc"> Adaptive cruise control</label>
  <label for="pGap">ACC time gap: <span id="vGap"></span> s</label><input type="range" id="pGap" min="1" max="2.5" step="0.1">
  <label class="row" style="margin:.3rem 0;color:var(--ink);font-weight:500"><input type="checkbox" id="pAeb"> Automatic emergency braking</label>
  <label class="row" style="margin:.3rem 0;color:var(--ink);font-weight:500"><input type="checkbox" id="pDrv"> Driver reacts 1.2 s after a warning</label>
  <p class="small muted" style="margin-top:.8rem">AEB brakes on time to collision (warning &lt; 2.6 s, partial &lt; 1.6 s, full &lt; 0.9 s) or on the deceleration needed to stop in time (warning &gt; 3, partial &gt; 3.5, full &gt; 6 m/s²). Hard braking needs a confident detection.</p>
</div></div>`;
    const $ = id => root.querySelector("#"+id);
    $("pScen").value = P.scen; $("pW").value = P.weather; $("pRadar").checked = P.radar; $("pCam").checked = P.camera;
    $("pAcc").checked = P.acc; $("pGap").value = P.gap; $("vGap").textContent = P.gap; $("pAeb").checked = P.aeb; $("pDrv").checked = P.driver;
    const upd = () => {
      P.scen = $("pScen").value; P.weather = $("pW").value; P.radar = $("pRadar").checked; P.camera = $("pCam").checked;
      P.acc = $("pAcc").checked; P.gap = +$("pGap").value; $("vGap").textContent = P.gap; P.aeb = $("pAeb").checked; P.driver = $("pDrv").checked;
      P.running = false; P.setKmh = null; reset(); $("aRun").textContent = "▶ Run scenario"; draw();
    };
    root.querySelectorAll("select,input").forEach(el => el.addEventListener("input", upd));
    $("aRun").onclick = () => { if (S.done) reset(); P.running = !P.running; $("aRun").textContent = P.running ? "⏸ Pause" : "▶ Run scenario"; Store.get().flags.adasRun = true; Store.save(); };
    $("aReset").onclick = upd;
    reset(); draw();
  }

  function draw(){
    const cv = root.querySelector("#aCv"), c = cv.getContext("2d"), W = cv.width, H = cv.height;
    const PX = 4.2, LAT = 16, EX = 110, CY = 175;
    c.clearRect(0,0,W,H);
    // road
    c.fillStyle = "#232B37"; c.fillRect(0, CY - 2.6*LAT*1.75, W, 5.25*LAT*1.75 + 10);
    c.strokeStyle = "#9DAEBB"; c.setLineDash([24, 20]); c.lineDashOffset = (S.ego.x*PX) % 44; c.lineWidth = 2;
    [CY - 1.75*LAT, CY + 1.75*LAT].forEach(y => { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); });
    c.setLineDash([]);
    const w = WEATHER[P.weather];
    // sensor cones
    if (P.camera){ c.fillStyle = "rgba(29,233,195,.10)"; c.beginPath(); c.moveTo(EX+20, CY); c.lineTo(EX+20+w.cam*PX, CY-w.cam*PX*0.35); c.lineTo(EX+20+w.cam*PX, CY+w.cam*PX*0.35); c.fill(); }
    if (P.radar){ c.fillStyle = "rgba(242,181,58,.10)"; c.beginPath(); c.moveTo(EX+20, CY); c.lineTo(EX+20+w.radar*PX, CY-w.radar*PX*0.08); c.lineTo(EX+20+w.radar*PX, CY+w.radar*PX*0.08); c.fill(); }
    if (P.weather === "fog" || P.weather === "rain"){ c.fillStyle = P.weather === "fog" ? "rgba(200,210,220,.18)" : "rgba(90,168,240,.08)"; c.fillRect(0,0,W,H); }
    if (P.weather === "night"){ c.fillStyle = "rgba(0,0,0,.35)"; c.fillRect(0,0,W,H); }
    // ego
    c.fillStyle = "#1DE9C3"; c.fillRect(EX-20, CY-11, 40, 22); c.fillStyle = "#0D1A1A"; c.font = "bold 11px Archivo"; c.fillText("EGO", EX-11, CY+4);
    // object
    const o = S.obj, ox = EX + (o.x - S.ego.x)*PX, oy = CY + o.lat*LAT;
    const s = S.sense || { radar:false, cam:false };
    if (o.type === "car"){ c.fillStyle = "#ECF2F5"; c.fillRect(ox-20, oy-11, 40, 22); }
    else { c.fillStyle = "#F2B53A"; c.beginPath(); c.arc(ox, oy, 7, 0, 7); c.fill(); }
    if (s.radar || s.cam){
      c.strokeStyle = s.radar && s.cam ? "#1EDB86" : "#F2B53A"; c.lineWidth = 2; c.strokeRect(ox-26, oy-17, 52, 34);
      c.fillStyle = c.strokeStyle; c.font = "12px JetBrains Mono"; c.fillText(`${sensorTxt(s)} · ${Math.round((s.conf||0)*100)}%`, ox-26, oy-22);
    }
    if (S.state && S.state.startsWith("AEB")){ c.fillStyle = "#F0675A"; c.font = "bold 18px Archivo"; c.fillText("AEB BRAKING", 20, 30); }
    else if (S.state === "Collision warning"){ c.fillStyle = "#F2B53A"; c.font = "bold 18px Archivo"; c.fillText("⚠ BRAKE!", 20, 30); }
    c.fillStyle = "#9DAEBB"; c.font = "12px Archivo"; c.fillText(`t = ${S.t.toFixed(1)} s`, W-80, 22);
    // panel
    const $ = id => root.querySelector("#"+id);
    $("aV").textContent = kmh(S.ego.v).toFixed(0);
    const d = o.x - S.ego.x; $("aD").textContent = d > 0 ? d.toFixed(1) : "–";
    $("aT").textContent = isFinite(S.ttc) ? S.ttc.toFixed(1) : "–";
    $("aS").textContent = S.state;
    $("aRes").innerHTML = S.result ? `<b style="color:${S.result.ok ? 'var(--green)' : 'var(--red)'}">${S.result.text}</b>` : "";
    const lg = $("aLog"); lg.innerHTML = S.log.map(l => `<div>${l}</div>`).join(""); lg.scrollTop = lg.scrollHeight;
  }

  function loop(now){
    if (!root || !root.isConnected) return;
    const dt = Math.min(0.05, (now - (last || now))/1000); last = now;
    if (P.running && !S.done){
      for (let i = 0; i < 4; i++) if (!S.done) step(dt/4);
      if (S.done){ P.running = false; root.querySelector("#aRun").textContent = "▶ Run again"; }
      draw();
    }
    raf = requestAnimationFrame(loop);
  }

  window.AdasSim = {
    mount(el){ root = el; P = { scen:"brake", weather:"clear", radar:true, camera:true, acc:true, gap:1.8, aeb:true, driver:false, running:false }; last = 0; render(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); },
    unmount(){ cancelAnimationFrame(raf); root = null; },
    /* Runs a scenario instantly without drawing (used for testing). */
    simulate(opts){
      const keepP = P, keepS = S;
      P = Object.assign({ scen:"brake", weather:"clear", radar:true, camera:true, acc:true, gap:1.8, aeb:true, driver:false }, opts);
      reset(); while (!S.done) step(0.0125);
      const res = S.result.text; P = keepP; S = keepS; return res;
    }
  };
})();
