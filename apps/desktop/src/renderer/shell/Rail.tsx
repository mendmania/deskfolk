import {
  Activity,
  Brain,
  Building2,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  FolderOpen,
  House,
  Inbox as InboxIcon,
  LayoutList,
  Repeat,
  Settings as SettingsIcon,
  Sparkles,
  Users,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../lib/i18n';
import { isMac } from '../lib/keys';
import { useAction, useQuery } from '../lib/query';
import { useUi, type Screen } from '../lib/store';

interface Item {
  screen: Screen;
  icon: ReactNode;
  label: string;
  /** How much waits for the employee there. */
  badge?: number;
}

const SHAPE = 'no-drag relative flex w-full shrink-0 flex-col items-center gap-0.5 rounded-sm py-1.5 text-[0.6875rem] leading-tight font-medium';

function RailItem({ screen, icon, label, badge }: Item) {
  const t = useT();
  const current = useUi((state) => state.screen);
  const go = useUi((state) => state.go);
  const active = current === screen;
  return (
    <button type="button" onClick={() => go(screen)} aria-current={active ? 'page' : undefined} className={`${SHAPE} ${active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-sunken hover:text-ink'}`}>
      <span className="[&>svg]:size-[18px]">{icon}</span>
      <span className="max-w-full truncate px-0.5">{label}</span>
      {badge ? (
        <span className="absolute top-0.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-xs bg-attention px-1 text-[0.625rem] font-bold text-white">
          <span aria-hidden>{badge}</span>
          <span className="sr-only">{t(', {n} waiting', { n: badge })}</span>
        </span>
      ) : null}
    </button>
  );
}

/** Screens most days pass without. They open in place, and the menu stays the way the employee left it. */
function More({ items }: { items: Item[] }) {
  const t = useT();
  const { run } = useAction();
  const open = useUi((state) => state.app?.settings.fullMenu ?? false);
  const current = useUi((state) => state.screen);
  // Whoever is on one of these screens sees where they are, even with the rest folded away.
  const shown = open ? items : items.filter((item) => item.screen === current);
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => run('settings.update', { patch: { fullMenu: !open } })} className={`${SHAPE} text-muted hover:bg-sunken hover:text-ink`}>
        <span className="[&>svg]:size-[18px]">{open ? <ChevronUp /> : <ChevronDown />}</span>
        <span className="max-w-full truncate px-0.5">{open ? t('Less') : t('More')}</span>
      </button>
      {shown.map((item) => (
        <RailItem key={item.screen} {...item} />
      ))}
    </>
  );
}

export function Rail() {
  const t = useT();
  const view = useUi((state) => state.view);
  const mailbox = useUi((state) => state.app?.settings.mailbox);
  const readsInbox = mailbox?.provider === 'gmail' && mailbox.readInbox;
  const readsChat = mailbox?.provider === 'gmail' && mailbox.readChat;
  const inbox = useQuery('inbox.list', {}, ['inbox', 'clients', 'workspace'], { enabled: readsInbox });
  const chats = useQuery('chat.list', {}, ['inbox', 'clients', 'workspace'], { enabled: readsChat });
  const unanswered = (readsInbox ? (inbox.data?.items.length ?? 0) : 0) + (readsChat ? (chats.data?.items.filter((item) => !item.answered).length ?? 0) : 0);
  const approvals = useQuery('approvals.list', { pendingOnly: true }, ['approvals']);
  const proposals = useQuery('memory.list', { state: ['proposed'] }, ['memory']);
  const toReview = approvals.data?.length || undefined;
  return (
    <nav aria-label={t('Main')} className="drag flex w-[84px] shrink-0 flex-col gap-0.5 border-r border-line bg-surface px-1.5 pb-2">
      <div className={isMac ? 'h-11 shrink-0' : 'h-2 shrink-0'} />
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto [scrollbar-width:none]">
        <RailItem screen="home" icon={view === 'office' ? <Building2 /> : <House />} label={view === 'office' ? t('Office') : t('Today')} />
        {readsInbox || readsChat ? <RailItem screen="inbox" icon={<InboxIcon />} label={t('Inbox')} badge={unanswered || undefined} /> : null}
        <RailItem screen="cases" icon={<LayoutList />} label={t('Cases')} badge={toReview} />
        <RailItem screen="clients" icon={<Users />} label={t('Clients')} />
        <RailItem screen="library" icon={<FolderOpen />} label={t('Library')} />
        <More
          items={[
            { screen: 'approvals', icon: <ClipboardCheck />, label: t('Approvals'), badge: toReview },
            { screen: 'calendar', icon: <CalendarClock />, label: t('Calendar') },
            { screen: 'memory', icon: <Brain />, label: t('Memory'), badge: proposals.data?.length || undefined },
            { screen: 'assistants', icon: <Sparkles />, label: t('Assistants') },
            { screen: 'automations', icon: <Repeat />, label: t('Automations') },
            { screen: 'activity', icon: <Activity />, label: t('Activity') },
          ]}
        />
      </div>
      <RailItem screen="settings" icon={<SettingsIcon />} label={t('Settings')} />
    </nav>
  );
}
