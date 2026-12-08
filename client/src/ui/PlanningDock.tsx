import { CARDS, RULES, type CardId, type MapGraph, type MapPingKind } from "@winter-quarters/core-sim";
import { useState, type ReactNode } from "react";
import {
  LANDMARK_EFFECT,
  LANDMARK_LABEL,
  TERRAIN_LABEL,
  fogRange,
  territoryName,
  type TerritoryInfo,
} from "../game/describe";
import { PING_CAP, REINFORCE_TARGET_CAP, type OrderDraft } from "../game/orderDraft";
import type { Planning, PlanTab, Selection } from "../game/usePlanning";
import { FACTION_THEMES } from "../theme/factions";
import { CARD_KIND_WORD, CARD_LOOK } from "../game/cardText";
import { Icon, type IconName } from "./icons";
import { Confirm } from "./Sheet";

interface PlanningDockProps {
  readonly planning: Planning;
  readonly draft: OrderDraft;
  readonly map: MapGraph;
  /** Signals only mean something when other people will see them. */
  readonly signalsEnabled: boolean;
  /** Why orders cannot be sealed yet, or null when they can. */
  readonly lockBlocker: string | null;
  readonly lockLabel: string;
  readonly onLock: () => void;
  readonly notify: (message: string) => void;
}

const PING_META: Record<MapPingKind, { readonly label: string; readonly icon: IconName; readonly hint: string }> = {
  target: { label: "Target", icon: "swords", hint: "I mean to attack here" },
  truce: { label: "Truce", icon: "flag", hint: "I'll leave this border alone" },
  watch: { label: "Watch", icon: "eye", hint: "Keep an eye on this" },
};

/** The planning controls: place militia, give orders, send signals, lock in. */
export function PlanningDock(props: PlanningDockProps) {
  const { planning, draft } = props;
  const [confirmIdle, setConfirmIdle] = useState(false);
  const militiaLeft = draft.reinforceRemaining;
  const pending = planning.pending;
  const marching = planning.tab === "orders" ? pending : null;

  const pressLock = () => {
    if (props.lockBlocker) {
      props.notify(props.lockBlocker);
      if (militiaLeft > 0) planning.setTab("militia");
      return;
    }
    if (planning.used === 0) {
      setConfirmIdle(true);
      return;
    }
    props.onLock();
  };

  const tabs: { id: PlanTab; label: string; badge: ReactNode }[] = [
    {
      id: "militia",
      label: "Militia",
      badge: militiaLeft > 0 ? <b className="count hot">{militiaLeft}</b> : <Icon name="check" className="done" />,
    },
    { id: "orders", label: "Orders", badge: <Pips used={planning.used} cap={planning.cap} /> },
  ];
  if (planning.cardsEnabled) {
    tabs.push({
      id: "cards",
      label: "Cards",
      badge: planning.card ? <Icon name="check" className="done" /> : <b className={planning.hand.length > 0 ? "count hot" : "count"}>{planning.hand.length}</b>,
    });
  }
  if (props.signalsEnabled) {
    tabs.push({
      id: "signals",
      label: "Signals",
      badge: <b className="count">{draft.mapPings.length}/{PING_CAP}</b>,
    });
  }

  return (
    <section className="dock planning-dock" aria-label="Your orders">
      {marching ? (
        // While a march is being sized the tabs give way to the route itself.
        <div className="dock-route">
          <Icon name="march" />
          <span>
            {marching.fromName} → <strong>{marching.toName}</strong>
          </span>
        </div>
      ) : (
        <div className="dock-tabs" role="tablist">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={planning.tab === tab.id}
              className={planning.tab === tab.id ? "dock-tab active" : "dock-tab"}
              onClick={() => planning.setTab(tab.id)}
            >
              {tab.label}
              {tab.badge}
            </button>
          ))}
        </div>
      )}

      <div className="dock-body">
        {planning.tab === "militia" && <MilitiaPane {...props} />}
        {planning.tab === "orders" && (marching ? <MarchPane planning={planning} /> : <OrdersPane {...props} />)}
        {planning.tab === "cards" && <CardsPane {...props} />}
        {planning.tab === "signals" && <SignalsPane {...props} />}
      </div>

      {marching ? (
        <div className="dock-actions">
          <button type="button" className="btn ghost" onClick={planning.cancelPending}>
            Cancel
          </button>
          <button type="button" className="btn primary grow" onClick={planning.commitPending}>
            <Icon name="check" /> Confirm march
          </button>
        </div>
      ) : (
        <div className="dock-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={planning.undo}
            disabled={!planning.canUndo}
            title="Undo (U)"
          >
            <Icon name="undo" /> Undo
          </button>
          <button
            type="button"
            className={props.lockBlocker ? "btn primary grow waiting" : "btn primary grow ready"}
            onClick={pressLock}
            aria-disabled={props.lockBlocker ? true : undefined}
          >
            {militiaLeft > 0 ? (
              <>Place {militiaLeft} militia first</>
            ) : (
              <>
                <Icon name="check" /> {props.lockLabel}
              </>
            )}
          </button>
        </div>
      )}

      <Confirm
        open={confirmIdle}
        title="Lock in with no orders?"
        body={`You haven't marched or entrenched anywhere this round. You can give up to ${planning.cap} orders.`}
        confirmLabel="Lock in anyway"
        cancelLabel="Keep planning"
        onConfirm={() => {
          setConfirmIdle(false);
          props.onLock();
        }}
        onCancel={() => setConfirmIdle(false)}
      />
    </section>
  );
}

function Pips(props: { readonly used: number; readonly cap: number }) {
  return (
    <span className="pips" aria-label={`${props.used} of ${props.cap} orders given`}>
      {Array.from({ length: props.cap }, (_, i) => (
        <i key={i} className={i < props.used ? "pip on" : "pip"} />
      ))}
    </span>
  );
}

// --- Militia -----------------------------------------------------------------------------

function MilitiaPane(props: PlanningDockProps) {
  const { planning, draft, map } = props;
  const left = draft.reinforceRemaining;
  if (draft.reinforceBudget <= 0) {
    return <p className="pane-hint">No militia to raise this round.</p>;
  }
  return (
    <div className="pane">
      <p className="pane-hint">
        {left > 0 ? (
          <>
            <strong>{left} militia to place.</strong> Tap your territories on the map (at most {REINFORCE_TARGET_CAP}).
            New militia can march this same round.
          </>
        ) : (
          <>
            <strong>All {draft.reinforceBudget} militia placed.</strong> Adjust below, or carry on to your orders.
          </>
        )}
      </p>
      {draft.reinforcements.length > 0 && (
        <ul className="chip-list">
          {draft.reinforcements.map((placement) => (
            <li key={placement.territoryId} className="stepper-chip">
              <span className="chip-name">{territoryName(map, placement.territoryId)}</span>
              <button
                type="button"
                className="step"
                aria-label={`Take one militia off ${territoryName(map, placement.territoryId)}`}
                onClick={() => planning.takeMilitia(placement.territoryId, 1)}
              >
                <Icon name="minus" />
              </button>
              <b>+{placement.troopCount}</b>
              <button
                type="button"
                className="step"
                aria-label={`Add one militia to ${territoryName(map, placement.territoryId)}`}
                disabled={left <= 0}
                onClick={() => planning.addMilitia(placement.territoryId, 1)}
              >
                <Icon name="plus" />
              </button>
              {left > 1 && (
                <button type="button" className="step text" onClick={() => planning.addMilitia(placement.territoryId, left)}>
                  All {left}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --- Orders ------------------------------------------------------------------------------

function OrdersPane(props: PlanningDockProps) {
  const { planning, draft, map } = props;
  const selection = planning.selection;
  const full = planning.used >= planning.cap;
  return (
    <div className="pane">
      {selection ? (
        <SelectionCard selection={selection} planning={planning} map={map} />
      ) : (
        <p className="pane-hint">
          {full ? (
            <>
              <strong>All {planning.cap} orders given.</strong> Lock in when you're ready, or remove one to change it.
            </>
          ) : planning.used > 0 ? (
            <>
              <strong>
                {planning.cap - planning.used} {planning.cap - planning.used === 1 ? "order" : "orders"} left.
              </strong>{" "}
              Tap a territory to add one.
            </>
          ) : (
            <>
              <strong>Tap one of your territories</strong> to march from it or dig in. You can give {planning.cap}{" "}
              orders a round.
            </>
          )}
        </p>
      )}
      {(draft.tacticalOrders.length > 0 || planning.card) && (
        <ul className="chip-list orders">
          {planning.card && (
            <li className="order-chip card-chip">
              <Icon name={CARD_LOOK[planning.card.card].icon} />
              <span className="chip-name">
                {CARDS[planning.card.card].name} · {territoryName(map, planning.card.territoryId)}
              </span>
              <button type="button" className="step" aria-label="Take this card back" onClick={planning.removeCard}>
                <Icon name="close" />
              </button>
            </li>
          )}
          {draft.tacticalOrders.map((order, index) => (
            <li key={index} className="order-chip">
              <Icon name={order.type === "march" ? "march" : "shield"} />
              <span className="chip-name">
                {order.type === "march"
                  ? `${order.troopCount} · ${territoryName(map, order.fromId)} → ${territoryName(map, order.toId)}`
                  : `Entrench ${territoryName(map, order.territoryId)}`}
              </span>
              <button
                type="button"
                className="step"
                aria-label="Remove this order"
                onClick={() => planning.removeOrder(index)}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --- Cards -------------------------------------------------------------------------------

function CardsPane(props: PlanningDockProps) {
  const { planning, map } = props;
  const played = planning.card;
  // One copy of a played card is out of the hand for this round.
  const hand = [...planning.hand];
  if (played) hand.splice(hand.indexOf(played.card), 1);
  const next = planning.cardNews;
  return (
    <div className="pane">
      {played ? (
        <ul className="chip-list orders">
          <li className="order-chip card-chip">
            <Icon name={CARD_LOOK[played.card].icon} />
            <span className="chip-name">
              <strong>{CARDS[played.card].name}</strong> · {territoryName(map, played.territoryId)}
            </span>
            <button type="button" className="step" aria-label="Take this card back" onClick={planning.removeCard}>
              <Icon name="close" />
            </button>
          </li>
        </ul>
      ) : planning.armed ? (
        <p className="pane-hint">
          <strong>{CARDS[planning.armed].name}:</strong> now tap {targetWords(planning.armed)} on the map.
        </p>
      ) : hand.length > 0 ? (
        <p className="pane-hint">
          <strong>One card a round.</strong>{" "}
          {RULES.cardCostsOrder ? "Playing it uses one of your orders. " : ""}It is revealed with everyone's orders.
        </p>
      ) : (
        <p className="pane-hint">
          <strong>No cards in hand.</strong> {next}
        </p>
      )}
      {hand.length > 0 && (
        <div className="card-hand">
          {hand.map((card, index) => (
            <button
              key={`${card}-${index}`}
              type="button"
              className={`hand-card ${CARD_LOOK[card].kind}${planning.armed === card ? " on" : ""}`}
              style={{ ["--i" as string]: index }}
              aria-pressed={planning.armed === card}
              disabled={Boolean(played)}
              onClick={() => planning.armCard(card)}
            >
              <span className="hand-card-head">
                <span className="hand-card-emblem">
                  <Icon name={CARD_LOOK[card].icon} />
                </span>
                <span className="hand-card-title">
                  <strong>{CARDS[card].name}</strong>
                  <em>{CARD_KIND_WORD[CARD_LOOK[card].kind]}</em>
                </span>
              </span>
              <span className="hand-card-text">{CARDS[card].text}</span>
            </button>
          ))}
        </div>
      )}
      {hand.length > 0 && <p className="pane-foot">{next}</p>}
    </div>
  );
}

function targetWords(card: CardId): string {
  return CARDS[card].target === "enemy_adjacent"
    ? "a rival or neutral territory next to yours"
    : CARDS[card].rides
      ? "the territory of yours its march will leave from"
      : "one of your territories";
}

function strengthText(info: TerritoryInfo): string {
  if (info.troops !== null) return `${info.troops} ${info.troops === 1 ? "troop" : "troops"}`;
  return info.fog ? `${fogRange(info.fog)} (fog)` : "strength unknown";
}

export function TerritoryFacts(props: { readonly info: TerritoryInfo }) {
  const { info } = props;
  return (
    <>
      <div className="card-head">
        <span
          className="swatch"
          style={{ background: info.ownerFaction ? FACTION_THEMES[info.ownerFaction].banner : "#8d8672" }}
        />
        <strong className="card-title">{info.name}</strong>
        <span className="card-meta">
          {info.ownerName} · {strengthText(info)}
        </span>
      </div>
      <ul className="facts">
        {info.landmark && (
          <li className="gold">
            <Icon name={info.landmark === "star_fort" ? "star" : info.landmark === "harbor_port" ? "anchor" : "cannon"} />
            {LANDMARK_LABEL[info.landmark]}: {LANDMARK_EFFECT[info.landmark]}
          </li>
        )}
        {info.seal && (
          <li className="frost">
            <Icon name={info.seal === "blizzard" ? "snowflake" : "lock"} />
            {info.seal === "blizzard" ? "Snowed in" : "Frozen by the Long Winter"}: no marches in or out.
          </li>
        )}
        {info.forecastBlizzard && (
          <li className="frost">
            <Icon name="snowflake" />
            A storm seals this territory next round.
          </li>
        )}
        {info.terrain === "woods" && (
          <li>
            <Icon name="tree" />
            {TERRAIN_LABEL.woods}: attacking columns of 6+ lose 1 on the way in.
          </li>
        )}
        {info.regionLine && <li className="dim">{info.regionLine}</li>}
      </ul>
    </>
  );
}

function SelectionCard(props: { readonly selection: Selection; readonly planning: Planning; readonly map: MapGraph }) {
  const { selection, planning, map } = props;
  const { info, queued } = selection;
  let status: ReactNode = null;
  if (!selection.own) {
    status = (
      <p className="card-status">
        {info.ownerId === null ? "Neutral ground." : "Enemy ground."} To attack it, select one of your territories next
        to it first.
      </p>
    );
  } else if (queued) {
    status = (
      <div className="card-actions">
        <p className="card-status">
          {queued.order.type === "march" ? (
            <>
              <Icon name="march" /> Marching {queued.order.troopCount} to {territoryName(map, queued.order.toId)}.
            </>
          ) : (
            <>
              <Icon name="shield" /> Digging in: +25% defence, no blizzard losses.
            </>
          )}
        </p>
        <button type="button" className="btn small" onClick={() => planning.removeOrder(queued.index)}>
          <Icon name="close" /> Remove order
        </button>
      </div>
    );
  } else {
    const cannotMarch = selection.sealed
      ? "Sealed by the weather, so it cannot march."
      : selection.available < 1
          ? "Only the garrison is here: nothing to march with."
          : selection.targetCount === 0
            ? "No neighbour can be reached this round."
            : null;
    status = (
      <div className="card-actions">
        <p className="card-status">
          {cannotMarch ?? (
            <>
              <strong>Tap a highlighted neighbour to march</strong> (up to {selection.available}
              {selection.militia > 0 ? `; the +${selection.militia} new militia stay here` : ""}), or dig in here.
            </>
          )}
        </p>
        <button
          type="button"
          className="btn small"
          onClick={planning.entrench}
          aria-disabled={selection.entrenchBlock ? true : undefined}
          title="Entrench (E)"
        >
          <Icon name="shield" /> Entrench
        </button>
      </div>
    );
  }
  return (
    <div className="territory-card">
      <TerritoryFacts info={info} />
      {status}
    </div>
  );
}

// --- March -------------------------------------------------------------------------------

function MarchPane(props: { readonly planning: Planning }) {
  const { planning } = props;
  const pending = planning.pending;
  if (!pending) return null;
  const { troops, max, forecast } = pending;
  const half = Math.max(1, Math.ceil(max / 2));
  const notes = pending.scoutOnly
    ? [`Blockaded sea lane: only a scouting party of ${max} can slip through.`, ...forecast.notes]
    : forecast.notes;
  return (
    <div className="pane march-pane">
      <div className="troop-row">
        <button
          type="button"
          className="step big"
          aria-label="One fewer"
          disabled={troops <= 1}
          onClick={() => planning.setPendingTroops(troops - 1)}
        >
          <Icon name="minus" />
        </button>
        <input
          type="range"
          className="troop-slider"
          min={1}
          max={Math.max(1, max)}
          step={1}
          value={troops}
          disabled={max <= 1}
          aria-label="Troops to send"
          style={{ ["--fill" as string]: `${max <= 1 ? 100 : ((troops - 1) / (max - 1)) * 100}%` }}
          onChange={(event) => planning.setPendingTroops(Number(event.target.value))}
        />
        <button
          type="button"
          className="step big"
          aria-label="One more"
          disabled={troops >= max}
          onClick={() => planning.setPendingTroops(troops + 1)}
        >
          <Icon name="plus" />
        </button>
        <output className="troop-count-out" aria-live="polite">
          <b>{troops}</b>
          <small>of {max}</small>
        </output>
      </div>
      {max > 2 && (
        <div className="quick-row">
          <button type="button" className={troops === 1 ? "quick on" : "quick"} onClick={() => planning.setPendingTroops(1)}>
            1
          </button>
          <button type="button" className={troops === half ? "quick on" : "quick"} onClick={() => planning.setPendingTroops(half)}>
            Half
          </button>
          <button type="button" className={troops === max ? "quick on" : "quick"} onClick={() => planning.setPendingTroops(max)}>
            All {max}
          </button>
        </div>
      )}
      <p className={`forecast ${forecast.tone}`}>{forecast.headline}</p>
      {notes.length > 0 && (
        <ul className="forecast-notes">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --- Signals -----------------------------------------------------------------------------

function SignalsPane(props: PlanningDockProps) {
  const { planning, draft, map } = props;
  return (
    <div className="pane">
      <div className="ping-kinds" role="radiogroup" aria-label="Signal type">
        {(Object.keys(PING_META) as MapPingKind[]).map((kind) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={planning.pingKind === kind}
            className={planning.pingKind === kind ? `ping-kind ${kind} on` : `ping-kind ${kind}`}
            onClick={() => planning.setPingKind(kind)}
            title={PING_META[kind].hint}
          >
            <Icon name={PING_META[kind].icon} />
            {PING_META[kind].label}
          </button>
        ))}
      </div>
      <p className="pane-hint">
        <strong>Tap a territory to plant a {PING_META[planning.pingKind].label.toLowerCase()} signal.</strong> Up to{" "}
        {PING_CAP}; the whole table sees them once you lock in. They are messages, not orders.
      </p>
      {draft.mapPings.length > 0 && (
        <ul className="chip-list">
          {draft.mapPings.map((ping) => (
            <li key={ping.territoryId} className="order-chip">
              <Icon name={PING_META[ping.kind].icon} />
              <span className="chip-name">
                {PING_META[ping.kind].label}: {territoryName(map, ping.territoryId)}
              </span>
              <button
                type="button"
                className="step"
                aria-label="Remove this signal"
                onClick={() => planning.removePing(ping.territoryId)}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
