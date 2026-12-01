// Theme: the stored choice, else the system's. Loaded in <head> so the first paint is in the right theme.
// Any element with [data-theme-toggle] flips it; pages listen for the "rachma-theme" event to repaint canvases.
// A switch is animated: the new theme spreads from the toggle in a circle (View Transitions), or colours
// cross-fade where that API is missing. Reduced motion switches instantly.
(() => {
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: light)");
  const stored = () => {
    try {
      return localStorage.getItem("rachma-theme");
    } catch {
      return null;
    }
  };
  const apply = (theme) => {
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#f2f1ed" : "#161616");
    for (const b of document.querySelectorAll("[data-theme-toggle]")) {
      b.querySelector(".material-symbols-outlined").textContent = theme === "light" ? "dark_mode" : "light_mode";
      b.setAttribute("aria-label", theme === "light" ? "Switch to dark theme" : "Switch to light theme");
    }
    window.dispatchEvent(new CustomEvent("rachma-theme", { detail: theme }));
  };
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const switchTo = (theme, from) => {
    if (theme === root.dataset.theme) return;
    if (still()) return apply(theme);
    if (!document.startViewTransition) {
      root.classList.add("theme-fade");
      apply(theme);
      setTimeout(() => root.classList.remove("theme-fade"), 500);
      return;
    }
    const r = from?.getBoundingClientRect();
    const x = r ? r.left + r.width / 2 : innerWidth / 2;
    const y = r ? r.top + r.height / 2 : 0;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(() => apply(theme)).ready.then(() =>
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 650, easing: "cubic-bezier(0.65, 0, 0.35, 1)", pseudoElement: "::view-transition-new(root)" },
      ),
    );
  };

  apply(stored() ?? (media.matches ? "light" : "dark"));
  media.addEventListener("change", (e) => stored() || switchTo(e.matches ? "light" : "dark"));
  document.addEventListener("DOMContentLoaded", () => apply(root.dataset.theme));
  document.addEventListener("click", (e) => {
    const toggle = e.target.closest?.("[data-theme-toggle]");
    if (!toggle) return;
    const next = root.dataset.theme === "light" ? "dark" : "light";
    try {
      localStorage.setItem("rachma-theme", next);
    } catch {}
    switchTo(next, toggle);
  });
})();
