import type { ChatItem, ChatLine } from '@deskfolk/core/contracts';
import { Check, ExternalLink, FolderInput, Paperclip, Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDateTime } from '../../lib/format';
import type { Translate } from '../../lib/i18n';
import { useLocale, useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, Select } from '../../ui/controls';
import { Pill } from '../../ui/feedback';
import { LooksLikeClient } from './LooksLikeClient';

export function chatName(t: Translate, chat: { name: string | null }): string {
  return chat.name ?? t('Chat without a name');
}

function Line({ line, ticked, onToggle }: { line: ChatLine; ticked: boolean; onToggle: () => void }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const sender = line.own ? t('You') : (line.senderName ?? t('Someone'));
  const content = (
    <span className="min-w-0 flex-1">
      <span className="mb-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted">
        <span className="font-semibold text-ink">{sender}</span>
        <span>{formatDateTime(line.sentAt, language, timeZone)}</span>
      </span>
      <span className="block leading-relaxed break-words whitespace-pre-wrap">{line.text || t('(This message has no text.)')}</span>
      {line.attachments.length > 0 ? (
        <span className="mt-1 flex items-start gap-1.5 text-sm text-muted">
          <Paperclip className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            <span className="font-medium text-ink">{line.attachments.join(', ')}</span>. {t('Deskfolk does not open attachments. If the reply needs one, save it from Google Chat and add it to the case.')}
          </span>
        </span>
      ) : null}
      {line.truncated ? <span className="mt-1 block text-sm text-attention">{t('This message was too long to show completely. Read the rest in Google Chat.')}</span> : null}
    </span>
  );
  // Only messages that still wait can be used. The others show what they are about.
  if (!line.waiting) return <li className="ml-8 rounded-md border border-line bg-sunken px-4 py-2.5">{content}</li>;
  return (
    <li className="rounded-md border border-line bg-surface">
      <label className="flex items-start gap-3 px-4 py-3">
        <input type="checkbox" checked={ticked} onChange={onToggle} aria-label={t('Use the message from {name}', { name: sender })} className="mt-1 accent-[var(--accent)]" />
        {content}
      </label>
    </li>
  );
}

/** New messages in a chosen chat. A client's become a case, or join one; a colleague's can only join one. */
export function ChatDetail({ item }: { item: ChatItem }) {
  const t = useT();
  const { run, busy } = useAction();
  const openCase = useUi((state) => state.openCase);
  const openClient = useUi((state) => state.openClient);
  const toast = useUi((state) => state.toast);
  const [unticked, setUnticked] = useState<string[]>([]);
  const [caseId, setCaseId] = useState('');
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const { chat } = item;
  const messageIds = item.lines.filter((line) => line.waiting && !unticked.includes(line.id)).map((line) => line.id);
  const nothing = messageIds.length === 0;
  const target = item.cases.find((candidate) => candidate.id === caseId) ?? item.cases[0];
  const joins = target !== undefined && (chat.client === null || target.likely);
  const starting = busy === 'chat.start';
  const toggle = (id: string) => setUnticked((list) => (list.includes(id) ? list.filter((other) => other !== id) : [...list, id]));

  const start = async () => {
    const summary = await run('chat.start', { id: chat.id, messageIds });
    if (!summary) return;
    // Reading takes a few seconds. Whoever has moved on is not pulled away.
    if (onScreen.current) openCase(summary.id);
    else toast('ok', t('Case started: {title}', { title: summary.title }));
  };
  const addToCase = async () => {
    if (target && (await run('chat.addToCase', { id: chat.id, messageIds, caseId: target.id }))) openCase(target.id);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-line bg-surface px-5 pt-4 pb-3">
        <h1 className="truncate text-xl font-semibold">{chatName(t, chat)}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted">
          {chat.client ? (
            <button type="button" onClick={() => openClient(chat.client?.id ?? null)} className="text-accent underline decoration-accent-line underline-offset-2">
              {chat.client.name}
            </button>
          ) : (
            <span>{t('Colleagues')}</span>
          )}
          {item.answered ? <Pill>{t('You wrote back')}</Pill> : null}
          {item.canOpen ? (
            <button type="button" onClick={() => run('host.openChat', { id: chat.id })} className="inline-flex items-center gap-1 text-accent underline decoration-accent-line underline-offset-2">
              <ExternalLink className="size-3.5" aria-hidden />
              {t('Open in Google Chat')}
            </button>
          ) : null}
        </p>
      </header>
      <div className="scroll-area min-h-0 flex-1 px-5 py-4">
        {chat.looksLike ? (
          <div className="mb-3 max-w-[78ch]">
            <LooksLikeClient chatId={chat.id} client={chat.looksLike} />
          </div>
        ) : null}
        <ol className="flex max-w-[78ch] flex-col gap-2.5">
          {item.lines.map((line) => (
            <Line key={line.id} line={line} ticked={!unticked.includes(line.id)} onToggle={() => toggle(line.id)} />
          ))}
        </ol>
        {item.more ? <p className="mt-3 text-sm text-muted">{t('More messages are waiting. They follow once these are done.')}</p> : null}
      </div>
      <footer className="flex shrink-0 flex-col gap-2 border-t border-line-strong bg-surface px-5 py-2.5">
        {target ? (
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label={t('Case')} value={target.id} onChange={(event) => setCaseId(event.target.value)} className="h-9 w-72">
              {item.cases.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.title}
                </option>
              ))}
            </Select>
            <Button variant={joins ? 'primary' : 'secondary'} icon={<FolderInput />} busy={busy === 'chat.addToCase'} disabled={nothing || starting} onClick={addToCase}>
              {t('Add to this case')}
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {chat.client ? (
            <Button variant={joins ? 'secondary' : 'primary'} icon={<Play />} busy={starting} disabled={nothing} onClick={start}>
              {target ? t('Start a new case') : t('Start')}
            </Button>
          ) : null}
          <Button variant="ghost" icon={<Check />} busy={busy === 'chat.done'} disabled={nothing || starting} onClick={() => run('chat.done', { id: chat.id, messageIds }, t('Removed here. It is still in Google Chat.'))}>
            {t('Nothing to do')}
          </Button>
          <p className="ml-1 min-w-[16rem] flex-1 text-sm text-muted">
            {starting
              ? t('Your Chief of staff is reading the message…')
              : chat.client
                ? t('No assistant has read this yet. It is sent to your AI only when you start.')
                : target
                  ? t('In the case, you decide whether the client may be told. Until then no assistant reads it.')
                  : t('There is no open case to add this to.')}
          </p>
        </div>
      </footer>
    </div>
  );
}
