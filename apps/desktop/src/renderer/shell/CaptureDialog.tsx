import type { CaptureAnalysis, WorkflowKind } from '@deskfolk/core/contracts';
import { BellPlus, Play, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useT } from '../lib/i18n';
import { categoryLabel, foundBy, workflowLabel } from '../lib/labels';
import { useAction, useQuery } from '../lib/query';
import { NO_MESSAGE, useUi, type NewMessage } from '../lib/store';
import { Composer } from '../screens/shared/Composer';
import { Button, Field, Select, TextInput } from '../ui/controls';
import { Notice, Pill } from '../ui/feedback';
import { Dialog } from '../ui/overlay';

function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="self-start text-sm text-muted underline decoration-line-strong underline-offset-2 hover:text-ink">
      {children}
    </button>
  );
}

/** What people can ask besides handing over a message. */
function Questions({ onPick }: { onPick: (text: string) => void }) {
  const t = useT();
  const examples = [t('Remind me to call the supplier on Thursday at 10'), t('Which clients have been waiting for more than five days?'), t('What did I promise this week?')];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-sm text-muted">{t('Or ask')}</span>
      {examples.map((example) => (
        <button key={example} type="button" onClick={() => onPick(example)} className="rounded-xs border border-line px-2 py-0.5 text-sm text-muted hover:bg-sunken hover:text-ink">
          {example}
        </button>
      ))}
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
          hint={analysis.client?.id === clientId ? foundBy(t, analysis.client) : undefined}
        >
          {(id) => (
            <Select id={id} value={clientId} onChange={(event) => setClientId(event.target.value)}>
              <option value="">{t('No client yet')}</option>
              {(clients.data ?? (analysis.client ? [analysis.client] : [])).map((client) => (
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

/** The message box for every other screen, and the step where the employee decides about a text that is no client's message. */
export function CaptureDialog() {
  const t = useT();
  const { open, message, analysis, asMessage, earlier } = useUi((state) => state.capture);
  const close = useUi((state) => state.closeCapture);
  const change = useUi((state) => state.changeCapture);
  const { run } = useAction();
  const changeMessage = useCallback((patch: Partial<NewMessage>) => change({ message: { ...useUi.getState().capture.message, ...patch } }), [change]);

  const ask = async (text: string) => {
    changeMessage({ text });
    const answer = await run('capture.analyze', { text });
    if (answer) change({ analysis: answer });
  };

  const done = () => {
    // The same text may still stand in the box on the first screen, and would be started twice from there.
    const ui = useUi.getState();
    if (ui.message.text.trim() === message.text.trim()) ui.clearMessage();
    close();
  };

  return (
    <Dialog open={open} onClose={close} title={t('New work')} width={640}>
      {analysis ? (
        <div className="flex flex-col gap-3">
          <p className="max-h-32 overflow-y-auto rounded-md border border-line bg-paper px-3 py-2 whitespace-pre-wrap">{message.text}</p>
          <Plan analysis={analysis} text={message.text} onDone={done} onMessage={() => change({ analysis: null, asMessage: true })} />
          <TextButton onClick={() => change({ analysis: null })}>{t('Change the text')}</TextButton>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Composer message={message} onChange={changeMessage} onPlan={(plan) => change({ analysis: plan })} onStarted={done} asMessage={asMessage} rows={8} />
          {earlier === null ? null : <TextButton onClick={() => change({ message: { ...NO_MESSAGE, text: earlier }, earlier: null })}>{t('Bring back the text that was here before')}</TextButton>}
          {message.text.trim() ? null : <Questions onPick={(text) => void ask(text)} />}
        </div>
      )}
    </Dialog>
  );
}
