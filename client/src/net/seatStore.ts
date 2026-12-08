const SEAT_KEY = "wq-seat";

interface StoredSeat {
  readonly token: string;
  /** The Friends room code, kept so the header still shows it after a reconnect. */
  readonly code: string | null;
}

function loadSeat(): StoredSeat | null {
  try {
    const raw = localStorage.getItem(SEAT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; code?: unknown };
    if (typeof parsed.token !== "string" || parsed.token.length === 0) return null;
    return { token: parsed.token, code: typeof parsed.code === "string" && parsed.code ? parsed.code : null };
  } catch {
    return null;
  }
}

export function loadSeatToken(): string | null {
  return loadSeat()?.token ?? null;
}

export function loadSeatCode(): string | null {
  return loadSeat()?.code ?? null;
}

export function saveSeatToken(token: string, code: string | null): void {
  try {
    localStorage.setItem(SEAT_KEY, JSON.stringify({ token, code }));
  } catch {
    // Private browsing can refuse storage; the table still works, it just cannot be rejoined.
  }
}

export function clearSeatToken(): void {
  try {
    localStorage.removeItem(SEAT_KEY);
  } catch {
    // Nothing stored, nothing to clear.
  }
}
