history.scrollRestoration = "manual";
window.addEventListener("pageshow", () => {
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
});
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const dark = localStorage.dropgoTheme
    ? localStorage.dropgoTheme === "dark"
    : systemTheme.matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark
    ? "#151619"
    : "#faf9f6";
  const button = document.querySelector("#theme");
  if (!button) return;
  button.title = dark ? "Switch to light mode" : "Switch to dark mode";
  button.setAttribute("aria-label", button.title);
  styleIcon(button.querySelector("i"), dark ? "sun" : "moon");
}
applyTheme();
document.addEventListener("DOMContentLoaded", () => {
  applyTheme();
  document.querySelector("#theme").onclick = () => {
    localStorage.dropgoTheme =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme();
  };
  systemTheme.addEventListener("change", applyTheme);
  window.addEventListener("storage", (e) => {
    if (e.key === "dropgoTheme") applyTheme();
  });
});
