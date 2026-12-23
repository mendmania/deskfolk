import { MAX_MESSAGE, type CaptureAnalysis, type CaptureGlance, type CaseSummary } from '@deskfolk/core/contracts';
import { ArrowRight, ExternalLink, FlaskConical, PenLine } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { call } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { COPIED_KEYS } from '../../lib/keys';
import { foundBy, statusLabel } from '../../lib/labels';
import { MESSAGE_BOX } from '../../lib/new-work';
import { useAction, useQuery } from '../../lib/query';
import { useUi, type NewMessage } from '../../lib/store';
import { Button, Field, Select, TextArea } from '../../ui/controls';
import { Notice } from '../../ui/feedback';
import { useOpenClaude } from './ClaudeApp';

const PAUSE_MS = 150;

/** What Deskfolk recognises in the text, on this computer. Only a suggestion: whoever starts is checked again. */
function useGlance(text: string): { glance: CaptureGlance | null; upToDate: boolean } {
  const [seen, setSeen] = useState<{ text: string; glance: CaptureGlance } | null>(null);
  useEffect(() => {
    if (!text.trim() || text.length > MAX_MESSAGE) {
      setSeen(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      call('capture.glance', { text })
        .then((glance) => !cancelled && setSeen({ text, glance }))
        .catch(() => !cancelled && setSeen(null));
    }, PAUSE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text]);
  return { glance: seen?.glance ?? null, upToDate: seen?.text === text };
}

function Samples({ onPick }: { onPick: (text: string) => void }) {
  const t = useT();
  const samples = useQuery('demo.samples', {}, []);
  if (!samples.data) return null;
  return (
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
  );
}

/** Nobody but the employee knows whether a client continues an open conversation or begins a new one. */
function WhichCase({ client, cases, busy, onChoose }: { client: string; cases: CaseSummary[]; busy: boolean; onChoose: (choice: { caseId: string } | { isNew: true }) => void }) {
  const t = useT();
  return (
    <Notice tone="attention" title={cases.length === 1 ? t('{client} has an open case. Is this message part of it?', { client }) : t('{client} has {n} open cases. Is this message part of one?', { client, n: cases.length })}>
      <ul className="mt-2 flex max-h-56 flex-col gap-1.5 overflow-y-auto">
        {cases.map((entry) => (
          <li key={entry.id}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onChoose({ caseId: entry.id })}
              className="flex w-full items-center gap-2 rounded-sm border border-line-strong bg-surface px-3 py-1.5 text-left hover:bg-sunken disabled:opacity-50"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{entry.title}</span>
                <span className="block text-sm text-muted">{statusLabel(t, entry.status)}</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-accent" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <Button className="mt-2" disabled={busy} onClick={() => onChoose({ isNew: true })}>
        {t('No, it is something new')}
      </Button>
    </Notice>
  );
}

interface ComposerProps {
  message: NewMessage;
  onChange: (patch: Partial<NewMessage>) => void;
  /** No client wrote this, or the employee wants to choose what happens with it. */
  onPlan: (analysis: CaptureAnalysis) => void;
  onStarted: () => void;
  /** The employee said that a client wrote this, however short it is. */
  asMessage?: boolean;
  /** The box on the first screen also takes what is pasted beside it. */
  home?: boolean;
  rows?: number;
}

/** From a client's message to a prepared reply: paste it, see who wrote it, one click. */
export function Composer({ message, onChange, onPlan, onStarted, asMessage = false, home = false, rows = 5 }: ComposerProps) {
  const t = useT();
  const { run, busy } = useAction();
  const toast = useUi((state) => state.toast);
  const openCase = useUi((state) => state.openCase);
  const openSettings = useUi((state) => state.openSettings);
  const openCapture = useUi((state) => state.openCapture);
  const demo = useUi((state) => state.app?.mode === 'demo');
  const claudeWrites = useUi((state) => state.app?.settings.runtime.kind === 'claude-app');
  const clients = useQuery('clients.list', {}, ['clients']);
  const ai = useQuery('runtime.status', {}, ['workspace']);
  const shortcut = useQuery('host.shortcut', {}, ['workspace'], { enabled: home });
  const claude = useOpenClaude();
  const { text } = message;
  const { glance, upToDate } = useGlance(text);
  const [question, setQuestion] = useState<{ client: string; cases: CaseSummary[] } | null>(null);
  const startButton = useRef<HTMLButtonElement>(null);

  const empty = text.trim() === '';
  const tooLong = text.length > MAX_MESSAGE;
  const isMessage = asMessage || !glance || glance.kind === 'message';
  const withClaude = claudeWrites && ai.data?.ready === true;
  const chosen = message.clientId === undefined ? (glance?.client?.id ?? null) : message.clientId;

  useEffect(() => setQuestion(null), [text, message.clientId]);

  // The text came in one piece, so what is left to do is to look at it and start. A window that opens with it does the same.
  useEffect(() => {
    if (!message.arrived) return;
    startButton.current?.focus();
    onChange({ arrived: false });
  }, [message.arrived, onChange]);

  useEffect(() => {
    if (!home) return;
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input,textarea,select,[contenteditable]') || document.querySelector('[role="dialog"]')) return;
      const pasted = event.clipboardData?.getData('text/plain') ?? '';
      if (!pasted.trim()) return;
      event.preventDefault();
      // Whatever stands in the box already is somebody's unfinished work.
      if (useUi.getState().message.text.trim()) openCapture({ text: pasted, arrived: true });
      else onChange({ text: pasted, clientId: undefined, arrived: true });
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [home, onChange, openCapture]);

  const plan = async () => {
    const analysis = await run('capture.analyze', { text, clientId: message.clientId, asMessage });
    if (analysis) onPlan(analysis);
  };

  const start = async (choice: { caseId?: string; isNew?: boolean } = {}) => {
    const clientId = message.clientId === undefined && !upToDate ? undefined : chosen;
    const result = await run('capture.reply', { text, clientId, asMessage, ...choice });
    if (!result) return;
    if (result.outcome === 'ask') return onPlan(result.analysis);
    if (result.outcome === 'which-case') return setQuestion(result);
    if (result.outcome === 'already-here') toast('info', t('Deskfolk already has this message. This is its case.'));
    if (result.outcome === 'added') toast('ok', t('The message was added to this case.'));
    onStarted();
    openCase(result.summary.id);
    if (withClaude && result.outcome !== 'already-here') await claude.open();
  };

  const working = busy !== null || claude.busy;
  const go = () => void (isMessage ? start() : plan());

  return (
    <div className="flex flex-col gap-2.5">
      <TextArea
        id={home ? MESSAGE_BOX : undefined}
        data-autofocus={message.arrived ? undefined : true}
        value={text}
        rows={rows}
        onChange={(event) => onChange({ text: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !empty && !tooLong && !working) go();
        }}
        aria-label={t('Client message, or what you need')}
        placeholder={t('Paste a client’s message here. You can also write what you need, for example “Remind me to call Mira on Thursday”.')}
      />

      {tooLong ? <Notice tone="attention">{t('This is too long for one message. Add it to the Library as a document instead.')}</Notice> : null}

      {!empty && isMessage && (clients.data?.length ?? 0) > 0 ? (
        <Field
          label={t('From')}
          hint={message.clientId === undefined && glance?.client ? foundBy(t, glance.client) : undefined}
        >
          {(id) => (
            <Select id={id} value={chosen ?? ''} onChange={(event) => onChange({ clientId: event.target.value || null })}>
              <option value="">{t('Not sure yet')}</option>
              {(clients.data ?? []).map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}

      {question ? (
        <WhichCase client={question.client} cases={question.cases} busy={working} onChoose={(choice) => void start(choice)} />
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button ref={startButton} data-autofocus={message.arrived || undefined} variant="primary" icon={isMessage ? withClaude ? <ExternalLink /> : <PenLine /> : <ArrowRight />} busy={working} disabled={empty || tooLong} onClick={go}>
            {isMessage ? (withClaude ? t('Prepare with Claude') : t('Prepare the reply')) : t('Continue')}
          </Button>
          {!empty && !tooLong && isMessage ? (
            <button type="button" disabled={working} onClick={() => void plan()} className="text-sm text-muted underline decoration-line-strong underline-offset-2 hover:text-ink disabled:opacity-50">
              {t('Something else…')}
            </button>
          ) : null}
        </div>
      )}

      {!empty && isMessage && ai.data && !ai.data.ready ? (
        <p className="text-sm text-muted">
          {t('No AI is connected yet, so nobody can write the reply.')}{' '}
          <button type="button" onClick={() => openSettings('ai')} className="text-accent underline decoration-accent-line underline-offset-2">
            {t('Connect one')}
          </button>
        </p>
      ) : null}

      {empty && shortcut.data?.state === 'on' ? <p className="text-sm text-muted">{t('Or copy it in any program and press {keys}.', { keys: COPIED_KEYS })}</p> : null}
      {empty && demo ? <Samples onPick={(sample) => onChange({ text: sample, clientId: undefined, arrived: true })} /> : null}
    </div>
  );
}

/** The box as it stands on both first screens. Its text survives switching between them. */
export function MessageBox({ rows }: { rows?: number }) {
  const t = useT();
  const message = useUi((state) => state.message);
  const setMessage = useUi((state) => state.setMessage);
  const clearMessage = useUi((state) => state.clearMessage);
  const openCapture = useUi((state) => state.openCapture);
  return (
    <section aria-label={t('New work')} className="mb-5 rounded-md border border-ink/60 bg-surface p-3 shadow-pixel">
      <Composer home message={message} rows={rows} onChange={setMessage} onStarted={clearMessage} onPlan={(analysis) => openCapture({ text: message.text, clientId: message.clientId }, analysis)} />
    </section>
  );
}
