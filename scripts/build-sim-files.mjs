/* Makes the HTML files of the original simulators: node scripts/build-sim-files.mjs
   For each simulator of archive/sims/sim-*.js and each language (en, es, fr, de) it writes one self-contained file,
   server/sims_seed/<id>.<lang>.html: the platform's styles that the simulator uses, its script, and (es, fr, de) the
   translations of its texts from js/i18n-strings.js with a small translator. It also writes server/sims_seed.json
   (titles, descriptions and introductions in the four languages). server/sims.py offers these files as the first
   version of each simulator; the admin replaces them by uploading changed files (admin.html#/sims).
   Run it again after changing a simulator's script, the styles or the translations: admins who uploaded their own
   file for a simulator keep it. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = p => readFileSync(join(ROOT, p), "utf8");
const LANGS = ["en", "es", "fr", "de"];

/* The original simulators, in their order on the Simulators page. section = their part of js/i18n-strings.js */
const SIMS = [
  { id:"can", mod:"CanSim", icon:"🛰️", free:true, section:"CAN bus simulator", title:"CAN Bus Simulator",
    desc:"Create CAN messages, set IDs, signals and cycle times, watch arbitration, and inject failures.",
    intro:"Three ECUs share one bus. Change engine speed, watch the frames in the trace, then disconnect an ECU or corrupt a CRC and see how the network reacts." },
  { id:"ev", mod:"EvSim", icon:"🔋", free:true, section:"EV simulator", title:"Electric Vehicle Simulator",
    desc:"See how speed, temperature and climate control change energy use and range.",
    intro:"Change the conditions and watch consumption and range update. Then run a trip until the battery reaches reserve." },
  { id:"diag", mod:"DiagSim", icon:"🩺", free:false, section:"diagnostics simulator", title:"Automotive Diagnostics",
    desc:"Talk UDS to an engine ECU: sessions, security access, DTCs and fault injection.",
    intro:"Send UDS requests to the engine ECU, inject a fault, read the trouble codes and clear them." },
  { id:"gateway", mod:"GatewaySim", icon:"🔗", free:true, section:"gateway simulator", title:"ECU Communication",
    desc:"Route signals between a powertrain and a body CAN through a gateway without overloading the slow bus.",
    intro:"The instrument cluster sits on the slow body CAN but needs data from the powertrain CAN. Build the gateway routing table to meet every goal." },
  { id:"arch", mod:"ArchSim", icon:"🧩", free:true, section:"architecture simulator", title:"Vehicle Architecture",
    desc:"Compare distributed, domain and zonal E/E architectures: ECUs, wiring and the cost of new features.",
    intro:"The same car wired three ways. Switch architecture, then add a new feature and compare what it costs." },
  { id:"fusa", mod:"FusaSim", icon:"🛡️", free:true, section:"functional safety simulator", title:"Functional Safety",
    desc:"Rate hazards to get an ASIL, then add safety mechanisms until every steering fault reaches a safe state.",
    intro:"First rate hazards to find their ASIL. Then inject faults into an electric power steering system and add safety mechanisms until every fault ends safely." },
  { id:"adas", mod:"AdasSim", icon:"📡", free:false, section:"ADAS simulator", title:"ADAS Simulator",
    desc:"Radar, camera, sensor fusion, ACC and AEB in five scenarios and five weather conditions.",
    intro:"Pick a scenario and the weather, choose sensors and functions, then run it. Can the car stop in time?" },
  { id:"autosar", mod:"AutosarSim", icon:"🏗️", free:false, section:"AUTOSAR simulator", title:"AUTOSAR Simulator",
    desc:"Connect SWC ports, generate the RTE and schedule runnables on OS tasks.",
    intro:"Connect the software components, generate the RTE, then map runnables to OS tasks and check the timing." }
];

/* ---- the translation table */
const trSrc = read("js/i18n-strings.js");
const box = { window:{} }; vm.runInNewContext(trSrc, box);
const AX_TR = box.window.AX_TR;
const at = (en, lang) => lang === "en" ? en : ((AX_TR[en] || [])[LANGS.indexOf(lang) - 1] || en);
/* The keys written in one section of js/i18n-strings.js ("/* ---- CAN bus simulator *\/" up to the next section). */
function sectionKeys(name){
  const lines = trSrc.split("\n"), start = lines.findIndex(l => l.startsWith("/* -") && l.includes(" " + name + " */"));
  if (start < 0) throw new Error("No section " + name);
  const out = [];
  for (let i = start + 1; i < lines.length && !lines[i].startsWith("/* -"); i++){
    const m = lines[i].match(/^("(?:[^"\\]|\\.)*")\s*:/); if (m) out.push(JSON.parse(m[1]));
  }
  return out;
}
/* The keys a simulator uses: its own section, and any other key whose words appear in its script (shared words
   such as "Reset"). Keys with {0} match when each of their written parts of 3 characters or more is in the script. */
function keysFor(sim, js){
  const keys = new Set(sectionKeys(sim.section));
  for (const k of Object.keys(AX_TR)){
    if (keys.has(k)) continue;
    if (/\{\d\}/.test(k)){
      const parts = k.split(/\{\d\}/).map(p => p.trim()).filter(p => p.length >= 3);
      if (parts.length && parts.every(p => js.includes(p))) keys.add(k);
    } else if (k.length >= 2 && new RegExp("(^|[^A-Za-z])" + k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^A-Za-z])").test(js)) keys.add(k);
  }
  return [...keys].filter(k => AX_TR[k]);
}

/* ---- the styles a simulator uses: rules whose classes and ids all appear in its script (element rules are kept) */
function splitBlocks(css){
  const out = []; let i = 0;
  while (i < css.length){
    if (css.startsWith("/*", i)){ i = css.indexOf("*/", i) + 2; continue; }
    if (/\s/.test(css[i])){ i++; continue; }
    const open = css.indexOf("{", i);
    if (open < 0) break;
    const semi = css.indexOf(";", i);
    if (css[i] === "@" && semi >= 0 && semi < open){ out.push({ head:css.slice(i, semi + 1).trim(), body:null }); i = semi + 1; continue; }
    let depth = 0, j = open;
    for (; j < css.length; j++){ if (css[j] === "{") depth++; else if (css[j] === "}" && --depth === 0) break; }
    out.push({ head:css.slice(i, open).trim(), body:css.slice(open + 1, j) });
    i = j + 1;
  }
  return out;
}
function pruneCss(css, words){
  const used = sel => sel.split(",").some(part => {
    const names = [...part.replace(/\([^)]*\)/g, m => m).matchAll(/[.#]([A-Za-z_][\w-]*)/g)].map(m => m[1]);
    return names.every(n => words.has(n) || n === "sim-panel");
  });
  return splitBlocks(css).map(({ head, body }) => {
    if (body === null) return head.startsWith("@import") ? "" : head;
    if (/^@(media|supports)/.test(head)){ const inner = pruneCss(body, words); return inner.trim() ? `${head}{\n${inner}\n}` : ""; }
    if (/^@(keyframes|font-face)/.test(head)) return `${head}{${body}}`;
    return used(head) ? `${head}{${body.trim()}}` : "";
  }).filter(Boolean).join("\n");
}

/* ---- the translator put into the es, fr and de files (same rules as js/i18n.js) */
const TRANSLATOR = `(function(){
  var norm = function(s){ return s.replace(/\\s+/g, " ").trim(); };
  var exact = new Map(), pats = [];
  Object.keys(T).forEach(function(k){
    if (!/\\{\\d\\}/.test(k)){ exact.set(norm(k), T[k]); return; }
    var re = new RegExp("^" + k.split(/(\\{\\d\\})/).map(function(p){ return /^\\{\\d\\}$/.test(p) ? "(.+?)" : p.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&"); }).join("") + "$");
    pats.push({ re:re, order:(k.match(/\\{\\d\\}/g) || []).map(function(x){ return +x[1]; }), t:T[k], len:k.replace(/\\{\\d\\}/g, "").length });
  });
  pats.sort(function(a, b){ return b.len - a.len; });
  function lookup(core){
    if (exact.has(core)) return exact.get(core);
    for (var i = 0; i < pats.length; i++){
      var p = pats[i], m = core.match(p.re); if (!m) continue;
      var vals = {}; p.order.forEach(function(n, j){ vals[n] = m[j + 1]; });
      return p.t.replace(/\\{(\\d)\\}/g, function(_, n){ var v = vals[+n] == null ? "" : vals[+n]; return lookup(v) || v; });
    }
    return null;
  }
  function tr(s){
    if (!s || !/[A-Za-z]/.test(s)) return s;
    var m = s.match(/^(\\s*)([\\s\\S]*?)(\\s*)$/), out = lookup(norm(m[2]));
    return out == null ? s : m[1] + out + m[3];
  }
  var ATTRS = ["placeholder", "title", "aria-label", "alt"], SKIP = "script,style,textarea,code,pre,[translate=no],[contenteditable]";
  var origText = new WeakMap(), lastText = new WeakMap(), origAttr = new WeakMap();
  function skipped(el){ return !!(el && el.closest && el.closest(SKIP)); }
  function doText(n){
    if (skipped(n.parentElement)) return;
    var cur = n.data, orig = lastText.has(n) && lastText.get(n) === cur ? origText.get(n) : cur, out = tr(orig);
    origText.set(n, orig); lastText.set(n, out);
    var p = n.parentElement;   // an <option> without a value keeps its English text as value, for the script
    if (out !== orig && p && p.tagName === "OPTION" && !p.hasAttribute("value")) p.setAttribute("value", norm(orig));
    if (out !== cur) n.data = out;
  }
  function doAttrs(el){
    if (skipped(el)) return;
    var o = origAttr.get(el); if (!o){ o = {}; origAttr.set(el, o); }
    ATTRS.forEach(function(a){
      if (!el.hasAttribute(a)) return;
      var cur = el.getAttribute(a);
      if (!o[a] || o[a].out !== cur) o[a] = { orig:cur };
      var out = tr(o[a].orig); o[a].out = out;
      if (out !== cur) el.setAttribute(a, out);
    });
  }
  function walk(root){
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 || skipped(root)) return;
    doAttrs(root);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode:function(n){
      return n.nodeType === 1 && n.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT; } });
    for (var n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? doText(n) : doAttrs(n);
  }
  walk(document.body);
  new MutationObserver(function(list){
    list.forEach(function(m){
      if (m.type === "characterData") doText(m.target);
      else if (m.type === "attributes") doAttrs(m.target);
      else m.addedNodes.forEach(walk);
    });
  }).observe(document.body, { childList:true, subtree:true, characterData:true, attributes:true, attributeFilter:ATTRS });
})();`;

const css = read("css/style.css");
const NAMES = { en:"English", es:"Spanish", fr:"French", de:"German" };
const jsonLines = obj => "{\n" + Object.entries(obj).map(([k, v]) => "  " + JSON.stringify(k) + ": " + JSON.stringify(v)).join(",\n") + "\n}";
const htmlEsc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
mkdirSync(join(ROOT, "server", "sims_seed"), { recursive:true });
const seed = [];
for (const sim of SIMS){
  const js = read(`archive/sims/sim-${sim.id}.js`);
  const words = new Set(js.match(/[A-Za-z_][\w-]*/g));
  const style = pruneCss(css, words);
  const keys = keysFor(sim, js);
  for (const lang of LANGS){
    const T = {};
    if (lang !== "en") keys.forEach(k => { const t = AX_TR[k][LANGS.indexOf(lang) - 1]; if (t && t !== k) T[k] = t; });
    const file = `<!DOCTYPE html>
<html lang="${lang}" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEsc(at(sim.title, lang))}</title>
<!--
  AUTOLAXY simulator "${sim.title}", ${NAMES[lang]} version. One file: its styles, its script${lang === "en" ? "" : " and the " + NAMES[lang] + " translations of its texts"}.
  Change it in any text editor (or ask an AI assistant to change it), then upload it in the admin site:
  Simulators > ${sim.title} > ${NAMES[lang]} > HTML file. The platform shows it inside the simulator's page.
  It runs in a sandbox: window.AUTOLAXY gives the language, the theme and flag(name) (badges); see the starter file
  /assets/simulator-starter.html for what a simulator file can use.
-->
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@75..125,400..800&family=JetBrains+Mono:wght@400;600&display=swap">
<style>
${style}
</style>
<style>
  /* inside the platform's page: no background or margin of its own */
  html,body{background:transparent!important;margin:0;padding:0;min-height:0}
  .sim-panel{box-shadow:none!important}
</style>
<script>
  // light or dark like the platform, the page and its panel (js/sim-frame.js also switches .sim-panel)
  (function(){
    var ax = window.AUTOLAXY, set = function(t){ t = t === "light" ? "light" : "dark"; document.documentElement.setAttribute("data-theme", t);
      var p = document.getElementById("sim"); if (p) p.setAttribute("data-theme", t); };
    if (ax){ set(ax.theme); ax.on(function(e){ set(e.theme); }); }
  })();
</script>
</head>
<body>
<div id="sim" class="sim-panel" data-theme="dark"></div>
<script>
  /* Badges: the simulator marks what the learner did (Store.get().flags.x = true); the platform keeps it. */
  window.Store = { get: function(){ return { flags: new Proxy({}, { set: function(o, k, v){ o[k] = v; if (v && window.AUTOLAXY && AUTOLAXY.flag) AUTOLAXY.flag(String(k)); return true; } }) }; }, save: function(){} };
</script>
<script>
${js.replace(/<\/script/gi, "<\\/script")}
</script>
${lang === "en" ? "" : `<script>
/* ${NAMES[lang]} translations: "English text written by the script": "${NAMES[lang]} text". The script writes English; the
   words are changed on the page as they appear. "{0}", "{1}" stand for numbers or names filled in by the script. */
var T = ${jsonLines(T).replace(/<\/script/gi, "<\\/script")};
${TRANSLATOR}
</script>
`}<script>
${sim.mod}.mount(document.getElementById("sim"));
</script>
</body>
</html>
`;
    writeFileSync(join(ROOT, "server", "sims_seed", `${sim.id}.${lang}.html`), file);
    console.log(`${sim.id}.${lang}.html  ${(file.length / 1024).toFixed(0)} KB  ${lang === "en" ? "" : Object.keys(T).length + " translations"}`);
  }
  const texts = {};
  for (const lang of LANGS.slice(1)) texts[lang] = { title:at(sim.title, lang), desc:at(sim.desc, lang), intro:at(sim.intro, lang) };
  seed.push({ id:sim.id, icon:sim.icon, free:sim.free, title:sim.title, desc:sim.desc, intro:sim.intro, texts });
}
writeFileSync(join(ROOT, "server", "sims_seed.json"), JSON.stringify(seed, null, 1) + "\n");
console.log("server/sims_seed.json written");
