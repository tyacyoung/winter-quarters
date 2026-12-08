import { useEffect, useId, useRef, type ReactNode } from "react";
import { playSheet } from "../game/feedback";
import { Icon } from "./icons";

interface SheetProps {
  readonly open: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  /** Buttons pinned under the scrolling body. */
  readonly footer?: ReactNode;
  /** "sheet" rises from the bottom on phones; "dialog" is a small centred card everywhere. */
  readonly kind?: "sheet" | "dialog";
  readonly wide?: boolean;
}

/**
 * The one modal surface in the game. Always closable three ways: the close button, the
 * Escape key, and a tap on the dimmed backdrop.
 */
export function Sheet(props: SheetProps) {
  const { open, onClose } = props;
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    playSheet(true);
    return () => playSheet(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      // Keep the Tab key inside the open sheet.
      const panel = panelRef.current;
      if (!panel) return;
      const stops = panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      previous?.focus();
    };
  }, [open]);

  if (!open) return null;
  const kind = props.kind ?? "sheet";
  return (
    <div className={`sheet-layer ${kind}`} onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={panelRef}
        className={props.wide ? "sheet-panel paper wide" : "sheet-panel paper"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="sheet-head">
          <h2 id={titleId}>{props.title}</h2>
          <button type="button" className="icon-btn on-paper" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet-body">{props.children}</div>
        {props.footer && <footer className="sheet-foot">{props.footer}</footer>}
      </div>
    </div>
  );
}

interface ConfirmProps {
  readonly open: boolean;
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly danger?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function Confirm(props: ConfirmProps) {
  return (
    <Sheet
      open={props.open}
      title={props.title}
      onClose={props.onCancel}
      kind="dialog"
      footer={
        <>
          <button type="button" className="btn ghost on-paper" onClick={props.onCancel}>
            {props.cancelLabel}
          </button>
          <button type="button" className={props.danger ? "btn danger" : "btn primary"} onClick={props.onConfirm}>
            {props.confirmLabel}
          </button>
        </>
      }
    >
      <p>{props.body}</p>
    </Sheet>
  );
}
