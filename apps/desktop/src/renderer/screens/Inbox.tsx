import type { ChatItem, ChatView, InboxItem, InboxView } from '@deskfolk/core/contracts';
import { Mail, MessagesSquare, RefreshCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { formatDateTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, IconButton } from '../ui/controls';
import { Empty, ErrorNote, Loading, Notice, Pill } from '../ui/feedback';
import { MasterDetail } from '../ui/page';
import { ChatDetail, chatName } from './inbox/ChatDetail';
import { ChatPicker } from './inbox/ChatPicker';
import { MailDetail } from './inbox/MailDetail';

type Entry = { kind: 'mail'; item: InboxItem; at: string } | { kind: 'chat'; item: ChatItem; at: string };

function Row({ icon, title, tag, preview, meta, selected, onSelect }: { icon: ReactNode; title: string; tag: ReactNode; preview: string; meta: string; selected: boolean; onSelect: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className={`block w-full border-b border-line px-4 py-2.5 text-left ${selected ? 'bg-accent-soft shadow-[inset_3px_0_0_var(--accent)]' : 'hover:bg-sunken'}`}
      >
        <span className="flex items-center gap-2">
          <span aria-hidden className="shrink-0 text-faint [&>svg]:size-4">
            {icon}
          </span>
          <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
          {tag}
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted">{preview.replace(/\s+/g, ' ')}</span>
        <span className="mt-0.5 block truncate text-xs text-faint">{meta}</span>
      </button>
    </li>
  );
}

function MailRow({ item, selected }: { item: InboxItem; selected: boolean }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const openMail = useUi((state) => state.openMail);
  return (
    <Row
      icon={<Mail />}
      title={item.subject}
      tag={item.client ? null : <Pill tone="attention">{t('New sender')}</Pill>}
      preview={item.mails.at(-1)?.body ?? ''}
      meta={`${[item.senderName ?? item.senderEmail, item.client?.name].filter(Boolean).join(', ')}, ${formatDateTime(item.receivedAt, language, timeZone)}`}
      selected={selected}
      onSelect={() => openMail(item.id)}
    />
  );
}

function ChatRow({ item, selected }: { item: ChatItem; selected: boolean }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const openChat = useUi((state) => state.openChat);
  const newest = item.lines.findLast((line) => line.waiting);
  return (
    <Row
      icon={<MessagesSquare />}
      title={chatName(t, item.chat)}
      tag={item.answered ? <Pill>{t('You wrote back')}</Pill> : null}
      preview={newest?.text || newest?.attachments.join(', ') || ''}
      meta={`${[newest?.senderName, item.chat.client?.name ?? t('Colleagues')].filter(Boolean).join(', ')}, ${formatDateTime(item.newestAt, language, timeZone)}`}
      selected={selected}
      onSelect={() => openChat(item.chat.id)}
    />
  );
}

function NotReady({ mail, chat }: { mail: InboxView; chat: ChatView }) {
  const t = useT();
  const go = useUi((state) => state.go);
  const states = [mail.state, chat.state];
  const text = states.includes('no-permission')
    ? t('Google has not allowed Deskfolk to read these yet. Sign in again in Settings → Email and allow it.')
    : states.includes('not-connected')
      ? t('Connect your Google account in Settings → Email first.')
      : t('Switch it on in Settings → Email to see your clients’ messages here.');
  return (
    <div className="p-8">
      <Empty title={t('The Inbox is not ready')} action={<Button onClick={() => go('settings')}>{t('Open Settings')}</Button>}>
        {text}
      </Empty>
    </div>
  );
}

function ListHeader({ checking, checkedAt, onRefresh }: { checking: boolean; checkedAt: string | null; onRefresh: () => void }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold">{t('Inbox')}</h2>
        <p className="truncate text-xs text-muted" role="status">
          {checking ? t('Checking for new messages…') : checkedAt ? t('Checked {when}', { when: formatDateTime(checkedAt, language, timeZone) }) : t('Not checked yet')}
        </p>
      </div>
      <IconButton label={t('Check now')} disabled={checking} onClick={onRefresh}>
        <RefreshCw className={checking ? 'animate-spin' : ''} />
      </IconButton>
    </div>
  );
}

/** What could not be read, said once per place. */
function Problems({ mail, chat }: { mail: InboxView; chat: ChatView }) {
  const t = useT();
  const signIn = t('Google has not allowed Deskfolk to read these yet. Sign in again in Settings → Email and allow it.');
  const problems = [
    { title: t('Gmail could not be checked'), text: mail.state === 'no-permission' ? signIn : mail.error },
    { title: t('Google Chat could not be checked'), text: chat.state === 'no-permission' ? signIn : chat.error },
    ...chat.chosen.map((chosen) => ({ title: chatName(t, chosen), text: chosen.error })),
  ].filter((problem) => problem.text !== null);
  if (problems.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 p-3">
      {problems.map((problem) => (
        <Notice key={problem.title} tone="attention" title={problem.title}>
          {problem.text}
        </Notice>
      ))}
    </div>
  );
}

function ListFooter({ mail, chat, onChoose }: { mail: InboxView; chat: ChatView; onChoose: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const choosable = chat.state === 'ready' && chat.chosen.length > 0;
  if (mail.state !== 'ready' && mail.hidden === 0 && !choosable) return null;
  return (
    <div className="flex shrink-0 flex-col items-start gap-1.5 border-t border-line px-4 py-3 text-sm text-muted">
      {mail.state === 'ready' ? (
        <p>
          {t('Only your clients’ e-mails are shown. To bring in one from someone new, give it the label “Deskfolk” in Gmail.')}
          {mail.labelFound === false ? ` ${t('That label does not exist in your Gmail yet, so create it first.')}` : ''}
        </p>
      ) : null}
      {mail.hidden > 0 ? (
        <button type="button" disabled={busy !== null} onClick={() => run('inbox.showHidden', {})} className="text-accent underline decoration-accent-line underline-offset-2">
          {t('Show hidden e-mails ({n})', { n: mail.hidden })}
        </button>
      ) : null}
      {choosable ? (
        <Button size="sm" icon={<MessagesSquare />} onClick={onChoose}>
          {t('Chosen chats ({n})', { n: chat.chosen.length })}
        </Button>
      ) : null}
    </div>
  );
}

/** Messages from clients, and from chosen chats, that nobody has dealt with. */
export function Inbox() {
  const t = useT();
  const inbox = useQuery('inbox.list', {}, ['inbox', 'cases', 'clients', 'workspace']);
  const chats = useQuery('chat.list', {}, ['inbox', 'cases', 'clients', 'workspace']);
  const mailId = useUi((state) => state.mailId);
  const chatId = useUi((state) => state.chatId);
  const { run, busy } = useAction();
  const [choosing, setChoosing] = useState(false);
  const mail = inbox.data;
  const chat = chats.data;

  const failure = (!mail && inbox.error) || (!chat && chats.error);
  const retry = () => {
    inbox.refetch();
    chats.refetch();
  };
  if (failure) return <div className="p-6"><ErrorNote message={failure} onRetry={retry} retryLabel={t('Try again')} /></div>;
  if (!mail || !chat) return <div className="p-6"><Loading label={t('Opening the Inbox')} /></div>;
  if (mail.state !== 'ready' && chat.state !== 'ready') return <NotReady mail={mail} chat={chat} />;

  const byNewest = (a: Entry, b: Entry) => b.at.localeCompare(a.at);
  const chatEntries = chat.items.map((item): Entry => ({ kind: 'chat', item, at: item.newestAt }));
  const answered = (entry: Entry) => entry.kind === 'chat' && entry.item.answered;
  const entries: Entry[] = [
    ...[...mail.items.map((item): Entry => ({ kind: 'mail', item, at: item.receivedAt })), ...chatEntries.filter((entry) => !answered(entry))].sort(byNewest),
    ...chatEntries.filter(answered).sort(byNewest),
  ];
  // A newer message in the same conversation keeps the conversation selected.
  const isOpen = (entry: Entry) => (entry.kind === 'chat' ? entry.item.chat.id === chatId : entry.item.mails.some((message) => message.id === mailId));
  const selected = entries.find(isOpen) ?? entries[0];
  const refresh = () => {
    if (mail.state === 'ready') void run('inbox.refresh', {});
    if (chat.state === 'ready') void run('chat.refresh', {});
  };
  const checkedAt = [mail.state === 'ready' ? mail.checkedAt : null, chat.state === 'ready' ? chat.checkedAt : null].filter((at) => at !== null).sort()[0] ?? null;
  const noneChosen = chat.state === 'ready' && chat.chosen.length === 0;

  const chooseButton = (
    <Button size="sm" variant="primary" icon={<MessagesSquare />} onClick={() => setChoosing(true)}>
      {t('Choose chats')}
    </Button>
  );
  const list = (
    <>
      <ListHeader checking={busy === 'inbox.refresh' || busy === 'chat.refresh' || mail.checking || chat.checking} checkedAt={checkedAt} onRefresh={refresh} />
      <div className="scroll-area min-h-0 flex-1">
        <Problems mail={mail} chat={chat} />
        {noneChosen && mail.state === 'ready' ? (
          <div className="p-3">
            <Notice tone="info" title={t('Which chats may Deskfolk show?')}>
              <p>{t('None are shown until you choose them.')}</p>
              <div className="mt-2">{chooseButton}</div>
            </Notice>
          </div>
        ) : null}
        {entries.length === 0 && !mail.error && !chat.error && !(noneChosen && mail.state !== 'ready') ? (
          <div className="px-4">
            <Empty title={t('No messages waiting')}>{t('New ones appear here a few minutes after they arrive.')}</Empty>
          </div>
        ) : null}
        <ul>
          {entries.map((entry) =>
            entry.kind === 'chat' ? (
              <ChatRow key={entry.item.chat.id} item={entry.item} selected={entry === selected} />
            ) : (
              <MailRow key={entry.item.id} item={entry.item} selected={entry === selected} />
            ),
          )}
        </ul>
        {mail.moreToCome ? <p className="px-4 py-3 text-sm text-muted">{t('More are waiting in Gmail. They follow with the next check.')}</p> : null}
      </div>
      <ListFooter mail={mail} chat={chat} onChoose={() => setChoosing(true)} />
    </>
  );
  const detail =
    selected?.kind === 'chat' ? (
      <ChatDetail key={selected.item.chat.id} item={selected.item} />
    ) : selected ? (
      <MailDetail key={selected.item.mails[0]?.id ?? selected.item.id} item={selected.item} />
    ) : noneChosen && mail.state !== 'ready' ? (
      <div className="p-8">
        <Empty title={t('Which chats may Deskfolk show?')} action={chooseButton}>
          {t('None are shown until you choose them.')}
        </Empty>
      </div>
    ) : (
      <div className="p-8">
        <Empty title={t('Nothing to answer')}>{mail.state === 'ready' ? t('Answers to an e-mail you sent go straight to their case, not here.') : t('New messages from the chats you chose appear here.')}</Empty>
      </div>
    );
  return (
    <>
      <MasterDetail list={list} detail={detail} />
      <ChatPicker open={choosing} chosen={chat.chosen} onClose={() => setChoosing(false)} />
    </>
  );
}
