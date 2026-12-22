import type { CaseDetail } from '@deskfolk/core/contracts';
import { BellRing, Check, FilePlus2, FileSpreadsheet, FlaskConical, Trash2, X } from 'lucide-react';
import { formatDateTime, formatLocal } from '../../lib/format';
import { useLocale, useT } from '../../lib/i18n';
import { actorLabel, categoryLabel } from '../../lib/labels';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, IconButton } from '../../ui/controls';
import { FoldedSection, Pill, Section } from '../../ui/feedback';
import { ColumnCheckButton } from '../shared/ColumnSetup';

export function TasksPanel({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run } = useAction();
  const tasks = detail.tasks.filter((task) => task.status !== 'cancelled');
  if (tasks.length === 0) return null;
  return (
    <Section title={t('Tasks')} count={tasks.length}>
      <ul className="flex flex-col">
        {tasks.map((task) => (
          <li key={task.id} className="border-b border-line py-2 last:border-0">
            <div className="flex items-start gap-2">
              {task.status === 'proposed' ? (
                <Pill tone="attention">{t('Suggested')}</Pill>
              ) : (
                <input
                  type="checkbox"
                  checked={task.status === 'done'}
                  onChange={(event) => run('tasks.setStatus', { id: task.id, status: event.target.checked ? 'done' : 'open' })}
                  aria-label={task.title}
                  className="mt-1 accent-[var(--accent)]"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className={task.status === 'done' ? 'text-muted line-through' : ''}>{task.title}</p>
                <p className="text-sm text-muted">
                  {[task.assignee ? t('For {name}', { name: task.assignee }) : null, task.dueAt ? t('Due {when}', { when: formatDateTime(task.dueAt, language, timeZone) }) : null].filter(Boolean).join(', ')}
                </p>
                {task.dueNote ? <p className="text-sm text-attention">{task.dueNote}</p> : null}
              </div>
            </div>
            {task.status === 'proposed' ? (
              <div className="mt-1.5 flex gap-1.5 pl-1">
                <Button size="sm" icon={<Check />} onClick={() => run('tasks.confirm', { id: task.id }, t('Task added'))}>
                  {t('Add to my tasks')}
                </Button>
                <Button size="sm" variant="ghost" icon={<X />} onClick={() => run('tasks.setStatus', { id: task.id, status: 'cancelled' })}>
                  {t('Dismiss')}
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function RemindersPanel({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const { language } = useLocale();
  const { run } = useAction();
  if (detail.reminders.length === 0) return null;
  return (
    <Section title={t('Reminders')} count={detail.reminders.length}>
      <ul className="flex flex-col">
        {detail.reminders.map((reminder) => (
          <li key={reminder.id} className="flex items-start gap-2 border-b border-line py-2 last:border-0">
            <BellRing className={`mt-0.5 size-4 shrink-0 ${reminder.status === 'due' ? 'text-attention' : 'text-faint'}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className={reminder.status === 'cancelled' || reminder.status === 'done' ? 'text-muted line-through' : ''}>{reminder.title}</p>
              <p className="text-sm text-muted">
                {formatLocal(reminder.localIntent.local, language)}
                {reminder.status === 'due' ? `, ${t('due now')}` : ''}
                {reminder.status === 'cancelled' && reminder.cancelReason ? `, ${t('cancelled')}: ${reminder.cancelReason}` : ''}
              </p>
            </div>
            {reminder.status === 'scheduled' || reminder.status === 'due' ? (
              <IconButton label={t('Cancel reminder')} onClick={() => run('reminders.cancel', { id: reminder.id })}>
                <Trash2 />
              </IconButton>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function SourcesPanel({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const { run } = useAction();
  const demo = useUi((state) => state.app?.mode === 'demo');
  const toast = useUi((state) => state.toast);
  const showEvidence = useUi((state) => state.showEvidence);
  const caseId = detail.summary.id;
  const importFiles = async () => {
    const result = await run('host.importDocuments', { scope: 'case', caseId, clientId: detail.summary.clientId });
    if (!result || result.cancelled) return;
    for (const rejected of result.rejected) toast('error', `${rejected.filename}: ${rejected.reason}`);
    if (result.imported.length > 0) toast('ok', t('{n} source(s) added to this case', { n: result.imported.length }));
  };
  const samples = detail.summary.workflow === 'order-status-reply' ? (['orders.csv'] as const) : (['prices.csv', 'stock.csv', 'prices-conflict.csv'] as const);
  const attached = new Set(detail.documents.map((d) => d.title));
  return (
    <Section
      title={t('Sources for this case')}
      count={detail.documents.length}
      action={
        <Button size="sm" variant="ghost" icon={<FilePlus2 />} onClick={importFiles}>
          {t('Add files')}
        </Button>
      }
    >
      {detail.documents.length === 0 ? <p className="py-1 text-muted">{t('No files attached. Company-wide sources in your Library are used automatically.')}</p> : null}
      <ul className="flex flex-col">
        {detail.documents.map((document) => (
          <li key={document.id} className="flex items-center gap-2 border-b border-line py-1.5 last:border-0">
            <FileSpreadsheet className="size-4 shrink-0 text-faint" aria-hidden />
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left text-accent underline decoration-accent-line underline-offset-2"
              onClick={() => showEvidence({ versionId: document.current.id, messageId: null, caseId, sheet: null, rowNo: null, columnName: null, quote: '', filename: document.title })}
            >
              {document.title}
            </button>
            <Pill>{categoryLabel(t, document.category)}</Pill>
            <ColumnCheckButton document={document} quiet />
            {document.current.warnings.length > 0 ? <Pill tone="attention" title={document.current.warnings.join('\n')}>{t('Check')}</Pill> : null}
            <IconButton label={t('Remove from this case')} onClick={() => run('cases.unlinkDocument', { id: caseId, documentId: document.id })}>
              <X />
            </IconButton>
          </li>
        ))}
      </ul>
      {demo && samples.some((name) => !attached.has(name)) ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 text-sm text-muted">
            <FlaskConical className="size-3.5" aria-hidden />
            {t('Sample files')}
          </span>
          {samples
            .filter((name) => !attached.has(name))
            .map((name) => (
              <Button key={name} size="sm" onClick={() => run('demo.importSample', { name, caseId }, t('{file} added', { file: name }))}>
                {name}
              </Button>
            ))}
        </div>
      ) : null}
    </Section>
  );
}

export function MemoryProposals({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const { run } = useAction();
  if (detail.memoryProposals.length === 0) return null;
  return (
    <Section title={t('Worth remembering?')} count={detail.memoryProposals.length}>
      <ul className="flex flex-col gap-2">
        {detail.memoryProposals.map((memory) => (
          <li key={memory.id} className="rounded-md border border-attention/40 bg-attention-soft px-3 py-2.5">
            <p className="font-semibold">
              {memory.category.replace(/-/g, ' ')}: {memory.value}
            </p>
            {memory.sourceQuote ? <p className="mt-0.5 text-sm text-muted">“{memory.sourceQuote}”</p> : null}
            <p className="mt-1 text-sm">{t('Would be remembered for {client} only.', { client: memory.clientName ?? '' })}</p>
            <div className="mt-2 flex gap-1.5">
              <Button size="sm" variant="primary" icon={<Check />} onClick={() => run('memory.confirm', { id: memory.id }, t('Remembered for this client'))}>
                {t('Remember')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => run('memory.dismiss', { id: memory.id })}>
                {t('Do not remember')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function TimelinePanel({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  return (
    <FoldedSection title={t('What happened')} count={detail.timeline.length}>
      <ol className="flex flex-col">
        {detail.timeline.map((event) => (
          <li key={event.id} className="flex gap-2 border-b border-line py-1.5 text-sm last:border-0">
            <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${event.actor === 'employee' ? 'bg-accent' : event.kind.includes('conflict') || event.kind.includes('failed') ? 'bg-block' : 'bg-line-strong'}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-ink">{event.summary}</p>
              <p className="text-xs text-faint">
                {actorLabel(t, event.actor)}, {formatDateTime(event.at, language, timeZone)}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </FoldedSection>
  );
}
