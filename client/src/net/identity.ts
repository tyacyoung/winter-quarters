/**
 * Who this device is to the server: a random key made here once and kept. The server only
 * stores a hash of it, and uses it for one thing, the online rating.
 */

const KEY = "frost-player";

export function playerKey(): string | null {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && /^[A-Za-z0-9_-]{16,64}$/.test(saved)) return saved;
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const fresh = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    // Private browsing: play unrated.
    return null;
  }
}

/** Where the game server's HTTP API lives: the page's own origin unless one is configured. */
export function gameServerHttp(): string {
  const configured = import.meta.env.VITE_GAME_SERVER;
  if (typeof configured === "string" && configured.length > 0) {
    return configured.replace(/^ws/, "http").replace(/\/$/, "");
  }
  return window.location.origin;
}

export interface OnlineRating {
  readonly rating: number;
  readonly games: number;
  readonly wins: number;
}

export async function fetchRating(): Promise<OnlineRating | null> {
  const key = playerKey();
  if (!key) return null;
  try {
    const res = await fetch(`${gameServerHttp()}/rating`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<OnlineRating>;
    if (typeof body.rating !== "number" || typeof body.games !== "number") return null;
    return { rating: body.rating, games: body.games, wins: body.wins ?? 0 };
  } catch {
    return null;
  }
}

const NAME_KEY = "frost-name";

/** What this player wants to be called at an online table. Empty when they have not said. */
export function playerNameChoice(): string {
  try {
    return (localStorage.getItem(NAME_KEY) ?? "").slice(0, 16);
  } catch {
    return "";
  }
}

export function savePlayerName(name: string): string {
  const clean = name.replace(/[<>]/g, "").replace(/\s+/g, " ").trimStart().slice(0, 16);
  try {
    localStorage.setItem(NAME_KEY, clean.trim());
  } catch {
    /* private mode: the name lasts for this visit only */
  }
  return clean;
}
