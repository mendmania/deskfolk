import { employeeFirstName, type EmployeeProfile } from '@deskfolk/core/contracts';
import { ArrowLeft, ArrowRight, FileUp, FilePlus2, FlaskConical, Play } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { call, messageOf } from '../lib/api';
import { readableOn } from '../lib/format';
import { translate, useT } from '../lib/i18n';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Segmented, TextInput, Toggle } from '../ui/controls';
import { Notice } from '../ui/feedback';
import { PermissionsOverview } from './shared/Permissions';
import { ProfileForm } from './shared/ProfileForm';
import { OwnClaudeApp } from './shared/ClaudeApp';
import { useExample } from './shared/Example';
import { RuntimeStatusPanel } from './shared/RuntimePanel';
import { useAddFiles } from './shared/useAddFiles';

const STEPS = ['welcome', 'profile', 'language', 'appearance', 'ai', 'sources', 'permissions', 'notifications', 'example'] as const;
type Step = (typeof STEPS)[number];

function Frame({ title, lead, children, wide }: { title: string; lead?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`anim-rise mx-auto w-full ${wide ? 'max-w-[900px]' : 'max-w-[640px]'}`}>
      <h1 className="text-2xl font-semibold">{title}</h1>
      {lead ? <p className="mt-1.5 max-w-[62ch] text-lg leading-relaxed text-muted">{lead}</p> : null}
      <div className="mt-6">{children}</div>
    </div>
  );
}

/** First launch. Nine short steps, each skippable, none requiring technical knowledge. */
export function Onboarding() {
  const t = useT();
  const app = useUi((state) => state.app);
  const toast = useUi((state) => state.toast);
  const files = useAddFiles();
  const { run, busy } = useAction();
  const [step, setStep] = useState<Step>('welcome');
  const [draft, setDraft] = useState<EmployeeProfile | null>(app?.profile ?? null);
  const [problems, setProblems] = useState<string[]>([]);
  const demo = app?.mode === 'demo';
  const samples = useQuery('demo.profiles', {}, [], { enabled: Boolean(demo) });
  const documents = useQuery('documents.list', {}, ['documents']);
  const example = useExample();
  useEffect(() => {
    setDraft(app?.profile ?? null);
  }, [app?.profile]);
  if (!app || !draft) return null;

  const index = STEPS.indexOf(step);
  const go = (delta: number) => setStep(STEPS[Math.max(0, Math.min(STEPS.length - 1, index + delta))] ?? 'welcome');
  const saveProfile = async () => {
    if (JSON.stringify(draft) === JSON.stringify(app.profile)) return true;
    return (await run('profile.update', { profile: draft })) !== undefined;
  };
  const next = async () => {
    if ((step === 'profile' || step === 'language' || step === 'appearance') && !(await saveProfile())) return;
    go(1);
  };
  const applyJson = async (json: string) => {
    try {
      const result = await call('profile.import', { json });
      if (result.ok) {
        setProblems([]);
        // Said in the language the profile just switched to.
        toast('ok', translate(result.profile.preferences.uiLanguage, 'Profile applied'));
      } else setProblems(result.issues.map((issue) => `${issue.path}: ${issue.message}`));
    } catch (error) {
      setProblems([messageOf(error)]);
    }
  };
  const importFile = async () => {
    const result = await run('host.importProfile', {});
    if (!result || result.cancelled) return;
    if (result.ok) {
      setProblems([]);
      toast('ok', translate(result.profile.preferences.uiLanguage, 'Profile applied'));
    } else setProblems(result.issues.map((issue) => `${issue.path}: ${issue.message}`));
  };
  const finish = async (then?: () => void) => {
    const state = await run('app.completeOnboarding', {});
    if (!state) return;
    useUi.getState().setApp(state);
    useUi.getState().setView(state.profile.preferences.defaultView);
    then?.();
  };

  const accent = app.profile.brand.accent;
  const name = employeeFirstName(app.profile);
  const sampleLabel = (json: string, fallback: string) => {
    try {
      const parsed = JSON.parse(json) as { employee?: { displayName?: string } };
      return parsed.employee?.displayName ?? fallback;
    } catch {
      return fallback;
    }
  };
  let body: ReactNode;
  switch (step) {
    case 'welcome':
      body = (
        <Frame
          title={name ? t('Welcome, {name}.', { name }) : t('Welcome to Deskfolk.')}
          lead={t('This is your office at {company}. A small team of assistants prepares your work here; you review it and decide. Nothing is ever sent for you.', { company: app.profile.brand.company })}
        >
          <div className="flex items-center gap-4 rounded-lg border border-line-strong bg-surface p-4">
            <span className="pixel flex size-14 shrink-0 items-center justify-center rounded-xs border border-ink/70 text-xl font-bold shadow-pixel" style={{ background: accent, color: readableOn(accent) }}>
              {app.profile.brand.monogram}
            </span>
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold">{app.profile.brand.workspace}</p>
              <p className="truncate text-muted">{app.profile.brand.company}</p>
            </div>
          </div>
          <div className="mt-5 flex flex-col gap-2">
            <p className="font-medium">{t('Were you given a profile file? Import it and your office is set up for you.')}</p>
            <div className="flex flex-wrap gap-2">
              <Button icon={<FileUp />} onClick={importFile}>
                {t('Import my profile')}
              </Button>
              {demo
                ? samples.data?.map((sample) => (
                    <Button key={sample.name} variant="ghost" icon={<FlaskConical />} onClick={() => applyJson(sample.json)}>
                      {sampleLabel(sample.json, sample.name)}
                    </Button>
                  ))
                : null}
            </div>
            {problems.length > 0 ? (
              <Notice tone="block" title={t('That file cannot be used as a profile')}>
                <ul className="list-disc pl-4">
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </Notice>
            ) : null}
            {!demo ? (
              <p className="mt-3 text-sm text-muted">
                {t('Just looking?')}{' '}
                <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={() => run('host.switchMode', { mode: 'demo' })}>
                  {t('Open the demo office with fictional data')}
                </button>
              </p>
            ) : null}
          </div>
        </Frame>
      );
      break;
    case 'profile':
      body = (
        <Frame title={t('Is this you?')} lead={t('Check your name, role and e-mail signature. You can change these later in Settings.')}>
          <ProfileForm value={draft} onChange={setDraft} sections={['identity']} />
        </Frame>
      );
      break;
    case 'language':
      body = (
        <Frame title={t('Language and tone')} lead={t('Choose the language of this app and how replies to clients should sound.')}>
          <ProfileForm value={draft} onChange={setDraft} sections={['preferences']} />
        </Frame>
      );
      break;
    case 'appearance':
      body = (
        <Frame title={t('How would you like to work?')} lead={t('Both views show the same work. Switch at any time with the control at the top right.')}>
          <div className="grid grid-cols-2 gap-4">
            {(['office', 'queue'] as const).map((view) => (
              <button
                key={view}
                type="button"
                aria-pressed={draft.preferences.defaultView === view}
                onClick={() => setDraft({ ...draft, preferences: { ...draft.preferences, defaultView: view } })}
                className={`rounded-lg border p-4 text-left ${draft.preferences.defaultView === view ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface hover:bg-sunken'}`}
              >
                <p className="pixel text-xl">{view === 'office' ? t('Office view') : t('Queue view')}</p>
                <p className="mt-1 text-muted">
                  {view === 'office' ? t('A small office where you can see each assistant at work and walk to what needs you.') : t('A plain list of what needs you, in order. Fast and keyboard friendly.')}
                </p>
              </button>
            ))}
          </div>
          <div className="mt-5 flex items-center gap-3">
            <span className="font-medium">{t('Theme')}</span>
            <Segmented label={t('Theme')} value={app.settings.theme} onChange={(theme) => run('settings.update', { patch: { theme } })} options={[{ value: 'system', label: t('Match system') }, { value: 'light', label: t('Light') }, { value: 'dark', label: t('Dark') }]} />
          </div>
        </Frame>
      );
      break;
    case 'ai':
      body = (
        <Frame title={t('Your AI connection')} lead={t('Deskfolk works without AI for reminders, briefings and looking things up. Writing and reading messages uses the connection below.')} wide>
          <RuntimeStatusPanel />
          <div className="mt-4">
            <OwnClaudeApp />
          </div>
          {app.runtime !== 'demo' && app.runtime !== 'claude-app' ? <p className="mt-3 text-sm text-muted">{t('If something here is red, send a screenshot of this page to IT. You can continue and connect later in Settings.')}</p> : null}
        </Frame>
      );
      break;
    case 'sources':
      body = (
        <Frame title={t('What may your assistants read?')} lead={t('Only files you choose. Deskfolk copies them in, and never looks anywhere else on your computer.')}>
          <div className="flex flex-wrap gap-2">
            <Button icon={<FilePlus2 />} onClick={() => files.add()}>
              {t('Choose files')}
            </Button>
            {demo
              ? (['prices.csv', 'stock.csv', 'orders.csv'] as const)
                  .filter((name) => !(documents.data ?? []).some((d) => d.title === name))
                  .map((name) => (
                    <Button key={name} variant="ghost" icon={<FlaskConical />} onClick={() => run('demo.importSample', { name })}>
                      {name}
                    </Button>
                  ))
              : null}
          </div>
          <ul className="mt-4">
            {(documents.data ?? []).map((document) => (
              <li key={document.id} className="border-b border-line py-1.5">
                <span className="font-medium">{document.title}</span>
                <span className="text-muted">, {document.current.rowCount > 0 ? t('{n} rows', { n: document.current.rowCount }) : t('{n} passages', { n: document.current.chunkCount })}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-muted">{t('Price lists, stock lists and order exports work best as CSV or Excel. You can add more at any time in the Library.')}</p>
        </Frame>
      );
      break;
    case 'permissions':
      body = (
        <Frame title={t('Who decides what')} lead={t('These rules are built into the app. Neither a document nor an AI can change them.')} wide>
          <PermissionsOverview />
        </Frame>
      );
      break;
    case 'notifications':
      body = (
        <Frame title={t('Reminders and notifications')} lead={t('Deskfolk reminds you about follow-ups and tells you when a draft is ready.')}>
          <div className="flex flex-col gap-4">
            <label className="flex items-center gap-3">
              <Toggle checked={app.settings.notifications.enabled} label={t('Show desktop notifications')} onChange={(enabled) => run('settings.update', { patch: { notifications: { enabled } } })} />
              <span>{t('Show desktop notifications')}</span>
            </label>
            <div className="flex items-center gap-2">
              <span>{t('Quiet between')}</span>
              <TextInput type="time" value={app.settings.notifications.quietStart} onChange={(event) => event.target.value && run('settings.update', { patch: { notifications: { quietStart: event.target.value } } })} aria-label={t('Quiet hours start')} className="h-8 w-28" />
              <span>{t('and')}</span>
              <TextInput type="time" value={app.settings.notifications.quietEnd} onChange={(event) => event.target.value && run('settings.update', { patch: { notifications: { quietEnd: event.target.value } } })} aria-label={t('Quiet hours end')} className="h-8 w-28" />
            </div>
            <label className="flex items-center gap-3">
              <Toggle checked={app.settings.background.tray} label={t('Keep running in the background')} onChange={(tray) => run('host.setBackground', { tray, startAtLogin: app.settings.background.startAtLogin })} />
              <span>{t('Keep running in the background when the window is closed, so reminders still appear')}</span>
            </label>
            <Notice tone="info">{t('Reminders cannot appear while this computer is asleep or switched off. They show once, as soon as you are back.')}</Notice>
          </div>
        </Frame>
      );
      break;
    case 'example':
      body = (
        <Frame title={t('Ready')} lead={t('Start with one real request: paste a client message, and watch your assistants find the facts and prepare a reply for you to review.')}>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<Play />} busy={busy === 'app.completeOnboarding'} onClick={() => finish(() => useUi.getState().openCapture())}>
              {demo ? t('Try the sample request') : t('Start my first case')}
            </Button>
            {example ? (
              <Button icon={<FlaskConical />} onClick={() => finish(() => void example.open())}>
                {example.label}
              </Button>
            ) : null}
            <Button onClick={() => finish()}>{t('Go to my office')}</Button>
          </div>
        </Frame>
      );
      break;
  }

  return (
    <div className="flex h-full flex-col bg-paper">
      <div className="drag h-10 shrink-0" />
      <div className="scroll-area flex min-h-0 flex-1 items-start px-10 pt-[6vh] pb-8">{body}</div>
      {files.question}
      <footer className="flex shrink-0 items-center gap-3 border-t border-line bg-surface px-10 py-3">
        <ol className="flex items-center gap-1.5" aria-label={t('Step {n} of {total}', { n: index + 1, total: STEPS.length })}>
          {STEPS.map((name, position) => (
            <li key={name} className={`h-1.5 rounded-xs ${position === index ? 'w-6 bg-accent' : position < index ? 'w-3 bg-accent/50' : 'w-3 bg-line-strong'}`} />
          ))}
        </ol>
        <span className="text-sm text-muted">{t('Step {n} of {total}', { n: index + 1, total: STEPS.length })}</span>
        <div className="ml-auto flex gap-2">
          {index > 0 ? (
            <Button variant="ghost" icon={<ArrowLeft />} onClick={() => go(-1)}>
              {t('Back')}
            </Button>
          ) : null}
          {step !== 'example' ? (
            <Button variant="primary" busy={busy === 'profile.update'} onClick={next}>
              {t('Continue')}
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          ) : null}
        </div>
      </footer>
    </div>
  );
}
