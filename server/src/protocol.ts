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
import type { FogBand } from "./fog.js";

export interface PublicSeat {
  readonly playerId: PlayerId;
  readonly faction: string;
  readonly controlledBy: "human" | "bot";
  readonly connected: boolean;
  /** Whether this seat has locked orders this round. The orders themselves stay hidden. */
  readonly locked: boolean;
  /** A Friends seat being held for a commander who is not connected right now. */
  readonly away: boolean;
  /** They have been away long enough that anyone may ask the AI to play this round for them. */
  readonly coverable: boolean;
  /** Online rating of whoever sits here, when their device has identified itself. */
  readonly rating: number | null;
  /** Cards in hand. Everyone at the table can see them. */
  readonly cards: readonly CardId[];
  /** What this commander calls themselves, when they have said. */
  readonly name?: string;
  /** Spies went out last round: this commander sees through the fog this round. */
  readonly spies?: boolean;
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

/**
 * One player's view of the table. `yourOrders` is only that player's lock.
 * Other seats expose locked/connected, never their reinforcements or marches.
 */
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
  readonly seats: readonly PublicSeat[];
  /** The next card to be dealt and the round at whose end it arrives, when that is public. */
  readonly nextCard: { readonly round: number; readonly card: CardId } | null;
  readonly territories: readonly VisibleTerritoryWire[];
  readonly activeHazards: readonly Hazard[];
  readonly forecastHazards: readonly Hazard[];
  readonly winnerId: PlayerId | null;
  /** Present for the dispatch beat. Empty while planning. */
  readonly events: readonly DispatchEvent[];
  /** The end-of-war recap, once the war is decided. */
  readonly recap: MatchRecap | null;
  /** Seats that have asked for a rematch after the war. */
  readonly rematchVotes: readonly PlayerId[];
  /** Once the war is decided: how it moved your online rating, if the table was rated. */
  readonly ratingChange: { readonly before: number; readonly after: number } | null;
  /** This seat will get a push notification when the table needs its commander. */
  readonly notifying: boolean;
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
  /** Sit down at the one open table that everyone shares. */
  | { readonly type: "join_open" }
  /** What to call this commander at the table. An empty name clears it. */
  | { readonly type: "name"; readonly name: string }
  /** Deal a war to everyone waiting at the open table. Anyone there may send it. */
  | { readonly type: "start_open"; readonly mapId: string; readonly mutators?: Partial<Mutators> }
  | { readonly type: "lock_orders"; readonly orders: unknown }
  | { readonly type: "resume"; readonly token: string }
  /** Give the seat up on purpose. A dropped socket is not a leave. */
  | { readonly type: "leave" }
  /** Ask the AI to play for a commander who has been away a while. */
  | { readonly type: "cover"; readonly playerId: string }
  | { readonly type: "emote"; readonly emote: Emote }
  /** Say who this device is (a random key it keeps), so its games count toward a rating. */
  | { readonly type: "identify"; readonly key: string }
  /** Register or clear (null) the push subscription for this device's seat. */
  | { readonly type: "push"; readonly subscription: unknown }
  /** After the war: play again with the same table. Starts once everyone still here asks. */
  | { readonly type: "rematch" };

export type ServerMessage =
  | PlayerView
  | {
      readonly type: "queued";
      readonly mapId: string;
      readonly waiting: number;
      readonly needed: number;
      /** Seconds remaining before the match starts; null while still filling seats. */
      readonly countdown: number | null;
    }
  | {
      readonly type: "room";
      readonly code: string;
      readonly mapId: string;
      readonly playerCount: number;
      readonly seated: number;
      /** The shared open table: no code, and anyone waiting can start the war. */
      readonly open?: boolean;
      /** Open table: what each waiting commander calls themselves, in seating order. */
      readonly names?: readonly (string | null)[];
      /** Seconds remaining before the match starts; null while still filling seats. */
      readonly countdown: number | null;
    }
  | { readonly type: "emote"; readonly playerId: PlayerId; readonly emote: Emote; readonly at: number }
  | { readonly type: "error"; readonly message: string };
