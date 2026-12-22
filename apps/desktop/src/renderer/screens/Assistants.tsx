import { ASSISTANTS, type AssistantView } from '@deskfolk/core/contracts';
import { Pause, Play } from 'lucide-react';
import { formatDateTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { activityLabel, roleDescription, roleLabel, roomLabel } from '../lib/labels';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button } from '../ui/controls';
import { Loading, Notice, Pill } from '../ui/feedback';
import { Page } from '../ui/page';

function sourceLabel(t: ReturnType<typeof useT>, source: string): string {
  const labels: Record<string, string> = {
    'case-documents': t('Files attached to the case'),
    'organization-knowledge': t('Company-wide sources in your Library'),
    'client-record': t('The client’s own record'),
    memory: t('Confirmed memories in scope'),
    reminders: t('Your reminders'),
    tasks: t('Your tasks'),
  };
  return labels[source] ?? source;
}

function AssistantCard({ view }: { view: AssistantView }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run } = useAction();
  const openCase = useUi((state) => state.openCase);
  const runtime = useUi((state) => state.app?.runtime ?? 'demo');
  const model = useUi((state) => state.app?.settings.runtime.declaredModel);
  const definition = ASSISTANTS[view.id];
  const tone = view.activity === 'working' ? 'accent' : view.activity === 'error' ? 'block' : view.activity === 'waiting' ? 'attention' : 'neutral';
  return (
    <li className="border-b border-line py-4">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="pixel text-xl">{definition.name}</span>
            <span className="font-semibold">{roleLabel(t, view.id)}</span>
            <Pill tone={tone}>{activityLabel(t, view)}</Pill>
          </p>
          <p className="mt-1 max-w-[68ch] text-muted">{roleDescription(t, view.id)}</p>
          <dl className="mt-2.5 grid grid-cols-[130px_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted">{t('Works in')}</dt>
            <dd>{roomLabel(t, view.room)}</dd>
            <dt className="text-muted">{t('May read')}</dt>
            <dd>{definition.sources.map((source) => sourceLabel(t, source)).join('; ')}</dd>
            <dt className="text-muted">{t('Uses AI')}</dt>
            <dd>
              {definition.usesModel
                ? runtime === 'demo'
                  ? t('Yes, for wording and reading. Currently the built-in demo assistant.')
                  : t('Yes, for wording and reading, through your AI gateway ({model}).', { model: model ?? t('model not declared') })
                : t('No. This is fixed logic on your computer; it works without an AI connection.')}
            </dd>
            <dt className="text-muted">{t('Cannot')}</dt>
            <dd>{t('Send messages, change other systems, read files you have not chosen, or run commands.')}</dd>
          </dl>
          {view.recentRuns.length > 0 ? (
            <ul className="mt-2.5 text-sm">
              {view.recentRuns.slice(0, 3).map((item) => (
                <li key={item.id} className="flex items-center gap-2 py-0.5">
                  <Pill tone={item.status === 'succeeded' ? 'ok' : item.status === 'failed' ? 'block' : 'neutral'}>{item.status.replace(/_/g, ' ')}</Pill>
                  <button type="button" disabled={!item.caseId} onClick={() => openCase(item.caseId)} className="truncate text-left enabled:hover:text-accent">
                    {item.step ?? item.kind.replace(/-/g, ' ')}
                  </button>
                  <span className="ml-auto shrink-0 text-faint">{formatDateTime(item.finishedAt ?? item.queuedAt, language, timeZone)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <Button icon={view.paused ? <Play /> : <Pause />} onClick={() => run('assistants.setPaused', { id: view.id, paused: !view.paused })}>
          {view.paused ? t('Resume') : t('Pause')}
        </Button>
      </div>
    </li>
  );
}

export function Assistants() {
  const t = useT();
  const app = useUi((state) => state.app);
  const snapshot = useQuery('office.snapshot', {}, ['runs', 'approvals', 'reminders', 'cases', 'tasks']);
  const usage = useQuery('usage.summary', {}, ['runs']);
  return (
    <Page title={t('Assistants')} lead={t('Six responsibilities, shown as six colleagues. They prepare work for you to review; they never act on their own outside this computer.')}>
      {app?.runtime === 'openclaw' && usage.data ? (
        <Notice tone="info" title={t('AI use')}>
          {t('Today: {today} of {limit} requests. This month: {month} requests, {tokens} tokens reported by the provider.', {
            today: usage.data.today.requests,
            limit: usage.data.dailyLimit,
            month: usage.data.month.requests,
            tokens: usage.data.month.inputTokens + usage.data.month.outputTokens,
          })}{' '}
          {usage.data.failedToday > 0 ? t('{n} request(s) failed today.', { n: usage.data.failedToday }) : ''} {t('Cost is not shown because no reliable price is configured.')}
        </Notice>
      ) : null}
      {!snapshot.data ? <Loading label={t('Loading')} /> : null}
      <ul>
        {snapshot.data?.assistants
          .filter((assistant) => app?.role.assistants.includes(assistant.id))
          .map((assistant) => (
            <AssistantCard key={assistant.id} view={assistant} />
          ))}
      </ul>
    </Page>
  );
}
