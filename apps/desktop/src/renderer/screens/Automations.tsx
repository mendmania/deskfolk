import type { Automation } from '@deskfolk/core/contracts';
import { Play } from 'lucide-react';
import { formatDateTime } from '../lib/format';
import { useLocale, useT, type Translate } from '../lib/i18n';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, TextInput, Toggle } from '../ui/controls';
import { Notice, Pill } from '../ui/feedback';
import { Page } from '../ui/page';

function describe(t: Translate, kind: Automation['kind']): { title: string; does: string; needs: string } {
  const all: Record<Automation['kind'], { title: string; does: string; needs: string }> = {
    'morning-briefing': {
      title: t('Morning briefing'),
      does: t('Builds your briefing from open cases, reminders and tasks, and shows a notification.'),
      needs: t('Reads your local work only. No AI, nothing sent.'),
    },
    'overdue-followups': {
      title: t('Prepare overdue follow-ups'),
      does: t('For clients who have not replied by the follow-up date, prepares a reminder draft for you to review.'),
      needs: t('May use AI for wording. Drafts wait for your approval; nothing is sent.'),
    },
    'weekly-summary': {
      title: t('Weekly summary'),
      does: t('Counts what was completed, sent and left open this week.'),
      needs: t('Reads your local work only. No AI, nothing sent.'),
    },
    'stale-sources': {
      title: t('Spot out-of-date sources'),
      does: t('Tells you when a price, stock or order list is older than you want it to be.'),
      needs: t('Reads the dates of your lists only. Shows a notification; changes nothing.'),
    },
  };
  return all[kind];
}

const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function AutomationRow({ automation, paused }: { automation: Automation; paused: boolean }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run, busy } = useAction();
  const text = describe(t, automation.kind);
  return (
    <li className="border-b border-line py-4">
      <div className="flex items-start gap-4">
        <Toggle checked={automation.enabled} label={text.title} onChange={(enabled) => run('automations.setEnabled', { id: automation.id, enabled })} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 font-semibold">
            {text.title}
            {automation.enabled && paused ? <Pill tone="attention">{t('Paused')}</Pill> : null}
            {automation.lastStatus === 'failed' ? <Pill tone="block">{t('Last run failed')}</Pill> : null}
          </p>
          <p className="mt-0.5 max-w-[68ch]">{text.does}</p>
          <dl className="mt-2 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted">{t('When')}</dt>
            <dd className="flex items-center gap-2">
              {automation.weekday ? t(`Every ${WEEKDAYS[automation.weekday]}`) : t('Every working day')} {t('at')}
              <TextInput
                type="time"
                value={automation.localTime}
                onChange={(event) => event.target.value && run('automations.setSchedule', { id: automation.id, localTime: event.target.value, weekday: automation.weekday })}
                aria-label={t('Time')}
                className="h-7 w-28"
              />
            </dd>
            <dt className="text-muted">{t('Only if')}</dt>
            <dd>{t('Deskfolk is open and automations are not paused.')}</dd>
            <dt className="text-muted">{t('Permissions')}</dt>
            <dd>{text.needs}</dd>
            <dt className="text-muted">{t('Next run')}</dt>
            <dd>{automation.enabled && automation.nextRunAt ? formatDateTime(automation.nextRunAt, language, timeZone) : t('Not scheduled')}</dd>
            <dt className="text-muted">{t('Last run')}</dt>
            <dd>
              {automation.lastRunAt ? `${formatDateTime(automation.lastRunAt, language, timeZone)}: ${automation.lastError ?? automation.lastSummary ?? ''}` : t('Never')}
            </dd>
          </dl>
          {automation.history.length > 1 ? (
            <details className="mt-1.5 text-sm">
              <summary className="cursor-default font-medium text-accent">{t('Earlier runs')}</summary>
              <ul className="mt-1">
                {automation.history.slice(1).map((entry) => (
                  <li key={entry.at} className="text-muted">
                    {formatDateTime(entry.at, language, timeZone)}: {entry.error ?? entry.summary}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
        <Button size="sm" icon={<Play />} busy={busy === 'automations.runNow'} onClick={() => run('automations.runNow', { id: automation.id }, t('Done'))}>
          {t('Run now')}
        </Button>
      </div>
    </li>
  );
}

export function Automations() {
  const t = useT();
  const { run } = useAction();
  const paused = useUi((state) => state.app?.settings.automationsPaused ?? false);
  const automations = useQuery('automations.list', {}, ['automations', 'workspace']);
  return (
    <Page
      title={t('Automations')}
      lead={t('Recurring work you have switched on. Each one says exactly what it does. All are off until you turn them on.')}
      actions={
        <label className="flex items-center gap-2 font-medium">
          {t('Pause all automations')}
          <Toggle checked={paused} label={t('Pause all automations')} onChange={(next) => run('settings.update', { patch: { automationsPaused: next } }, next ? t('All automations paused') : t('Automations resumed'))} />
        </label>
      }
    >
      <Notice tone="info">{t('Automations run on this computer while Deskfolk is open. A slot missed because the computer was off runs once when you return; older missed slots are skipped.')}</Notice>
      <ul className="mt-2">
        {automations.data?.map((automation) => (
          <AutomationRow key={automation.id} automation={automation} paused={paused} />
        ))}
      </ul>
    </Page>
  );
}
