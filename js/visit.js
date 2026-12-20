/* Usage statistics for the admin dashboard (server/insights.py), shared by the platform (js/app.js) and the pages made
   by the server (js/pages.js). A random browser ID; no IP address is stored. AXVisit.track(event, props) sends one event;
   AXVisit.entry() says once per visit (= browser tab) how the visitor arrived: from = the site they came from (its name
   only, never the full address) or ?utm_source=, camp = ?utm_campaign=, dev = phone | tablet | computer. */
window.AXVisit = (function(){
  const get = () => {
    let v = null;
    try { v = localStorage.getItem("ax_vid"); } catch(e){}
    if (!v){ v = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2); try { localStorage.setItem("ax_vid", v); } catch(e){} }
    return v;
  };
  const id = get();
  // read at once: the platform changes its address while it starts
  const q = new URLSearchParams(location.search), word = k => (q.get(k) || "").trim().toLowerCase().slice(0, 40);
  let from = "";
  try { from = document.referrer ? new URL(document.referrer).hostname.replace(/^(www|m|l|lm)\./, "") : ""; } catch(e){}
  // the well-known sites under one short name: google.fr and google.com, lnkd.in and linkedin.com…
  const site = h => ({ "t.co":"x", "x.com":"x", "twitter.com":"x", "lnkd.in":"linkedin", "youtu.be":"youtube", "fb.com":"facebook" })[h]
    || (/(?:^|\.)(google|linkedin|facebook|instagram|youtube|reddit|tiktok|bing|duckduckgo|github|whatsapp|pinterest)\.[a-z.]{2,6}$/.exec(h) || [])[1] || h;
  if (from === location.hostname.replace(/^www\./, "") || q.has("code") || /(^|\.)supabase\.co$|^accounts\.google\.|^127\.|^localhost$/.test(from)) from = "";   // our own pages; the way back from signing in
  const first = { from:word("utm_source") || site(from).slice(0, 60), camp:word("utm_campaign"),
    dev:!matchMedia("(pointer:coarse)").matches ? "computer" : Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet" };
  return {
    entry(){
      try { if (sessionStorage.getItem("ax_in")) return {}; sessionStorage.setItem("ax_in", "1"); } catch(e){ return {}; }
      return Object.fromEntries(Object.entries(first).filter(x => x[1]));
    },
    track(e, p){
      fetch("/api/track", { method:"POST", keepalive:true, credentials:"same-origin",
        headers:{ "X-Requested-With":"autolaxy", "Content-Type":"application/json" },
        body:JSON.stringify({ v:id, e, p:p || {} }) }).catch(() => {});
    }
  };
})();
