import type { ActivityEvent } from '@deskfolk/core/contracts';
import { useState } from 'react';
import { formatDateTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { actorLabel } from '../lib/labels';
import { useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Segmented } from '../ui/controls';
import { Empty } from '../ui/feedback';
import { Page } from '../ui/page';

/** A plain record of what happened, by whom. Summaries of activity, never model reasoning. */
export function ActivityScreen() {
  const t = useT();
  const { language, timeZone } = useLocale();
  const openCase = useUi((state) => state.openCase);
  const [who, setWho] = useState<'all' | 'me' | 'assistants'>('all');
  const [limit, setLimit] = useState(80);
  const events = useQuery('activity.list', { limit }, ['activity']);
  const visible = (events.data ?? []).filter((event: ActivityEvent) => (who === 'all' ? true : who === 'me' ? event.actor === 'employee' : event.actor !== 'employee' && event.actor !== 'system'));
  return (
    <Page
      title={t('Activity')}
      lead={t('Everything you and your assistants did, newest first.')}
      actions={
        <Segmented
          label={t('Who')}
          value={who}
          onChange={setWho}
          options={[
            { value: 'all', label: t('Everyone') },
            { value: 'me', label: t('Me') },
            { value: 'assistants', label: t('Assistants') },
          ]}
        />
      }
    >
      {visible.length === 0 ? <Empty title={t('Nothing yet')}>{t('Activity appears here as soon as work starts.')}</Empty> : null}
      <ol>
        {visible.map((event) => (
          <li key={event.id} className="flex gap-3 border-b border-line py-2">
            <span className="w-36 shrink-0 text-sm text-faint">{formatDateTime(event.at, language, timeZone)}</span>
            <span className="w-28 shrink-0 text-sm font-medium text-muted">{actorLabel(t, event.actor)}</span>
            <span className="min-w-0 flex-1">
              {event.summary}
              {event.caseTitle ? (
                <button type="button" onClick={() => openCase(event.caseId)} className="ml-2 text-sm text-accent underline decoration-accent-line underline-offset-2">
                  {event.caseTitle}
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {(events.data?.length ?? 0) >= limit ? (
        <div className="mt-3">
          <Button onClick={() => setLimit((n) => Math.min(n + 100, 300))}>{t('Show more')}</Button>
        </div>
      ) : null}
    </Page>
  );
}
