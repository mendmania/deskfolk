import { ASSISTANTS, NANO_USD, PRICES_CHECKED_ON, type AssistantView, type UsageSummary } from '@deskfolk/core/contracts';
import { Pause, Play } from 'lucide-react';
import { formatDate, formatDateTime, formatUsd } from '../lib/format';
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
                  : runtime === 'claude'
                    ? t('Yes, for wording and reading, through Claude. Deskfolk picks the model for each task.')
                    : runtime === 'claude-app'
                      ? t('Yes, for wording and reading, through your own Claude app.')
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

/** How much AI was used this month, and which models did the work. */
function UsageOverview({ usage, budgetUsd, ownPlan }: { usage: UsageSummary; budgetUsd: number | null; ownPlan: boolean }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const counts = t('Today: {today} of {limit} requests. This month: {month} requests, {tokens} tokens reported by the provider.', {
    today: usage.today.requests,
    limit: usage.dailyLimit,
    month: usage.month.requests,
    tokens: usage.month.inputTokens + usage.month.outputTokens,
  });
  const failed = usage.failedToday > 0 ? t('{n} request(s) failed today.', { n: usage.failedToday }) : '';
  if (ownPlan) {
    return (
      <Notice tone="info" title={t('AI use')}>
        {t('Today: {today} of {limit} pieces of work done by your Claude app. This month: {month}.', { today: usage.today.requests, limit: usage.dailyLimit, month: usage.month.requests })} {failed} {t('This uses your own Claude plan and counts towards its limits.')}
      </Notice>
    );
  }
  if (budgetUsd === null) {
    return (
      <Notice tone="info" title={t('AI use')}>
        {counts} {failed} {t('Cost is not shown because no reliable price is configured.')}
      </Notice>
    );
  }
  const spent = usage.monthCostNanoUsd ?? 0;
  const share = spent / (budgetUsd * NANO_USD);
  return (
    <Notice
      tone={share >= 1 ? 'block' : share >= 0.8 ? 'attention' : 'info'}
      title={share >= 1 ? t('This month’s AI budget is used up') : t('AI use: about {spent} of {budget} this month', { spent: formatUsd(spent), budget: `$${budgetUsd}` })}
    >
      <p>
        {counts} {failed}
      </p>
      {usage.byModel.length > 0 ? (
        <table className="mt-2 text-sm">
          <thead className="sr-only">
            <tr>
              <th>{t('Model')}</th>
              <th>{t('Requests')}</th>
              <th>{t('Estimated cost')}</th>
            </tr>
          </thead>
          <tbody>
            {usage.byModel.map((row) => (
              <tr key={row.model}>
                <td className="pr-6 font-medium text-ink">{row.label}</td>
                <td className="pr-6 text-right tabular-nums">{t('{n} request(s)', { n: row.requests })}</td>
                <td className="text-right tabular-nums">{row.costNanoUsd === null ? t('no price known') : formatUsd(row.costNanoUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <p className="mt-2 text-sm">{t('Estimated from Anthropic’s list prices of {date}. The Claude Console shows the exact bill.', { date: formatDate(`${PRICES_CHECKED_ON}T12:00:00Z`, language, timeZone) })}</p>
    </Notice>
  );
}

export function Assistants() {
  const t = useT();
  const app = useUi((state) => state.app);
  const snapshot = useQuery('office.snapshot', {}, ['runs', 'approvals', 'reminders', 'cases', 'tasks']);
  const usage = useQuery('usage.summary', {}, ['runs']);
  return (
    <Page title={t('Assistants')} lead={t('Six responsibilities, shown as six colleagues. They prepare work for you to review; they never act on their own outside this computer.')}>
      {app && app.runtime !== 'demo' && usage.data ? <UsageOverview usage={usage.data} ownPlan={app.runtime === 'claude-app'} budgetUsd={app.runtime === 'claude' ? app.settings.claude.monthlyBudgetUsd : null} /> : null}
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
