import { FastForward, FlaskConical } from 'lucide-react';
import { formatLongDate, formatTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';

/**
 * Always visible in the demo office so nobody mistakes sample data for real
 * work. The demo clock is simulated: it moves only when asked, and the
 * computer's own clock is never touched.
 */
export function DemoBar() {
  const t = useT();
  const { language, timeZone, now } = useLocale();
  const { run, busy } = useAction();
  const runtime = useUi((state) => state.app?.runtime);
  const sources = useQuery('sources.list', {}, ['documents']);
  const gmail = useUi((state) => state.app?.settings.mailbox.provider === 'gmail' && Boolean(state.app.settings.mailbox.account));
  const readsInbox = useUi((state) => Boolean(state.app?.settings.mailbox.readInbox && state.app.settings.mailbox.canRead));
  const readsChat = useUi((state) => Boolean(state.app?.settings.mailbox.readChat && state.app.settings.mailbox.canReadChat));
  const hosts = [...new Set([...(sources.data ?? []).map((source) => source.host), ...(gmail && readsInbox ? ['Gmail'] : []), ...(gmail && readsChat ? ['Google Chat'] : [])])].join(', ');
  const data = hosts ? t('With live data from {hosts}.', { hosts }) : t('Fictional data.');
  const sent = runtime === 'claude' ? t('Text for tasks goes to Claude.') : runtime === 'claude-app' ? t('Text for tasks goes to your own Claude app when you ask it.') : runtime === 'openclaw' ? t('Text for tasks goes to your AI gateway.') : hosts || gmail ? '' : t('Nothing is sent anywhere.');
  const drafts = gmail ? t('Approved replies go to your Gmail as drafts.') : '';
  const advance = (hours: number) => run('demo.advanceClock', { hours });
  return (
    <div className="drag flex h-7 shrink-0 items-center gap-3 border-b border-attention/40 bg-attention-soft pr-3 pl-20 text-xs text-ink">
      <FlaskConical className="size-3.5 text-attention" aria-hidden />
      <span className="font-semibold">{t('Demo office')}</span>
      <span className="text-muted">{[data, sent, drafts].filter(Boolean).join(' ')}</span>
      <span className="ml-auto">
        {t('Demo clock')}: {formatLongDate(now, language, timeZone)}, {formatTime(now, language, timeZone)}
      </span>
      <button type="button" disabled={busy !== null} onClick={() => advance(24)} className="no-drag inline-flex items-center gap-1 font-semibold text-attention underline-offset-2 hover:underline">
        <FastForward className="size-3" aria-hidden />
        {t('Next day')}
      </button>
      <button type="button" disabled={busy !== null} onClick={() => advance(48)} className="no-drag font-semibold text-attention underline-offset-2 hover:underline">
        {t('+2 days')}
      </button>
    </div>
  );
}
