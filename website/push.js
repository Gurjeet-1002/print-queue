// Phone notifications for the shop owner. They also arrive when the dashboard is closed.

const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function getPushDevice() {
  const worker = await navigator.serviceWorker.getRegistration();
  return await worker?.pushManager.getSubscription() ?? null;
}

async function callDatabase(name, values) {
  const { data, error } = await db.rpc(name, values);
  if (error) throw error;
  return data;
}

async function turnOnPush() {
  await navigator.serviceWorker.register("sw.js");
  const worker = await navigator.serviceWorker.ready;
  const key = await callDatabase("push_public_key");
  if (!key) throw new Error("The push key is missing. Set up the function notify first.");

  const device = await worker.pushManager.getSubscription()
    ?? await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = device.toJSON();
  await callDatabase("save_push_device", { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth });
  pushIsOn = true;
}

async function turnOffPush() {
  pushIsOn = false;
  const device = await getPushDevice();
  if (!device) return;
  await device.unsubscribe();
  await callDatabase("remove_push_device", { p_endpoint: device.endpoint });
}

// Runs when the owner clicks the alerts button.
async function changePush(isOn) {
  if (!canPush) {
    const isApplePhone = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    if (isOn) {
      showToast(isApplePhone
        ? "For notifications on iPhone, tap Share, then Add to Home Screen, and open Print Queue from there."
        : "This browser has no phone notifications. The sound works while the dashboard is open.");
    }
    return;
  }

  try {
    if (!isOn) {
      await turnOffPush();
      showToast("Alerts are off on this device.");
    } else if (Notification.permission !== "granted") {
      showToast("Notifications are blocked. Allow them for this website in your browser settings.");
    } else {
      await turnOnPush();
      await callDatabase("send_test_push");
      showToast("Alerts are on. A test notification is on its way.");
    }
  } catch (error) {
    console.error(error);
    showToast(isOn
      ? "Phone notifications could not be turned on. The sound still works while the dashboard is open."
      : "Alerts could not be turned off completely. Please try again.");
  }
}

// Runs when the dashboard opens, because a browser can replace its push address.
async function refreshPush() {
  if (!canPush || !alertsAreOn() || Notification.permission !== "granted") return;
  try {
    await turnOnPush();
  } catch (error) {
    console.error(error);
  }
}

// After logging out, this device must not get the shop's alerts.
async function stopPushOnLogout() {
  if (!canPush) return;
  try {
    await turnOffPush();
  } catch (error) {
    console.error(error);
  }
}
