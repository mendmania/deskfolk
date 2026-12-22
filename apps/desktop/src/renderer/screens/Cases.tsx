import type { CaseStatus, CaseSummary } from '@deskfolk/core/contracts';
import { Plus } from 'lucide-react';
import { useEffect } from 'react';
import { formatDateTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { STATUS_TONE, statusLabel } from '../lib/labels';
import { useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Segmented } from '../ui/controls';
import { Empty, ErrorNote, Loading, Pill } from '../ui/feedback';
import { MasterDetail } from '../ui/page';
import { CaseWorkspace } from './case/CaseWorkspace';

const FILTERS: Record<'attention' | 'open' | 'waiting' | 'closed', CaseStatus[]> = {
  attention: ['new', 'in_progress', 'waiting_for_information', 'blocked', 'awaiting_review', 'approved_for_copy', 'follow_up_due'],
  open: ['new', 'in_progress', 'waiting_for_information', 'blocked', 'awaiting_review', 'approved_for_copy', 'waiting_for_customer', 'follow_up_due'],
  waiting: ['waiting_for_customer'],
  closed: ['completed', 'cancelled'],
};

function CaseRow({ item, selected, onSelect }: { item: CaseSummary; selected: boolean; onSelect: () => void }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className={`block w-full border-b border-line px-4 py-2.5 text-left ${selected ? 'bg-accent-soft shadow-[inset_3px_0_0_var(--accent)]' : 'hover:bg-sunken'}`}
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-semibold">{item.title}</span>
          <Pill tone={STATUS_TONE[item.status]}>{statusLabel(t, item.status)}</Pill>
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted">{item.nextAction || item.objective}</span>
        <span className="mt-0.5 block truncate text-xs text-faint">
          {item.clientName ? `${item.clientName}, ` : ''}
          {formatDateTime(item.updatedAt, language, timeZone)}
        </span>
      </button>
    </li>
  );
}

export function Cases() {
  const t = useT();
  const filter = useUi((state) => state.caseFilter);
  const setFilter = useUi((state) => state.setCaseFilter);
  const caseId = useUi((state) => state.caseId);
  const openCase = useUi((state) => state.openCase);
  const openCapture = useUi((state) => state.openCapture);
  const cases = useQuery('cases.list', { status: FILTERS[filter], limit: 200 }, ['cases']);

  // Arrow keys move through the list; the open case follows immediately.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (!cases.data || (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) || document.querySelector('[role="dialog"]')) return;
      if (event.key !== 'j' && event.key !== 'k') return;
      const index = cases.data.findIndex((c) => c.id === caseId);
      const next = cases.data[event.key === 'j' ? Math.min(index + 1, cases.data.length - 1) : Math.max(index - 1, 0)];
      if (next) openCase(next.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cases.data, caseId, openCase]);

  const list = (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-lg font-semibold">{t('Cases')}</h2>
          <Button size="sm" variant="primary" icon={<Plus />} onClick={() => openCapture()}>
            {t('New')}
          </Button>
        </div>
        <Segmented
          label={t('Show')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'attention', label: t('Needs me') },
            { value: 'open', label: t('All open') },
            { value: 'waiting', label: t('Waiting') },
            { value: 'closed', label: t('Closed') },
          ]}
        />
      </div>
      <div className="scroll-area min-h-0 flex-1">
        {cases.error ? <div className="p-4"><ErrorNote message={cases.error} onRetry={cases.refetch} /></div> : null}
        {!cases.data && !cases.error ? <div className="px-4"><Loading label={t('Loading cases')} /></div> : null}
        {cases.data?.length === 0 ? (
          <div className="px-4">
            <Empty title={filter === 'attention' ? t('Nothing needs you') : t('No cases here')}>{t('New work starts from a pasted message or a short instruction.')}</Empty>
          </div>
        ) : null}
        <ul>
          {cases.data?.map((item) => (
            <CaseRow key={item.id} item={item} selected={item.id === caseId} onSelect={() => openCase(item.id)} />
          ))}
        </ul>
      </div>
    </>
  );

  return (
    <MasterDetail
      list={list}
      detail={
        caseId ? (
          <CaseWorkspace key={caseId} caseId={caseId} />
        ) : (
          <div className="p-8">
            <Empty title={t('Choose a case')}>{t('Pick a case on the left to see its evidence, draft and next step. Press J and K to move through the list.')}</Empty>
          </div>
        )
      }
    />
  );
}
