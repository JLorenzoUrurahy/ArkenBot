import { api } from "@/state/api";
import { WEB_PUSH_ROUTE, WEB_PUSH_WORKER_PATH, type WebPushAnswer, type WebPushSubscribeBody } from "../../shared/web-push";
import { finishedNotificationsEnabled, reportNotificationsEnabled } from "./notification-preferences";
import { MESSENGER_PAGE, onMessengerPage } from "@/message/messenger-page";

/** `needs-install`: an iPhone or iPad gives a site push only once it is on the Home Screen. */
export type WebPushSupport = "ready" | "needs-install" | "unsupported";

export function webPushSupport(): WebPushSupport {
  if (typeof window === "undefined" || window.ogb) return "unsupported";
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && typeof Notification !== "undefined") return "ready";
  const touchApple = typeof navigator !== "undefined" && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1));
  const installed = typeof navigator !== "undefined" && (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return touchApple && !installed ? "needs-install" : "unsupported";
}

const keyBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));

const sameKey = (subscription: PushSubscription, publicKey: string) => {
  const current = subscription.options.applicationServerKey;
  if (!current) return false;
  const wanted = keyBytes(publicKey);
  const held = new Uint8Array(current);
  return held.length === wanted.length && held.every((byte, index) => byte === wanted[index]);
};

function subscribeBody(subscription: PushSubscription): WebPushSubscribeBody | null {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, finished: finishedNotificationsEnabled(), reports: reportNotificationsEnabled() };
}

/** The installed app this page is: the full app or the messenger, each with its own registration and alerts. */
const pushScope = () => (onMessengerPage() ? MESSENGER_PAGE : "/");

async function ownRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  const scope = new URL(pushScope(), location.origin).href;
  const registration = await navigator.serviceWorker.getRegistration(scope);
  return registration?.scope === scope ? registration : undefined;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  return (await (await ownRegistration())?.pushManager.getSubscription()) ?? null;
}

/** Whether this browser gets closed-app alerts from this server now. */
export async function webPushOn(): Promise<boolean> {
  if (webPushSupport() !== "ready" || Notification.permission !== "granted") return false;
  try {
    const subscription = await currentSubscription();
    if (!subscription) return false;
    return (await api<WebPushAnswer>(WEB_PUSH_ROUTE)).endpoint === subscription.endpoint;
  } catch {
    return false;
  }
}

/** Subscribes with the server's current key, replacing a subscription made with an older one, and tells the server. */
async function register(registration: ServiceWorkerRegistration): Promise<boolean> {
  const { publicKey } = await api<WebPushAnswer>(WEB_PUSH_ROUTE);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription, publicKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const body = subscribeBody(subscription);
  if (!body) return false;
  await api<WebPushAnswer>(WEB_PUSH_ROUTE, { method: "PUT", body: JSON.stringify(body) });
  return true;
}

/** Call from the click. Resolves to whether alerts are on; false when the person or the browser said no. */
export async function enableWebPush(): Promise<boolean> {
  if (webPushSupport() !== "ready") return false;
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (permission !== "granted") return false;
  const registration = await navigator.serviceWorker.register(WEB_PUSH_WORKER_PATH, { scope: pushScope() });
  await navigator.serviceWorker.ready;
  return register(registration);
}

export async function disableWebPush(): Promise<void> {
  if (webPushSupport() !== "ready") return;
  await (await currentSubscription())?.unsubscribe();
  await api<WebPushAnswer>(WEB_PUSH_ROUTE, { method: "DELETE" });
}

/** Sends the server this browser's subscription again: after signing in anew, or when one of its switches changed. */
export async function refreshWebPush(): Promise<void> {
  if (webPushSupport() !== "ready" || Notification.permission !== "granted") return;
  const registration = await ownRegistration();
  if (registration && (await registration.pushManager.getSubscription())) await register(registration);
}
