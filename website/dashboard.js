const find = (selector) => document.querySelector(selector);

// "db" is our connection to Supabase. It is undefined if the library did not load.
const db = window.supabase?.createClient(SUPABASE_URL, SUPABASE_KEY);

const loginCard = find("#login-card");
const loginForm = find("#login-form");
const loginMessage = find("#login-message");
const ordersSection = find("#orders-section");
const ordersMessage = find("#orders-message");
const board = find("#board");
const finishedList = find("#finished-list");
const searchInput = find("#search");
const orderTemplate = find("#order-template");
const pdfPanel = find("#pdf-panel");
const pdfFrame = find("#pdf-frame");
const chatPanel = find("#chat-panel");
const viewButtons = document.querySelectorAll("[data-view]");

const REFRESH_SECONDS = 15;
const FINISHED_LIMIT = 50;
const ACTIVE_STATUSES = ["new", "printing", "ready"];
const ORDER_COLUMNS = "id, token, customer_name, customer_phone, missed_before, file_path, file_name, "
  + "pages, copies, color, sides, pickup, price, status, created_at, messages(id, sender, body, created_at)";

// The status that follows, and the button text that moves an order there.
const NEXT_STEPS = {
  new: { status: "printing", button: "Start printing" },
  printing: { status: "ready", button: "Mark ready" },
  ready: { status: "collected", button: "Mark collected" },
};

let activeOrders = [];
let finishedOrders = [];
let shownOrders = ""; // The orders on the page as text, to notice changes.
let knownOrders = null; // The last active orders, to notice what is new. null at first.
let isBusy = false; // True while an order is being changed.
let lastRequest = 0;
let pdfUrl = "";

// ---------- Screens and the Back button ----------

// Every list, PDF and chat is a step in the browser history, so Back always
// returns to the previous one. For example: { view: "active", panel: "chat", id }.
const getScreen = () => ({ view: "active", ...history.state });

function openScreen(changes) {
  history.pushState({ ...getScreen(), ...changes }, "");
  showScreen();
}

function showScreen() {
  if (ordersSection.hidden) return;
  const { view, panel, id } = getScreen();
  const order = [...activeOrders, ...finishedOrders].find((item) => item.id === id);

  viewButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
  });
  board.hidden = view !== "active";
  finishedList.hidden = view === "active";

  if (panel === "pdf" && order) showPdf(order);
  else closePdf();
  if (panel === "chat" && order) showChatPanel(order);
  else chatPanel.close();
}

window.addEventListener("popstate", () => {
  showScreen();
  if (!ordersSection.hidden) loadOrders();
});

for (const panel of [pdfPanel, chatPanel]) {
  panel.querySelector("[data-close]").addEventListener("click", () => history.back());
  // The Escape key closes the panel by itself, so the history has to follow.
  panel.addEventListener("close", () => {
    if (!panel.open && `${getScreen().panel}-panel` === panel.id) history.back();
  });
}

viewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    if (getScreen().view === button.dataset.view) return;
    openScreen({ view: button.dataset.view });
    loadOrders();
  });
});

// ---------- Login ----------

function showLogin(message = "") {
  history.replaceState(null, "");
  closePdf();
  chatPanel.close();
  ordersSection.hidden = true;
  find("#logout-button").hidden = true;
  find("#alerts-button").hidden = true;
  document.querySelectorAll(".order").forEach((card) => card.remove());
  activeOrders = [];
  finishedOrders = [];
  shownOrders = "";
  knownOrders = null;
  searchInput.value = "";
  document.title = "Dashboard | Print Queue";
  loginMessage.textContent = message;
  loginCard.hidden = false;
}

async function showDashboard() {
  const { data: isOwner, error } = await db.rpc("is_owner");
  if (error) {
    showLogin("The dashboard could not be loaded. Please try again.");
    return;
  }
  if (!isOwner) {
    await db.auth.signOut({ scope: "local" });
    showLogin("This login is not set up as the shop owner.");
    return;
  }

  loginCard.hidden = true;
  find("#logout-button").hidden = false;
  find("#alerts-button").hidden = false;
  ordersSection.hidden = false;
  await loadOrders();
  showScreen();
  listenForChanges();
  refreshPush();
  deleteLeftoverFiles();
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector("button");
  button.disabled = true;
  loginMessage.textContent = "";

  const { error } = await db.auth.signInWithPassword({
    email: loginForm.elements.email.value,
    password: loginForm.elements.password.value,
  });

  if (error) {
    loginMessage.textContent = error.code === "invalid_credentials"
      ? "Wrong email or password."
      : "Login failed. Check your internet and try again.";
  } else {
    loginForm.reset();
    await showDashboard();
  }
  button.disabled = false;
});

find("#logout-button").addEventListener("click", async () => {
  await stopPushOnLogout();
  await db.removeAllChannels();
  await db.auth.signOut({ scope: "local" });
  showLogin();
});

// ---------- Load orders ----------

function getActiveOrders() {
  return db.from("orders").select(ORDER_COLUMNS)
    .in("status", ACTIVE_STATUSES)
    .order("token");
}

function getFinishedOrders() {
  return db.from("orders").select(ORDER_COLUMNS)
    .in("status", FINISHED_STATUSES)
    .order("finished_at", { ascending: false, nullsFirst: false })
    .limit(FINISHED_LIMIT);
}

function getTodaysSales() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return db.from("orders").select("price")
    .eq("status", "collected")
    .gte("finished_at", today.toISOString());
}

async function loadOrders() {
  const request = ++lastRequest;
  const isFinishedView = getScreen().view === "finished";
  const [active, finished, sales] = await Promise.all([
    getActiveOrders(),
    isFinishedView ? getFinishedOrders() : { data: finishedOrders },
    getTodaysSales(),
  ]);

  // Ignore this result if a newer request started, or the owner logged out.
  if (request !== lastRequest || ordersSection.hidden) return;

  const error = active.error ?? finished.error ?? sales.error;
  if (error) {
    console.error(error);
    ordersMessage.textContent = "Orders could not be loaded. Trying again soon.";
    return;
  }

  activeOrders = active.data;
  finishedOrders = finished.data;
  for (const order of [...activeOrders, ...finishedOrders]) {
    order.messages.sort((a, b) => a.id - b.id);
  }
  announceChanges();
  showStats(sales.data);

  // Update the lists only when something changed.
  const newOrders = JSON.stringify([activeOrders, finishedOrders]);
  if (newOrders !== shownOrders) {
    shownOrders = newOrders;
    animateChange(showOrders);
  }
  updateMessage();
  if (getScreen().panel === "chat") showScreen();
}

// Supabase tells us at once when an order or message changes.
// The timer at the end of this file is the backup.
function listenForChanges() {
  const reload = () => { if (!isBusy) loadOrders(); };
  db.channel("dashboard")
    .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, reload)
    .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, reload)
    .subscribe();
}

// ---------- Tell the owner what is new ----------

const getLastCustomerMessage = (order) => order.messages.findLast((message) => message.sender === "customer");
const isUnread = (order) => (getLastCustomerMessage(order)?.id ?? 0) > getLastRead(order.id);

function announceChanges() {
  const previous = knownOrders;
  knownOrders = new Map(activeOrders.map((order) => [order.id, order]));

  const waiting = activeOrders.filter((order) => order.status === "new").length;
  document.title = `${waiting > 0 ? `(${waiting}) ` : ""}Dashboard | Print Queue`;
  if (!previous) return;

  const newOrders = activeOrders.filter((order) => !previous.has(order.id));
  if (newOrders.length === 1) {
    const [order] = newOrders;
    alertVisitor(`New order #${order.token}`, `${order.customer_name}, ₹${order.price}`);
  } else if (newOrders.length > 1) {
    alertVisitor(`${newOrders.length} new orders`, "Open the dashboard to see them.");
  }

  for (const order of activeOrders) {
    const message = getLastCustomerMessage(order);
    const lastKnown = previous.get(order.id);
    const isReading = getScreen().panel === "chat" && getScreen().id === order.id && !document.hidden;
    if (message && lastKnown && !isReading && message.id > (getLastCustomerMessage(lastKnown)?.id ?? 0)) {
      alertVisitor(`Message on order #${order.token}`, message.body);
    }
  }

  for (const order of previous.values()) {
    if (order.status === "new" && !knownOrders.has(order.id)) {
      alertVisitor(`Order #${order.token} was cancelled`, "You don't need to print it.");
    }
  }
}

function showStats(sales) {
  const count = (status) => activeOrders.filter((order) => order.status === status).length;
  countTo(find("#stat-waiting"), count("new"));
  countTo(find("#stat-ready"), count("ready"));
  countTo(find("#stat-collected"), sales.length);
  countTo(find("#stat-earned"), sales.reduce((total, order) => total + order.price, 0), "₹");
  find("#shop-printer").classList.toggle("idle", count("printing") === 0);
}

// ---------- Show orders ----------

function getMatching(orders) {
  const search = searchInput.value.trim().toLowerCase();
  if (!search) return orders;
  if (/^#?\d+$/.test(search)) {
    const digits = search.replace("#", "");
    // Four or more digits can also be part of a phone number.
    return orders.filter((order) => String(order.token) === digits
      || (digits.length >= 4 && order.customer_phone?.includes(digits)));
  }
  return orders.filter((order) => order.customer_name.toLowerCase().includes(search));
}

function updateMessage() {
  const isActive = getScreen().view === "active";
  const orders = isActive ? activeOrders : finishedOrders;
  if (getMatching(orders).length > 0) ordersMessage.textContent = "";
  else if (searchInput.value.trim()) ordersMessage.textContent = "No order matches your search.";
  else ordersMessage.textContent = isActive ? "No active orders." : "No finished orders yet.";
}

function showOrders() {
  const matching = getMatching(activeOrders);
  for (const status of ACTIVE_STATUSES) {
    const inColumn = matching.filter((order) => order.status === status);
    // Customers at the shop come first.
    if (status === "new") {
      inColumn.sort((a, b) => (a.pickup === "later") - (b.pickup === "later"));
    }
    find(`[data-list="${status}"]`).replaceChildren(...inColumn.map(createOrderCard));
    find(`[data-count="${status}"]`).textContent = inColumn.length;
  }
  finishedList.replaceChildren(...getMatching(finishedOrders).map(createOrderCard));
}

function getNotice(order) {
  if (order.status !== "new") return "";
  return order.pickup === "shop"
    ? `Says they are at the shop. Call out token #${order.token} before printing.`
    : "On hold: collecting later. Call or chat before printing.";
}

function createOrderCard(order) {
  const card = orderTemplate.content.cloneNode(true).firstElementChild;
  // The same name before and after a change lets the browser slide the card.
  card.style.viewTransitionName = `order-${order.token}`;

  // textContent shows customer text safely, even if it contains HTML code.
  const field = (name) => card.querySelector(`[data-field="${name}"]`);
  const action = (name) => card.querySelector(`[data-action="${name}"]`);
  const nextStep = NEXT_STEPS[order.status];

  field("token").textContent = `#${order.token}`;
  field("price").textContent = `₹${order.price}`;
  field("notice").textContent = getNotice(order);
  field("warning").textContent = order.missed_before > 0 && nextStep
    ? `This number did not collect ${countLabel(order.missed_before, "print", "prints")} before. Take payment first.`
    : "";
  field("customer").textContent = order.customer_name;
  field("phone").textContent = order.customer_phone ?? "";
  field("options").textContent = [
    countLabel(order.pages, "page", "pages"),
    countLabel(order.copies, "copy", "copies"),
    order.color === "bw" ? "black and white" : "colour",
    order.sides === "single" ? "single-sided" : "double-sided",
  ].join(", ");
  field("file").textContent = order.file_name;
  field("time").textContent = formatTime(order.created_at);

  if (order.customer_phone) {
    const greeting = `Hello ${order.customer_name}, this is the print shop about your order #${order.token}.`;
    action("call").href = `tel:+91${order.customer_phone}`;
    action("call").addEventListener("click", () => showNumber(order));
    action("whatsapp").href = `https://wa.me/91${order.customer_phone}?text=${encodeURIComponent(greeting)}`;
  } else {
    action("call").remove(); // Orders from before phone numbers were added.
    action("whatsapp").remove();
  }

  const chatButton = action("chat");
  if (isUnread(order)) {
    chatButton.textContent = "New message";
    chatButton.classList.add("unread");
  }
  chatButton.addEventListener("click", () => openScreen({ panel: "chat", id: order.id }));

  if (!nextStep) {
    showBadge(field("status"), order.status);
    field("steps").remove(); // Finished orders have no PDF and no next step.
    return card;
  }

  const isOnHold = order.status === "new" && order.pickup === "later";
  action("next").textContent = isOnHold ? "Customer confirmed, print" : nextStep.button;
  action("next").addEventListener("click", () => changeStatus(order, nextStep.status));
  action("open").addEventListener("click", () => openScreen({ panel: "pdf", id: order.id }));

  // A printed order that nobody collects is "missed", not cancelled.
  const stopStatus = order.status === "ready" ? "missed" : "cancelled";
  action("stop").textContent = stopStatus === "missed" ? "Not collected" : "Cancel";
  action("stop").addEventListener("click", () => changeStatus(order, stopStatus));
  return card;
}

// A phone opens its dialer. Most computers can't call, so show the number there.
function showNumber(order) {
  if (window.matchMedia("(pointer: coarse)").matches) return;
  const number = `+91 ${order.customer_phone}`;
  showToast(`Call ${order.customer_name} from your phone: ${number}`, "Copy number", () => copyText(number, "Phone number"));
}

searchInput.addEventListener("input", () => {
  showOrders();
  updateMessage();
});

// ---------- PDF ----------

function closePdf() {
  pdfPanel.close();
  if (!pdfUrl) return;
  pdfFrame.contentWindow.location.replace("about:blank");
  URL.revokeObjectURL(pdfUrl);
  pdfUrl = "";
}

async function showPdf(order) {
  if (pdfPanel.open) return;
  const message = find("#pdf-message");
  find("#pdf-title").textContent = `Order #${order.token}`;
  message.textContent = "Loading the PDF...";
  find("#print-button").disabled = true;
  find("#pdf-link").hidden = true;
  pdfPanel.showModal();

  const { data, error } = await db.storage.from("documents").download(order.file_path);

  // Stop if the owner has already gone back.
  if (getScreen().panel !== "pdf" || getScreen().id !== order.id) return;
  if (error) {
    message.textContent = "The PDF could not be opened. Go back and try again.";
    return;
  }

  pdfUrl = URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
  // Replacing the address, instead of adding one, keeps the Back button correct.
  pdfFrame.contentWindow.location.replace(pdfUrl);
  find("#pdf-link").href = pdfUrl;
  find("#pdf-link").hidden = false;
  find("#print-button").disabled = false;
  message.textContent = `${countLabel(order.copies, "copy", "copies")}, `
    + `${order.color === "bw" ? "black and white" : "colour"}, `
    + `${order.sides === "single" ? "single-sided" : "double-sided"}. Choose the same options when you print.`;
}

find("#print-button").addEventListener("click", () => {
  try {
    pdfFrame.contentWindow.focus();
    pdfFrame.contentWindow.print();
  } catch {
    showToast("This browser can't print from here. Use Open in new tab.");
  }
});

// ---------- Chat ----------

function showChatPanel(order) {
  const list = find("#chat-list");
  if (list.dataset.order !== order.id) {
    list.dataset.order = order.id;
    list.replaceChildren();
    find("#chat-form").reset();
  }
  find("#chat-title").textContent = `#${order.token} ${order.customer_name}`;
  find("#chat-empty").hidden = order.messages.length > 0;
  find("#chat-form").hidden = FINISHED_STATUSES.includes(order.status);
  if (!chatPanel.open) chatPanel.showModal();
  showChat(list, order.messages, "owner");

  if (isUnread(order) && !document.hidden) {
    markRead(order.id, getLastCustomerMessage(order).id);
    showOrders();
  }
}

setUpChatForm(find("#chat-form"), async (text) => {
  const { error } = await db.from("messages").insert({
    order_id: getScreen().id,
    sender: "owner",
    body: text,
  });
  if (error) throw error;
  await loadOrders();
});

// ---------- Change an order ----------

const FINISH_QUESTIONS = {
  collected: { title: "collected and paid", button: "Mark collected" },
  cancelled: { title: "cancelled", button: "Cancel order", isDanger: true },
  missed: { title: "not collected", button: "Mark not collected", isDanger: true },
};

function askToFinish(order, newStatus) {
  const { title, button, isDanger } = FINISH_QUESTIONS[newStatus];
  const warning = newStatus === "missed" ? " You will see a warning on this number's next order." : "";
  return askQuestion({
    title: `Mark order #${order.token} as ${title}?`,
    text: `Its PDF will be deleted permanently.${warning}`,
    button,
    isDanger,
  });
}

async function saveStatus(order, newStatus) {
  // Delete the PDF first, so a finished order never leaves a file behind.
  if (FINISHED_STATUSES.includes(newStatus)) {
    const removal = await db.storage.from("documents").remove([order.file_path]);
    if (removal.error) throw removal.error;
  }

  // Checking the old status avoids overwriting a change made on another device.
  const { data, error } = await db
    .from("orders")
    .update({ status: newStatus })
    .eq("id", order.id)
    .eq("status", order.status)
    .select("id");
  if (error) throw error;
  return data.length > 0;
}

async function changeStatus(order, newStatus, isUndo = false) {
  if (isBusy) return;
  isBusy = true; // Also stops a second question from opening too early.

  const isFinishing = FINISHED_STATUSES.includes(newStatus);
  if (isFinishing && !(await askToFinish(order, newStatus))) {
    isBusy = false;
    return;
  }

  board.classList.add("busy");
  try {
    const isSaved = await saveStatus(order, newStatus);
    const label = STATUS_LABELS[newStatus].toLowerCase();
    if (!isSaved) {
      showToast(`Order #${order.token} was already changed somewhere else.`);
    } else if (isFinishing || isUndo) {
      if (isFinishing) knownOrders?.delete(order.id); // Don't announce our own change.
      showToast(`Order #${order.token} is ${isUndo ? "back to " : ""}${label}.`);
    } else {
      const changed = { ...order, status: newStatus };
      showToast(`Order #${order.token} is ${label}.`, "Undo", () => changeStatus(changed, order.status, true));
    }
  } catch (error) {
    console.error(error);
    showToast(`Order #${order.token} could not be updated. Please try again.`);
  }
  isBusy = false;
  board.classList.remove("busy");
  await loadOrders();
}

// Deletes old uploads that no active order needs. Runs when the dashboard opens.
async function deleteLeftoverFiles() {
  const { data: files, error } = await db.rpc("leftover_files");
  if (error) {
    console.error(error);
    return;
  }
  if (files.length > 0) {
    const removal = await db.storage.from("documents").remove(files);
    if (removal.error) console.error(removal.error);
  }
}

// ---------- Start ----------

async function start() {
  find("#loading").remove();
  setUpAlertsButton(find("#alerts-button"), changePush);
  document.querySelectorAll(".stats > div").forEach((tile) => addTilt(tile));

  if (!db) {
    showLogin("The website could not connect. Check your internet and refresh.");
    return;
  }
  const { data } = await db.auth.getSession();
  if (data.session) {
    await showDashboard();
  } else {
    showLogin();
  }
}

setInterval(() => {
  if (!ordersSection.hidden && !isBusy) loadOrders();
}, REFRESH_SECONDS * 1000);

start();
