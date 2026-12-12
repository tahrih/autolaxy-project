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
  const apply = t => {
    document.documentElement.dataset.theme = t;
    document.querySelectorAll("[data-theme-toggle]").forEach(b => {
      const next = t === "dark" ? "light" : "dark";
      b.textContent = t === "dark" ? "☀️" : "🌙";
      b.setAttribute("aria-label", next === "light" ? "Switch to light mode" : "Switch to dark mode");
      b.title = b.getAttribute("aria-label");
    });
  };
  window.AXTheme = {
    get: read,
    set(t){ try { localStorage.setItem(KEY, t); } catch(e){} apply(t); window.dispatchEvent(new CustomEvent("ax-theme", { detail:t })); },
    toggle(){ AXTheme.set(read() === "dark" ? "light" : "dark"); }
  };
  apply(read());
  document.addEventListener("click", e => { const b = e.target.closest && e.target.closest("[data-theme-toggle]"); if (b) AXTheme.toggle(); });
  document.addEventListener("DOMContentLoaded", () => apply(read()));
  // keep several open tabs in step
  window.addEventListener("storage", e => { if (e.key === KEY) apply(read()); });
  // the device switched between light and dark (e.g. at sunset): follow it, unless the visitor chose a theme
  if (media){
    const follow = () => { if (!saved()) apply(device()); };
    media.addEventListener ? media.addEventListener("change", follow) : media.addListener(follow);
  }
})();
