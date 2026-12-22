import type { InboxItem } from '@deskfolk/core/contracts';
import { EyeOff, FolderInput, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { useLocale, useT } from '../../lib/i18n';
import { workflowLabel } from '../../lib/labels';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, Select, TextInput } from '../../ui/controls';
import { Pill } from '../../ui/feedback';
import { MailNotes } from '../shared/MailNotes';

const WORKFLOWS = ['quote-reply', 'order-status-reply', 'general-reply'] as const;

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

/** An e-mail conversation nobody has started on, and what to do with it. */
export function MailDetail({ item }: { item: InboxItem }) {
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
