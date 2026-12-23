import type { CaptureAnalysis, WorkflowKind } from '@deskfolk/core/contracts';
import { BellPlus, CornerDownLeft, FlaskConical, Play, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { call, messageOf } from '../lib/api';
import { useT } from '../lib/i18n';
import { categoryLabel, workflowLabel } from '../lib/labels';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Field, Select, TextArea, TextInput } from '../ui/controls';
import { Notice, Pill } from '../ui/feedback';
import { Dialog } from '../ui/overlay';

function Suggestions({ onPick }: { onPick: (text: string) => void }) {
  const t = useT();
  const demo = useUi((state) => state.app?.mode === 'demo');
  const samples = useQuery('demo.samples', {}, [], { enabled: Boolean(demo) });
  const examples = [t('Remind me to call the supplier on Thursday at 10'), t('Which clients have been waiting for more than five days?'), t('What did I promise this week?')];
  return (
    <div className="flex flex-col gap-2">
      {demo && samples.data ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 text-sm text-muted">
            <FlaskConical className="size-3.5" aria-hidden />
            {t('Try a sample')}
          </span>
          {samples.data
            .filter((sample) => sample.text && sample.kind !== 'reply')
            .map((sample) => (
              <Button key={sample.name} size="sm" onClick={() => onPick(sample.text ?? '')}>
                {sample.name}
              </Button>
            ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-muted">{t('Or ask')}</span>
        {examples.map((example) => (
          <button key={example} type="button" onClick={() => onPick(example)} className="rounded-xs border border-line px-2 py-0.5 text-sm text-muted hover:bg-sunken hover:text-ink">
            {example}
          </button>
        ))}
      </div>
    </div>
  );
}

function Plan({ analysis, text, onDone, onMessage }: { analysis: CaptureAnalysis; text: string; onDone: () => void; onMessage: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const openCase = useUi((state) => state.openCase);
  const clients = useQuery('clients.list', {}, ['clients']);
  const documents = useQuery('documents.list', {}, ['documents']);
  const [workflow, setWorkflow] = useState<WorkflowKind | ''>(analysis.suggestedWorkflow ?? '');
  const [clientId, setClientId] = useState<string>(analysis.client?.id ?? '');
  const [createClient, setCreateClient] = useState(false);
  const [meetingDate, setMeetingDate] = useState('');
  const [versionId, setVersionId] = useState('');
  const [reminderLocal, setReminderLocal] = useState(analysis.reminder?.local ?? '');
  const [reminderTitle, setReminderTitle] = useState(analysis.reminder?.title ?? '');
  const now = useUi((state) => state.app?.now ?? '');
  const timeZone = useUi((state) => state.app?.timeZone ?? 'UTC');
  useEffect(() => {
    if (workflow === 'meeting-notes' && !meetingDate && now) {
      setMeetingDate(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now)));
    }
  }, [workflow, meetingDate, now, timeZone]);

  if (analysis.kind === 'question' && analysis.answer) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-lg font-semibold">{analysis.answer.title}</p>
        {analysis.answer.items.length === 0 ? <p className="text-muted">{t('Nothing matches right now.')}</p> : null}
        <ul className="flex flex-col">
          {analysis.answer.items.map((item, index) => (
            <li key={`${item.title}-${index}`} className="border-b border-line py-1.5 last:border-0">
              <button
                type="button"
                disabled={!item.caseId}
                onClick={() => {
                  openCase(item.caseId);
                  onDone();
                }}
                className="w-full text-left enabled:hover:text-accent"
              >
                <span className="font-medium">{item.title}</span>
                {item.detail ? <span className="block text-sm text-muted">{item.detail}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-3">
          <p className="flex-1 text-sm text-muted">{analysis.answer.about === 'app' ? t('No case was opened.') : t('Answered from your own records on this computer. No AI was used.')}</p>
          <Button size="sm" onClick={onMessage}>
            {t('A client asked this: prepare a reply')}
          </Button>
        </div>
      </div>
    );
  }

  if (analysis.kind === 'reminder') {
    return (
      <div className="flex flex-col gap-3">
        <Field label={t('Remind me to')}>{(id) => <TextInput id={id} value={reminderTitle} onChange={(event) => setReminderTitle(event.target.value)} />}</Field>
        <Field label={t('When')} hint={analysis.reminder?.rule ?? undefined}>
          {(id) => <TextInput id={id} type="datetime-local" value={reminderLocal} onChange={(event) => setReminderLocal(event.target.value)} />}
        </Field>
        {analysis.reminder?.ambiguity ? <Notice tone="attention">{analysis.reminder.ambiguity}</Notice> : null}
        <div>
          <Button
            variant="primary"
            icon={<BellPlus />}
            disabled={!reminderLocal || !reminderTitle.trim()}
            busy={busy === 'reminders.create'}
            onClick={async () => {
              const created = await run('reminders.create', { title: reminderTitle, local: reminderLocal.slice(0, 16), rule: analysis.reminder?.rule ?? null, clientId: clientId || null }, t('Reminder set'));
              if (created) onDone();
            }}
          >
            {t('Set reminder')}
          </Button>
        </div>
      </div>
    );
  }

  const needsDocument = workflow === 'document-summary';
  const start = async () => {
    const summary = await run('capture.start', {
      text,
      workflow: workflow || null,
      title: analysis.title,
      clientId: clientId || null,
      newClient: !clientId && createClient && analysis.newClient ? analysis.newClient : null,
      meetingDate: workflow === 'meeting-notes' ? meetingDate || null : null,
      versionId: needsDocument ? versionId || null : null,
    });
    if (summary) {
      openCase(summary.id);
      onDone();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-md border border-line bg-sunken px-3 py-2.5">
        <p className="text-sm text-muted">{t('What I understood')}</p>
        <p className="font-medium">{analysis.understood || analysis.title}</p>
      </div>

      <Field label={t('What should happen')}>
        {(id) => (
          <Select id={id} value={workflow} onChange={(event) => setWorkflow(event.target.value as WorkflowKind | '')}>
            {analysis.suggestedWorkflow === null ? <option value="">{t('Claude decides when it reads the message')}</option> : null}
            {(['quote-reply', 'order-status-reply', 'general-reply', 'meeting-notes', 'document-summary'] as const).map((kind) => (
              <option key={kind} value={kind}>
                {workflowLabel(t, kind)}
                {kind === analysis.suggestedWorkflow ? ` (${t('suggested')})` : ''}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {workflow === 'meeting-notes' ? (
        <Field label={t('When was the meeting?')} hint={t('"Next Tuesday" and "before Friday" are counted from this date.')}>
          {(id) => <TextInput id={id} type="date" value={meetingDate} onChange={(event) => setMeetingDate(event.target.value)} />}
        </Field>
      ) : needsDocument ? (
        <Field label={t('Which document?')}>
          {(id) => (
            <Select id={id} value={versionId} onChange={(event) => setVersionId(event.target.value)}>
              <option value="">{t('Choose a document from your Library')}</option>
              {(documents.data ?? []).map((document) => (
                <option key={document.id} value={document.current.id}>
                  {document.title}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : (
        <Field
          label={t('Client')}
          hint={analysis.client ? (analysis.client.matchedBy === 'email' ? t('Recognised from the sender’s e-mail address.') : t('Recognised from the company name.')) : undefined}
        >
          {(id) => (
            <Select id={id} value={clientId} onChange={(event) => setClientId(event.target.value)}>
              <option value="">{t('No client yet')}</option>
              {(clients.data ?? []).map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}

      {!clientId && analysis.newClient && workflow !== 'meeting-notes' && !needsDocument ? (
        <label className="flex items-start gap-2 rounded-md border border-line px-3 py-2">
          <input type="checkbox" checked={createClient} onChange={(event) => setCreateClient(event.target.checked)} className="mt-1 accent-[var(--accent)]" />
          <span>
            <span className="flex items-center gap-1.5 font-medium">
              <UserPlus className="size-4" aria-hidden />
              {t('Add {name} as a new client', { name: analysis.newClient.name })}
            </span>
            {analysis.newClient.contactName ? <span className="block text-sm text-muted">{[analysis.newClient.contactName, analysis.newClient.contactEmail].filter(Boolean).join(', ')}</span> : null}
          </span>
        </label>
      ) : null}
      {analysis.similarClients.length > 0 && !clientId ? (
        <Notice tone="attention" title={t('Similar client names exist')}>
          {t('Pick the right one above if this is one of them: {names}', { names: analysis.similarClients.map((c) => c.name).join(', ') })}
        </Notice>
      ) : null}
      {analysis.missingSources.length > 0 && (workflow === 'quote-reply' || workflow === 'order-status-reply') ? (
        <Notice tone="info" title={t('Sources this will need')}>
          {t('Not in your Library yet: {list}. You can add files on the case after starting; the draft will say what is missing rather than guess.', {
            list: analysis.missingSources.map((category) => categoryLabel(t, category)).join(', '),
          })}
        </Notice>
      ) : null}
      {analysis.questions.map((question) => (
        <p key={question} className="flex items-center gap-2 text-sm">
          <Pill tone="attention">{t('Question')}</Pill>
          {question}
        </p>
      ))}
      <div>
        <Button variant="primary" icon={<Play />} busy={busy === 'capture.start'} disabled={needsDocument && !versionId} onClick={start}>
          {t('Start')}
        </Button>
      </div>
    </div>
  );
}

/** Universal capture: one box for a pasted message, notes, a reminder or a question about your own work. */
export function CaptureDialog() {
  const t = useT();
  const capture = useUi((state) => state.capture);
  const close = useUi((state) => state.closeCapture);
  const [text, setText] = useState('');
  const [analysis, setAnalysis] = useState<CaptureAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (capture.open) {
      setText(capture.text);
      setAnalysis(null);
      setError(null);
    }
  }, [capture.open, capture.text]);

  const analyze = async (input = text, asMessage = false) => {
    if (!input.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setAnalysis(await call('capture.analyze', { text: input, clientId: capture.clientId, asMessage }));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={capture.open} onClose={close} title={t('New work')} width={640}>
      <div className="flex flex-col gap-3">
        <TextArea
          data-autofocus
          value={text}
          rows={analysis ? 4 : 8}
          onChange={(event) => {
            setText(event.target.value);
            setAnalysis(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void analyze();
          }}
          aria-label={t('What do you need?')}
          placeholder={t('Paste a client message or meeting notes, or type what you need, for example “Remind me to contact this seller on Thursday”.')}
        />
        {!analysis ? (
          <>
            <div className="flex items-center gap-2">
              <Button variant="primary" icon={<CornerDownLeft />} busy={busy} disabled={!text.trim()} onClick={() => analyze()}>
                {t('Continue')}
              </Button>
              <span className="text-sm text-muted">{t('Nothing starts until you confirm on the next step.')}</span>
            </div>
            <Suggestions
              onPick={(sample) => {
                setText(sample);
                void analyze(sample);
              }}
            />
          </>
        ) : (
          <Plan key={`${analysis.kind}:${analysis.title}`} analysis={analysis} text={text} onDone={close} onMessage={() => analyze(text, true)} />
        )}
        {error ? <Notice tone="block">{error}</Notice> : null}
      </div>
    </Dialog>
  );
}
