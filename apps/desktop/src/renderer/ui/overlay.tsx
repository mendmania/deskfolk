import { X } from 'lucide-react';
import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Open layers, the last one on top. A window over a case must not close the case as well. */
const layers: object[] = [];

/** Keeps Tab inside the open layer, closes on Escape, and returns focus to where it came from. */
function useLayer(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const layer = {};
    layers.push(layer);

    const onKey = (event: KeyboardEvent) => {
      if (layers.at(-1) !== layer) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      const head = items[0];
      const tail = items[items.length - 1];
      if (!head || !tail) return;
      if (event.shiftKey && document.activeElement === head) {
        event.preventDefault();
        tail.focus();
      } else if (!event.shiftKey && document.activeElement === tail) {
        event.preventDefault();
        head.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      document.removeEventListener('keydown', onKey, true);
      previous?.focus?.();
    };
  }, [open]);
  return ref;
}

/** A click beside a window closes it, but not the second half of the double click that opened it. */
export const closesBeside = (onClose: () => void) => (event: MouseEvent) => {
  if (event.target === event.currentTarget && event.detail < 2) onClose();
};

export function Dialog({ open, onClose, title, children, footer, width = 560 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  const ref = useLayer(open, onClose);
  if (!open) return null;
  return (
    <div className="anim-fade fixed inset-0 z-50 flex items-start justify-center bg-ink/30 px-6 pt-[9vh]" onMouseDown={closesBeside(onClose)}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} style={{ width }} className="anim-rise flex max-h-[80vh] max-w-full flex-col rounded-lg border border-line-strong bg-surface shadow-pop">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="ml-auto text-faint hover:text-ink">
            <X className="size-4" />
          </button>
        </header>
        <div className="scroll-area min-h-0 flex-1 px-4 py-4">{children}</div>
        {footer ? <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer> : null}
      </div>
    </div>
  );
}

export function Drawer({ open, onClose, label, children, width = 760 }: { open: boolean; onClose: () => void; label: string; children: ReactNode; width?: number }) {
  const ref = useLayer(open, onClose);
  if (!open) return null;
  return (
    <div className="anim-fade fixed inset-0 z-40 flex justify-end bg-ink/20" onMouseDown={closesBeside(onClose)}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} style={{ width }} className="relative flex h-full max-w-[92vw] flex-col border-l border-line-strong bg-paper shadow-pop">
        {children}
      </div>
    </div>
  );
}
