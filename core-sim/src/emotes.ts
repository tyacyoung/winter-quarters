/** Quick reactions a commander can flash to the table in online play. */
export const EMOTES = ["salute", "laugh", "wow", "ouch", "angry", "think", "handshake", "gg"] as const;
export type Emote = (typeof EMOTES)[number];

export function isEmote(value: unknown): value is Emote {
  return typeof value === "string" && (EMOTES as readonly string[]).includes(value);
}
