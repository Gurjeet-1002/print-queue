// This file loads in <head>, so the saved theme is applied before the page appears.
const root = document.documentElement;

// Light is the default. Dark is used only if the visitor chose it before.
if (localStorage.getItem("theme") === "dark") {
  root.dataset.theme = "dark";
}

// Wait for the page to load, because the button does not exist yet.
document.addEventListener("DOMContentLoaded", () => {
  const button = document.querySelector("#theme-button");

  function updateButtonText() {
    const isDark = root.dataset.theme === "dark";
    button.textContent = isDark ? "Light mode" : "Dark mode";
  }

  button.addEventListener("click", () => {
    const newTheme = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", newTheme);
    // animateChange is in effects.js. It fades between the two themes.
    animateChange(() => {
      root.dataset.theme = newTheme;
      updateButtonText();
    });
  });

  updateButtonText();
});
