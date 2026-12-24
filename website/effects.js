// Animations and 3D effects shared by every page.
// They all stop for people who chose reduced motion on their device.

// Changes the page, and lets the browser animate from the old look to the new one.
function animateChange(change) {
  const canAnimate = document.startViewTransition
    && !reducedMotion.matches
    && !document.hidden
    && !document.querySelector("dialog[open]");
  if (!canAnimate) {
    change();
    return;
  }
  const transition = document.startViewTransition(change);
  // The change still happens if the browser skips the animation.
  transition.ready.catch(() => {});
}

// Counts a number up or down to its new value.
function countTo(element, target, prefix = "") {
  const start = Number(element.dataset.value ?? 0);
  if (element.dataset.value === String(target)) return;
  element.dataset.value = target;

  const show = (number) => { element.textContent = `${prefix}${number}`; };
  if (reducedMotion.matches || document.hidden) {
    show(target);
    return;
  }

  const duration = 600;
  const startTime = performance.now();
  const isCurrent = () => element.dataset.value === String(target);
  function step(now) {
    if (!isCurrent()) return; // A newer value took over.
    const progress = Math.min(Math.max((now - startTime) / duration, 0), 1);
    const eased = 1 - (1 - progress) ** 3; // Fast at first, slow at the end.
    show(Math.round(start + (target - start) * eased));
    if (progress < 1) requestAnimationFrame(step);
  }
  show(start);
  requestAnimationFrame(step);
  // Shows the right number even if the browser pauses the animation.
  setTimeout(() => { if (isCurrent()) show(target); }, duration + 100);
}

// Tilts an element in 3D towards the mouse. The angles are used in style.css.
function addTilt(element, area = element) {
  if (!window.matchMedia("(hover: hover)").matches) return;
  area.addEventListener("pointermove", (event) => {
    if (reducedMotion.matches) return;
    const box = area.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    element.style.setProperty("--tilt-x", `${(-y * 14).toFixed(1)}deg`);
    element.style.setProperty("--tilt-y", `${(x * 18).toFixed(1)}deg`);
  });
  area.addEventListener("pointerleave", () => {
    element.style.setProperty("--tilt-x", "0deg");
    element.style.setProperty("--tilt-y", "0deg");
  });
}

// Splits a heading into words that rise into place one after another.
document.querySelectorAll("[data-animate-text]").forEach((heading) => {
  const words = heading.textContent.trim().split(/\s+/);
  heading.replaceChildren(...words.flatMap((word, index) => {
    const span = document.createElement("span");
    span.className = "word";
    span.style.setProperty("--index", index);
    span.textContent = word;
    return [span, " "];
  }));
});

// Builds the 3D printer. Its box is made of five flat sides, placed in space by CSS.
document.querySelectorAll("[data-printer]").forEach((scene) => {
  scene.innerHTML = `
    <div class="printer-3d">
      <div class="paper-out"><i></i><i></i><i></i><i></i></div>
      <div class="side back"></div>
      <div class="side left"></div>
      <div class="side right"></div>
      <div class="side top"></div>
      <div class="side front"><b></b><b></b></div>
    </div>
    <div class="flying-sheet"></div>
    <div class="flying-sheet"></div>
    <div class="flying-sheet"></div>`;
  addTilt(scene.firstElementChild, scene.parentElement);

  // Pause the movement while the printer is off the screen.
  new IntersectionObserver(([entry]) => {
    scene.classList.toggle("paused", !entry.isIntersecting);
  }).observe(scene);
});
