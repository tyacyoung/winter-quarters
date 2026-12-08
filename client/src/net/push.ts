/**
 * Push notifications for wars that run over days: "your orders are needed" when a round
 * opens while Frost is closed. The browser holds the subscription; the server keeps a copy
 * on this device's seat.
 */

import { gameServerHttp } from "./identity";

const WANT_KEY = "frost-notify";

/**
 * - unsupported: this browser cannot do it at all
 * - install: an iPhone or iPad, where it only works once Frost is on the Home Screen
 * - blocked: the player said no in the browser's own prompt
 * - off / on: available, and whether it is in use
 */
export type PushState = "unsupported" | "install" | "blocked" | "off" | "on";

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function wanted(): boolean {
  try {
    return localStorage.getItem(WANT_KEY) === "1";
  } catch {
    return false;
  }
}

function setWanted(value: boolean): void {
  try {
    localStorage.setItem(WANT_KEY, value ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
}

export function pushState(): PushState {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!supported) return isIos() && !isStandalone() ? "install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && wanted() ? "on" : "off";
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** The subscription to hand the server, if notifications are on. Never prompts. */
export async function currentSubscription(): Promise<PushSubscriptionJSON | null> {
  if (pushState() !== "on") return null;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    return subscription ? subscription.toJSON() : null;
  } catch {
    return null;
  }
}

/** Ask the browser's permission and subscribe. Must be called from a tap. */
export async function enablePush(): Promise<PushSubscriptionJSON | null> {
  if (pushState() === "unsupported" || pushState() === "install") return null;
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return null;
  try {
    const res = await fetch(`${gameServerHttp()}/push/key`);
    const body = (await res.json()) as { key?: string | null };
    if (!body.key) return null;
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(body.key),
      }));
    setWanted(true);
    return subscription.toJSON();
  } catch {
    return null;
  }
}

export function disablePush(): void {
  setWanted(false);
}

// --- Installing to the home screen ---------------------------------------------------

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let installEvent: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installEvent = event as InstallPromptEvent;
    for (const listener of installListeners) listener();
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    for (const listener of installListeners) listener();
  });
}

/**
 * - prompt: the browser will show its own install dialog when asked
 * - ios: Safari on an iPhone or iPad, where the player has to use the Share menu
 * - none: already installed, or this browser does not offer it
 */
export type InstallState = "prompt" | "ios" | "none";

export function installState(): InstallState {
  if (isStandalone()) return "none";
  if (installEvent) return "prompt";
  return isIos() ? "ios" : "none";
}

export function onInstallChange(listener: () => void): () => void {
  installListeners.add(listener);
  return () => installListeners.delete(listener);
}

export async function promptInstall(): Promise<boolean> {
  const event = installEvent;
  if (!event) return false;
  await event.prompt();
  const choice = await event.userChoice;
  installEvent = null;
  for (const listener of installListeners) listener();
  return choice.outcome === "accepted";
}
