import { employeeFirstName, type EmployeeProfile } from '@deskfolk/core/contracts';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { call, messageOf } from '../lib/api';
import { translate, useT } from '../lib/i18n';
import { useAction } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Segmented } from '../ui/controls';
import { AboutYou, OtherWaysIn } from './onboarding/AboutYou';
import { ReplyWriter } from './onboarding/ReplyWriter';
import { YourLists } from './onboarding/YourLists';
import { useAddFiles } from './shared/useAddFiles';

const STEPS = ['you', 'writer', 'lists'] as const;

function Frame({ title, lead, aside, children }: { title: string; lead: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="anim-rise mx-auto w-full max-w-[760px]">
      <div className="flex items-start justify-between gap-6">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {aside}
      </div>
      <p className="mt-1.5 max-w-[62ch] text-lg leading-relaxed text-muted">{lead}</p>
      <div className="mt-6">{children}</div>
    </div>
  );
}

/**
 * First launch: who you are, who writes, and which lists to look in. Whatever
 * has a good default (the look, notifications, quiet hours) stays in Settings,
 * so that a new colleague reaches their first message in a minute.
 */
export function Onboarding() {
  const t = useT();
  const app = useUi((state) => state.app);
  const toast = useUi((state) => state.toast);
  const files = useAddFiles();
  const formId = useId();
  const { run, busy } = useAction();
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<EmployeeProfile | null>(app?.profile ?? null);
  const [problems, setProblems] = useState<string[]>([]);
  if (!app || !draft) return null;

  const next = async () => {
    const changed = JSON.stringify(draft) !== JSON.stringify(app.profile);
    if (changed && (await run('profile.update', { profile: draft })) === undefined) return;
    setIndex((current) => Math.min(STEPS.length - 1, current + 1));
  };
  // Applied at once, so that whoever needs the other language can read this page too.
  const speak = (uiLanguage: EmployeeProfile['preferences']['uiLanguage']) => {
    setDraft({ ...draft, preferences: { ...draft.preferences, uiLanguage } });
    void run('profile.update', { profile: { ...app.profile, preferences: { ...app.profile.preferences, uiLanguage } } });
  };
  const applied = (result: Awaited<ReturnType<typeof call<'profile.import'>>>) => {
    if (!result.ok) return setProblems(result.issues.map((issue) => `${issue.path}: ${issue.message}`));
    setProblems([]);
    setDraft(result.profile);
    // Said in the language the profile just switched to.
    toast('ok', translate(result.profile.preferences.uiLanguage, 'Profile applied'));
  };
  const applySample = (json: string) =>
    call('profile.import', { json })
      .then(applied)
      .catch((error: unknown) => setProblems([messageOf(error)]));
  const importFile = async () => {
    const result = await run('host.importProfile', {});
    if (result && !result.cancelled) applied(result);
  };
  const finish = async () => {
    const state = await run('app.completeOnboarding', {});
    if (!state) return;
    useUi.getState().setApp(state);
    useUi.getState().setView(state.profile.preferences.defaultView);
  };

  const name = employeeFirstName(app.profile);
  const pages: Record<(typeof STEPS)[number], ReactNode> = {
    you: (
      <Frame
        key="you"
        title={name ? t('Welcome, {name}.', { name }) : t('Welcome to Deskfolk.')}
        lead={t('Paste a client’s message, and your assistants look up the facts and prepare the reply. You check it and send it yourself.')}
        aside={<Segmented label="Language / Gjuha" value={draft.preferences.uiLanguage} onChange={speak} options={[{ value: 'en', label: 'English' }, { value: 'sq', label: 'Shqip' }]} />}
      >
        <AboutYou formId={formId} value={draft} onChange={setDraft} onSubmit={() => void next()} />
        <OtherWaysIn problems={problems} onFile={() => void importFile()} onSample={(json) => void applySample(json)} />
      </Frame>
    ),
    writer: (
      <Frame key="writer" title={t('Who writes your replies?')} lead={t('Deskfolk looks up the facts and checks every reply on this computer. The words come from an AI. Nothing is ever sent for you.')}>
        <ReplyWriter />
      </Frame>
    ),
    lists: (
      <Frame key="lists" title={t('Where do you look things up?')} lead={t('Add the files you use today, such as price lists, stock lists or orders. Every number in a reply comes from them, and you can always see from which row.')}>
        <YourLists onAdd={() => void files.add()} />
      </Frame>
    ),
  };
  const step = STEPS[index] ?? 'you';
  const last = index === STEPS.length - 1;
  const position = t('Step {n} of {total}', { n: index + 1, total: STEPS.length });
  return (
    <div className="flex h-full flex-col bg-paper">
      <div className="drag h-10 shrink-0" />
      <div className="scroll-area flex min-h-0 flex-1 items-start px-10 pt-[6vh] pb-8">{pages[step]}</div>
      {files.question}
      <footer className="flex shrink-0 items-center gap-3 border-t border-line bg-surface px-10 py-3">
        <ol className="flex items-center gap-1.5" aria-label={position}>
          {STEPS.map((id, at) => (
            <li key={id} className={`h-1.5 rounded-xs ${at === index ? 'w-6 bg-accent' : at < index ? 'w-3 bg-accent/50' : 'w-3 bg-line-strong'}`} />
          ))}
        </ol>
        <span className="text-sm text-muted">{position}</span>
        <div className="ml-auto flex gap-2">
          {index > 0 ? (
            <Button variant="ghost" icon={<ArrowLeft />} onClick={() => setIndex(index - 1)}>
              {t('Back')}
            </Button>
          ) : null}
          {/* The first page is a form. Tied to it, this button also makes Enter work in its fields. */}
          <Button
            variant="primary"
            busy={busy === 'profile.update' || busy === 'app.completeOnboarding'}
            {...(step === 'you' ? { type: 'submit' as const, form: formId } : { onClick: () => void (last ? finish() : next()) })}
          >
            {last ? t('Go to my office') : t('Continue')}
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </footer>
    </div>
  );
}
