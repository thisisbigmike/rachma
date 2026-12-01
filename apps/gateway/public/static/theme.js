// Theme: the stored choice, else the system's. Loaded in <head> so the first paint is in the right theme.
// Any element with [data-theme-toggle] flips it; pages listen for the "rachma-theme" event to repaint canvases.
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
  apply(stored() ?? (media.matches ? "light" : "dark"));
  media.addEventListener("change", (e) => stored() || apply(e.matches ? "light" : "dark"));
  document.addEventListener("DOMContentLoaded", () => apply(root.dataset.theme));
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.("[data-theme-toggle]")) return;
    const next = root.dataset.theme === "light" ? "dark" : "light";
    try {
      localStorage.setItem("rachma-theme", next);
    } catch {}
    apply(next);
  });
})();
