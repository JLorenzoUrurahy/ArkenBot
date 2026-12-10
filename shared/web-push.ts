/** Closed-app alerts for a browser or an installed web app, through the browser's own push service. */
export const WEB_PUSH_ROUTE = "/api/web-push";
export const WEB_PUSH_WORKER_PATH = "/web-push-worker.js";
/** The message the worker posts to an open page when its notification is clicked. */
export const WEB_PUSH_OPEN_MESSAGE = "openarkenbot:web-push-open";

/** What a page sends to subscribe this browser, from `PushSubscription.toJSON()` and the person's own switches. */
export interface WebPushSubscribeBody {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** Whether a finished reply alerts on this browser. */
  finished: boolean;
  /** Whether a routine's report alerts on this browser. */
  reports: boolean;
}

export interface WebPushAnswer {
  /** The server's VAPID public key, base64url: the page's `applicationServerKey`. */
  publicKey: string;
  /** The endpoint this session subscribed with, or null. */
  endpoint: string | null;
}

/** What the worker decrypts from one push. */
export interface WebPushMessage {
  title: string;
  body: string;
  tag: string;
  botId: string;
  threadId: string;
}

/** The hosts browsers hand out push endpoints on. Anything else is refused, so a subscription cannot aim this
 * server's requests at another address. */
const PUSH_SERVICE_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9.-]+\.push\.services\.mozilla\.com$/,
  /^[a-z0-9.-]+\.notify\.windows\.com$/,
];

export function webPushEndpoint(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  return PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname)) ? url : null;
}
