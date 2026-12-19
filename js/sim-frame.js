/* Runs inside every simulator that the admin uploaded as an HTML file: server/sims.py puts it at the top of the file's
   <head> (the admin's preview does the same, js/admin-sims.js). The simulator is shown in a sandboxed frame, in an
   origin of its own, so it never sees the visitor's account. This script:
   - tells the platform how tall the content is, so that the frame fits it (when the admin chose "fits the content");
   - gives the page the visitor's language and theme: window.AUTOLAXY.lang ("en", "es", "fr", "de"), .theme ("dark",
     "light"), .on(fn) (fn({lang, theme}) when the theme changes), and <html data-ax-lang data-ax-theme> for CSS;
     <html data-theme> (when the file has it) and every .sim-panel[data-theme] get the theme too;
   - tells the platform when it is ready to be shown, so that the title and the simulator appear together;
   - AUTOLAXY.flag(name) tells the platform what the learner did, for the badges (js/app.js SIM_FLAGS);
   - keeps localStorage and sessionStorage working, in memory (the sandbox has no storage of its own). */
(function(){
  "use strict";
  var me = document.currentScript, q = new URLSearchParams(location.search), root = document.documentElement;
  function pick(k, ok, d){ var v = (me && me.getAttribute("data-" + k)) || q.get(k); return ok.indexOf(v) >= 0 ? v : d; }
  var env = { lang: pick("lang", ["en", "es", "fr", "de"], "en"), theme: pick("theme", ["dark", "light"], "dark") }, fns = [];
  /* The page and the simulator panels follow the platform's light/dark choice: the original files (and the ones made
     from them) marked their panel data-theme="dark" for good, and some have no script that switches <html>. */
  function panels(){
    if (root.hasAttribute("data-theme")) root.setAttribute("data-theme", env.theme);   // the platform's styles (css/style.css)
    var list = document.querySelectorAll(".sim-panel[data-theme]");
    for (var i = 0; i < list.length; i++) list[i].setAttribute("data-theme", env.theme);
  }
  function apply(){ root.setAttribute("data-ax-lang", env.lang); root.setAttribute("data-ax-theme", env.theme); panels(); }
  apply();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", panels);
  /* The original diagrams write the names in their ECU boxes in a fixed light colour: in light mode the box is light
     too, so these names take the theme's text colour (a style rule beats an SVG fill attribute). */
  try {
    var css = document.createElement("style");
    css.textContent = '.ecu-box ~ text[fill="#ECF2F5"]{fill:var(--ink,#ECF2F5)}';
    (document.head || root).appendChild(css);
  } catch(e){}
  window.AUTOLAXY = {
    get lang(){ return env.lang; },
    get theme(){ return env.theme; },
    on: function(fn){ if (typeof fn === "function") fns.push(fn); },
    flag: function(name){ if (window.parent !== window) window.parent.postMessage({ autolaxy: "flag", name: String(name) }, "*"); }
  };

  /* Storage: without it, many pages stop at their first localStorage call. Kept in memory while the page is open. */
  function memory(){
    var m = Object.create(null);
    return {
      getItem: function(k){ k = String(k); return k in m ? m[k] : null; },
      setItem: function(k, v){ m[String(k)] = String(v); },
      removeItem: function(k){ delete m[String(k)]; },
      clear: function(){ m = Object.create(null); },
      key: function(i){ return Object.keys(m)[i] ?? null; },
      get length(){ return Object.keys(m).length; }
    };
  }
  ["localStorage", "sessionStorage"].forEach(function(n){
    try { void window[n].length; }
    catch(e){ try { Object.defineProperty(window, n, { value: memory(), configurable: true }); } catch(_){} }
  });

  var framed = window.parent && window.parent !== window;
  if (!framed) return;

  /* The platform switched between light and dark. */
  window.addEventListener("message", function(e){
    var d = e.source === window.parent && e.data;
    if (!d || d.autolaxy !== "theme" || (d.theme !== "dark" && d.theme !== "light") || d.theme === env.theme) return;
    env.theme = d.theme; apply();
    fns.forEach(function(fn){ try { fn({ lang: env.lang, theme: env.theme }); } catch(err){ console.error(err); } });
  });

  /* Height of the content: the page's own height, not the frame's (a page made to fill the window with 100vh grows
     with the frame: give such a simulator a fixed height in the admin site). */
  var last = 0;
  function size(){
    var b = document.body, h = root.getBoundingClientRect().height;
    if (b){
      var r = b.getBoundingClientRect(), cs = getComputedStyle(b);
      h = Math.max(h, r.bottom + window.scrollY + (parseFloat(cs.marginBottom) || 0));
    }
    h = Math.ceil(h);
    if (Math.abs(h - last) > 1){ last = h; window.parent.postMessage({ autolaxy: "height", height: h }, "*"); }
  }
  function watch(){
    size();
    window.parent.postMessage({ autolaxy: "ready" }, "*");   // read, and its scripts ran: it can be shown
    if (window.ResizeObserver){ var ro = new ResizeObserver(size); ro.observe(root); if (document.body) ro.observe(document.body); }
    window.addEventListener("load", size);
  }
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", watch) : watch();
})();
