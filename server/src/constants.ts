/** Live Quick Play planning window from the game design (35 seconds). */
export const QUICK_PLAY_MS = 35_000;

/**
 * Extra time after the clock hits zero. Orders that arrive in this window
 * still count, so a slow mobile connection does not drop a last-second lock.
 */
export const GRACE_MS = 2_000;

/**
 * How long an Async Friends table holds a seat for a commander who is not connected before
 * the AI takes it for good. Friends tables have no clock: a war can be played a round at a
 * time over several days, so closing the tab must not cost anybody their seat.
 */
export const FRIENDS_RECONNECT_MS = 72 * 60 * 60 * 1000;

/**
 * Once a Friends commander has been away this long, anyone else at the table may ask the AI
 * to cover the seat so the round can go on. The commander takes it back when they return.
 */
export const FRIENDS_COVER_AFTER_MS = 60_000;

/** Tables nobody has touched for this long are forgotten. */
export const FRIENDS_TABLE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const LIVE_TABLE_TTL_MS = 10 * 60 * 1000;
export const FINISHED_TABLE_TTL_MS = 60 * 60 * 1000;
export const EMPTY_ROOM_TTL_MS = 24 * 60 * 60 * 1000;

/** Visible 3-2-1 countdown after a multiplayer table fills, before planning opens. */
export const MATCH_START_COUNTDOWN_MS = 3_000;

/** Async Friends invite codes are four unambiguous characters. */
export const ROOM_CODE_LENGTH = 4;

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";


/** Minimum gap between one seat's emotes. */
export const EMOTE_COOLDOWN_MS = 1_200;
