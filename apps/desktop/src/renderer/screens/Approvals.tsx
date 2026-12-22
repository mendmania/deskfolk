import type { Approval } from '@deskfolk/core/contracts';
import { ClipboardCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDateTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { useQuery } from '../lib/query';
import { Segmented } from '../ui/controls';
import { Empty, ErrorNote, Loading, Pill } from '../ui/feedback';
import { MasterDetail } from '../ui/page';
import { CaseWorkspace } from './case/CaseWorkspace';

function ApprovalRow({ approval, selected, onSelect, now }: { approval: Approval; selected: boolean; onSelect: () => void; now: string }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const snoozed = approval.snoozedUntil !== null && approval.snoozedUntil > now;
  const tone = approval.status === 'pending' ? 'attention' : approval.status === 'approved' ? 'ok' : 'neutral';
  const label: Record<Approval['status'], string> = {
    pending: snoozed ? t('Snoozed') : t('Waiting for you'),
    approved: t('Approved'),
    rejected: t('Rejected'),
    invalidated: t('No longer valid'),
    expired: t('Expired'),
    cancelled: t('Cancelled'),
  };
  return (
    <li>
      <button type="button" onClick={onSelect} aria-current={selected ? 'true' : undefined} className={`block w-full border-b border-line px-4 py-2.5 text-left ${selected ? 'bg-accent-soft shadow-[inset_3px_0_0_var(--accent)]' : 'hover:bg-sunken'}`}>
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-semibold">{approval.caseTitle}</span>
          <Pill tone={tone}>{label[approval.status]}</Pill>
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted">
          {t('Copy a reply into your email')}
          {approval.clientName ? `, ${approval.clientName}` : ''}
        </span>
        <span className="mt-0.5 block truncate text-xs text-faint">
          {approval.status === 'invalidated' && approval.invalidationReason ? approval.invalidationReason : formatDateTime(approval.createdAt, language, timeZone)}
        </span>
      </button>
    </li>
  );
}

/** Everything waiting for a human decision. Opening an item shows the exact content, its evidence and its warnings. */
export function Approvals() {
  const t = useT();
  const { now } = useLocale();
  const [scope, setScope] = useState<'pending' | 'history'>('pending');
  const approvals = useQuery('approvals.list', { pendingOnly: scope === 'pending' }, ['approvals']);
  const [selected, setSelected] = useState<string | null>(null);
  const items = approvals.data ?? [];
  const current = items.find((a) => a.id === selected) ?? items[0] ?? null;
  useEffect(() => {
    if (current && current.id !== selected) setSelected(current.id);
  }, [current, selected]);

  const list = (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-line px-4 py-3">
        <h2 className="text-lg font-semibold">{t('Approvals')}</h2>
        <Segmented label={t('Show')} value={scope} onChange={setScope} options={[{ value: 'pending', label: t('Waiting for you') }, { value: 'history', label: t('All') }]} />
      </div>
      <div className="scroll-area min-h-0 flex-1">
        {approvals.error ? <div className="p-4"><ErrorNote message={approvals.error} onRetry={approvals.refetch} /></div> : null}
        {!approvals.data && !approvals.error ? <div className="px-4"><Loading label={t('Loading')} /></div> : null}
        {approvals.data?.length === 0 ? (
          <div className="px-4">
            <Empty title={t('Nothing to approve')} icon={<ClipboardCheck />}>
              {t('When an assistant finishes a draft, it waits here. No reply leaves this computer without your approval, and nothing is ever sent for you.')}
            </Empty>
          </div>
        ) : null}
        <ul>
          {items.map((approval) => (
            <ApprovalRow key={approval.id} approval={approval} selected={approval.id === current?.id} onSelect={() => setSelected(approval.id)} now={now} />
          ))}
        </ul>
      </div>
    </>
  );
  return <MasterDetail list={list} detail={current ? <CaseWorkspace key={current.caseId} caseId={current.caseId} /> : <div className="p-8" />} />;
}
