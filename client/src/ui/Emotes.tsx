import { EMOTES, type Emote, type PlayerId } from "@winter-quarters/core-sim";
import { useEffect, useRef, useState } from "react";
import type { Standing } from "../game/describe";
import { playEmote } from "../game/feedback";
import { FACTION_THEMES } from "../theme/factions";
import { Icon } from "./icons";

export const EMOTE_FACES: Record<Emote, { readonly glyph: string; readonly label: string }> = {
  salute: { glyph: "🫡", label: "Salute" },
  laugh: { glyph: "😂", label: "Ha!" },
  wow: { glyph: "😮", label: "Whoa" },
  ouch: { glyph: "😬", label: "Ouch" },
  angry: { glyph: "😠", label: "Grr" },
  think: { glyph: "🤔", label: "Hmm" },
  handshake: { glyph: "🤝", label: "Truce?" },
  gg: { glyph: "👏", label: "Well played" },
};

export interface EmoteFlashView {
  readonly id: number;
  readonly playerId: PlayerId;
  readonly emote: Emote;
  /** This device's clock when the emote arrived. */
  readonly seenAt: number;
}

const SHOW_MS = 3400;

/** The reaction button in the corner of the map, and the tray of faces it opens. */
export function EmoteBar(props: { readonly onSend: (emote: Emote) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className={open ? "emote-bar open" : "emote-bar"} ref={root}>
      {open && (
        <div className="emote-tray" role="menu" aria-label="Send a reaction">
          {EMOTES.map((emote) => (
            <button
              key={emote}
              type="button"
              role="menuitem"
              className="emote-pick"
              title={EMOTE_FACES[emote].label}
              aria-label={EMOTE_FACES[emote].label}
              onClick={() => {
                props.onSend(emote);
                setOpen(false);
              }}
            >
              <span aria-hidden="true">{EMOTE_FACES[emote].glyph}</span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="emote-toggle"
        aria-expanded={open}
        aria-label="React"
        title="React"
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={open ? "close" : "smile"} />
      </button>
    </div>
  );
}

/** Reactions from around the table, floating up over the map for a few seconds. */
export function EmoteFeed(props: { readonly flashes: readonly EmoteFlashView[]; readonly standings: readonly Standing[] }) {
  const [now, setNow] = useState(() => Date.now());
  const heard = useRef(0);
  const mountedAt = useRef(Date.now());
  const live = props.flashes.filter((flash) => now - flash.seenAt < SHOW_MS);
  const newest = props.flashes[props.flashes.length - 1];

  // A soft cue for each new reaction, but not for ones that arrived before this mounted.
  useEffect(() => {
    if (!newest || newest.id === heard.current) return;
    heard.current = newest.id;
    if (newest.seenAt >= mountedAt.current) playEmote();
  }, [newest]);

  // Re-render as each bubble expires.
  useEffect(() => {
    setNow(Date.now());
    if (props.flashes.length === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [props.flashes]);

  if (live.length === 0) return null;
  return (
    <div className="emote-feed" aria-live="polite">
      {live.slice(-4).map((flash) => {
        const row = props.standings.find((entry) => entry.playerId === flash.playerId);
        const theme = row ? FACTION_THEMES[row.faction] : null;
        const name = row?.isYou ? "You" : (theme?.short ?? "A commander");
        return (
          <div key={flash.id} className="emote-bubble" style={{ ["--c" as string]: theme?.banner ?? "#c9a227" }}>
            <span className="emote-face" aria-hidden="true">
              {EMOTE_FACES[flash.emote].glyph}
            </span>
            <span className="emote-who">
              <span className="swatch" />
              {name}
              <span className="sr-only">: {EMOTE_FACES[flash.emote].label}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}
