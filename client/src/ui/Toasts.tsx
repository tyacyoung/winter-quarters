import { useCallback, useEffect, useRef, useState } from "react";

interface Toast {
  readonly id: number;
  readonly text: string;
  readonly tone: "info" | "error";
}

export interface Toaster {
  readonly toasts: readonly Toast[];
  notify(text: string, tone?: "info" | "error"): void;
  dismiss(id: number): void;
}

/** Short messages that explain why a tap did nothing. They clear themselves. */
export function useToasts(): Toaster {
  const [toasts, setToasts] = useState<readonly Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
    setToasts((list) => list.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (text: string, tone: "info" | "error" = "info") => {
      const id = nextId.current;
      nextId.current += 1;
      // The same message twice in a row replaces itself rather than stacking up.
      setToasts((list) => [...list.filter((toast) => toast.text !== text).slice(-1), { id, text, tone }]);
      timers.current.set(
        id,
        window.setTimeout(() => dismiss(id), Math.min(7000, 2600 + text.length * 45)),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
      pending.clear();
    };
  }, []);

  return { toasts, notify, dismiss };
}

export function ToastStack(props: { readonly toaster: Toaster }) {
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {props.toaster.toasts.map((toast) => (
        <button
          key={toast.id}
          type="button"
          className={`toast ${toast.tone}`}
          onClick={() => props.toaster.dismiss(toast.id)}
        >
          {toast.text}
        </button>
      ))}
    </div>
  );
}
