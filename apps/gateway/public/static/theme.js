// Theme switching. Each page's <head> sets the first paint's theme inline (stored choice, else the
// system's); this file loads with defer and wires the toggle. A switch spreads the new theme from the
// toggle as a circle (View Transitions); without that API, with reduced motion or in a hidden tab it
// switches instantly. Pages listen for "rachma-theme" to repaint canvases, and pause them while
// <html> has .theme-switching.
(() => {
  const root = document.documentElement;
  const media = matchMedia("(prefers-color-scheme: light)");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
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
    dispatchEvent(new CustomEvent("rachma-theme", { detail: theme }));
  };
  const switchTo = (theme, from) => {
    if (theme === root.dataset.theme) return;
    if (!document.startViewTransition || still.matches || document.hidden) return apply(theme);
    const r = from?.getBoundingClientRect();
    const x = r ? r.left + r.width / 2 : innerWidth / 2;
    const y = r ? r.top + r.height / 2 : 0;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.classList.add("theme-switching");
    const t = document.startViewTransition(() => apply(theme));
    t.ready
      .then(() =>
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 500, easing: "cubic-bezier(0.65, 0, 0.35, 1)", pseudoElement: "::view-transition-new(root)" },
        ),
      )
      .catch(() => {});
    t.finished.finally(() => root.classList.remove("theme-switching"));
  };

  apply(root.dataset.theme || stored() || (media.matches ? "light" : "dark"));
  media.addEventListener("change", (e) => stored() || switchTo(e.matches ? "light" : "dark"));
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
