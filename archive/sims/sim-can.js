/* CAN Bus Simulator: three ECUs on a 500 kbit/s classic CAN bus.
   Models periodic transmission, bitwise arbitration (lowest ID wins),
   CRC/ACK errors with retransmission, TEC/REC counters, error passive and bus off,
   and receive timeouts in the instrument cluster. */
(function(){
  const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, "0");
  const BITRATE = 500; // bits per ms (500 kbit/s)

  let S, root, raf, lastReal;

  function freshState(){
    return {
      running:false, speed:0.25, t:0, busFreeAt:0, noise:0, showArb:true,
      nodes:{
        ECM:{ name:"Engine Control Unit", x:150, on:true, tec:0, rec:0 },
        BCM:{ name:"Body Control Module", x:400, on:true, tec:0, rec:0 },
        IC: { name:"Instrument Cluster", x:650, on:true, tec:0, rec:0 }
      },
      msgs:[
        { key:1, id:0x0C0, name:"EngineData", sender:"ECM", dlc:4, cycle:100, enabled:true, crcFault:false, data:[0,0,0,0,0,0,0,0],
          signals:[ {name:"EngineSpeed",byte:0,len:2,factor:0.25,offset:0,unit:"rpm",value:850},
                    {name:"CoolantTemp",byte:2,len:1,factor:1,offset:-40,unit:"°C",value:90},
                    {name:"Throttle",byte:3,len:1,factor:0.4,offset:0,unit:"%",value:0} ] },
        { key:2, id:0x1A0, name:"VehicleSpeed", sender:"ECM", dlc:2, cycle:50, enabled:true, crcFault:false, data:[0,0,0,0,0,0,0,0],
          signals:[ {name:"Speed",byte:0,len:2,factor:0.01,offset:0,unit:"km/h",value:0} ] },
        { key:3, id:0x3A0, name:"BodyStatus", sender:"BCM", dlc:2, cycle:200, enabled:true, crcFault:false, data:[0,0,0,0,0,0,0,0],
          signals:[ {name:"DoorsOpen",byte:0,len:1,factor:1,offset:0,unit:"",value:0},
                    {name:"Headlights",byte:1,len:1,factor:1,offset:0,unit:"",value:0} ] },
        { key:4, id:0x5F0, name:"ClusterAlive", sender:"IC", dlc:1, cycle:1000, enabled:true, crcFault:false, data:[0,0,0,0,0,0,0,0],
          signals:[ {name:"AliveCounter",byte:0,len:1,factor:1,offset:0,unit:"",value:0} ] }
      ],
      pending:[], rx:{}, trace:[], pulses:[], sel:1, nextKey:5,
      stats:{ ok:0, err:0, busy:0, window:[] }
    };
  }

  /* ---------- signal encoding ---------- */
  function encode(m, s){
    const max = Math.pow(2, 8*s.len) - 1;
    let raw = Math.round((Number(s.value) - s.offset) / s.factor);
    raw = Math.max(0, Math.min(max, isFinite(raw) ? raw : 0));
    for (let i = 0; i < s.len; i++) m.data[s.byte + i] = (raw >> (8*(s.len-1-i))) & 0xFF; // big-endian
  }
  function decode(data, s){
    let raw = 0;
    for (let i = 0; i < s.len; i++) raw = raw*256 + (data[s.byte+i] || 0);
    return raw * s.factor + s.offset;
  }
  function encodeAll(m){ m.signals.forEach(s => { if (s.byte + s.len <= m.dlc) encode(m, s); }); }

  function nodeState(n){
    if (n.tec > 255) return "Bus Off";
    if (n.tec > 127 || n.rec > 127) return "Error Passive";
    return "Error Active";
  }

  /* ---------- simulation core ---------- */
  function step(dtSim){
    const end = S.t + dtSim;
    // schedule periodic messages
    S.msgs.forEach(m => {
      if (m.next === undefined) m.next = S.t + Math.random()*m.cycle*0.2;
      while (m.next <= end){
        const n = S.nodes[m.sender];
        if (m.enabled && n.on && nodeState(n) !== "Bus Off"){
          if (m.name === "ClusterAlive"){ m.signals[0].value = (m.signals[0].value + 1) % 256; encodeAll(m); }
          if (!S.pending.some(p => p.key === m.key)) S.pending.push({ key:m.key, queued:m.next });
          else log({ t:m.next, info:`${m.name} overrun: previous frame still waiting`, cls:"info" });
        }
        m.next += m.cycle;
      }
    });
    // transmit while the bus is free
    while (S.pending.length && S.busFreeAt <= end){
      const tStart = Math.max(S.busFreeAt, Math.min(...S.pending.map(p => p.queued)));
      if (tStart > end) break;
      const ready = S.pending.filter(p => p.queued <= tStart);
      ready.sort((a,b) => msg(a.key).id - msg(b.key).id);
      const win = msg(ready[0].key);
      if (ready.length > 1 && S.showArb){
        log({ t:tStart, info:`Arbitration: 0x${hex(win.id,3)} ${win.name} wins over ${ready.slice(1).map(p=>"0x"+hex(msg(p.key).id,3)).join(", ")}`, cls:"info" });
      }
      transmit(win, tStart);
    }
    S.t = end;
    // receive timeouts seen by the cluster
    S.msgs.forEach(m => {
      if (m.sender === "IC") return;
      const r = S.rx[m.key];
      const timedOut = !r || (S.t - r.t > 3*m.cycle);
      if (r && timedOut && !r.timeout){ r.timeout = true; log({ t:S.t, info:`Instrument Cluster: ${m.name} timeout (no frame for ${3*m.cycle} ms)`, cls:"err" }); }
    });
  }

  function msg(key){ return S.msgs.find(m => m.key === key); }

  function transmit(m, t0){
    const sender = S.nodes[m.sender];
    const bits = (47 + 8*m.dlc) * 1.12; // with approximate bit stuffing
    const dur = bits / BITRATE;
    const listeners = Object.entries(S.nodes).filter(([k,n]) => k !== m.sender && n.on && nodeState(n) !== "Bus Off");
    let error = null;
    if (!listeners.length) error = "ACK error (no receiver acknowledged)";
    else if (m.crcFault) error = "CRC error (receivers reject frame)";
    else if (Math.random() < S.noise) error = "Bit error (bus noise)";

    if (error){
      const errDur = dur * 0.6 + 20/BITRATE; // partial frame + error frame
      S.busFreeAt = t0 + errDur; S.stats.busy += errDur; S.stats.err++;
      sender.tec += 8;
      listeners.forEach(([,n]) => n.rec = Math.min(n.rec + 1, 255));
      log({ t:t0, m, error });
      pulse(sender.x, true);
      if (nodeState(sender) === "Bus Off"){
        S.pending = S.pending.filter(p => msg(p.key).sender !== m.sender);
        log({ t:t0, info:`${sender.name} entered BUS OFF (TEC ${sender.tec}) and stopped transmitting`, cls:"err" });
      }
      return; // frame stays pending → automatic retransmission
    }
    S.busFreeAt = t0 + dur; S.stats.busy += dur; S.stats.ok++;
    sender.tec = Math.max(0, sender.tec - 1);
    listeners.forEach(([,n]) => n.rec = Math.max(0, n.rec - 1));
    S.pending = S.pending.filter(p => p.key !== m.key);
    if (S.nodes.IC.on && m.sender !== "IC" && nodeState(S.nodes.IC) !== "Bus Off"){
      S.rx[m.key] = { t:t0, data:m.data.slice(0, m.dlc), timeout:false };
    }
    log({ t:t0, m });
    pulse(sender.x, false);
  }

  function log(e){
    S.trace.push(e);
    if (S.trace.length > 300) S.trace.splice(0, S.trace.length - 300);
    S.traceDirty = true;
  }

  let lastPulse = 0;
  function pulse(x, bad){
    const now = performance.now();
    if (!bad && now - lastPulse < 90) return; // keep the animation readable
    lastPulse = now;
    S.pulses.push({ x, bad, t:now });
  }

  /* ---------- rendering ---------- */
  function layout(){
    root.innerHTML = `
<div class="sim-grid">
  <div>
    <svg class="bus-svg" viewBox="0 0 800 250" role="img" aria-label="CAN bus with three ECUs">
      <line x1="40" y1="170" x2="760" y2="170" stroke="#F2B53A" stroke-width="4"/>
      <line x1="40" y1="186" x2="760" y2="186" stroke="#1EDB86" stroke-width="4"/>
      <text x="40" y="160" fill="#F2B53A" font-size="12" font-family="JetBrains Mono">CAN_H</text>
      <text x="40" y="204" fill="#1EDB86" font-size="12" font-family="JetBrains Mono">CAN_L</text>
      <rect x="20" y="164" width="16" height="28" fill="#9DAEBB"/><text x="6" y="222" fill="#9DAEBB" font-size="11">120 Ω</text>
      <rect x="764" y="164" width="16" height="28" fill="#9DAEBB"/><text x="748" y="222" fill="#9DAEBB" font-size="11">120 Ω</text>
      ${Object.entries(S.nodes).map(([k,n]) => `
        <line x1="${n.x-8}" y1="110" x2="${n.x-8}" y2="170" stroke="#F2B53A" stroke-width="3" id="tapH-${k}"/>
        <line x1="${n.x+8}" y1="110" x2="${n.x+8}" y2="186" stroke="#1EDB86" stroke-width="3" id="tapL-${k}"/>
        <rect class="ecu-box" id="box-${k}" x="${n.x-95}" y="20" width="190" height="90" rx="10"/>
        <text x="${n.x}" y="48" text-anchor="middle" fill="#ECF2F5" font-weight="700" font-size="15">${k}</text>
        <text x="${n.x}" y="68" text-anchor="middle" fill="#9DAEBB" font-size="12">${n.name}</text>
        <text x="${n.x}" y="92" text-anchor="middle" fill="#9DAEBB" font-size="11" font-family="JetBrains Mono" id="cnt-${k}"></text>`).join("")}
      <g id="pulses"></g>
    </svg>

    <div class="row" style="margin:.8rem 0">
      <button id="cRun"></button>
      <label class="row" style="margin:0">Speed
        <select id="cSpeed" style="width:auto">
          <option value="0.05">Slow motion (0.05×)</option><option value="0.25">0.25×</option><option value="1">Real time (1×)</option>
        </select></label>
      <label class="row" style="margin:0"><input type="checkbox" id="cArb"> Show arbitration</label>
      <button class="ghost small" id="cClear">Clear trace</button>
      <span class="muted small mono" id="cStats"></span>
    </div>

    <div class="trace" id="cTrace"><table><thead><tr><th>Time (ms)</th><th>ID</th><th>Name</th><th>DLC</th><th>Data</th><th>Sender</th><th>Status</th></tr></thead><tbody></tbody></table></div>

    <h3 style="margin-top:1.2rem">ECUs on the bus</h3>
    <div class="grid" id="cNodes"></div>
  </div>

  <div>
    <div class="card">
      <h3>Instrument Cluster</h3>
      <p class="small">Values decoded from the frames the cluster receives.</p>
      <div class="cluster" id="cCluster"></div>
      <div class="warnings" id="cWarn"></div>
    </div>

    <div class="card" style="margin-top:1rem">
      <h3>Drive the car</h3>
      <label>Engine speed: <span id="vRpm"></span> rpm</label><input type="range" id="iRpm" min="0" max="7000" step="50">
      <label>Vehicle speed: <span id="vSpd"></span> km/h</label><input type="range" id="iSpd" min="0" max="250" step="1">
      <label>Coolant temperature: <span id="vTmp"></span> °C</label><input type="range" id="iTmp" min="-40" max="130" step="1">
      <div class="row" style="margin-top:.6rem">
        <label class="row" style="margin:0"><input type="checkbox" id="iDoor"> Door open</label>
        <label class="row" style="margin:0"><input type="checkbox" id="iLight"> Headlights on</label>
      </div>
    </div>

    <div class="card" style="margin-top:1rem">
      <h3>Inject faults</h3>
      <label>Bus noise (bit error probability): <span id="vNoise"></span>%</label>
      <input type="range" id="iNoise" min="0" max="40" step="1">
      <p class="small">Disconnect an ECU from the node cards, or tick <b>Corrupt CRC</b> on a message below to drive its sender into Bus Off.</p>
    </div>

    <div class="card" style="margin-top:1rem">
      <div class="row" style="justify-content:space-between"><h3 style="margin:0">Messages</h3><button class="small" id="cNew">+ New message</button></div>
      <ul class="msg-list" id="cMsgs"></ul>
      <div id="cEditor"></div>
    </div>
  </div>
</div>`;

    const $ = id => root.querySelector("#"+id);
    $("cRun").onclick = () => { S.running = !S.running; syncControls(); };
    $("cSpeed").onchange = e => S.speed = Number(e.target.value);
    $("cArb").onchange = e => S.showArb = e.target.checked;
    $("cClear").onclick = () => { S.trace = []; S.traceDirty = true; };
    const eng = S.msgs[0], spd = S.msgs[1], body = S.msgs[2];
    const bind = (id, out, fn) => { $(id).oninput = e => { fn(e.target); $(out).textContent = e.target.value; renderEditor(); }; };
    bind("iRpm","vRpm", el => { eng.signals[0].value = +el.value; encodeAll(eng); });
    bind("iSpd","vSpd", el => { spd.signals[0].value = +el.value; encodeAll(spd); });
    bind("iTmp","vTmp", el => { eng.signals[1].value = +el.value; encodeAll(eng); });
    $("iDoor").onchange = e => { body.signals[0].value = e.target.checked ? 1 : 0; encodeAll(body); renderEditor(); };
    $("iLight").onchange = e => { body.signals[1].value = e.target.checked ? 1 : 0; encodeAll(body); renderEditor(); };
    $("iNoise").oninput = e => { S.noise = e.target.value/100; $("vNoise").textContent = e.target.value; if (S.noise > 0) flag(); };
    $("cNew").onclick = () => {
      const key = S.nextKey++;
      S.msgs.push({ key, id:0x600 + key, name:"NewMessage"+key, sender:"BCM", dlc:2, cycle:500, enabled:true, crcFault:false,
        data:[0,0,0,0,0,0,0,0], signals:[{name:"Signal1",byte:0,len:1,factor:1,offset:0,unit:"",value:0}] });
      S.sel = key; renderMsgs(); renderEditor();
    };
    syncControls(); renderNodes(); renderMsgs(); renderEditor();
  }

  function flag(){ Store.get().flags.canFault = true; Store.save(); }

  function syncControls(){
    const $ = id => root.querySelector("#"+id);
    $("cRun").textContent = S.running ? "⏸ Pause" : "▶ Start";
    $("cSpeed").value = String(S.speed);
    $("cArb").checked = S.showArb;
    const eng = S.msgs[0], spd = S.msgs[1], body = S.msgs[2];
    $("iRpm").value = eng.signals[0].value; $("vRpm").textContent = eng.signals[0].value;
    $("iSpd").value = spd.signals[0].value; $("vSpd").textContent = spd.signals[0].value;
    $("iTmp").value = eng.signals[1].value; $("vTmp").textContent = eng.signals[1].value;
    $("iDoor").checked = !!body.signals[0].value; $("iLight").checked = !!body.signals[1].value;
    $("iNoise").value = Math.round(S.noise*100); $("vNoise").textContent = Math.round(S.noise*100);
  }

  function renderNodes(){
    const box = root.querySelector("#cNodes");
    box.innerHTML = Object.entries(S.nodes).map(([k,n]) => `
      <div class="card">
        <h3>${k} — ${n.name}</h3>
        <div class="mono small" id="nst-${k}"></div>
        <div class="row" style="margin-top:.5rem">
          <button class="small ${n.on?'ghost':''}" data-tog="${k}">${n.on ? "Disconnect" : "Reconnect"}</button>
          <button class="small ghost" data-reset="${k}">Reset node</button>
        </div>
      </div>`).join("");
    box.querySelectorAll("[data-tog]").forEach(b => b.onclick = () => {
      const n = S.nodes[b.dataset.tog]; n.on = !n.on; flag();
      if (!n.on) S.pending = S.pending.filter(p => msg(p.key).sender !== b.dataset.tog);
      log({ t:S.t, info:`${n.name} ${n.on ? "reconnected" : "disconnected from the bus"}`, cls:n.on?"info":"err" });
      renderNodes();
    });
    box.querySelectorAll("[data-reset]").forEach(b => b.onclick = () => {
      const n = S.nodes[b.dataset.reset]; n.tec = 0; n.rec = 0;
      log({ t:S.t, info:`${n.name} reset: error counters cleared`, cls:"info" });
    });
  }

  function renderMsgs(){
    const ul = root.querySelector("#cMsgs");
    ul.innerHTML = S.msgs.map(m => `<li data-k="${m.key}" class="${m.key===S.sel?'sel':''}" tabindex="0">
      <span><span class="mono">0x${hex(m.id,3)}</span> ${esc(m.name)}</span>
      <span class="muted small">${m.sender} · ${m.cycle} ms${m.crcFault?' · <b style="color:var(--red)">CRC fault</b>':''}${!m.enabled?' · off':''}</span></li>`).join("");
    ul.querySelectorAll("li").forEach(li => {
      const pick = () => { S.sel = +li.dataset.k; renderMsgs(); renderEditor(); };
      li.onclick = pick; li.onkeydown = e => { if (e.key === "Enter") pick(); };
    });
  }

  function renderEditor(){
    const m = msg(S.sel), ed = root.querySelector("#cEditor");
    if (!m){ ed.innerHTML = ""; return; }
    if (ed.contains(document.activeElement) && document.activeElement.tagName === "INPUT" && document.activeElement.type !== "checkbox") {
      // don't rebuild while the user types; just refresh the data bytes
      ed.querySelectorAll("[data-b]").forEach(inp => { if (inp !== document.activeElement) inp.value = hex(m.data[+inp.dataset.b],2); });
      return;
    }
    const dupe = S.msgs.some(o => o !== m && o.id === m.id);
    ed.innerHTML = `
      <hr style="border-color:var(--line);margin:1rem 0">
      <div class="field-grid">
        <div><label>Name</label><input data-f="name" value="${esc(m.name)}"></div>
        <div><label>CAN ID (hex, 000–7FF)</label><input data-f="id" class="mono" value="${hex(m.id,3)}" maxlength="3"></div>
        <div><label>Sender</label><select data-f="sender">${Object.keys(S.nodes).map(k=>`<option ${k===m.sender?'selected':''}>${k}</option>`).join("")}</select></div>
        <div><label>DLC (bytes)</label><input data-f="dlc" type="number" min="0" max="8" value="${m.dlc}"></div>
        <div><label>Cycle time (ms)</label><input data-f="cycle" type="number" min="10" max="10000" step="10" value="${m.cycle}"></div>
      </div>
      ${dupe ? `<div class="notice bad small">Another message uses ID 0x${hex(m.id,3)}. On a real bus two senders with the same ID cause bit errors.</div>` : ""}
      <label>Data bytes (hex)</label>
      <div class="bytes">${m.data.map((b,i)=>`<input data-b="${i}" value="${hex(b,2)}" maxlength="2" ${i>=m.dlc?'disabled':''} aria-label="Byte ${i}">`).join("")}</div>
      <label>Signals</label>
      <div class="table-wrap"><table class="small"><thead><tr><th>Name</th><th>Byte</th><th>Len</th><th>Factor</th><th>Offset</th><th>Unit</th><th>Value</th><th></th></tr></thead><tbody>
      ${m.signals.map((s,i)=>`<tr>
        <td><input data-s="${i}" data-p="name" value="${esc(s.name)}"></td>
        <td><input data-s="${i}" data-p="byte" type="number" min="0" max="7" value="${s.byte}" style="width:3.5rem"></td>
        <td><select data-s="${i}" data-p="len" style="width:3.8rem"><option ${s.len===1?'selected':''}>1</option><option ${s.len===2?'selected':''}>2</option></select></td>
        <td><input data-s="${i}" data-p="factor" type="number" step="any" value="${s.factor}" style="width:4.5rem"></td>
        <td><input data-s="${i}" data-p="offset" type="number" step="any" value="${s.offset}" style="width:4.5rem"></td>
        <td><input data-s="${i}" data-p="unit" value="${esc(s.unit)}" style="width:4rem"></td>
        <td><input data-s="${i}" data-p="value" type="number" step="any" value="${+Number(s.value).toFixed(3)}" style="width:5.5rem"></td>
        <td><button class="ghost small" data-del="${i}" aria-label="Remove signal">✕</button></td></tr>`).join("")}
      </tbody></table></div>
      <div class="row" style="margin-top:.6rem">
        <button class="ghost small" id="eAddSig">+ Signal</button>
        <label class="row" style="margin:0"><input type="checkbox" id="eEn" ${m.enabled?'checked':''}> Enabled</label>
        <label class="row" style="margin:0"><input type="checkbox" id="eCrc" ${m.crcFault?'checked':''}> Corrupt CRC (fault)</label>
        <button class="danger small" id="eDel">Delete message</button>
      </div>
      <p class="small muted" id="eMsg"></p>`;

    const note = t => ed.querySelector("#eMsg").textContent = t;
    ed.querySelectorAll("[data-f]").forEach(inp => inp.onchange = () => {
      const f = inp.dataset.f, v = inp.value.trim();
      if (f === "id"){ const n = parseInt(v,16); if (!/^[0-9a-f]{1,3}$/i.test(v) || n > 0x7FF) return note("Standard CAN IDs are 11 bits: 000 to 7FF."); m.id = n; }
      else if (f === "dlc"){ m.dlc = Math.max(0, Math.min(8, parseInt(v)||0)); }
      else if (f === "cycle"){ m.cycle = Math.max(10, parseInt(v)||100); }
      else m[f] = v;
      encodeAll(m); renderMsgs(); renderEditor();
    });
    ed.querySelectorAll("[data-b]").forEach(inp => inp.onchange = () => {
      const n = parseInt(inp.value, 16);
      if (isNaN(n) || n > 255) return note("Each byte is two hex digits, 00 to FF.");
      m.data[+inp.dataset.b] = n;
      m.signals.forEach(s => { if (s.byte + s.len <= m.dlc) s.value = decode(m.data, s); });
      renderEditor();
    });
    ed.querySelectorAll("[data-s]").forEach(inp => inp.onchange = () => {
      const s = m.signals[+inp.dataset.s], p = inp.dataset.p;
      s[p] = ["name","unit"].includes(p) ? inp.value : Number(inp.value);
      if (p === "factor" && !s.factor) s.factor = 1;
      if (s.byte + s.len > m.dlc) note(`${s.name} does not fit in DLC ${m.dlc}. Increase the DLC.`);
      encodeAll(m); renderEditor();
    });
    ed.querySelectorAll("[data-del]").forEach(b => b.onclick = () => { m.signals.splice(+b.dataset.del,1); renderEditor(); });
    ed.querySelector("#eAddSig").onclick = () => { m.signals.push({ name:"Signal"+(m.signals.length+1), byte:Math.min(7,m.dlc), len:1, factor:1, offset:0, unit:"", value:0 }); m.dlc = Math.max(m.dlc, Math.min(8, m.signals.at(-1).byte+1)); renderEditor(); };
    ed.querySelector("#eEn").onchange = e => { m.enabled = e.target.checked; renderMsgs(); };
    ed.querySelector("#eCrc").onchange = e => { m.crcFault = e.target.checked; if (m.crcFault) flag(); renderMsgs(); };
    ed.querySelector("#eDel").onclick = () => { S.msgs = S.msgs.filter(x => x !== m); S.pending = S.pending.filter(p => p.key !== m.key); delete S.rx[m.key]; S.sel = S.msgs[0] && S.msgs[0].key; renderMsgs(); renderEditor(); };
  }

  function renderLive(){
    // node boxes and counters
    Object.entries(S.nodes).forEach(([k,n]) => {
      const st = nodeState(n), box = root.querySelector("#box-"+k);
      box.setAttribute("class", "ecu-box" + (!n.on ? " off" : st==="Bus Off" ? " busoff" : st==="Error Passive" ? " passive" : ""));
      root.querySelector("#cnt-"+k).textContent = !n.on ? "DISCONNECTED" : `TEC ${n.tec} · REC ${n.rec}`;
      const el = root.querySelector("#nst-"+k);
      if (el) el.innerHTML = `${n.on ? "Connected" : "<span style='color:var(--red)'>Disconnected</span>"} · <span style="color:${st==='Bus Off'?'var(--red)':st==='Error Passive'?'var(--amber)':'var(--green)'}">${st}</span><br>TEC ${n.tec} · REC ${n.rec}`;
      ["tapH-","tapL-"].forEach(p => root.querySelector("#"+p+k).style.opacity = n.on ? 1 : .15);
    });
    // pulses travelling both ways along the bus
    const now = performance.now(), g = root.querySelector("#pulses");
    S.pulses = S.pulses.filter(p => now - p.t < 700);
    g.innerHTML = S.pulses.map(p => {
      const d = (now - p.t)/700 * 620, o = 1 - (now-p.t)/700, c = p.bad ? "#F0675A" : "#1DE9C3";
      return [p.x - d, p.x + d].filter(x => x > 40 && x < 760).map(x => `<circle cx="${x}" cy="178" r="7" fill="${c}" opacity="${o}"/>`).join("")
        + `<circle cx="${p.x}" cy="120" r="${5+ (1-o)*10}" fill="none" stroke="${c}" opacity="${o}"/>`;
    }).join("");
    // cluster
    const cl = root.querySelector("#cCluster"), warns = [];
    let html = "";
    S.msgs.filter(m => m.sender !== "IC").forEach(m => {
      const r = S.rx[m.key], dead = !r || r.timeout;
      if (r && r.timeout) warns.push(`⚠ ${esc(m.name)} lost`);
      m.signals.forEach(s => {
        if (s.byte + s.len > m.dlc) return;
        let v = dead ? "---" : decode(r.data, s);
        if (v !== "---"){
          if (s.name === "DoorsOpen") v = v ? "OPEN" : "closed";
          else if (s.name === "Headlights") v = v ? "ON" : "off";
          else v = (Math.abs(v) >= 100 ? Math.round(v) : +v.toFixed(1)) + (s.unit ? " " + esc(s.unit) : "");
        }
        html += `<div class="gauge ${dead?'warn':''}"><div class="v">${v}</div><div class="l">${esc(s.name)}</div></div>`;
      });
    });
    if (!S.nodes.IC.on) warns.unshift("⚠ Cluster disconnected: it receives nothing");
    cl.innerHTML = html;
    root.querySelector("#cWarn").innerHTML = warns.map(w => `<div class="warn-item">${w}</div>`).join("");
    // stats: bus load over the last ~1 s of simulated time
    S.stats.window.push([S.t, S.stats.busy]);
    while (S.stats.window.length > 2 && S.t - S.stats.window[0][0] > 1000) S.stats.window.shift();
    const w0 = S.stats.window[0], load = S.t > w0[0] ? (S.stats.busy - w0[1])/(S.t - w0[0])*100 : 0;
    root.querySelector("#cStats").textContent = `t=${(S.t/1000).toFixed(2)} s · frames ${S.stats.ok} · errors ${S.stats.err} · bus load ${load.toFixed(1)}%`;
    // trace
    if (S.traceDirty){
      S.traceDirty = false;
      const box = root.querySelector("#cTrace"), atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
      box.querySelector("tbody").innerHTML = S.trace.slice(-150).map(e => e.m
        ? `<tr class="${e.error?'err':''}"><td>${e.t.toFixed(2)}</td><td>0x${hex(e.m.id,3)}</td><td>${esc(e.m.name)}</td><td>${e.m.dlc}</td><td>${e.m.data.slice(0,e.m.dlc).map(b=>hex(b,2)).join(" ")}</td><td>${e.m.sender}</td><td>${e.error ? esc(e.error) : "OK"}</td></tr>`
        : `<tr class="${e.cls}"><td>${e.t.toFixed(2)}</td><td colspan="6">${esc(e.info)}</td></tr>`).join("");
      if (atBottom) box.scrollTop = box.scrollHeight;
    }
  }

  function loop(now){
    if (!root || !root.isConnected) return;
    const dt = Math.min(100, now - (lastReal || now)); lastReal = now;
    if (S.running) step(dt * S.speed);
    renderLive();
    raf = requestAnimationFrame(loop);
  }

  window.CanSim = {
    mount(el){
      root = el; S = freshState(); S.msgs.forEach(encodeAll);
      layout(); lastReal = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
    },
    unmount(){ cancelAnimationFrame(raf); root = null; }
  };
})();
