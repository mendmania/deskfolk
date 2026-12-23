import { useEffect } from 'react';
import { call, messageOf } from './lib/api';
import { readableOn } from './lib/format';
import { useUi } from './lib/store';
import { Onboarding } from './screens/Onboarding';
import { AppShell } from './shell/AppShell';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { Toasts } from './ui/feedback';

export function App() {
  const app = useUi((state) => state.app);
  const setApp = useUi((state) => state.setApp);
  const bump = useUi((state) => state.bump);
  const workspaceVersion = useUi((state) => state.versions.workspace);

  // One subscription for the whole interface: the core says which projections changed.
  useEffect(() => window.deskfolk.onChanged((topics) => bump(topics)), [bump]);
  useEffect(
    () =>
      window.deskfolk.onNavigate(({ caseId, screen }) => {
        if (caseId) useUi.getState().openCase(caseId);
        else if (screen === 'inbox') useUi.getState().go(screen);
      }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    call('app.state')
      .then((state) => {
        if (cancelled) return;
        const first = useUi.getState().app === null;
        setApp(state);
        if (first) useUi.getState().setView(state.settings.view ?? state.profile.preferences.defaultView);
      })
      .catch((error: unknown) => useUi.getState().toast('error', messageOf(error)));
    return () => {
      cancelled = true;
    };
  }, [setApp, workspaceVersion]);

  // The profile's accent and the theme are applied as CSS variables on the root element.
  const accent = app?.profile.brand.accent;
  const theme = app?.settings.theme ?? 'system';
  const motion = app?.settings.reducedMotion ?? 'system';
  const language = app?.profile.preferences.uiLanguage ?? 'en';
  useEffect(() => {
    const root = document.documentElement;
    if (accent) {
      root.style.setProperty('--accent', accent);
      root.style.setProperty('--accent-ink', readableOn(accent));
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      root.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
    };
    applyTheme();
    media.addEventListener('change', applyTheme);
    if (motion === 'on') root.dataset.motion = 'reduced';
    else delete root.dataset.motion;
    root.lang = language;
    return () => media.removeEventListener('change', applyTheme);
  }, [accent, theme, motion, language]);

  if (!app) return <div className="drag h-full bg-paper" />;
  return (
    <ErrorBoundary>
      {app.onboarded ? <AppShell /> : <Onboarding />}
      <Toasts />
    </ErrorBoundary>
  );
}
