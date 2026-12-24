const message = document.querySelector("#orders-message");
const forgetButton = document.querySelector("#forget-button");

const REFRESH_SECONDS = 15;

// The list on the page where each status belongs.
const GROUPS = {
  ready: "ready",
  new: "progress",
  printing: "progress",
  collected: "collected",
  cancelled: "closed",
  missed: "closed",
};

let shownOrders = "";

function createRow(order) {
  const link = document.createElement("a");
  link.className = "order-row";
  link.href = `track.html#${order.code}`;

  const token = document.createElement("strong");
  token.textContent = `#${order.token}`;
  const file = document.createElement("span");
  file.className = "row-file";
  file.textContent = order.file_name;
  const details = document.createElement("small");
  details.textContent = `₹${order.price}, ${formatTime(order.created_at)}`;
  file.append(details);
  const badge = document.createElement("span");
  showBadge(badge, order.status);
  link.append(token, file, badge);

  if ((order.last_reply_id ?? 0) > getLastRead(order.code)) {
    const unread = document.createElement("span");
    unread.className = "unread";
    unread.textContent = "New message from the shop";
    link.append(unread);
  }

  const row = document.createElement("li");
  row.append(link);
  return row;
}

function showOrders(orders) {
  document.querySelectorAll("[data-group]").forEach((section) => {
    const rows = orders.filter((order) => GROUPS[order.status] === section.dataset.group);
    section.hidden = rows.length === 0;
    section.querySelector(".count").textContent = rows.length;
    section.querySelector("ul").replaceChildren(...rows.map(createRow));
  });
  message.textContent = orders.length === 0 ? "You have no orders on this device yet." : "";
}

async function loadOrders() {
  const codes = getMyOrders().map((order) => order.code);
  forgetButton.hidden = codes.length === 0;
  if (codes.length === 0) {
    showOrders([]);
    return;
  }

  try {
    const orders = await fetchOrders(codes);
    // Update the page only when something changed.
    const newOrders = JSON.stringify([orders, readSaved("readMessages", {})]);
    if (newOrders === shownOrders) return;
    const isFirstTime = shownOrders === "";
    shownOrders = newOrders;
    if (isFirstTime) showOrders(orders);
    else animateChange(() => showOrders(orders));
  } catch (error) {
    console.error(error);
    if (!shownOrders) message.textContent = "Your orders could not be loaded. Trying again soon.";
  }
}

forgetButton.addEventListener("click", () => {
  const saved = getMyOrders();
  saveMyOrders([]);
  shownOrders = "";
  loadOrders();
  showToast("Your list was cleared.", "Undo", () => {
    saveMyOrders(saved);
    loadOrders();
  });
});

// Coming back to this page can show an old copy, so load the orders again.
window.addEventListener("pageshow", loadOrders);
setInterval(loadOrders, REFRESH_SECONDS * 1000);
