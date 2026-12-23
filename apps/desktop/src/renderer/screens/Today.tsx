import { ArrowRight, Plus } from 'lucide-react';
import { formatLongDate } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button } from '../ui/controls';
import { Empty, ErrorNote, Loading, Section } from '../ui/feedback';
import { AssistantRow } from './shared/AssistantRow';
import { greetingOf, headlineOf } from '../lib/briefing-text';
import { SetupStrip } from './Setup';
import { ClaudeWaiting } from './shared/ClaudeApp';
import { ExampleOffer } from './shared/Example';
import { BriefingSections, openItem } from './shared/BriefingList';

/** The Queue view's home: what needs the employee, in the order it should be handled. */
export function Today() {
  const t = useT();
  const { language, timeZone, now } = useLocale();
  const app = useUi((state) => state.app);
  const openCapture = useUi((state) => state.openCapture);
  const go = useUi((state) => state.go);
  const briefing = useQuery('briefing.daily', {}, ['cases', 'approvals', 'reminders', 'tasks', 'workspace', 'inbox', 'documents']);
  const snapshot = useQuery('office.snapshot', {}, ['runs', 'approvals', 'reminders', 'cases', 'tasks', 'inbox']);

  if (briefing.error && !briefing.data) return <div className="p-6"><ErrorNote message={briefing.error} onRetry={briefing.refetch} /></div>;
  if (!briefing.data) return <div className="p-6"><Loading label={t('Preparing your day')} /></div>;
  const next = briefing.data.suggestedNext;
  const waitingForClaude = snapshot.data?.waitingForClaude ?? 0;
  const empty = briefing.data.sections.every((section) => section.items.length === 0);

  return (
    <div className="flex h-full min-h-0">
      <div className="scroll-area min-w-0 flex-1 px-8 py-6">
        <div className="mx-auto max-w-[760px]">
          <p className="text-sm text-muted">{formatLongDate(now, language, timeZone)}</p>
          <h1 className="mt-0.5 text-2xl font-semibold">{greetingOf(t, briefing.data)}</h1>
          <p className="mt-2 max-w-[62ch] text-lg leading-relaxed">{headlineOf(t, briefing.data, waitingForClaude).join(' ')}</p>

          <div className="mt-5">
            <ClaudeWaiting n={waitingForClaude} />
          </div>
          {next ? (
            <button
              type="button"
              onClick={() => openItem(next)}
              className="mt-5 flex w-full items-center gap-3 rounded-md border border-ink/60 bg-surface px-4 py-3 text-left shadow-pixel hover:bg-accent-soft"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-muted">{t('Start here')}</span>
                <span className="block truncate text-lg font-semibold">{next.title}</span>
                {next.detail ? <span className="block truncate text-muted">{next.detail}</span> : null}
              </span>
              <ArrowRight className="size-5 shrink-0 text-accent" aria-hidden />
            </button>
          ) : null}

          <div className="mt-7">
            {empty && waitingForClaude > 0 ? null : empty ? (
              <Empty
                title={t('A clear desk')}
                action={
                  <>
                    <Button variant="primary" icon={<Plus />} onClick={() => openCapture()}>
                      {t('New work')}
                    </Button>
                    <ExampleOffer />
                  </>
                }
              >
                {t('Paste a client message in the box above and your assistants will prepare a reply for you to review.')}
              </Empty>
            ) : (
              <BriefingSections briefing={briefing.data} />
            )}
          </div>
        </div>
      </div>
      <aside className="scroll-area w-[320px] shrink-0 space-y-5 border-l border-line bg-surface px-4 py-5">
        <SetupStrip />
        <Section title={t('Your assistants')}>
          <div className="flex flex-col">
            {(snapshot.data?.assistants ?? [])
              .filter((assistant) => app?.role.assistants.includes(assistant.id))
              .map((assistant) => (
                <AssistantRow key={assistant.id} view={assistant} onSelect={() => go('assistants')} />
              ))}
          </div>
        </Section>
        <p className="text-sm leading-relaxed text-muted">{t('This briefing is built from your own cases, reminders and tasks on this computer. It works without an AI connection.')}</p>
      </aside>
    </div>
  );
}
