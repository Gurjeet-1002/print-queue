// Supabase Edge Function "notify": sends an alert to the owner's phones and computers.
// The database calls it (see alerts.sql). It is not part of the website folder.
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import webpush from "npm:web-push@3.6.7";

const url = Deno.env.get("SUPABASE_URL")!;
// Supabase adds this secret key by itself. It never leaves the function.
const secretKey = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default
  ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(url, secretKey, { auth: { persistSession: false } });

async function callDatabase(name: string, values: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, values);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}

// Returns true if the device no longer accepts notifications.
async function isGone(device: any, text: string, details: any) {
  try {
    const request = webpush.generateRequestDetails(device, text, {
      vapidDetails: { subject: url, publicKey: details.publicKey, privateKey: details.privateKey },
      TTL: 60 * 60, // An offline phone still gets the alert within an hour.
      urgency: "high",
    });
    const response = await fetch(request.endpoint, {
      method: "POST",
      headers: request.headers as Record<string, string>,
      body: request.body,
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) console.error("Push refused:", response.status, await response.text());
    return response.status === 404 || response.status === 410;
  } catch (error) {
    console.error("Push failed:", error);
    return false;
  }
}

Deno.serve(async (request) => {
  const sendKey = request.headers.get("x-send-key") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(sendKey)) return new Response("Not allowed", { status: 401 });

  try {
    const details = await callDatabase("push_details", { p_send_key: sendKey });
    if (!details) return new Response("Not allowed", { status: 401 });

    if (!details.publicKey) {
      const keys = webpush.generateVAPIDKeys();
      await callDatabase("save_push_keys", { p_public_key: keys.publicKey, p_private_key: keys.privateKey });
      return Response.json({ created: "keys" });
    }

    const { text } = await request.json();
    const results = await Promise.all(details.devices.map((device: any) => isGone(device, String(text), details)));
    const gone = details.devices.filter((_: any, index: number) => results[index]).map((device: any) => device.endpoint);
    if (gone.length > 0) await callDatabase("forget_push_devices", { p_endpoints: gone });
    return Response.json({ devices: results.length, removed: gone.length });
  } catch (error) {
    console.error(error);
    return new Response("The alert could not be sent", { status: 500 });
  }
});
