// Helpers shared by every page.

const STATUS_LABELS = {
  new: "New",
  printing: "Printing",
  ready: "Ready",
  collected: "Collected",
  cancelled: "Cancelled",
  missed: "Not collected",
};

const STATUS_ICONS = {
  new: '<path d="M12 5v14M5 12h14"/>',
  printing: '<path d="M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z"/>',
  ready: '<path d="m5 13 4 4L19 7"/>',
  collected: '<path d="M5 8h14v12H5zM9 8V4h6v4"/>',
  cancelled: '<path d="m6 6 12 12M18 6 6 18"/>',
  missed: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 3"/>',
};

const FINISHED_STATUSES = ["collected", "cancelled", "missed"];

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function countLabel(number, singular, plural) {
  return `${number} ${number === 1 ? singular : plural}`;
}

function formatTime(time) {
  return new Date(time).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

// Turns an element into a status badge with its icon.
function showBadge(element, status) {
  element.className = `badge badge-${status}`;
  element.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${STATUS_ICONS[status]}</svg>`;
  element.append(STATUS_LABELS[status]);
}

// ---------- Back button ----------

// Goes to the page the visitor came from. Without one, the link's own page opens.
document.addEventListener("click", (event) => {
  const link = event.target.closest("a.back");
  if (!link) return;
  const cameFromThisSite = document.referrer.startsWith(location.origin);
  if (cameFromThisSite && history.length > 1) {
    event.preventDefault();
    history.back();
  }
});

// ---------- Messages and questions ----------

// Shows a short message at the bottom, with an optional button such as "Undo".
let toastTimer;
function showToast(text, buttonText, onClick) {
  let toast = document.querySelector("#toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast";
    toast.setAttribute("role", "status");
  }
  // An open box covers the page, so the message has to be inside it.
  (document.querySelector("dialog[open]") ?? document.body).append(toast);
  toast.replaceChildren(text);

  if (buttonText) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = buttonText;
    button.addEventListener("click", () => {
      toast.classList.remove("visible");
      onClick();
    });
    toast.append(button);
  }

  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 6000);
}

// Asks a yes or no question. Gives true only when the visitor says yes.
function askQuestion({ title, text, button, isDanger = false }) {
  const dialog = document.createElement("dialog");
  dialog.className = "question";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `
    <form method="dialog">
      <h2></h2>
      <p></p>
      <div class="actions">
        <button class="button" value="no">Go back</button>
        <button class="button ${isDanger ? "danger" : "primary"}" value="yes"></button>
      </div>
    </form>`;
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("p").textContent = text;
  dialog.querySelector('[value="yes"]').textContent = button;
  document.body.append(dialog);
  dialog.showModal();

  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "yes");
    });
  });
}

async function copyText(text, name) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${name} copied.`);
  } catch {
    showToast(`${name} could not be copied. Copy it by hand: ${text}`);
  }
}

// ---------- Things remembered in this browser ----------

function readSaved(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem(name)) ?? fallback;
  } catch {
    return fallback;
  }
}

const getMyOrders = () => readSaved("recentOrders", []);
const saveMyOrders = (orders) => {
  localStorage.setItem("recentOrders", JSON.stringify(orders.slice(0, 30)));
};

// The newest message already read in each chat.
const getLastRead = (chatId) => readSaved("readMessages", {})[chatId] ?? 0;
function markRead(chatId, messageId) {
  const read = readSaved("readMessages", {});
  if ((read[chatId] ?? 0) >= messageId) return;
  localStorage.setItem("readMessages", JSON.stringify({ ...read, [chatId]: messageId }));
}

// ---------- Chat ----------

// Shows the messages. "me" is "customer" or "owner".
function showChat(list, messages, me) {
  const isAtEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const shown = list.querySelectorAll("li").length;

  // Messages never change, so only new ones are added.
  for (const message of messages.slice(shown)) {
    const item = document.createElement("li");
    item.className = message.sender === me ? "mine" : "theirs";
    const text = document.createElement("p");
    text.textContent = message.body;
    const time = document.createElement("small");
    const name = message.sender === me ? "You" : me === "owner" ? "Customer" : "Shop";
    time.textContent = `${name}, ${formatTime(message.created_at)}`;
    item.append(text, time);
    list.append(item);
  }
  if (isAtEnd || shown === 0) list.scrollTop = list.scrollHeight;
}

// Connects a chat form. "send" saves the text, and the form clears if that works.
function setUpChatForm(form, send) {
  const input = form.elements.message;
  const submitButton = form.querySelector('[type="submit"]');

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || submitButton.disabled) return;
    submitButton.disabled = true;
    try {
      await send(text);
      input.value = "";
    } catch (error) {
      console.error(error);
      showToast("Your message could not be sent. Please try again.");
    }
    submitButton.disabled = false;
  });

  // Quick replies fill in the box, so they can still be changed before sending.
  form.querySelectorAll("[data-reply]").forEach((button) => {
    button.addEventListener("click", () => {
      input.value = button.textContent;
      input.focus();
    });
  });
}

// ---------- Alerts: a sound and a notification ----------

let audio;

// Browsers allow sound only after the visitor has clicked something.
function unlockSound() {
  audio ??= new AudioContext();
  audio.resume();
}

function playChime() {
  if (audio?.state !== "running") return;
  [660, 880].forEach((pitch, index) => {
    const start = audio.currentTime + index * 0.18;
    const volume = audio.createGain();
    volume.gain.setValueAtTime(0.25, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
    const tone = audio.createOscillator();
    tone.frequency.value = pitch;
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.5);
  });
}

let pushIsOn = false; // True while push.js shows the notifications instead.
const alertsAreOn = () => localStorage.getItem("alerts") === "on";

function alertVisitor(title, text) {
  showToast(`${title}. ${text}`);
  if (!alertsAreOn()) return;
  playChime();
  if (document.hidden && !pushIsOn && window.Notification?.permission === "granted") {
    try {
      const notification = new Notification(title, { body: text });
      notification.addEventListener("click", () => window.focus());
    } catch {
      // Some phones don't allow notifications from a web page. The sound still plays.
    }
  }
}

function setUpAlertsButton(button, onChange = () => {}) {
  const update = () => {
    button.textContent = alertsAreOn() ? "Alerts on" : "Turn on alerts";
    button.setAttribute("aria-pressed", String(alertsAreOn()));
  };

  button.addEventListener("click", async () => {
    if (alertsAreOn()) {
      localStorage.setItem("alerts", "off");
    } else {
      localStorage.setItem("alerts", "on");
      unlockSound();
      playChime();
      if (window.Notification?.permission === "default") await Notification.requestPermission();
    }
    update();
    onChange(alertsAreOn());
  });

  // After a refresh, the first click anywhere allows sound again.
  document.addEventListener("click", () => {
    if (alertsAreOn()) unlockSound();
  }, { once: true });
  update();
}
