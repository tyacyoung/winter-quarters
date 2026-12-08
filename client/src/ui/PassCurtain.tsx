import type { SeatConfig } from "../game/matchSession";
import { FACTION_THEMES } from "../theme/factions";
import { Icon } from "./icons";

interface PassCurtainProps {
  readonly seat: SeatConfig;
  readonly round: number;
  readonly onReveal: () => void;
}

/** Hides the table between commanders in pass and play, so nobody sees another's turn. */
export function PassCurtain(props: PassCurtainProps) {
  const theme = FACTION_THEMES[props.seat.faction];
  return (
    <div className="curtain" style={{ ["--c" as string]: theme.banner }} role="dialog" aria-modal="true" aria-label="Pass the device">
      <div className="curtain-card paper">
        <p className="kicker">Round {props.round}</p>
        <p className="curtain-pass">Pass the device to</p>
        <h2 className="curtain-name">
          <span className="swatch" />
          {theme.label}
        </h2>
        <p className="curtain-hint">Everyone else, look away. Your orders stay secret until the round resolves.</p>
        <button type="button" className="btn primary big" onClick={props.onReveal} autoFocus>
          <Icon name="eye" /> I'm {theme.short}: show the map
        </button>
      </div>
    </div>
  );
}
