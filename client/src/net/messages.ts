import type {
  CardId,
  CuratedMapId,
  DispatchEvent,
  Emote,
  Hazard,
  MatchRecap,
  MapPingKind,
  Mutators,
  PlayerId,
  TerritoryId,
  TurnOrderPayload,
  VictoryMode,
} from "@winter-quarters/core-sim";

export type FogBand = "low" | "med" | "high";

export interface PublicSeat {
  readonly playerId: PlayerId;
  readonly faction: string;
  readonly controlledBy: "human" | "bot";
  readonly connected: boolean;
  readonly locked: boolean;
  /** A Friends seat being held for a commander who is not connected right now. */
  readonly away?: boolean;
  /** Away long enough that anyone may ask the AI to play this round for them. */
  readonly coverable?: boolean;
  /** Online rating of whoever sits here, when their device has identified itself. */
  readonly rating?: number | null;
  /** Cards in hand. Everyone at the table can see them. */
  readonly cards?: readonly CardId[];
  readonly spies?: boolean;
  /** What this commander calls themselves, when they have said. */
  readonly name?: string;
}

export interface PublicPing {
  readonly playerId: PlayerId;
  readonly kind: MapPingKind;
  readonly territoryId: TerritoryId;
}

export interface VisibleTerritoryWire {
  readonly territoryId: TerritoryId;
  readonly ownerId: PlayerId | null;
  readonly isEntrenched: boolean;
  readonly troopCount: number | null;
  readonly fog: FogBand | null;
}

/** One seat's view. Other players' orders are never on this object. */
export interface PlayerView {
  readonly type: "state";
  readonly phase: "planning" | "dispatch";
  readonly matchId: string;
  readonly mapId: CuratedMapId;
  readonly victoryMode: VictoryMode;
  readonly mutators: Mutators;
  readonly you: PlayerId;
  readonly token: string;
  readonly roundNumber: number;
  readonly income: number;
  readonly deadline: number | null;
  readonly graceUntil: number | null;
  readonly yourOrders: TurnOrderPayload | null;
  readonly publicPings: readonly PublicPing[];
  /** The next card to be dealt and the round at whose end it arrives, when that is public. */
  readonly nextCard?: { readonly round: number; readonly card: CardId } | null;
  readonly seats: readonly PublicSeat[];
  readonly territories: readonly VisibleTerritoryWire[];
  readonly activeHazards: readonly Hazard[];
  readonly forecastHazards: readonly Hazard[];
  readonly winnerId: PlayerId | null;
  readonly events: readonly DispatchEvent[];
  /** The end-of-war recap, once the war is decided. Older servers omit it. */
  readonly recap?: MatchRecap | null;
  /** Seats that have asked for a rematch after the war. */
  readonly rematchVotes?: readonly PlayerId[];
  /** Once the war is decided: how it moved your online rating, if the table was rated. */
  readonly ratingChange?: { readonly before: number; readonly after: number } | null;
  /** This seat will get a push notification when the table needs its commander. */
  readonly notifying?: boolean;
}

export type ClientMessage =
  | { readonly type: "quick_play"; readonly mapId: string }
  | {
      readonly type: "create_room";
      readonly mapId: string;
      readonly playerCount: number;
      readonly mutators?: Partial<Mutators>;
      readonly mode?: "async" | "live";
    }
  | { readonly type: "join_room"; readonly code: string }
  | { readonly type: "join_open" }
  | { readonly type: "name"; readonly name: string }
  | { readonly type: "start_open"; readonly mapId: string; readonly mutators?: Partial<Mutators> }
  | { readonly type: "lock_orders"; readonly orders: unknown }
  | { readonly type: "resume"; readonly token: string }
  /** Give the seat up on purpose. A dropped socket is not a leave. */
  | { readonly type: "leave" }
  | { readonly type: "cover"; readonly playerId: PlayerId }
  | { readonly type: "emote"; readonly emote: Emote }
  | { readonly type: "identify"; readonly key: string }
  | { readonly type: "push"; readonly subscription: unknown }
  | { readonly type: "rematch" };

export type ServerMessage =
  | PlayerView
  | {
      readonly type: "queued";
      readonly mapId: string;
      readonly waiting: number;
      readonly needed: number;
      /** Seconds until the war is dealt; null while seats are still filling. */
      readonly countdown?: number | null;
    }
  | {
      readonly type: "room";
      readonly code: string;
      readonly mapId: string;
      readonly playerCount: number;
      readonly seated: number;
      /** The shared open table: no code, and anyone waiting can start the war. */
      readonly open?: boolean;
      readonly names?: readonly (string | null)[];
      /** Seconds until the war is dealt; null while seats are still filling. */
      readonly countdown?: number | null;
    }
  | { readonly type: "emote"; readonly playerId: PlayerId; readonly emote: Emote; readonly at: number }
  | { readonly type: "error"; readonly message: string };

const SERVER_TYPES = new Set(["state", "queued", "room", "emote", "error"]);

export function parseServerMessage(raw: unknown): ServerMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const type = (raw as { type?: unknown }).type;
  if (typeof type !== "string" || !SERVER_TYPES.has(type)) return null;
  return raw as ServerMessage;
}

export function gameServerWs(): string {
  const configured = import.meta.env.VITE_GAME_SERVER;
  if (typeof configured === "string" && configured.length > 0) {
    if (configured.startsWith("http://")) return `ws://${configured.slice("http://".length)}`;
    if (configured.startsWith("https://")) return `wss://${configured.slice("https://".length)}`;
    return configured;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  // Vite dev stays on the local game port. The production bundle is served by
  // that same process, so the socket uses the page origin (one deploy URL).
  if (import.meta.env.DEV) return `${proto}//127.0.0.1:8787`;
  return `${proto}//${window.location.host}`;
}
