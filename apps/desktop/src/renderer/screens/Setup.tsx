import type { SetupState, SetupStepId } from '@deskfolk/core/contracts';
import { ArrowRight, Circle, CircleAlert, CircleCheck, CircleMinus, Hourglass } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useT, type Translate } from '../lib/i18n';
import { categoryLabel } from '../lib/labels';
import { useAction, useQuery } from '../lib/query';
import { SETUP_TOPICS } from '../lib/setup';
import { useUi } from '../lib/store';
import { Button } from '../ui/controls';
import { ErrorNote, Loading, Section } from '../ui/feedback';
import { Page } from '../ui/page';
import { ChatPicker } from './inbox/ChatPicker';
import { ConnectSystemButton } from './shared/ApiSourceSetup';
import { ClientListButton } from './shared/ClientList';
import { TryExample } from './shared/Example';
import { useAddFiles } from './shared/useAddFiles';

type Step = SetupState['steps'][number];

export function setupTitle(t: Translate, id: SetupStepId): string {
  const titles: Record<SetupStepId, string> = {
    profile: t('Your name and signature'),
    ai: t('The AI that writes your replies'),
    clients: t('Your clients'),
    data: t('Your company’s data'),
    gmail: t('Gmail'),
    chat: t('Google Chat'),
    'first-reply': t('Your first reply'),
  };
  return titles[id];
}

/** What is true about a step now, and why it matters. */
function describe(t: Translate, step: Step, setup: SetupState, demo: boolean): string {
  const done = step.state === 'done';
  switch (step.id) {
    case 'profile':
      return done ? t('Your replies are signed with your name.') : t('They go under every reply your assistants write.');
    case 'ai':
      if (demo) return t('This is the demo office, so a demo assistant answers. Your own office needs a real AI connection.');
      return done ? t('Connected and working.') : t('Without it, Deskfolk keeps your work in order but cannot write replies. Use your own Claude app, or a key from IT.');
    case 'clients':
      if (!done) return t('Deskfolk recognises who is writing by their e-mail address. Add everyone at once from an Excel or CSV list.');
      return t('{n} clients, {m} of them with an e-mail address.', { n: setup.clients.total, m: setup.clients.withEmail });
    case 'data':
      if (step.state === 'problem') return t('Deskfolk is not sure what some columns mean, so it does not use every file yet.');
      if (done) return t('{n} in use. Deskfolk asks you for a newer copy when one gets old.', { n: setup.lists.count });
      if (setup.lists.missing.length === 0) return t('Add what your assistants should know, such as lists, terms or guides.');
      return t('Prices, stock and orders in a reply come only from your own lists. Still missing: {lists}.', { lists: setup.lists.missing.map((category) => categoryLabel(t, category).toLowerCase()).join(', ') });
    case 'gmail':
      if (step.state === 'waiting') return t('IT has to allow this first. Until then, paste client messages yourself.');
      if (step.state === 'problem') return t('Deskfolk cannot read your Gmail at the moment.');
      return done ? t('E-mails from your clients appear in the Inbox.') : t('Shows e-mails from your clients in the Inbox, so you do not have to paste them.');
    case 'chat':
      if (step.state === 'waiting') return t('IT has to allow this first, together with Gmail.');
      if (step.state === 'problem') return t('Deskfolk cannot read your Google Chat at the moment.');
      if (setup.chooseChats) return t('Connected. Now choose which chats Deskfolk may show.');
      return done ? t('{n} chosen chat(s) appear in the Inbox.', { n: setup.chosenChats }) : t('Shows messages from the chats you choose in the Inbox.');
    case 'first-reply':
      return done ? t('You have approved a reply. Every one after it works the same way.') : t('Paste a message from a client, check the reply, and approve it. Nothing is sent by itself.');
  }
}

function StepAction({ step, setup }: { step: Step; setup: SetupState }) {
  const t = useT();
  const openSettings = useUi((state) => state.openSettings);
  const openCapture = useUi((state) => state.openCapture);
  const go = useUi((state) => state.go);
  const [choosing, setChoosing] = useState(false);
  const chats = useQuery('chat.list', {}, ['inbox'], { enabled: step.id === 'chat' && (setup.chooseChats || step.state === 'done') });
  const files = useAddFiles();
  const variant = step.id === setup.next ? 'primary' : 'secondary';
  const done = step.state === 'done';
  switch (step.id) {
    case 'profile':
      return <Button variant={variant} onClick={() => openSettings('profile')}>{done ? t('Change') : t('Fill in')}</Button>;
    case 'ai':
      return <Button variant={variant} onClick={() => openSettings('ai')}>{done ? t('Show') : t('Connect the AI')}</Button>;
    case 'clients':
      return <ClientListButton variant={variant} />;
    case 'data':
      if (step.state === 'problem') return <Button variant={variant} onClick={() => go('library')}>{t('Check the files')}</Button>;
      return (
        <>
          <Button variant={variant} onClick={() => files.add()}>{t('Add files')}</Button>
          {done ? null : <ConnectSystemButton />}
          {files.question}
        </>
      );
    case 'gmail':
      return <Button variant={variant} onClick={() => openSettings('email')}>{step.state === 'waiting' ? t('What IT has to do') : step.state === 'problem' ? t('Check the connection') : done ? t('Show') : t('Connect Gmail')}</Button>;
    case 'chat':
      if (setup.chooseChats || done)
        return (
          <>
            <Button variant={variant} onClick={() => setChoosing(true)}>{t('Choose chats')}</Button>
            <ChatPicker open={choosing} chosen={chats.data?.chosen ?? []} onClose={() => setChoosing(false)} />
          </>
        );
      return <Button variant={variant} onClick={() => openSettings('email')}>{step.state === 'waiting' ? t('What IT has to do') : step.state === 'problem' ? t('Check the connection') : t('Connect Google Chat')}</Button>;
    case 'first-reply':
      return (
        <>
          <Button variant={variant} onClick={() => openCapture()}>{t('New work')}</Button>
          <TryExample />
        </>
      );
  }
}

function icon(step: Step): ReactNode {
  if (step.skipped) return <CircleMinus className="text-faint" />;
  if (step.state === 'done') return <CircleCheck className="text-ok" />;
  if (step.state === 'waiting') return <Hourglass className="text-faint" />;
  if (step.state === 'problem') return <CircleAlert className="text-attention" />;
  return <Circle className="text-accent" />;
}

function StepRow({ step, setup, demo, onSkip }: { step: Step; setup: SetupState; demo: boolean; onSkip: (skipped: boolean) => void }) {
  const t = useT();
  const isNext = step.id === setup.next;
  const word = step.skipped ? t('Not needed') : step.state === 'done' ? t('Done') : step.state === 'waiting' ? t('Waiting for IT') : step.state === 'problem' ? t('Needs a look') : isNext ? t('Do this next') : t('To do');
  const optional = step.id !== 'profile' && step.id !== 'first-reply';
  return (
    <li aria-current={isNext ? 'step' : undefined} className={isNext ? 'my-2 rounded-md border border-ink/60 bg-surface px-4 py-4 shadow-pixel' : 'border-b border-line px-4 py-3.5'}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0 [&>svg]:size-5" aria-hidden>
          {icon(step)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className={`font-semibold ${step.skipped ? 'text-muted' : ''}`}>
            {setupTitle(t, step.id)}
            <span className={`ml-2 text-sm font-normal ${step.state === 'problem' && !step.skipped ? 'text-attention' : 'text-muted'}`}>{word}</span>
          </h2>
          {step.skipped ? null : <p className="mt-0.5 max-w-[58ch] text-muted">{describe(t, step, setup, demo)}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {step.skipped ? (
            <Button size="sm" variant="ghost" onClick={() => onSkip(false)}>
              {t('Add it after all')}
            </Button>
          ) : (
            <>
              {optional && step.state !== 'done' ? (
                <button type="button" onClick={() => onSkip(true)} className="px-1 text-sm text-muted underline decoration-line-strong underline-offset-2 hover:text-ink">
                  {t('I do not need this')}
                </button>
              ) : null}
              <StepAction step={step} setup={setup} />
            </>
          )}
        </div>
      </div>
    </li>
  );
}

/** Everything a person does once, in order, each step read from what is really there. */
export function Setup() {
  const t = useT();
  const app = useUi((state) => state.app);
  const { run } = useAction();
  const setup = useQuery('setup.status', {}, SETUP_TOPICS);
  if (setup.error && !setup.data) return <div className="p-6"><ErrorNote message={setup.error} onRetry={setup.refetch} /></div>;
  if (!app || !setup.data) return <div className="p-6"><Loading label={t('Checking what is connected')} /></div>;
  const state = setup.data;
  const save = (skipped: SetupStepId[]) => run('settings.update', { patch: { setup: { skipped, hidden: false } } });
  const { skipped } = app.settings.setup;
  const lead = state.left === 0 ? t('Everything is set up. You can change any of it here.') : state.next ? t('Do these once, from top to bottom. You can start working before all of them are done.') : t('You have done your part. What is left is waiting for IT.');
  return (
    <Page title={t('Set up Deskfolk')} lead={lead} width="max-w-[860px]">
      <ol className="border-t border-line">
        {state.steps.map((step) => (
          <StepRow key={step.id} step={step} setup={state} demo={app.mode === 'demo'} onSkip={(skip) => save(skip ? [...skipped, step.id] : skipped.filter((id) => id !== step.id))} />
        ))}
      </ol>
      <Section title={t('After that, a normal day')} className="mt-8">
        <ol className="list-decimal space-y-1 pl-5">
          <li>{t('Open Deskfolk in the morning. The first screen lists what needs you, most urgent first.')}</li>
          <li>{t('Click a message, or paste one. Check the reply, decide, approve it, and send it yourself.')}</li>
          <li>{t('When a price or stock list gets old, Deskfolk asks for a newer copy. Adding the file is enough.')}</li>
        </ol>
      </Section>
    </Page>
  );
}

/** One line on the first screen while there is still something the employee can set up. */
export function SetupStrip() {
  const t = useT();
  const go = useUi((state) => state.go);
  const { run } = useAction();
  const setup = useQuery('setup.status', {}, SETUP_TOPICS);
  const state = setup.data;
  if (!state || state.hidden || !state.next) return null;
  const done = state.steps.filter((step) => step.state === 'done').length;
  const total = state.steps.filter((step) => !step.skipped).length;
  const skipped = state.steps.filter((step) => step.skipped).map((step) => step.id);
  return (
    <section aria-label={t('Set up Deskfolk')} className="mb-5 rounded-md border border-accent-line bg-accent-soft px-3.5 py-3">
      <div className="flex items-baseline gap-2">
        <h2 className="min-w-0 flex-1 font-semibold">{t('Set up Deskfolk')}</h2>
        <span className="shrink-0 text-sm text-muted">{t('{done} of {total} done', { done, total })}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-xs bg-line" aria-hidden>
        <div className="h-full bg-accent" style={{ width: `${(done / total) * 100}%` }} />
      </div>
      <p className="mt-2">{t('Next: {step}', { step: setupTitle(t, state.next) })}</p>
      <div className="mt-2 flex items-center gap-1">
        <Button size="sm" variant="primary" icon={<ArrowRight />} onClick={() => go('setup')}>
          {t('Continue')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => run('settings.update', { patch: { setup: { skipped, hidden: true } } }, t('Hidden. You can open it again in Settings.'))}>
          {t('Hide')}
        </Button>
      </div>
    </section>
  );
}
