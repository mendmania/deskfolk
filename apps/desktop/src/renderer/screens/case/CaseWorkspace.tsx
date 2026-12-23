import type { CaseDetail, Message } from '@deskfolk/core/contracts';
import { ArrowRight, CircleStop, RefreshCw, User } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { useLocale, useT } from '../../lib/i18n';
import { STATUS_TONE, roleLabel, statusLabel, workflowLabel } from '../../lib/labels';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button } from '../../ui/controls';
import { ErrorNote, Loading, Notice, Pill, Section } from '../../ui/feedback';
import { Dialog } from '../../ui/overlay';
import { CaseGuide, stageOf, waitingNotes, type Stage } from './CaseGuide';
import { ColleagueNotes } from './ColleagueNotes';
import { DecisionBar } from './DecisionBar';
import { DraftPanel } from './DraftPanel';
import { MissingLists } from './MissingLists';
import { useDraftEdit } from './useDraftEdit';
import { WhoWrote } from './WhoWrote';
import { ExampleNotice } from '../shared/Example';
import { MailNotes } from '../shared/MailNotes';
import { EvidencePanel } from './EvidencePanel';
import { MemoryProposals, RemindersPanel, SourcesPanel, TasksPanel, TimelinePanel } from './SidePanels';

/** Stands beside the button that only closes the window, and undoes more than people expect. So it asks. */
function CloseCase({ id }: { id: string }) {
  const t = useT();
  const { run, busy } = useAction();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
        {t('Close case')}
      </Button>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={t('Close this case?')}
        width={460}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              {t('Keep it open')}
            </Button>
            <Button
              variant="danger"
              data-autofocus
              busy={busy === 'cases.setStatus'}
              onClick={async () => {
                if ((await run('cases.setStatus', { id, status: 'cancelled' }, t('Case closed'))) !== undefined) setAsking(false);
              }}
            >
              {t('Close case')}
            </Button>
          </>
        }
      >
        <p>{t('No more work is done on it, and its reminders are cancelled. You find it again in Cases, under Closed.')}</p>
      </Dialog>
    </>
  );
}

function Header({ detail, compact, stage }: { detail: CaseDetail; compact: boolean; stage: Stage | null }) {
  const t = useT();
  const openClient = useUi((state) => state.openClient);
  const { run } = useAction();
  const { summary } = detail;
  const active = detail.runs.find((r) => r.status === 'running' || r.status === 'queued');
  const failed = !active && detail.runs[0]?.status === 'failed' ? detail.runs[0] : null;
  return (
    <header className="shrink-0 border-b border-line bg-surface px-5 pt-4 pb-3">
      <div className={`flex items-start gap-3 ${compact ? 'pr-9' : ''}`}>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold">{summary.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <Pill tone={STATUS_TONE[summary.status]}>{statusLabel(t, summary.status)}</Pill>
            {detail.client ? (
              <button type="button" onClick={() => openClient(detail.client?.id ?? null)} className="inline-flex items-center gap-1 text-accent underline decoration-accent-line underline-offset-2">
                <User className="size-3.5" aria-hidden />
                {detail.client.name}
              </button>
            ) : (
              <span>{t('No client linked')}</span>
            )}
            <span>{workflowLabel(t, summary.workflow)}</span>
          </div>
        </div>
        {summary.status !== 'completed' && summary.status !== 'cancelled' ? (
          <CloseCase id={summary.id} />
        ) : null}
      </div>
      {active ? (
        <div className="mt-3 flex items-center gap-2 rounded-sm border border-accent-line bg-accent-soft px-2.5 py-1.5" role="status">
          <span className="size-2 animate-pulse rounded-xs bg-accent" aria-hidden />
          <span className="font-semibold">{roleLabel(t, active.assistantId)}</span>
          <span className="min-w-0 flex-1 truncate">{active.step ?? (active.status === 'queued' ? t('Waiting to start') : t('Working'))}</span>
          <Button size="sm" variant="ghost" icon={<CircleStop />} onClick={() => run('runs.cancel', { id: active.id })}>
            {t('Stop')}
          </Button>
        </div>
      ) : null}
      {stage ? (
        <CaseGuide detail={detail} stage={stage} showAction={!active} />
      ) : !active && summary.nextAction ? (
        <p className="mt-3 flex items-start gap-2 font-medium">
          <ArrowRight className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
          <span>{summary.nextAction}</span>
        </p>
      ) : null}
      {failed ? (
        <div className="mt-2">
          <Notice
            tone="block"
            title={t('The last step did not finish')}
            action={
              <Button size="sm" icon={<RefreshCw />} onClick={() => run('runs.retry', { id: failed.id })}>
                {t('Try again')}
              </Button>
            }
          >
            {failed.error}
          </Notice>
        </div>
      ) : null}
    </header>
  );
}

function MessageItem({ message, detail, unread }: { message: Message; detail: CaseDetail; unread: boolean }) {
  const t = useT();
  const item = useRef<HTMLLIElement>(null);
  // The case asks the employee to read this message, so it must not open out of sight below older ones.
  useEffect(() => {
    if (unread) item.current?.scrollIntoView({ block: 'center' });
  }, [unread]);
  const { language, timeZone } = useLocale();
  const outbound = message.direction === 'outbound';
  // One message can hold several e-mails: a client who wrote twice before anyone started.
  const mails = detail.mails.filter((mail) => mail.caseMessageId === message.id);
  return (
    <li ref={item} className={`rounded-md border px-3 py-2.5 ${outbound ? 'ml-8 border-accent-line bg-accent-soft' : 'mr-8 border-line bg-surface'}`}>
      <p className="mb-1 flex flex-wrap items-center gap-2 text-sm text-muted">
        <span className="font-semibold text-ink">{outbound ? t('You') : (message.senderName ?? detail.client?.name ?? t('Client'))}</span>
        <span>{formatDateTime(message.at, language, timeZone)}</span>
        {outbound ? <Pill tone="ok">{mails.length > 0 ? t('Sent from Gmail') : t('You confirmed sending')}</Pill> : null}
        {unread ? <Pill tone="attention">{t('Unread')}</Pill> : null}
      </p>
      {message.subject ? <p className="font-semibold">{message.subject}</p> : null}
      <p className="leading-relaxed break-words whitespace-pre-wrap">{message.body}</p>
      {mails.map((mail) => (
        <MailNotes key={mail.messageId ?? mail.receivedAt} mail={mail} />
      ))}
      {detail.viaClaudeApp.includes(message.id) ? <p className="mt-2 text-sm text-muted">{t('You gave this message to Claude, which passed it on here. Check that the text and the sender are right.')}</p> : null}
    </li>
  );
}

function Messages({ detail }: { detail: CaseDetail }) {
  const t = useT();
  if (detail.messages.length === 0) return null;
  const count = detail.unreadReply?.count ?? 0;
  const unread = count > 0 ? detail.messages.filter((message) => message.direction === 'inbound').slice(-count) : [];
  return (
    <Section title={t('Conversation')} count={detail.messages.length}>
      <ol className="flex flex-col gap-2">
        {detail.messages.map((message) => (
          <MessageItem key={message.id} message={message} detail={detail} unread={unread.includes(message)} />
        ))}
      </ol>
    </Section>
  );
}

function NotesOrSummary({ detail }: { detail: CaseDetail }) {
  const t = useT();
  if (detail.notes) {
    return (
      <Section title={t('Meeting summary')}>
        {detail.notes.summary ? <p className="leading-relaxed">{detail.notes.summary}</p> : <p className="text-muted">{t('Not summarised yet.')}</p>}
        <p className="mt-1.5 text-sm text-muted">
          {detail.notes.meetingDate ? t('Meeting date: {date}. Dates such as "next Tuesday" are counted from it.', { date: detail.notes.meetingDate }) : t('No meeting date was confirmed, so relative dates were left unresolved.')}
        </p>
        <details className="mt-2">
          <summary className="cursor-default text-sm font-medium text-accent">{t('Show the original notes')}</summary>
          <p className="mt-1.5 rounded-md border border-line bg-surface p-3 leading-relaxed whitespace-pre-wrap">{detail.notes.text}</p>
        </details>
      </Section>
    );
  }
  if (detail.documentSummary) {
    return (
      <Section title={t('Summary of {title}', { title: detail.documentSummary.title })}>
        <p className="leading-relaxed">{detail.documentSummary.summary}</p>
        {detail.documentSummary.keyPoints.length > 0 ? (
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {detail.documentSummary.keyPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        ) : null}
      </Section>
    );
  }
  return null;
}

/** The working surface for one case. Used as a full pane in Queue view and in a drawer in Office view. */
export function CaseWorkspace({ caseId, compact = false }: { caseId: string; compact?: boolean }) {
  const t = useT();
  const query = useQuery('cases.get', { id: caseId }, ['cases', 'approvals', 'documents', 'reminders', 'tasks', 'runs', 'memory']);
  if (query.error && !query.data) return <div className="p-5"><ErrorNote message={query.error} onRetry={query.refetch} retryLabel={t('Try again')} /></div>;
  if (!query.data) return <div className="p-5"><Loading label={t('Opening the case')} /></div>;
  return <Loaded detail={query.data} compact={compact} />;
}

/** Old numbers look exactly like new ones, so the reply says when it was built from a list that may have changed. */
function OutdatedSources({ detail, stage }: { detail: CaseDetail; stage: Stage | null }) {
  const t = useT();
  const openDocument = useUi((state) => state.openDocument);
  const { outdatedSources } = detail;
  const first = outdatedSources[0];
  if (!first || (stage !== 'check' && stage !== 'decide' && stage !== 'missing' && stage !== 'send')) return null;
  return (
    <Notice
      tone="attention"
      title={first.ageDays === 1 ? t('{file} is 1 day old', { file: first.title }) : t('{file} is {n} days old', { file: first.title, n: first.ageDays })}
      action={
        <Button size="sm" onClick={() => openDocument(first.id)}>
          {t('Update it')}
        </Button>
      }
    >
      {outdatedSources.length > 1 ? t('This reply uses it and {n} other old list(s). Add newer copies, or check the numbers yourself.', { n: outdatedSources.length - 1 }) : t('This reply uses it. Add a newer copy, or check the numbers yourself.')}
    </Notice>
  );
}

/** What the employee has to act on comes first; what it is based on follows. */
function panelOrder(stage: Stage | null): ('messages' | 'evidence' | 'draft')[] {
  if (stage === 'check' || stage === 'send') return ['draft', 'evidence', 'messages'];
  if (stage === 'decide' || stage === 'missing') return ['evidence', 'draft', 'messages'];
  return ['messages', 'evidence', 'draft'];
}

function Loaded({ detail, compact }: { detail: CaseDetail; compact: boolean }) {
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const draft = useDraftEdit(detail);
  const currentId = draft.current?.id;
  // Ticks belong to one exact version; a new version starts with none.
  useEffect(() => {
    setAcknowledged([]);
  }, [currentId]);
  const toggle = (message: string) => setAcknowledged((list) => (list.includes(message) ? list.filter((m) => m !== message) : [...list, message]));

  const stage = stageOf(detail);
  const content = useRef<HTMLDivElement>(null);
  const written = detail.drafts.find((draft) => draft.isCurrent && draft.author === 'assistant')?.id;
  // A new step, or a newly written reply, starts at the first panel. An unread message scrolls itself into view.
  useEffect(() => {
    if (stage !== 'read-message') content.current?.scrollTo({ top: 0 });
  }, [stage, written]);

  const panels = {
    messages: <Messages key="messages" detail={detail} />,
    evidence: <EvidencePanel key="evidence" detail={detail} missingFirst={stage === 'missing'} />,
    draft: <DraftPanel key="draft" detail={detail} acknowledged={acknowledged} onToggleAcknowledged={toggle} />,
  };
  const notes = <ColleagueNotes key="notes" detail={detail} />;
  const noteWaits = waitingNotes(detail) > 0;
  const main = (
    <>
      {detail.example ? <ExampleNotice caseId={detail.summary.id} /> : null}
      <WhoWrote detail={detail} />
      <NotesOrSummary detail={detail} />
      {noteWaits ? notes : null}
      {stage === 'check' || stage === 'missing' ? <MissingLists detail={detail} /> : null}
      <OutdatedSources detail={detail} stage={stage} />
      {panelOrder(stage).map((panel) => panels[panel])}
      {noteWaits ? null : notes}
    </>
  );
  const side = (
    <>
      <MemoryProposals detail={detail} />
      <TasksPanel detail={detail} />
      <RemindersPanel detail={detail} />
      <SourcesPanel detail={detail} />
      <TimelinePanel detail={detail} />
    </>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header detail={detail} compact={compact} stage={stage} />
      {compact ? (
        <div ref={content} className="scroll-area min-h-0 flex-1 space-y-5 px-5 py-4">
          {main}
          {side}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div ref={content} className="scroll-area min-w-0 flex-1 space-y-5 px-5 py-4">{main}</div>
          <aside className="scroll-area w-[320px] shrink-0 space-y-5 border-l border-line bg-surface px-4 py-4">{side}</aside>
        </div>
      )}
      <DecisionBar detail={detail} draft={draft} acknowledged={acknowledged} />
    </div>
  );
}
