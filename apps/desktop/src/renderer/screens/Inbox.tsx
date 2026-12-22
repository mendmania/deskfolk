import type { InboxItem, InboxView } from '@deskfolk/core/contracts';
import { EyeOff, FolderInput, Play, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { workflowLabel } from '../lib/labels';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, IconButton, Select, TextInput } from '../ui/controls';
import { Empty, ErrorNote, Loading, Notice, Pill } from '../ui/feedback';
import { MasterDetail } from '../ui/page';
import { MailNotes } from './shared/MailNotes';

const WORKFLOWS = ['quote-reply', 'order-status-reply', 'general-reply'] as const;

function InboxRow({ item, selected, onSelect }: { item: InboxItem; selected: boolean; onSelect: () => void }) {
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
          <span className="min-w-0 flex-1 truncate font-semibold">{item.subject}</span>
          {item.client ? null : <Pill tone="attention">{t('New sender')}</Pill>}
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted">{item.mails.at(-1)?.body.replace(/\s+/g, ' ')}</span>
        <span className="mt-0.5 block truncate text-xs text-faint">
          {[item.senderName ?? item.senderEmail, item.client?.name].filter(Boolean).join(', ')}, {formatDateTime(item.receivedAt, language, timeZone)}
        </span>
      </button>
    </li>
  );
}

/** Which client a new sender belongs to: an existing one, or a new one with this name. */
function ClientChoice({ item, clientId, newName, onClient, onName }: { item: InboxItem; clientId: string; newName: string; onClient: (id: string) => void; onName: (name: string) => void }) {
  const t = useT();
  const clients = useQuery('clients.list', {}, ['clients']);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="w-full text-sm text-muted">{t('Deskfolk does not know {email} yet. Who is it?', { email: item.senderEmail })}</p>
      <Select aria-label={t('Client')} value={clientId} onChange={(event) => onClient(event.target.value)} className="h-9 w-56">
        <option value="">{t('New client')}</option>
        {(clients.data ?? []).map((client) => (
          <option key={client.id} value={client.id}>
            {client.name}
          </option>
        ))}
      </Select>
      {clientId ? null : <TextInput aria-label={t('Name of the new client')} placeholder={t('Name of the new client')} value={newName} onChange={(event) => onName(event.target.value)} className="h-9 w-64" />}
    </div>
  );
}

function InboxDetail({ item }: { item: InboxItem }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run, busy } = useAction();
  const openCase = useUi((state) => state.openCase);
  const openClient = useUi((state) => state.openClient);
  const toast = useUi((state) => state.toast);
  const [workflow, setWorkflow] = useState<(typeof WORKFLOWS)[number] | ''>('');
  const [clientId, setClientId] = useState('');
  const [newName, setNewName] = useState('');
  const [caseId, setCaseId] = useState(item.suggestedCases[0]?.id ?? '');
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const starting = busy === 'inbox.start';
  const known = item.client !== null || clientId !== '' || newName.trim() !== '';
  const target = item.suggestedCases.find((candidate) => candidate.id === caseId) ?? item.suggestedCases[0];

  const start = async () => {
    const summary = await run('inbox.start', {
      id: item.id,
      ...(workflow ? { workflow } : {}),
      ...(item.client ? {} : clientId ? { clientId } : { newClientName: newName.trim() }),
    });
    if (!summary) return;
    // Reading takes a few seconds. Whoever has moved on to another e-mail is not pulled away from it.
    if (onScreen.current) openCase(summary.id);
    else toast('ok', t('Case started: {title}', { title: summary.title }));
  };
  const addToCase = async () => {
    if (target && (await run('inbox.addToCase', { id: item.id, caseId: target.id }))) openCase(target.id);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line bg-surface px-5 pt-4 pb-3">
        <h1 className="truncate text-xl font-semibold">{item.subject}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted">
          <span className="font-semibold text-ink">{item.senderName ?? item.senderEmail}</span>
          {item.senderName ? <span>{item.senderEmail}</span> : null}
          {item.client ? (
            <button type="button" onClick={() => openClient(item.client?.id ?? null)} className="text-accent underline decoration-accent-line underline-offset-2">
              {item.client.name}
            </button>
          ) : (
            <Pill tone="attention">{t('New sender')}</Pill>
          )}
        </p>
      </header>
      <div className="scroll-area min-h-0 flex-1 px-5 py-4">
        <ol className="flex max-w-[78ch] flex-col gap-3">
          {item.mails.map((mail) => (
            <li key={mail.id} className="rounded-md border border-line bg-surface px-4 py-3">
              <p className="mb-1.5 text-sm text-muted">{formatDateTime(mail.receivedAt, language, timeZone)}</p>
              <p className="leading-relaxed break-words whitespace-pre-wrap">{mail.body || t('(This e-mail has no text.)')}</p>
              <MailNotes mail={mail} />
            </li>
          ))}
        </ol>
      </div>
      <footer className="flex shrink-0 flex-col gap-2 border-t border-line-strong bg-surface px-5 py-2.5">
        {item.client ? null : <ClientChoice item={item} clientId={clientId} newName={newName} onClient={setClientId} onName={setNewName} />}
        {target ? (
          <div className="flex flex-wrap items-center gap-2">
            {item.suggestedCases.length > 1 ? (
              <Select aria-label={t('Case')} value={target.id} onChange={(event) => setCaseId(event.target.value)} className="h-9 w-64">
                {item.suggestedCases.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.title}
                  </option>
                ))}
              </Select>
            ) : null}
            <Button variant="primary" icon={<FolderInput />} busy={busy === 'inbox.addToCase'} disabled={starting} onClick={addToCase}>
              {t('Add to this case')}
            </Button>
            <p className="min-w-0 flex-1 text-sm text-muted">
              {target.sameConversation ? t('It is in the same Gmail conversation as “{title}”.', { title: target.title }) : t('“{title}” is waiting for an answer from this client.', { title: target.title })}
            </p>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={target ? 'secondary' : 'primary'} icon={<Play />} busy={starting} disabled={!known} onClick={start}>
            {target ? t('Start a new case') : t('Start')}
          </Button>
          <Select aria-label={t('What should happen')} value={workflow} onChange={(event) => setWorkflow(event.target.value as typeof workflow)} disabled={starting} className="h-9 w-56">
            <option value="">{t('Deskfolk decides')}</option>
            {WORKFLOWS.map((kind) => (
              <option key={kind} value={kind}>
                {workflowLabel(t, kind)}
              </option>
            ))}
          </Select>
          <Button variant="ghost" icon={<EyeOff />} disabled={starting} busy={busy === 'inbox.hide'} onClick={() => run('inbox.hide', { id: item.id }, t('Hidden here. It is still in Gmail.'))}>
            {t('Hide')}
          </Button>
          <p className="ml-1 min-w-[16rem] flex-1 text-sm text-muted">{starting ? t('Your Chief of staff is reading the e-mail…') : t('No assistant has read this yet. It is sent to your AI only when you start.')}</p>
        </div>
      </footer>
    </div>
  );
}

function NotReady({ view }: { view: InboxView }) {
  const t = useT();
  const go = useUi((state) => state.go);
  const text = {
    off: t('Switch it on in Settings → Email to see your clients’ e-mails here.'),
    'not-connected': t('Connect your Google account in Settings → Email first.'),
    'no-permission': t('Google has not allowed Deskfolk to read e-mails yet. Sign in again in Settings → Email and allow it.'),
    ready: '',
  }[view.state];
  return (
    <div className="p-8">
      <Empty title={t('The Inbox is not ready')} action={<Button onClick={() => go('settings')}>{t('Open Settings')}</Button>}>
        {text}
      </Empty>
    </div>
  );
}

function ListHeader({ view, onRefresh, busy }: { view: InboxView; onRefresh: () => void; busy: boolean }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const checking = busy || view.checking;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold">{t('Inbox')}</h2>
        <p className="truncate text-xs text-muted" role="status">
          {checking ? t('Checking Gmail…') : view.checkedAt ? t('Checked {when}', { when: formatDateTime(view.checkedAt, language, timeZone) }) : t('Not checked yet')}
        </p>
      </div>
      <IconButton label={t('Check Gmail now')} disabled={checking} onClick={onRefresh}>
        <RefreshCw className={checking ? 'animate-spin' : ''} />
      </IconButton>
    </div>
  );
}

/** E-mails from clients that nobody has answered or started work on. */
export function Inbox() {
  const t = useT();
  const inbox = useQuery('inbox.list', {}, ['inbox', 'cases', 'clients', 'workspace']);
  const mailId = useUi((state) => state.mailId);
  const openMail = useUi((state) => state.openMail);
  const { run, busy } = useAction();
  const view = inbox.data;

  if (inbox.error && !view) return <div className="p-6"><ErrorNote message={inbox.error} onRetry={inbox.refetch} retryLabel={t('Try again')} /></div>;
  if (!view) return <div className="p-6"><Loading label={t('Opening the Inbox')} /></div>;
  if (view.state !== 'ready') return <NotReady view={view} />;

  // A newer message in the same conversation keeps the conversation selected.
  const selected = view.items.find((item) => item.mails.some((mail) => mail.id === mailId)) ?? view.items[0];
  const list = (
    <>
      <ListHeader view={view} busy={busy === 'inbox.refresh'} onRefresh={() => run('inbox.refresh', {})} />
      <div className="scroll-area min-h-0 flex-1">
        {view.error ? (
          <div className="p-3">
            <Notice tone="attention" title={t('Gmail could not be checked')}>
              {view.error}
            </Notice>
          </div>
        ) : null}
        {view.items.length === 0 && !view.error ? (
          <div className="px-4">
            <Empty title={t('No client e-mails waiting')}>{t('New ones appear here a few minutes after they arrive.')}</Empty>
          </div>
        ) : null}
        <ul>
          {view.items.map((item) => (
            <InboxRow key={item.id} item={item} selected={item === selected} onSelect={() => openMail(item.id)} />
          ))}
        </ul>
        {view.moreToCome ? <p className="px-4 py-3 text-sm text-muted">{t('More are waiting in Gmail. They follow with the next check.')}</p> : null}
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 border-t border-line px-4 py-3 text-sm text-muted">
        <p>
          {t('Only your clients’ e-mails are shown. To bring in one from someone new, give it the label “Deskfolk” in Gmail.')}
          {view.labelFound === false ? ` ${t('That label does not exist in your Gmail yet, so create it first.')}` : ''}
        </p>
        {view.hidden > 0 ? (
          <button type="button" disabled={busy !== null} onClick={() => run('inbox.showHidden', {})} className="self-start text-accent underline decoration-accent-line underline-offset-2">
            {t('Show hidden e-mails ({n})', { n: view.hidden })}
          </button>
        ) : null}
      </div>
    </>
  );
  return (
    <MasterDetail
      list={list}
      detail={
        selected ? (
          <InboxDetail key={selected.mails[0]?.id ?? selected.id} item={selected} />
        ) : (
          <div className="p-8">
            <Empty title={t('Nothing to answer')}>{t('Answers to a reply you sent go straight to their case, not here.')}</Empty>
          </div>
        )
      }
    />
  );
}
