import type { AssistantView } from '@deskfolk/core/contracts';
import { ASSISTANTS } from '@deskfolk/core/contracts';
import { useT } from '../../lib/i18n';
import { activityLabel, roleLabel } from '../../lib/labels';

const DOT: Record<AssistantView['activity'], string> = {
  working: 'bg-accent animate-pulse',
  waiting: 'bg-attention',
  error: 'bg-block',
  paused: 'bg-faint',
  idle: 'bg-line-strong',
};

export function AssistantRow({ view, onSelect }: { view: AssistantView; onSelect?: () => void }) {
  const t = useT();
  return (
    <button type="button" onClick={onSelect} className="flex w-full min-w-0 items-start gap-2 rounded-sm px-1.5 py-1.5 text-left hover:bg-sunken">
      <span className={`mt-1.5 size-2 shrink-0 rounded-xs ${DOT[view.activity]}`} aria-hidden />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate">
          <span className="font-semibold">{ASSISTANTS[view.id].name}</span> <span className="text-sm text-muted">{roleLabel(t, view.id)}</span>
        </span>
        <span className={`block truncate text-sm ${view.activity === 'error' ? 'text-block' : view.activity === 'working' ? 'text-ink' : 'text-muted'}`}>
          {activityLabel(t, view)}
          {view.activeCaseTitle && view.activity === 'working' ? ` (${view.activeCaseTitle})` : ''}
        </span>
      </span>
    </button>
  );
}
