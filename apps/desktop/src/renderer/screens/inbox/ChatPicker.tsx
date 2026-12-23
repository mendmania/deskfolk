import type { AvailableChat, ChosenChat } from '@deskfolk/core/contracts';
import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { Button, Select, TextInput } from '../../ui/controls';
import { ErrorNote, Loading, Notice } from '../../ui/feedback';
import { Dialog } from '../../ui/overlay';
import { chatName } from './ChatDetail';
import { LooksLikeClient } from './LooksLikeClient';

const COLLEAGUES = 'colleagues';
/** A long list is searched, not scrolled. */
const SHOWN = 60;

function ChatChoice({ chat, chosen, clients }: { chat: AvailableChat; chosen: ChosenChat | undefined; clients: { id: string; name: string }[] }) {
  const t = useT();
  const { run, busy } = useAction();
  const kinds = { direct: t('Direct message'), group: t('Group chat'), space: t('Space') };
  const name = chatName(t, chat);
  const choose = (value: string) => (value ? run('chat.choose', { id: chat.id, clientId: value === COLLEAGUES ? null : value }) : run('chat.remove', { id: chat.id }));
  return (
    <li className="border-b border-line py-2 last:border-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className={`truncate ${chosen ? 'font-semibold' : ''}`}>{name}</p>
          <p className="truncate text-sm text-muted">{chat.external ? t('{kind}, people outside your company can take part', { kind: kinds[chat.kind] }) : kinds[chat.kind]}</p>
        </div>
        <Select aria-label={t('Show {name}', { name })} value={chosen ? (chosen.client?.id ?? COLLEAGUES) : ''} disabled={busy !== null} onChange={(event) => choose(event.target.value)} className="h-9 w-56 shrink-0">
          <option value="">{t('Do not show')}</option>
          <option value={COLLEAGUES}>{t('Show: colleagues')}</option>
          {clients.map((client) => (
            <option key={client.id} value={client.id}>
              {t('Show: client {name}', { name: client.name })}
            </option>
          ))}
        </Select>
      </div>
      {chosen?.looksLike ? (
        <div className="mt-2">
          <LooksLikeClient chatId={chosen.id} client={chosen.looksLike} />
        </div>
      ) : null}
    </li>
  );
}

/** The employee decides chat by chat what Deskfolk may read. */
export function ChatPicker({ open, chosen, onClose }: { open: boolean; chosen: ChosenChat[]; onClose: () => void }) {
  const t = useT();
  const { run } = useAction();
  const clients = useQuery('clients.list', {}, ['clients'], { enabled: open });
  const available = useQuery('chat.available', {}, [], { enabled: open });
  const [search, setSearch] = useState('');
  useEffect(() => {
    if (!open) setSearch('');
  }, [open]);

  const close = () => {
    onClose();
    if (chosen.length > 0) void run('chat.refresh', {});
  };
  const listed = available.data?.chats ?? [];
  // A chat the employee has left is no longer listed by Google, but can still be removed here.
  const gone = chosen.filter((chat) => available.data && !listed.some((candidate) => candidate.id === chat.id)).map((chat): AvailableChat => ({ ...chat, lastActiveAt: null }));
  const wanted = search.trim().toLowerCase();
  const all = [...gone, ...listed];
  const matching = all.filter((chat) => chatName(t, chat).toLowerCase().includes(wanted));
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t('Choose chats')}
      width={640}
      footer={
        <Button variant="primary" onClick={close}>
          {t('Done')}
        </Button>
      }
    >
      <p className="mb-3 text-muted">{t('Deskfolk reads messages only in the chats you show here. The list has names only.')}</p>
      {available.error ? <ErrorNote message={available.error} onRetry={available.refetch} retryLabel={t('Try again')} /> : null}
      {!available.data && !available.error ? <Loading label={t('Asking Google Chat for your chats')} /> : null}
      {available.data ? (
        <>
          {all.length > 8 ? <TextInput data-autofocus value={search} onChange={(event) => setSearch(event.target.value)} aria-label={t('Search chats')} placeholder={t('Search chats')} className="mb-2" /> : null}
          <ul>
            {matching.slice(0, SHOWN).map((chat) => (
              <ChatChoice key={chat.id} chat={chat} chosen={chosen.find((candidate) => candidate.id === chat.id)} clients={clients.data ?? []} />
            ))}
          </ul>
          {matching.length === 0 ? <p className="py-3 text-muted">{all.length === 0 ? t('Google Chat has no chats for this account.') : t('No chat with that name.')}</p> : null}
          {matching.length > SHOWN || !available.data.complete ? (
            <div className="mt-2">
              <Notice tone="info">{t('Not every chat is listed. Search for the name.')}</Notice>
            </div>
          ) : null}
        </>
      ) : null}
    </Dialog>
  );
}
