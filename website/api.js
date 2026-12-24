// The customer pages talk to Supabase from here, without any extra library.

const REQUEST_HEADERS = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
};

async function callSupabase(path, body) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: { ...REQUEST_HEADERS, ...(body && { "Content-Type": "application/json" }) },
    body: body && JSON.stringify(body),
    // Give up after 15 seconds, so a page never waits forever.
    signal: AbortSignal.timeout(15000),
  });

  if (response.status === 204) return null; // Saved, with nothing to send back.
  const result = await response.json();
  if (!response.ok) throw new Error(result.message);
  return result;
}

const fetchPrices = () => callSupabase("prices?select=color,sides,price");
const placeOrder = (order) => callSupabase("rpc/place_order", order);

// Gives the order with its chat, or null if no order has this code.
const fetchOrder = (code) => callSupabase("rpc/track_order", { p_code: code });
const fetchOrders = (codes) => callSupabase("rpc/track_orders", { p_codes: codes });
const sendMessage = (code, text) => callSupabase("rpc/send_message", { p_code: code, p_body: text });
const cancelOrder = (code) => callSupabase("rpc/cancel_order", { p_code: code });

// Uses the older XMLHttpRequest, because fetch can't report upload progress.
function uploadPdf(path, file, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `${SUPABASE_URL}/storage/v1/object/documents/${path}`);
    for (const [name, value] of Object.entries(REQUEST_HEADERS)) {
      request.setRequestHeader(name, value);
    }
    request.setRequestHeader("Content-Type", "application/pdf");
    request.timeout = 300000;

    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    });
    request.addEventListener("load", () => {
      if (request.status === 200) resolve();
      else reject(new Error(request.responseText));
    });
    request.addEventListener("error", () => reject(new Error("The upload failed")));
    request.addEventListener("timeout", () => reject(new Error("The upload took too long")));
    request.send(file);
  });
}
