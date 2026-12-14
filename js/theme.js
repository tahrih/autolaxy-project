/* Light / dark mode, shared by the platform and the admin site. Loaded in <head> so the page never flashes the wrong theme.
   Until the visitor picks one, the theme follows the device's own light/dark setting (and changes with it).
   A choice made with the button is saved in this browser (localStorage "ax_theme").
   Any button with data-theme-toggle switches the theme. */
(function(){
  const KEY = "ax_theme";
  const media = window.matchMedia ? matchMedia("(prefers-color-scheme: light)") : null;
  const device = () => media && media.matches ? "light" : "dark";
  const saved = () => { try { const t = localStorage.getItem(KEY); return t === "light" || t === "dark" ? t : null; } catch(e){ return null; } };
  const read = () => saved() || device();
  // line icons in the text colour (css .ax-ic): the sun switches to light mode, the moon to dark mode
  const SUN = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  const MOON = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.8 6.8 0 0 0 10.7 10.7z"/></svg>';
  const apply = t => {
    document.documentElement.dataset.theme = t;
    document.querySelectorAll("[data-theme-toggle]").forEach(b => {
      const next = t === "dark" ? "light" : "dark";
      b.innerHTML = t === "dark" ? SUN : MOON;
      b.setAttribute("aria-label", next === "light" ? "Switch to light mode" : "Switch to dark mode");
      b.title = b.getAttribute("aria-label");
    });
  };
  window.AXTheme = {
    get: read,
    // what the visitor chose: "light", "dark" or "auto" (follow the device)
    choice: () => saved() || "auto",
    set(t){
      try { t === "auto" ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, t); } catch(e){}
      apply(read()); window.dispatchEvent(new CustomEvent("ax-theme", { detail:read() }));
    },
    toggle(){ AXTheme.set(read() === "dark" ? "light" : "dark"); }
  };
  apply(read());
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-theme-toggle]");
    if (!b) return;
    AXTheme.toggle();
    b.classList.remove("spin"); void b.offsetWidth; b.classList.add("spin");   // the new icon turns in (not with reduced motion: style.css)
  });
  document.addEventListener("DOMContentLoaded", () => apply(read()));
  // keep several open tabs in step
  window.addEventListener("storage", e => { if (e.key === KEY) apply(read()); });
  // the device switched between light and dark (e.g. at sunset): follow it, unless the visitor chose a theme
  if (media){
    const follow = () => { if (!saved()) apply(device()); };
    media.addEventListener ? media.addEventListener("change", follow) : media.addListener(follow);
  }
})();
