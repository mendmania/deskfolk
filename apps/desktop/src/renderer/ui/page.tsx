import type { ReactNode } from 'react';

/** Standard screen frame: a quiet header with the screen's one primary action, then content. */
export function Page({ title, lead, actions, children, width = 'max-w-[980px]' }: { title: string; lead?: string; actions?: ReactNode; children: ReactNode; width?: string }) {
  return (
    <div className="scroll-area h-full px-8 py-6">
      <div className={`mx-auto ${width}`}>
        <header className="mb-5 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold">{title}</h1>
            {lead ? <p className="mt-1 max-w-[70ch] text-muted">{lead}</p> : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">{actions}</div>
        </header>
        {children}
      </div>
    </div>
  );
}

/** Two-pane layout: a list that stays put and a detail pane beside it. */
export function MasterDetail({ list, detail, listWidth = 360 }: { list: ReactNode; detail: ReactNode; listWidth?: number }) {
  return (
    <div className="flex h-full min-h-0">
      <div style={{ width: listWidth }} className="flex shrink-0 flex-col border-r border-line bg-surface">
        {list}
      </div>
      <div className="min-w-0 flex-1">{detail}</div>
    </div>
  );
}
