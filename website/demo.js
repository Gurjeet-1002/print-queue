// Sample data for the demo dashboard. It takes the place of Supabase, so
// dashboard.js runs unchanged and nothing is sent to the real shop.

const SUPABASE_URL = "";
const SUPABASE_KEY = "";

// ---------- Keep the demo separate from the real dashboard ----------

// Alert settings and read messages stay in memory. Only the theme is saved.
const demoMemory = new Map();
const { getItem, setItem } = Storage.prototype;
Storage.prototype.getItem = function (key) {
  return key === "theme" ? getItem.call(this, key) : demoMemory.get(key) ?? null;
};
Storage.prototype.setItem = function (key, value) {
  if (key === "theme") setItem.call(this, key, value);
  else demoMemory.set(key, String(value));
};

// The demo has sound, but never asks for permission to send notifications.
Object.defineProperty(window, "Notification", { value: undefined });
const refreshPush = () => {};
const stopPushOnLogout = () => {};
const changePush = (isOn) => {
  showToast(isOn ? "Sound is on for the demo. The real dashboard also sends phone notifications." : "Sound is off.");
};

// The phone numbers are invented, so Call and WhatsApp only explain what they do.
document.addEventListener("click", (event) => {
  const link = event.target.closest('[data-action="call"], [data-action="whatsapp"]');
  if (!link) return;
  event.preventDefault();
  event.stopPropagation();
  showToast(link.dataset.action === "call"
    ? "In the real dashboard, this calls the customer."
    : "In the real dashboard, this opens a WhatsApp chat with the customer.");
}, true);

// ---------- Sample orders ----------

const MINUTE = 60 * 1000;
const minutesAgo = (minutes) => new Date(Date.now() - minutes * MINUTE).toISOString();
const midnight = new Date().setHours(0, 0, 0, 0);
let lastMessageId = 0;

const createMessage = (sender, body, minutes = 0) => ({
  id: ++lastMessageId, sender, body, created_at: minutesAgo(minutes),
});

function createOrder(token, name, file, pages, copies, color, sides, price, details) {
  return {
    id: crypto.randomUUID(), token, customer_name: name, customer_phone: `00000${10000 + token}`,
    missed_before: 0, file_path: file, file_name: file, pages, copies, color, sides, price,
    pickup: "shop", status: "new", created_at: minutesAgo(0), finished_at: null, messages: [], ...details,
  };
}

// Finished orders always count as today, even just after midnight.
const finished = (status, minutes) => ({
  status,
  created_at: minutesAgo(minutes + 25),
  finished_at: new Date(Math.max(midnight, Date.now() - minutes * MINUTE)).toISOString(),
});

const demoOrders = [
  createOrder(34, "Anita", "assignment.pdf", 10, 1, "bw", "single", 20, finished("collected", 95)),
  createOrder(35, "Dev", "timetable.pdf", 1, 1, "color", "single", 10, finished("cancelled", 80)),
  createOrder(36, "Farhan", "poster.pdf", 1, 3, "color", "single", 30, finished("missed", 60)),
  createOrder(37, "Isha", "thesis-chapter.pdf", 32, 1, "bw", "double", 48, finished("collected", 40)),
  createOrder(38, "Rohan", "resume.pdf", 2, 3, "bw", "single", 12, { status: "ready", created_at: minutesAgo(22) }),
  createOrder(39, "Zoya", "lab-manual.pdf", 12, 1, "bw", "double", 18, {
    status: "printing", pickup: "later", created_at: minutesAgo(15),
    messages: [
      createMessage("owner", "When will you collect your print?", 13),
      createMessage("customer", "Today at 5 pm.", 12),
    ],
  }),
  createOrder(40, "Kabir", "project-report.pdf", 24, 1, "bw", "double", 36, {
    pickup: "later", missed_before: 1, created_at: minutesAgo(8),
    messages: [createMessage("customer", "Please print it, I will collect it today.", 6)],
  }),
  createOrder(41, "Meera", "admit-card.pdf", 1, 2, "color", "single", 20, { created_at: minutesAgo(3) }),
];

// ---------- Sample PDFs ----------

function createPdf(order) {
  const parts = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const pageIds = [];
  for (let page = 1; page <= order.pages; page++) {
    const text = `BT /F1 26 Tf 60 760 Td (${order.file_name}) Tj /F1 14 Tf 0 -36 Td `
      + `(Sample page ${page} of ${order.pages} for the Print Queue demo) Tj ET`;
    pageIds.push(`${parts.length + 1} 0 R`);
    parts.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${parts.length + 2} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    );
  }
  parts[1] = `<< /Type /Pages /Kids [${pageIds.join(" ")}] /Count ${order.pages} >>`;

  // A PDF ends with a table that says where each part starts.
  let pdf = "%PDF-1.4\n";
  const starts = parts.map((part, index) => {
    const start = pdf.length;
    pdf += `${index + 1} 0 obj\n${part}\nendobj\n`;
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  const tableStart = pdf.length;
  pdf += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${starts.join("")}`
    + `trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${tableStart}\n%%EOF`;
  return new Blob([pdf], { type: "application/pdf" });
}

// ---------- The pretend database ----------

let tellDashboard = () => {}; // Set by dashboard.js, like Supabase live updates.

function addMessage(orderId, sender, body) {
  const order = demoOrders.find((item) => item.id === orderId);
  if (!order || !["new", "printing", "ready"].includes(order.status)) return;
  order.messages.push(createMessage(sender, body));
}

// Understands only the questions that dashboard.js asks.
function createQuery(table) {
  const filters = [];
  let changes, newRow, sortBy;
  const query = {
    select: () => query,
    limit: () => query,
    order: (column) => { sortBy = column; return query; },
    in: (column, values) => { filters.push((row) => values.includes(row[column])); return query; },
    eq: (column, value) => { filters.push((row) => row[column] === value); return query; },
    gte: (column, value) => { filters.push((row) => row[column] >= value); return query; },
    update: (values) => { changes = values; return query; },
    insert: (row) => { newRow = row; return query; },
    then: (resolve) => resolve(run()),
  };

  function run() {
    if (table === "messages") {
      addMessage(newRow.order_id, newRow.sender, newRow.body);
      setTimeout(() => {
        addMessage(newRow.order_id, "customer", "Okay, thank you!");
        tellDashboard();
      }, 2500);
      return { data: null, error: null };
    }
    const rows = demoOrders.filter((row) => filters.every((matches) => matches(row)));
    if (changes) {
      const isFinished = ["collected", "cancelled", "missed"].includes(changes.status);
      rows.forEach((row) => Object.assign(row, changes, { finished_at: isFinished ? minutesAgo(0) : null }));
    }
    if (sortBy === "token") rows.sort((a, b) => a.token - b.token);
    if (sortBy === "finished_at") rows.sort((a, b) => b.finished_at.localeCompare(a.finished_at));
    return { data: structuredClone(rows), error: null };
  }
  return query;
}

window.supabase = {
  createClient: () => ({
    from: createQuery,
    rpc: async (name) => ({ data: name === "is_owner" ? true : [], error: null }),
    channel: () => {
      const channel = {
        on: (type, options, reload) => { tellDashboard = reload; return channel; },
        subscribe: () => { startStory(); return channel; },
      };
      return channel;
    },
    removeAllChannels: async () => {},
    auth: {
      getSession: async () => ({ data: { session: {} } }),
      // The "Restart demo" button. The page reloads before any login can show.
      signOut: () => {
        history.replaceState(null, "");
        location.reload();
        return new Promise(() => {});
      },
    },
    storage: {
      from: () => ({
        download: async (path) => ({ data: createPdf(demoOrders.find((order) => order.file_path === path)), error: null }),
        remove: async () => ({ error: null }),
      }),
    },
  }),
};

// ---------- What happens while the visitor watches ----------

function startStory() {
  setTimeout(() => {
    demoOrders.push(createOrder(42, "Asha", "physics-notes.pdf", 4, 1, "bw", "single", 8));
    tellDashboard();
  }, 10000);
  setTimeout(() => {
    const { id } = demoOrders.find((order) => order.customer_name === "Asha");
    addMessage(id, "customer", "Can I collect it in ten minutes?");
    tellDashboard();
  }, 30000);
}
