const find = (selector) => document.querySelector(selector);

const form = find("#order-form");
const fileInput = find("#file");
const fileName = find("#file-name");
const fileMessage = find("#file-message");
const copiesInput = find("#copies");
const priceDetails = find("#price-details");
const priceTotal = find("#price-total");
const formMessage = find("#form-message");
const submitButton = find("#submit-button");
const preview = find("#preview");
const sheet = find("#sheet");
const flipButton = find("#flip-button");
const confirmation = find("#confirmation");
const phoneInput = find("#phone");

const MAX_PAGES = 5000;
const emptyFileName = fileName.innerHTML;

// pdf.js reads the PDF: it counts the pages and draws the preview.
const PDFJS_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/";

// Pages in the chosen PDF. 0 means there is no valid PDF yet.
let pageCount = 0;

// Prices from Supabase, such as prices.bw.single. null until they load.
let prices = null;

// ---------- Read the PDF and count its pages ----------

function showFileMessage(text, isError = false) {
  fileMessage.textContent = text;
  fileMessage.classList.toggle("error", isError);
  // This also stops the form from being sent with a bad file.
  fileInput.setCustomValidity(isError ? text : "");
}

async function openPdf(file) {
  const pdfjs = await import(`${PDFJS_URL}legacy/build/pdf.min.mjs`).catch(() => {
    throw new Error("The PDF reader did not load. Check your internet and refresh.");
  });
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_URL}legacy/build/pdf.worker.min.mjs`;

  try {
    return await pdfjs.getDocument({
      data: await file.arrayBuffer(),
      cMapUrl: `${PDFJS_URL}cmaps/`,
      standardFontDataUrl: `${PDFJS_URL}standard_fonts/`,
      wasmUrl: `${PDFJS_URL}wasm/`,
    }).promise;
  } catch (error) {
    throw new Error(error.name === "PasswordException"
      ? "This PDF has a password. Remove the password and try again."
      : "This PDF can't be read. It may be damaged.");
  }
}

async function readFile() {
  const file = fileInput.files[0];
  pageCount = 0;
  preview.classList.add("is-empty");
  sheet.classList.remove("flipped");
  updateOrder();

  if (!file) {
    fileName.innerHTML = emptyFileName;
    showFileMessage(`PDF only, up to ${MAX_FILE_MB} MB.`);
    return;
  }
  fileName.textContent = file.name;
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    showFileMessage("Please choose a PDF file.", true);
    return;
  }
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    showFileMessage(`This file is larger than ${MAX_FILE_MB} MB.`, true);
    return;
  }

  showFileMessage("Reading your PDF...");
  let pdf;
  try {
    pdf = await openPdf(file);
  } catch (error) {
    if (fileInput.files[0] === file) showFileMessage(error.message, true);
    return;
  }

  // Ignore this result if a different file was chosen in the meantime.
  if (fileInput.files[0] !== file) {
    pdf.loadingTask.destroy();
    return;
  }
  if (pdf.numPages > MAX_PAGES) {
    showFileMessage(`This PDF has more than ${MAX_PAGES} pages.`, true);
    pdf.loadingTask.destroy();
    return;
  }

  pageCount = pdf.numPages;
  showFileMessage(`${countLabel(pageCount, "page", "pages")} found.`);
  updateOrder();
  await drawPreview(pdf, file);
}

// ---------- Print preview ----------

async function drawPage(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber);
  const width = page.getViewport({ scale: 1 }).width;
  const viewport = page.getViewport({ scale: 600 / width });
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

function showPage(target, drawing) {
  target.width = drawing.width;
  target.height = drawing.height;
  target.getContext("2d").drawImage(drawing, 0, 0);
}

async function drawPreview(pdf, file) {
  try {
    const front = await drawPage(pdf, 1);
    const back = pdf.numPages > 1 ? await drawPage(pdf, 2) : null;
    if (fileInput.files[0] !== file) return;

    sheet.style.aspectRatio = `${front.width} / ${front.height}`;
    showPage(find("#front"), front);
    if (back) showPage(find("#back"), back);
    preview.classList.remove("is-empty");
    updateOrder();
  } catch (error) {
    // The order still works without a preview.
    console.error(error);
  } finally {
    pdf.loadingTask.destroy();
  }
}

function updatePreview({ copies, color, sides }) {
  const isDrawn = !preview.classList.contains("is-empty");
  const canFlip = isDrawn && sides === "double";
  preview.classList.toggle("black-and-white", color === "bw");
  if (!canFlip) sheet.classList.remove("flipped");
  flipButton.hidden = !canFlip;

  // Extra sheets appear behind the first one, up to 4.
  const extraSheets = isDrawn ? Math.min(Math.max(copies - 1, 0), 4) : 0;
  find("#stack").dataset.extra = extraSheets;

  const side = sheet.classList.contains("flipped") ? "Back of the first sheet" : "Front of the first sheet";
  find("#preview-text").textContent = isDrawn ? side : "";
}

flipButton.addEventListener("click", () => {
  sheet.classList.toggle("flipped");
  updateOrder();
});

// ---------- Work out the price ----------

async function loadPrices() {
  let rows = [];
  try {
    rows = await fetchPrices();
  } catch (error) {
    console.error(error);
  }
  if (rows.length === 0) {
    formMessage.textContent = "Prices could not be loaded. Check your internet and refresh.";
    return;
  }

  prices = { bw: {}, color: {} };
  for (const row of rows) {
    prices[row.color][row.sides] = row.price;
  }
  updateOrder();
}

function setPrice(details, total) {
  priceDetails.textContent = details;
  countTo(priceTotal, total, "₹");
}

function updatePrice({ copies, color, sides }) {
  const copiesAreValid = Number.isInteger(copies) && copies >= 1 && copies <= MAX_COPIES;

  if (pageCount === 0) {
    setPrice("Choose a PDF to see the price.", 0);
  } else if (!prices) {
    setPrice("The price is not available yet.", 0);
  } else if (!copiesAreValid) {
    setPrice(`Enter between 1 and ${MAX_COPIES} copies.`, 0);
  } else {
    // Double-sided printing puts two pages on one sheet.
    const units = sides === "double" ? Math.ceil(pageCount / 2) : pageCount;
    const unitLabel = sides === "double"
      ? countLabel(units, "sheet", "sheets")
      : countLabel(units, "page", "pages");
    const unitPrice = prices[color][sides];
    setPrice(
      `${unitLabel} × ₹${unitPrice} × ${countLabel(copies, "copy", "copies")}`,
      units * unitPrice * copies,
    );
  }
}

// Shows the price of each colour option for the chosen sides.
function updateOptionPrices(sides) {
  document.querySelectorAll("[data-price]").forEach((label) => {
    const price = prices?.[label.dataset.price][sides];
    label.textContent = price ? `₹${price} per ${sides === "double" ? "sheet" : "page"}` : "";
  });
}

// Refreshes everything that depends on the form.
function updateOrder() {
  // One page can't be printed on two sides.
  const doubleSided = form.querySelector('[value="double"]');
  doubleSided.disabled = pageCount === 1;
  if (pageCount === 1) form.elements.sides.value = "single";
  find("#sides-message").hidden = pageCount !== 1;

  const options = {
    copies: Number(copiesInput.value),
    color: form.elements.color.value,
    sides: form.elements.sides.value,
  };
  find("#fewer").disabled = options.copies <= 1;
  find("#more").disabled = options.copies >= MAX_COPIES;
  updatePrice(options);
  updateOptionPrices(options.sides);
  updatePreview(options);
}

function changeCopies(change) {
  const copies = Math.round(Number(copiesInput.value)) + change;
  copiesInput.value = Math.min(Math.max(copies, 1), MAX_COPIES);
  updateOrder();
}

// ---------- Phone number ----------

// Gives the 10 digits of an Indian mobile number, or "" if it isn't one.
function readPhone() {
  let digits = phoneInput.value.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : "";
}

function checkPhone() {
  const isWrong = phoneInput.value !== "" && !readPhone();
  phoneInput.setCustomValidity(isWrong ? "Enter a 10-digit Indian mobile number." : "");
}

// ---------- Send the order ----------

async function sendOrder() {
  // Read everything first, in case the form changes during the upload.
  const file = fileInput.files[0];
  const order = {
    p_customer_name: form.elements.name.value,
    p_customer_phone: readPhone(),
    p_file_path: `${crypto.randomUUID()}.pdf`,
    p_file_name: file.name,
    p_pages: pageCount,
    p_copies: Number(copiesInput.value),
    p_color: form.elements.color.value,
    p_sides: form.elements.sides.value,
    p_pickup: form.elements.pickup.value,
  };

  await uploadPdf(order.p_file_path, file, (percent) => {
    submitButton.textContent = percent < 100 ? `Sending your PDF: ${percent}%` : "Saving your order...";
  });
  const savedOrder = await placeOrder(order);

  const details = `${countLabel(order.p_pages, "page", "pages")}, ${countLabel(order.p_copies, "copy", "copies")}`;
  return { ...savedOrder, details, pickup: order.p_pickup };
}

// Shows the token if this history step has an order, or the form if not.
function showScreen() {
  const order = history.state?.order;
  find("#order-view").hidden = Boolean(order);
  confirmation.hidden = !order;
  if (!order) return;

  countTo(find("#token"), order.token, "#");
  find("#ticket-details").textContent = order.details;
  find("#final-price").textContent = `₹${order.price}`;
  find("#track-link").href = new URL(`track.html#${order.tracking_code}`, location.href).href;
  find("#next-step").textContent = order.pickup === "shop"
    ? "Tell the counter your token, and they will print it."
    : "The shop will call or message you before printing. Keep your phone near you.";
  window.scrollTo(0, 0);
  confirmation.focus({ preventScroll: true });
}

// ---------- Events ----------

copiesInput.max = MAX_COPIES;
phoneInput.addEventListener("input", checkPhone);
window.addEventListener("popstate", showScreen);
find("#copy-link").addEventListener("click", () => copyText(find("#track-link").href, "Tracking link"));
addTilt(find("#stack"));
find("#fewer").addEventListener("click", () => changeCopies(-1));
find("#more").addEventListener("click", () => changeCopies(1));
fileInput.addEventListener("change", readFile);

const dropzone = find(".dropzone");
fileInput.addEventListener("dragenter", () => dropzone.classList.add("dragging"));
for (const eventName of ["dragleave", "drop"]) {
  fileInput.addEventListener(eventName, () => dropzone.classList.remove("dragging"));
}

form.addEventListener("input", () => {
  if (prices) formMessage.textContent = "";
  updateOrder();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (pageCount === 0) {
    formMessage.textContent = "Please wait until your PDF has been read.";
    return;
  }
  if (!prices) {
    formMessage.textContent = "Prices could not be loaded. Check your internet and refresh.";
    return;
  }

  // Turn the button off so a double click can't create two orders.
  submitButton.disabled = true;
  submitButton.classList.add("loading");
  submitButton.textContent = "Sending your PDF...";
  formMessage.textContent = "";

  try {
    const order = await sendOrder();
    saveMyOrders([{ token: order.token, code: order.tracking_code }, ...getMyOrders()]);
    form.reset();
    readFile();
    // A new history step: Back returns to the form, and Forward shows the token again.
    history.pushState({ order }, "", "#placed");
    showScreen();
  } catch (error) {
    console.error(error);
    // Supabase gives this error when the upload limits are full.
    const isFull = String(error.message).includes("row-level security");
    const hasTooMany = String(error.message).includes("Too many active orders");
    formMessage.textContent = isFull
      ? "The shop can't take more orders right now. Please try again later."
      : hasTooMany
        ? "This number already has 5 active orders. Collect or cancel one first."
        : "Your order could not be sent. Please try again.";
  }

  submitButton.disabled = false;
  submitButton.classList.remove("loading");
  submitButton.textContent = "Place order";
});

// Some browsers keep the chosen file after a refresh, so check it at the start.
readFile();
loadPrices();
showScreen();
