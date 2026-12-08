import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join as joinPath } from "node:path";
import webpush from "web-push";

/** What a browser hands back from `pushManager.subscribe()`. */
export interface PushSubscription {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** Notifications with the same tag replace each other, so a table never stacks up. */
  readonly tag: string;
  readonly url: string;
}

/** Returns "gone" when the browser has dropped the subscription and it should be forgotten. */
export type PushSender = (subscription: PushSubscription, message: PushMessage) => Promise<"sent" | "gone" | "failed">;

/**
 * The push services browsers actually use. A subscription is a URL the server will POST to,
 * so anything else is refused: nobody gets to aim this server at an address of their choosing.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
];

export function parseSubscription(value: unknown): PushSubscription | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const endpoint = record["endpoint"];
  const keys = record["keys"] as Record<string, unknown> | undefined;
  if (typeof endpoint !== "string" || endpoint.length > 1024 || typeof keys !== "object" || keys === null) return null;
  const p256dh = keys["p256dh"];
  const auth = keys["auth"];
  if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 256 || auth.length > 128) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !PUSH_HOSTS.some((host) => host.test(url.hostname))) return null;
  return { endpoint, keys: { p256dh, auth } };
}

interface VapidKeys {
  readonly publicKey: string;
  readonly privateKey: string;
}

/** The server's signing keys for push, made on first boot and kept beside the saved tables. */
function loadVapid(dataDir: string): VapidKeys {
  const file = joinPath(dataDir, "vapid.json");
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as VapidKeys;
    if (typeof saved.publicKey === "string" && typeof saved.privateKey === "string") return saved;
  } catch {
    // Not made yet.
  }
  const keys = webpush.generateVAPIDKeys();
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  return keys;
}

export interface PushService {
  readonly publicKey: string;
  readonly send: PushSender;
}

export function createPushService(dataDir: string, contact: string): PushService {
  const keys = loadVapid(dataDir);
  const send: PushSender = async (subscription, message) => {
    try {
      await webpush.sendNotification(subscription, JSON.stringify(message), {
        TTL: 60 * 60 * 12,
        urgency: "normal",
        vapidDetails: { subject: contact, publicKey: keys.publicKey, privateKey: keys.privateKey },
      });
      return "sent";
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) return "gone";
      console.error("push failed", status ?? error);
      return "failed";
    }
  };
  return { publicKey: keys.publicKey, send };
}
