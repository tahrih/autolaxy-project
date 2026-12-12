/* Diagnostics Simulator: a UDS (ISO 14229) conversation with an engine ECU.
   Sessions with S3 timeout, security access (demo seed/key), DTC memory with
   status bytes, fault injection, and negative response codes. */
(function(){
  const hx = n => n.toString(16).toUpperCase().padStart(2, "0");
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const NRC = { 0x11:"serviceNotSupported", 0x12:"subFunctionNotSupported", 0x13:"incorrectMessageLengthOrInvalidFormat",
    0x22:"conditionsNotCorrect", 0x24:"requestSequenceError", 0x31:"requestOutOfRange", 0x33:"securityAccessDenied",
    0x35:"invalidKey", 0x36:"exceededNumberOfAttempts", 0x7F:"serviceNotSupportedInActiveSession" };
  const SESS = { 1:"Default", 2:"Programming", 3:"Extended" };
  const FAULTS = {
    coolant:{ label:"Unplug the coolant temperature sensor", dtc:0x0117, code:"P0117", text:"Engine coolant temperature circuit low" },
    voltage:{ label:"Drop the battery voltage to 10.5 V", dtc:0x0562, code:"P0562", text:"System voltage low" },
    abs:    { label:"Cut communication with the ABS module", dtc:0xC121, code:"U0121", text:"Lost communication with ABS control module" }
  };
  let root, E, s3Timer, detectTimer;

  function fresh(){
    return {
      session:1, unlocked:false, seed:null, attempts:0,
      dids:{ 0xF190:"AXL0DEMO000012345", 0xF187:"AX-ECM-0001", 0xF18C:"SN00451277", 0xF195:"SW 04.12" },
      dtcs:{},          // dtc -> status byte
      faults:{ coolant:false, voltage:false, abs:false },
      log:[]
    };
  }

  function dtcName(d){
    const letter = "PCBU"[d >> 14];
    return letter + ((d >> 12) & 3) + (d & 0xFFF).toString(16).toUpperCase().padStart(3,"0");
  }

  /* Status byte bits: 0 testFailed, 2 pendingDTC, 3 confirmedDTC */
  function detect(){
    Object.entries(FAULTS).forEach(([k,f]) => {
      const cur = E.dtcs[f.dtc];
      if (E.faults[k]) E.dtcs[f.dtc] = 0x0D | ((cur||0) & 0x08) | 0x08; // failing + pending + confirmed
      else if (cur !== undefined) E.dtcs[f.dtc] = cur & ~0x01;          // stored, not failing now
    });
    renderDtcs();
  }

  function touchS3(){
    clearTimeout(s3Timer);
    if (E.session !== 1) s3Timer = setTimeout(() => {
      E.session = 1; E.unlocked = false; E.seed = null;
      note("S3 timeout: no request for 5 s, the ECU fell back to the Default session and locked. Send Tester Present (3E 00) to stay in a session.");
      renderState();
    }, 5000);
  }

  function handle(req){
    const sid = req[0], neg = c => [0x7F, sid, c];
    switch (sid){
      case 0x10: {
        if (req.length !== 2) return neg(0x13);
        const s = req[1] & 0x7F; if (!SESS[s]) return neg(0x12);
        if (s === 2 && !E.unlocked) return neg(0x22);
        E.session = s; if (s === 1){ E.unlocked = false; E.seed = null; }
        return [0x50, s, 0x00, 0x32, 0x01, 0xF4]; // P2 = 50 ms, P2* = 5000 ms
      }
      case 0x11: {
        if (req.length !== 2) return neg(0x13);
        if (![1,3].includes(req[1])) return neg(0x12);
        E.session = 1; E.unlocked = false; E.seed = null;
        setTimeout(detect, 600);
        return [0x51, req[1]];
      }
      case 0x3E: {
        if (req.length !== 2 || (req[1] & 0x7F) !== 0) return neg(req.length !== 2 ? 0x13 : 0x12);
        return [0x7E, 0x00];
      }
      case 0x22: {
        if (req.length !== 3) return neg(0x13);
        const did = (req[1] << 8) | req[2], v = E.dids[did];
        if (v === undefined) return neg(0x31);
        return [0x62, req[1], req[2], ...[...v].map(c => c.charCodeAt(0))];
      }
      case 0x2E: {
        if (req.length < 4) return neg(0x13);
        const did = (req[1] << 8) | req[2];
        if (E.session !== 3) return neg(0x7F);
        if (!E.unlocked) return neg(0x33);
        if (did !== 0xF18C && did !== 0xF195) return neg(0x31);
        E.dids[did] = String.fromCharCode(...req.slice(3));
        return [0x6E, req[1], req[2]];
      }
      case 0x27: {
        if (E.session === 1) return neg(0x7F);
        if (req[1] === 0x01){
          if (req.length !== 2) return neg(0x13);
          if (E.attempts >= 3) return neg(0x36);
          if (E.unlocked) return [0x67, 0x01, 0x00, 0x00];
          E.seed = (Math.random()*0xFFFF)|0 || 0x1234;
          return [0x67, 0x01, E.seed >> 8, E.seed & 0xFF];
        }
        if (req[1] === 0x02){
          if (req.length !== 4) return neg(0x13);
          if (E.seed === null) return neg(0x24);
          const key = (req[2] << 8) | req[3];
          if (key !== (E.seed ^ 0x5A5A)){ E.attempts++; E.seed = null; return neg(E.attempts >= 3 ? 0x36 : 0x35); }
          E.unlocked = true; E.seed = null; E.attempts = 0;
          return [0x67, 0x02];
        }
        return neg(0x12);
      }
      case 0x19: {
        if (req[1] === 0x02){
          if (req.length !== 3) return neg(0x13);
          const out = [0x59, 0x02, 0x0D];
          Object.entries(E.dtcs).forEach(([d,st]) => { if (st & req[2]) out.push(d >> 8, d & 0xFF, 0x00, st); });
          return out;
        }
        if (req[1] === 0x01){
          if (req.length !== 3) return neg(0x13);
          const n = Object.values(E.dtcs).filter(st => st & req[2]).length;
          return [0x59, 0x01, 0x0D, 0x01, n >> 8, n & 0xFF];
        }
        return neg(0x12);
      }
      case 0x14: {
        if (req.length !== 4) return neg(0x13);
        if (!(req[1] === 0xFF && req[2] === 0xFF && req[3] === 0xFF)) return neg(0x31);
        E.dtcs = {};
        Store.get().flags.diagClear = true; Store.save();
        clearTimeout(detectTimer); detectTimer = setTimeout(detect, 1500); // active faults come back
        return [0x54];
      }
      default: return neg(0x11);
    }
  }

  function explain(req, res){
    if (res[0] === 0x7F) return `Negative response: NRC 0x${hx(res[2])} ${NRC[res[2]] || ""}`;
    switch (res[0]){
      case 0x50: return `Now in ${SESS[res[1]]} session.`;
      case 0x51: return "ECU reset. Back in Default session, security locked.";
      case 0x7E: return "Tester present acknowledged. Session timer restarted.";
      case 0x62: { const t = String.fromCharCode(...res.slice(3)); return `DID 0x${hx(res[1])}${hx(res[2])} = "${t}"`; }
      case 0x6E: return "Data written.";
      case 0x67: return res[1] === 1 ? (res.length > 2 && (res[2]||res[3]) ? `Seed = 0x${hx(res[2])}${hx(res[3])}. Demo key = seed XOR 0x5A5A = 0x${((((res[2]<<8)|res[3])^0x5A5A)>>>0).toString(16).toUpperCase().padStart(4,"0")}` : "Already unlocked (seed 0000).") : "Security access granted. ECU unlocked.";
      case 0x59: {
        if (res[1] === 1) return `${(res[4]<<8)|res[5]} DTC(s) match the status mask.`;
        const list = []; for (let i = 3; i + 3 < res.length; i += 4){ const d = (res[i]<<8)|res[i+1]; list.push(`${dtcName(d)} status 0x${hx(res[i+3])}`); }
        return list.length ? "DTCs: " + list.join(", ") : "No DTCs stored.";
      }
      case 0x54: return "DTC memory cleared. Faults that are still present will be detected again.";
    }
    return "";
  }

  function send(bytes){
    if (!bytes.length) return;
    const res = handle(bytes);
    E.log.push({ cls:"req", t:"→ " + bytes.map(hx).join(" ") });
    E.log.push({ cls: res[0] === 0x7F ? "neg" : "pos", t:"← " + res.map(hx).join(" ") });
    const ex = explain(bytes, res); if (ex) E.log.push({ cls:"note", t:"   " + ex });
    touchS3(); renderLog(); renderState();
  }
  function note(t){ E.log.push({ cls:"note", t:"ℹ " + t }); renderLog(); }

  const PRESETS = [
    ["Default session","10 01"],["Extended session","10 03"],["Tester present","3E 00"],
    ["Read VIN","22 F1 90"],["Read part number","22 F1 87"],["Read DTCs (all)","19 02 FF"],["Count DTCs","19 01 FF"],
    ["Clear all DTCs","14 FF FF FF"],["Request seed","27 01"],["ECU reset","11 01"],["Write serial","2E F1 8C 41 58 30 30 31"]
  ];

  function render(){
    root.innerHTML = `
<div class="sim-grid">
  <div>
    <div class="card" style="margin-bottom:1rem">
      <div class="row" style="justify-content:space-between"><h3 style="margin:0">Tester ↔ Engine ECU</h3><span class="mono small" id="dState"></span></div>
      <div class="hexio" id="dLog" aria-live="polite" style="margin-top:.7rem"></div>
      <form class="row" id="dForm" style="margin-top:.7rem">
        <input id="dRaw" class="mono" placeholder="Request bytes in hex, e.g. 22 F1 90" style="flex:1;min-width:12rem" aria-label="Raw request">
        <button>Send</button>
        <button type="button" class="ghost" id="dClr">Clear</button>
      </form>
      <p class="small muted" id="dErr"></p>
    </div>
    <h3>Quick requests</h3>
    <div class="row">${PRESETS.map(([n,b]) => `<button class="ghost small" data-p="${b}" title="${b}">${n} <span class="mono muted">${b}</span></button>`).join("")}</div>
    <h3 style="margin-top:1rem">Send key</h3>
    <form class="row" id="dKey"><input id="dKeyIn" class="mono" placeholder="Key, 4 hex digits" maxlength="4" style="width:10rem"><button>27 02 + key</button></form>
  </div>
  <div>
    <div class="card">
      <h3>Inject a fault</h3>
      ${Object.entries(FAULTS).map(([k,f]) => `<label class="row" style="margin:.4rem 0;color:var(--ink);font-weight:500"><input type="checkbox" data-f="${k}"> ${f.label}</label>`).join("")}
      <p class="small">The ECU sets a DTC shortly after detecting the fault. Repair it and clear the memory to make it go away.</p>
    </div>
    <div class="card" style="margin-top:1rem">
      <h3>DTC memory (what a workshop tool shows)</h3>
      <div id="dDtcs"></div>
    </div>
    <div class="card" style="margin-top:1rem">
      <h3>How to unlock</h3>
      <ol class="small" style="padding-left:1.1rem;color:var(--muted)">
        <li>Extended session: <span class="mono">10 03</span></li>
        <li>Request seed: <span class="mono">27 01</span></li>
        <li>Key = seed XOR 5A5A (demo algorithm). Send it below.</li>
        <li>Now <span class="mono">2E</span> writes are allowed.</li>
      </ol>
    </div>
  </div>
</div>`;
    const $ = id => root.querySelector("#"+id);
    root.querySelectorAll("[data-p]").forEach(b => b.onclick = () => send(b.dataset.p.split(" ").map(x => parseInt(x,16))));
    $("dForm").onsubmit = e => {
      e.preventDefault();
      const txt = $("dRaw").value.replace(/0x/gi,"").trim(), parts = txt.split(/[\s,]+/).filter(Boolean);
      const flat = parts.length === 1 && parts[0].length > 2 ? parts[0].match(/.{1,2}/g) : parts;
      if (!flat || !flat.every(p => /^[0-9a-f]{1,2}$/i.test(p))){ $("dErr").textContent = "Use hex bytes separated by spaces, e.g. 19 02 FF."; return; }
      $("dErr").textContent = ""; send(flat.map(p => parseInt(p,16))); $("dRaw").value = "";
    };
    $("dClr").onclick = () => { E.log = []; renderLog(); };
    $("dKey").onsubmit = e => {
      e.preventDefault(); const v = $("dKeyIn").value.trim();
      if (!/^[0-9a-f]{4}$/i.test(v)){ $("dErr").textContent = "The key is 4 hex digits, e.g. 3F1C."; return; }
      $("dErr").textContent = ""; const k = parseInt(v,16); send([0x27, 0x02, k >> 8, k & 0xFF]);
    };
    root.querySelectorAll("[data-f]").forEach(cb => cb.onchange = () => {
      E.faults[cb.dataset.f] = cb.checked;
      note(cb.checked ? `Fault injected: ${FAULTS[cb.dataset.f].label.toLowerCase()}.` : `Fault repaired: ${FAULTS[cb.dataset.f].code} is no longer failing but stays stored until cleared.`);
      clearTimeout(detectTimer); detectTimer = setTimeout(detect, 1200);
    });
    note("Connected to Engine ECU (physical address 0x7E0, response 0x7E8). Try “Read VIN” or inject a fault and read DTCs.");
    renderState(); renderDtcs();
  }

  function renderLog(){
    const box = root && root.querySelector("#dLog"); if (!box) return;
    box.innerHTML = E.log.slice(-200).map(l => `<div class="${l.cls}">${esc(l.t)}</div>`).join("");
    box.scrollTop = box.scrollHeight;
  }
  function renderState(){
    const el = root && root.querySelector("#dState"); if (!el) return;
    el.innerHTML = `Session: <b>${SESS[E.session]}</b> · Security: <b style="color:${E.unlocked?'var(--green)':'var(--amber)'}">${E.unlocked?'unlocked':'locked'}</b>`;
  }
  function renderDtcs(){
    const el = root && root.querySelector("#dDtcs"); if (!el) return;
    const rows = Object.entries(E.dtcs);
    el.innerHTML = rows.length ? `<table class="small"><tr><th>Code</th><th>Description</th><th>Status</th></tr>${rows.map(([d,st]) => {
      const f = Object.values(FAULTS).find(x => x.dtc === +d);
      return `<tr><td class="mono">${dtcName(+d)}</td><td>${f ? f.text : ""}</td><td>${st & 1 ? '<b style="color:var(--red)">Active</b>' : 'Stored'} <span class="mono muted">0x${hx(st)}</span></td></tr>`;
    }).join("")}</table>` : `<p class="small muted">No trouble codes stored.</p>`;
  }

  window.DiagSim = {
    mount(el){ root = el; E = fresh(); render(); },
    unmount(){ clearTimeout(s3Timer); clearTimeout(detectTimer); root = null; }
  };
})();
