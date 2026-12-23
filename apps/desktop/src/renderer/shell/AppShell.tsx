import { BookOpenText, LayoutList, Search, Store } from 'lucide-react';
import { useEffect } from 'react';
import { call } from '../lib/api';
import { useT } from '../lib/i18n';
import { isMac } from '../lib/keys';
import { newWork, showsMessageBox } from '../lib/new-work';
import { useUi } from '../lib/store';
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
import { Rail } from './Rail';
import { useCopiedMessage } from './useCopiedMessage';

function TopBar() {
  const t = useT();
  const app = useUi((state) => state.app);
  const view = useUi((state) => state.view);
  const setView = useUi((state) => state.setView);
  const openCapture = useUi((state) => state.openCapture);
  const setPalette = useUi((state) => state.setPalette);
  const boxOnScreen = useUi(showsMessageBox);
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

      {boxOnScreen ? (
        <div className="flex-1" />
      ) : (
        <button
          type="button"
          onClick={() => openCapture()}
          className="no-drag mx-auto flex h-9 w-full max-w-[520px] items-center gap-2 rounded-sm border border-ink/60 bg-paper px-3 text-left text-muted shadow-pixel hover:bg-surface"
        >
          <BookOpenText className="size-4 shrink-0 text-accent" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{t('Paste a message or say what you need')}</span>
          <Kbd>{isMac ? '⌘' : 'Ctrl'} N</Kbd>
        </button>
      )}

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
  useCopiedMessage();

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
        newWork();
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
