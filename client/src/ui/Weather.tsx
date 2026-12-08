import type { WeatherItem, WeatherReport } from "../game/describe";
import { Icon, type IconName } from "./icons";

const KIND_ICON: Record<WeatherItem["kind"], IconName> = {
  blizzard: "snowflake",
  deep_freeze: "bridge",
  sea_blockade: "boat",
  long_winter: "lock",
};

/** Glanceable weather: what is in force now, and what changes next round. */
export function WeatherChips(props: { readonly report: WeatherReport; readonly onOpen: () => void }) {
  const { now, next, clearing } = props.report;
  const quiet = now.length === 0 && next.length === 0;
  return (
    <button type="button" className="weather-chips" onClick={props.onOpen} aria-label="Weather report. Tap for details.">
      {quiet && <span className="chip dim">Clear skies</span>}
      {now.map((item, index) => (
        <span key={`now-${item.kind}-${index}`} className={`chip weather now ${item.kind}`}>
          <Icon name={KIND_ICON[item.kind]} />
          {item.label}
        </span>
      ))}
      {next.map((item, index) => (
        <span key={`next-${item.kind}-${index}`} className={`chip weather next ${item.kind}`}>
          <Icon name={KIND_ICON[item.kind]} />
          Next: {item.label}
        </span>
      ))}
      {clearing.map((item, index) => (
        <span key={`clear-${item.kind}-${index}`} className="chip weather next clearing">
          {item.label}
        </span>
      ))}
    </button>
  );
}

function Row(props: { readonly item: WeatherItem }) {
  return (
    <li className={`weather-row ${props.item.kind}`}>
      <span className="weather-icon">
        <Icon name={KIND_ICON[props.item.kind]} />
      </span>
      <div>
        <strong>{props.item.label}</strong>
        <p>{props.item.detail}</p>
      </div>
    </li>
  );
}

/** The weather spelled out, for the Field Guide and the sidebar. */
export function WeatherList(props: { readonly report: WeatherReport }) {
  const { now, next, clearing } = props.report;
  const upcoming = [...next, ...clearing];
  return (
    <div className="weather-list">
      <h3>This round</h3>
      {now.length === 0 ? (
        <p className="quiet">Clear skies. Nothing is sealed or blocked.</p>
      ) : (
        <ul>
          {now.map((item, index) => (
            <Row key={`now-${index}`} item={item} />
          ))}
        </ul>
      )}
      <h3>Forecast for next round</h3>
      {upcoming.length === 0 ? (
        <p className="quiet">No change expected.</p>
      ) : (
        <ul>
          {upcoming.map((item, index) => (
            <Row key={`next-${index}`} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}
