import {
  Activity,
  BookOpenText,
  Brain,
  Building2,
  CalendarClock,
  ClipboardCheck,
  FolderOpen,
  House,
  Inbox as InboxIcon,
  LayoutList,
  Repeat,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  Store,
  Users,
} from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { call } from '../lib/api';
import { useT } from '../lib/i18n';
import { useQuery } from '../lib/query';
import { useUi, type Screen } from '../lib/store';
import { ActivityScreen } from '../screens/Activity';
import { AdminProfile } from '../screens/AdminProfile';
import { Approvals } from '../screens/Approvals';
import { Assistants } from '../screens/Assistants';
import { Automations } from '../screens/Automations';
import { Calendar } from '../screens/Calendar';
import { Cases } from '../screens/Cases';
import { Clients } from '../screens/Clients';
import { Inbox } from '../screens/Inbox';
import { Library } from '../screens/Library';
import { Memory } from '../screens/Memory';
import { OfficeHome } from '../screens/OfficeHome';
import { Settings } from '../screens/Settings';
import { Setup } from '../screens/Setup';
import { Today } from '../screens/Today';
import { Kbd, Segmented } from '../ui/controls';
import { CaptureDialog } from './CaptureDialog';
import { CaseDrawer } from './CaseDrawer';
import { CommandPalette } from './CommandPalette';
import { DemoBar } from './DemoBar';
import { EvidenceDialog } from './EvidenceDialog';

const isMac = window.deskfolk.platform === 'darwin';

function RailItem({ screen, icon, label, badge }: { screen: Screen; icon: ReactNode; label: string; badge?: number }) {
  const t = useT();
  const current = useUi((state) => state.screen);
  const go = useUi((state) => state.go);
  const active = current === screen;
  return (
    <button
      type="button"
      onClick={() => go(screen)}
      aria-current={active ? 'page' : undefined}
      className={`no-drag relative flex w-full flex-col items-center gap-0.5 rounded-sm py-1.5 text-[0.6875rem] leading-tight font-medium ${
        active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-sunken hover:text-ink'
      }`}
    >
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

function Rail() {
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
  return (
    <nav aria-label={t('Main')} className="drag flex w-[84px] shrink-0 flex-col gap-0.5 border-r border-line bg-surface px-1.5 pb-2">
      <div className={isMac ? 'h-11 shrink-0' : 'h-2 shrink-0'} />
      <RailItem screen="home" icon={view === 'office' ? <Building2 /> : <House />} label={view === 'office' ? t('Office') : t('Today')} />
      {readsInbox || readsChat ? <RailItem screen="inbox" icon={<InboxIcon />} label={t('Inbox')} badge={unanswered || undefined} /> : null}
      <RailItem screen="cases" icon={<LayoutList />} label={t('Cases')} />
      <RailItem screen="approvals" icon={<ClipboardCheck />} label={t('Approvals')} badge={approvals.data?.length || undefined} />
      <RailItem screen="clients" icon={<Users />} label={t('Clients')} />
      <RailItem screen="calendar" icon={<CalendarClock />} label={t('Calendar')} />
      <RailItem screen="library" icon={<FolderOpen />} label={t('Library')} />
      <RailItem screen="memory" icon={<Brain />} label={t('Memory')} badge={proposals.data?.length || undefined} />
      <RailItem screen="assistants" icon={<Sparkles />} label={t('Assistants')} />
      <RailItem screen="automations" icon={<Repeat />} label={t('Automations')} />
      <div className="flex-1" />
      <RailItem screen="activity" icon={<Activity />} label={t('Activity')} />
      <RailItem screen="settings" icon={<SettingsIcon />} label={t('Settings')} />
    </nav>
  );
}

function TopBar() {
  const t = useT();
  const app = useUi((state) => state.app);
  const view = useUi((state) => state.view);
  const setView = useUi((state) => state.setView);
  const openCapture = useUi((state) => state.openCapture);
  const setPalette = useUi((state) => state.setPalette);
  if (!app) return null;

  const switchView = (next: 'office' | 'queue') => {
    setView(next);
    // Remembered for next launch; nothing else about the session changes.
    void call('settings.update', { patch: { view: next } }).catch(() => undefined);
  };

  return (
    <header className="drag flex h-[52px] shrink-0 items-center gap-3 border-b border-line bg-surface px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="pixel flex size-8 shrink-0 items-center justify-center rounded-xs border border-ink/70 bg-accent text-sm font-bold text-accent-ink shadow-pixel" aria-hidden>
          {app.profile.brand.monogram}
        </span>
        <div className="min-w-0 leading-tight">
          <p className="truncate font-semibold">{app.profile.brand.workspace}</p>
          <p className="truncate text-xs text-muted">{app.profile.brand.company}</p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => openCapture()}
        className="no-drag mx-auto flex h-9 w-full max-w-[520px] items-center gap-2 rounded-sm border border-ink/60 bg-paper px-3 text-left text-muted shadow-pixel hover:bg-surface"
      >
        <BookOpenText className="size-4 shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t('Paste a message or say what you need')}</span>
        <Kbd>{isMac ? '⌘' : 'Ctrl'} N</Kbd>
      </button>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => setPalette(true)}
          className="no-drag flex h-8 items-center gap-2 rounded-sm border border-line-strong px-2.5 text-sm text-muted hover:bg-sunken hover:text-ink"
        >
          <Search className="size-3.5" aria-hidden />
          {t('Search')}
          <Kbd>{isMac ? '⌘' : 'Ctrl'} K</Kbd>
        </button>
        <Segmented
          label={t('View')}
          value={view}
          onChange={switchView}
          options={[
            { value: 'office', label: t('Office'), icon: <Store /> },
            { value: 'queue', label: t('Queue'), icon: <LayoutList /> },
          ]}
        />
      </div>
    </header>
  );
}

function ScreenOutlet() {
  const screen = useUi((state) => state.screen);
  const view = useUi((state) => state.view);
  switch (screen) {
    case 'home':
      return view === 'office' ? <OfficeHome /> : <Today />;
    case 'inbox':
      return <Inbox />;
    case 'cases':
      return <Cases />;
    case 'approvals':
      return <Approvals />;
    case 'clients':
      return <Clients />;
    case 'calendar':
      return <Calendar />;
    case 'library':
      return <Library />;
    case 'memory':
      return <Memory />;
    case 'assistants':
      return <Assistants />;
    case 'automations':
      return <Automations />;
    case 'activity':
      return <ActivityScreen />;
    case 'settings':
      return <Settings />;
    case 'setup':
      return <Setup />;
    case 'admin':
      return <AdminProfile />;
  }
}

export function AppShell() {
  const app = useUi((state) => state.app);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = isMac ? event.metaKey : event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      const ui = useUi.getState();
      if (key === 'k') {
        event.preventDefault();
        ui.setPalette(!ui.paletteOpen);
      } else if (key === 'n') {
        event.preventDefault();
        ui.openCapture();
      } else if (key === '1' || key === '2') {
        event.preventDefault();
        ui.setView(key === '1' ? 'office' : 'queue');
        ui.go('home');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="flex h-full flex-col">
      {app?.mode === 'demo' ? <DemoBar /> : null}
      <div className="flex min-h-0 flex-1">
        <Rail />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar />
          <main className="min-h-0 flex-1">
            <ScreenOutlet />
          </main>
        </div>
      </div>
      <CaseDrawer />
      <CaptureDialog />
      <CommandPalette />
      <EvidenceDialog />
    </div>
  );
}
