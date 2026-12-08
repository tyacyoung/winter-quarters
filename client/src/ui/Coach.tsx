import type { OrderDraft } from "../game/orderDraft";
import type { Planning } from "../game/usePlanning";
import { Icon, type IconName } from "./icons";

/** Fixed weather for the guided first battle, so the coach can talk about what is on screen. */
export const TUTORIAL_HAZARD_SEED = 7;

interface CoachProps {
  readonly round: number;
  readonly mode: "planning" | "replay" | "other";
  readonly draft: OrderDraft;
  readonly planning: Planning;
  /** How many "Next" cards have been read. */
  readonly read: number;
  readonly onNext: () => void;
  readonly onSkip: () => void;
  readonly goalRule: string;
  readonly yourName: string;
}

interface Card {
  readonly icon: IconName;
  readonly title: string;
  readonly body: string;
  /** The player moves on by doing the thing, not by pressing a button. */
  readonly doIt?: boolean;
  readonly last?: boolean;
}

const LESSONS = 10;

/** Which card to show, from what the player has actually done so far. */
function cardFor(props: CoachProps): { card: Card; lesson: number } | null {
  const { round, mode, draft, planning, read } = props;
  const marches = draft.tacticalOrders.filter((order) => order.type === "march").length;

  if (round === 1 && mode === "planning") {
    if (read < 1) {
      return {
        lesson: 1,
        card: {
          icon: "flag",
          title: `You command ${props.yourName}`,
          body: `${props.goalRule} Every commander gives orders in secret, then they all happen at once. No dice: the bigger force wins.`,
        },
      };
    }
    if (draft.reinforceRemaining > 0) {
      return {
        lesson: 2,
        card: {
          icon: "soldier",
          title: `Place your ${draft.reinforceBudget} militia`,
          body: "New troops arrive every round. Tap one of your territories (outlined in green) to put them there. A territory facing the enemy or one you want to attack from is a good choice.",
          doIt: true,
        },
      };
    }
    if (marches === 0) {
      if (planning.pending) {
        return {
          lesson: 3,
          card: {
            icon: "march",
            title: "Choose how many to send",
            body: "The forecast below shows exactly what will happen if nobody interferes. Send enough to win, then press Confirm march. One troop always stays behind.",
            doIt: true,
          },
        };
      }
      if (planning.selection?.own && planning.selection.available >= 1) {
        return {
          lesson: 3,
          card: {
            icon: "swords",
            title: "Now pick a target",
            body: "Tap a neighbouring territory outlined in red. Grey land is neutral and lightly held: the easy way to grow.",
            doIt: true,
          },
        };
      }
      return {
        lesson: 3,
        card: {
          icon: "march",
          title: "Order a march",
          body: "Tap one of your territories that has 2 or more troops. The militia you just placed can march with the rest.",
          doIt: true,
        },
      };
    }
    if (planning.used < planning.cap && read < 2) {
      return {
        lesson: 4,
        card: {
          icon: "shield",
          title: `That is 1 of your ${planning.cap} orders`,
          body: "Each territory can take one order a round. March again from another territory, or select one on your border and press Entrench to dig in: it defends 25% harder this round.",
        },
      };
    }
    return {
      lesson: 5,
      card: {
        icon: "check",
        title: "Lock in your orders",
        body: "When you are happy, press Lock in orders. Your rival's orders are revealed at the same moment, so think about where they might strike.",
        doIt: true,
      },
    };
  }
  if (round <= 2 && mode === "replay") {
    return {
      lesson: 6,
      card: {
        icon: "eye",
        title: "The dispatch",
        body: "Both sides' orders play out together. Watch where your rival went. You can skip ahead, and watch it again later from the menu.",
        doIt: true,
      },
    };
  }
  if (round >= 2 && mode === "planning") {
    if (read < 3) {
      return {
        lesson: 7,
        card: {
          icon: "snowflake",
          title: "Watch the weather",
          body: "The chips by the map show this round's weather and next round's forecast. A blizzard seals a territory (nothing marches in or out) and wears down big stacks that have not entrenched.",
        },
      };
    }
    if (read < 4) {
      return {
        lesson: 8,
        card: {
          icon: "map",
          title: "Rivers decide wars",
          body: "Crossing a bridge costs the attacker 15% of their strength, so a bridge is the place to defend. Frozen fords only open during a Deep Freeze. Tap any territory to see its terrain and landmark.",
        },
      };
    }
    if (read < 5 && planning.cardsEnabled && planning.hand.length > 0) {
      return {
        lesson: 9,
        card: {
          icon: "star",
          title: "You hold a card",
          body: planning.card
            ? "Played. It is turned over with everyone's orders, and it used one of your orders this round. More cards arrive every third round; the Cards tab names the next one."
            : "Open the Cards tab, tap Levy, then tap one of your territories: 3 extra militia arrive there before anyone marches. Everyone can see your hand, but nobody sees a card played until the orders are opened. A card uses one of your orders.",
        },
      };
    }
    if (read < 6) {
      return {
        lesson: 10,
        card: {
          icon: "crown",
          title: "You are on your own, commander",
          body: "Attacking with at least double the defender's strength halves your losses, so mass your troops. Everything else is in the Field Guide (the ? button). Finish this war or leave it from the menu.",
          last: true,
        },
      };
    }
  }
  return null;
}

/** The guided first battle: one small card that follows what the player does. */
export function Coach(props: CoachProps) {
  const shown = cardFor(props);
  if (!shown) return null;
  const { card, lesson } = shown;
  return (
    <aside className="coach paper" aria-live="polite" aria-label="Tutorial">
      <span className="coach-icon">
        <Icon name={card.icon} />
      </span>
      <div className="coach-text">
        <p className="kicker">
          Tutorial · {lesson} of {LESSONS}
        </p>
        <h3>{card.title}</h3>
        <p>{card.body}</p>
        <div className="coach-actions">
          {!card.last && (
            <button type="button" className="coach-skip" onClick={props.onSkip}>
              Skip the tutorial
            </button>
          )}
          {card.doIt ? (
            <span className="coach-wait">
              <Icon name="chevronRight" /> Your move
            </span>
          ) : (
            <button type="button" className="btn primary small" onClick={card.last ? props.onSkip : props.onNext}>
              {card.last ? "Got it" : "Next"}
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
