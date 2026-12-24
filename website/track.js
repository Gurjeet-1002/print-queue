const find = (selector) => document.querySelector(selector);

const trackMessage = find("#track-message");
const timelineSteps = [...document.querySelectorAll("#timeline li")];
const cancelButton = find("#cancel-button");

const MESSAGES = {
  new: "The shop has your order.",
  printing: "Your document is being printed now.",
  ready: "Your document is ready. Show your token and pay at the counter.",
  collected: "This order is complete. Thank you.",
  cancelled: "This order was cancelled.",
  missed: "This print was not collected. Please contact the shop.",
};

const REFRESH_SECONDS = 10;

// The tracking code is the part of the link after "#".
const code = location.hash.slice(1);
let lastOrder = null;
let isLoading = false;

function showOrder(order) {
  const { status } = order;
  const isFinished = FINISHED_STATUSES.includes(status);

  document.title = `${STATUS_LABELS[status]}: order #${order.token}`;
  countTo(find("#track-token"), order.token, "#");
  find("#track-price").textContent = `₹${order.price}`;
  find("#track-details").textContent =
    `${order.file_name}, ${countLabel(order.pages, "page", "pages")}, ${countLabel(order.copies, "copy", "copies")}`;
  if (status !== lastOrder?.status) showBadge(find("#track-status"), status);

  // Steps before the current one are done. A collected order has finished them all.
  find("#timeline").hidden = status === "cancelled" || status === "missed";
  const current = status === "collected"
    ? timelineSteps.length
    : timelineSteps.findIndex((step) => step.dataset.step === status);
  timelineSteps.forEach((step, index) => {
    step.classList.toggle("done", index < current);
    step.classList.toggle("current", index === current);
    if (index === current) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });

  const isOnHold = status === "new" && order.pickup === "later";
  trackMessage.textContent = isOnHold
    ? "The shop has your order. They will call or message you before printing, so nothing is wasted."
    : MESSAGES[status];
  find("#track-total").hidden = isFinished;
  find("#track-actions").hidden = isFinished;
  cancelButton.hidden = status !== "new";
  find("#track-result").hidden = false;

  // A finished order keeps its chat, but nobody can write in it.
  find("#chat").hidden = isFinished && order.messages.length === 0;
  find("#chat-form").hidden = isFinished;
  find("#chat-empty").hidden = order.messages.length > 0 || isFinished;
  showChat(find("#chat-list"), order.messages, "customer");
}

function announceChanges(order) {
  if (order.status !== lastOrder.status) {
    alertVisitor(`Order #${order.token}: ${STATUS_LABELS[order.status]}`, MESSAGES[order.status]);
    return;
  }
  const reply = order.messages.slice(lastOrder.messages.length).findLast((message) => message.sender === "owner");
  if (reply) alertVisitor("Message from the shop", reply.body);
}

async function loadOrder() {
  if (isLoading) return;
  isLoading = true;
  try {
    const order = await fetchOrder(code);
    if (!order) {
      trackMessage.textContent = "No order was found for this link.";
      clearInterval(timer);
    } else {
      showOrder(order);
      if (lastOrder) announceChanges(order);
      lastOrder = order;
      markRead(code, Math.max(0, ...order.messages.map((message) => message.id)));
      if (FINISHED_STATUSES.includes(order.status)) clearInterval(timer);
    }
  } catch (error) {
    console.error(error);
    // Keep showing the last known status if there is one.
    if (!lastOrder) trackMessage.textContent = "The status could not be loaded. Trying again soon.";
  }
  isLoading = false;
}

setUpAlertsButton(find("#alerts-button"));
setUpChatForm(find("#chat-form"), async (text) => {
  await sendMessage(code, text);
  loadOrder();
});

cancelButton.addEventListener("click", async () => {
  const isSure = await askQuestion({
    title: "Cancel this order?",
    text: "The shop will not print it.",
    button: "Cancel order",
    isDanger: true,
  });
  if (!isSure) return;
  try {
    const isCancelled = await cancelOrder(code);
    if (!isCancelled) showToast("Printing has already started. Please message the shop.");
  } catch (error) {
    console.error(error);
    showToast("The order could not be cancelled. Please try again.");
  }
  loadOrder();
});

window.addEventListener("hashchange", () => location.reload());

const timer = setInterval(loadOrder, REFRESH_SECONDS * 1000);
if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(code)) {
  loadOrder();
} else {
  clearInterval(timer);
  trackMessage.textContent = "This tracking link is not complete. Open the full link you got with your order.";
}
