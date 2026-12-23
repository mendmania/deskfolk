import { ChevronRight, CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useUi } from '../lib/store';

export type Tone = 'neutral' | 'accent' | 'attention' | 'block' | 'ok';

const TONES: Record<Tone, string> = {
  neutral: 'bg-sunken text-muted',
  accent: 'bg-accent-soft text-accent',
  attention: 'bg-attention-soft text-attention',
  block: 'bg-block-soft text-block',
  ok: 'bg-ok-soft text-ok',
};

export function Pill({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-xs px-1.5 text-xs font-semibold whitespace-nowrap ${TONES[tone]}`}>
      {children}
    </span>
  );
}

export function Notice({ tone, title, children, action }: { tone: 'attention' | 'block' | 'ok' | 'info'; title?: string; children?: ReactNode; action?: ReactNode }) {
  const style =
    tone === 'block' ? 'border-block/40 bg-block-soft' : tone === 'attention' ? 'border-attention/40 bg-attention-soft' : tone === 'ok' ? 'border-ok/40 bg-ok-soft' : 'border-line bg-sunken';
  const Icon = tone === 'ok' ? CircleCheck : tone === 'info' ? Info : CircleAlert;
  const color = tone === 'block' ? 'text-block' : tone === 'attention' ? 'text-attention' : tone === 'ok' ? 'text-ok' : 'text-muted';
  return (
    <div className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 ${style}`} role={tone === 'block' ? 'alert' : 'status'}>
      <Icon className={`mt-0.5 size-4 shrink-0 ${color}`} aria-hidden />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold text-ink">{title}</p> : null}
        {children ? <div className="text-ink/90">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

export function Empty({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 px-1 py-6">
      {icon ? <div className="text-faint [&>svg]:size-6">{icon}</div> : null}
      <p className="text-lg font-semibold text-ink">{title}</p>
      {children ? <p className="max-w-[52ch] text-muted">{children}</p> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 py-6 text-muted" role="status">
      <span className="size-3 animate-pulse rounded-xs bg-accent" aria-hidden />
      {label}
    </div>
  );
}

export function ErrorNote({ message, onRetry, retryLabel }: { message: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <Notice
      tone="block"
      action={
        onRetry ? (
          <button type="button" onClick={onRetry} className="text-sm font-semibold text-block underline underline-offset-2">
            {retryLabel ?? 'Try again'}
          </button>
        ) : undefined
      }
    >
      {message}
    </Notice>
  );
}

export function Toasts() {
  const toasts = useUi((state) => state.toasts);
  const dismiss = useUi((state) => state.dismissToast);
  return (
    <div className="pointer-events-none fixed right-4 bottom-[76px] z-[70] flex w-[360px] flex-col gap-2" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`anim-rise pointer-events-auto flex items-start gap-2 rounded-md border bg-surface px-3 py-2.5 shadow-pop ${
            toast.tone === 'error' ? 'border-block/50' : toast.tone === 'ok' ? 'border-ok/50' : 'border-line-strong'
          }`}
          role={toast.tone === 'error' ? 'alert' : 'status'}
        >
          {toast.tone === 'error' ? <CircleAlert className="mt-0.5 size-4 shrink-0 text-block" /> : toast.tone === 'ok' ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" /> : <Info className="mt-0.5 size-4 shrink-0 text-muted" />}
          <p className="min-w-0 flex-1">{toast.text}</p>
          <button type="button" aria-label="Dismiss" onClick={() => dismiss(toast.id)} className="text-faint hover:text-ink">
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** A section that stays out of the way until it is opened. */
export function FoldedSection({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex h-7 cursor-default list-none items-center gap-2 border-b border-line">
        <ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" aria-hidden />
        <span className="text-sm font-semibold text-ink">{title}</span>
        {count !== undefined ? <span className="text-sm text-faint">{count}</span> : null}
      </summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}

/** A titled block separated by a hairline: the page's basic unit, instead of a card. */
export function Section({ title, count, action, children, className = '', id }: { title: string; count?: number; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={className}>
      <header className="mb-2 flex h-7 items-center gap-2 border-b border-line">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {count !== undefined ? <span className="text-sm text-faint">{count}</span> : null}
        <div className="ml-auto flex items-center gap-1">{action}</div>
      </header>
      {children}
    </section>
  );
}
