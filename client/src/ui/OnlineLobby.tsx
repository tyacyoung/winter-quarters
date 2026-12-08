import { loadCuratedMap, type CuratedMapId } from "@winter-quarters/core-sim";
import { useState } from "react";
import { openTableMap, startOpenTable, type OnlineSnapshot } from "../net/onlineTable";
import { Icon } from "./icons";
import { MapThumb } from "./MapThumb";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .split("")
    .filter((char) => CODE_ALPHABET.includes(char))
    .slice(0, 4)
    .join("");
}

function safeMap(mapId: string | undefined) {
  if (!mapId) return null;
  try {
    return loadCuratedMap(mapId as CuratedMapId);
  } catch {
    return null;
  }
}

/** The waiting room: connecting, queued for a live table, or holding seats for friends. */
export function OnlineLobby(props: { readonly snap: OnlineSnapshot; readonly onLeave: () => void }) {
  const { snap } = props;
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const open = snap.room?.open === true;
  const map = safeMap(open ? (openTableMap() ?? undefined) : (snap.room?.mapId ?? snap.queued?.mapId));
  const code = open ? null : (snap.room?.code ?? snap.code);
  const inviteUrl = code ? `${window.location.origin}/?join=${code}` : "";

  const copy = async (text: string, what: "code" | "link") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };

  const share = async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Frost", text: `Join my Frost table: room ${code}`, url: inviteUrl });
        return;
      } catch {
        /* cancelled: fall through to copying the link */
      }
    }
    void copy(inviteUrl, "link");
  };

  const seated = snap.room?.seated ?? snap.queued?.waiting ?? 0;
  const countdown = (snap.phase === "room" ? snap.room?.countdown : snap.phase === "queued" ? snap.queued?.countdown : null) ?? null;
  const needed = open ? 0 : (snap.room?.playerCount ?? snap.queued?.needed ?? 0);
  const title =
    open
      ? "The table"
      : snap.phase === "room"
      ? "Friends table"
      : snap.phase === "queued"
        ? "Finding a live table"
        : snap.resuming
          ? "Rejoining your table"
          : "Connecting";

  return (
    <div className="lobby">
      <div className="lobby-card paper">
        <p className="kicker">Frost</p>
        <h1>{title}</h1>
        {map && (
          <div className="lobby-map">
            <MapThumb map={map} />
            <strong>{map.name}</strong>
          </div>
        )}

        {snap.phase === "room" && code && (
          <>
            <p className="lobby-lead">Share this code. The first round opens as soon as every seat is taken.</p>
            <p className="room-code" aria-label={`Room code ${code.split("").join(" ")}`}>
              {code}
            </p>
            <div className="lobby-actions">
              <button type="button" className="btn on-paper" onClick={() => void copy(code, "code")}>
                <Icon name={copied === "code" ? "check" : "copy"} /> {copied === "code" ? "Copied" : "Copy code"}
              </button>
              <button type="button" className="btn on-paper" onClick={() => void share()}>
                <Icon name={copied === "link" ? "check" : "share"} /> {copied === "link" ? "Link copied" : "Share invite link"}
              </button>
            </div>
          </>
        )}

        {open && (
          <>
            <div className="seat-row" aria-live="polite">
              {Array.from({ length: Math.max(1, seated) }, (_, i) => (
                <span key={i} className="seat on">
                  <Icon name="soldier" />
                </span>
              ))}
              <span className="seat-count">
                {seated === 1 ? "Only you so far" : `${seated} commanders here`}
              </span>
            </div>
            {seated > 1 && (
              <p className="lobby-names">
                {(snap.room?.names ?? []).map((entry, i) => entry ?? `Commander ${i + 1}`).join(" · ")}
              </p>
            )}
            <p className="lobby-lead">
              {seated < 2
                ? "Anyone who taps Friends online lands here with you. Wait for them, then start."
                : `When everyone is in, one of you starts the war. Whoever starts plays ${map ? map.name : "their map"}, or the nearest map that seats ${seated}.`}
            </p>
            {countdown === null && (
              <button type="button" className="btn primary" disabled={seated < 2} onClick={startOpenTable}>
                <Icon name="swords" /> {seated < 2 ? "Waiting for another commander…" : `Start the war with ${seated}`}
              </button>
            )}
          </>
        )}

        {needed > 0 && (
          <div className="seat-row" aria-live="polite" aria-label={`${seated} of ${needed} commanders seated`}>
            {Array.from({ length: needed }, (_, i) => (
              <span key={i} className={i < seated ? "seat on" : "seat"}>
                <Icon name="soldier" />
              </span>
            ))}
            <span className="seat-count">
              {seated} of {needed} seated
            </span>
          </div>
        )}

        {countdown !== null && countdown > 0 && (
          <div className="lobby-countdown" role="status" aria-live="assertive">
            <p className="lobby-countdown-label">The war begins in</p>
            <p className="lobby-countdown-digit" key={countdown}>
              {countdown}
            </p>
          </div>
        )}

        {snap.phase === "queued" && countdown === null && (
          <p className="lobby-lead">
            Waiting for {Math.max(0, needed - seated)} more on this map. Keep this screen open; the match starts by itself.
          </p>
        )}
        {snap.phase === "connecting" && (
          <p className="lobby-lead">
            <span className="spinner" aria-hidden="true" /> {snap.statusLine || "Reaching the game server…"}
          </p>
        )}
        {snap.link === "closed" && snap.phase !== "connecting" && (
          <p className="banner error">
            <Icon name="wifiOff" /> Connection lost. Trying again…
          </p>
        )}
        {snap.error && (
          <p className="banner error" role="alert">
            {snap.error}
          </p>
        )}

        <button type="button" className="btn ghost on-paper" onClick={props.onLeave}>
          <Icon name="chevronLeft" /> {open ? "Leave the table" : snap.phase === "room" ? "Close this room" : "Cancel"}
        </button>
      </div>
    </div>
  );
}
