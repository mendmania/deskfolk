import { CLAUDE_MODELS, PRICES_CHECKED_ON, type AppSettings, type TaskGroup } from '@deskfolk/core/contracts';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { formatDate, formatUsd } from '../../lib/format';
import { useLocale, useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, Field, Select, TextInput, Toggle } from '../../ui/controls';
import { Pill } from '../../ui/feedback';

type ClaudeSettings = AppSettings['claude'];

/** The company's Claude API key. Write-only: once stored it never comes back to this screen. */
export function KeyForm() {
  const t = useT();
  const { run, busy } = useAction();
  const key = useQuery('host.claudeKeyStatus', {}, ['workspace']);
  const [secret, setSecret] = useState('');
  const refresh = () => {
    key.refetch();
    // Tells the connection check above to run again.
    void run('settings.update', { patch: {} });
  };
  return (
    <div className="rounded-md border border-line p-3">
      <p className="flex items-center gap-2 font-semibold">
        <KeyRound className="size-4" aria-hidden />
        {t('Claude API key')}
        {key.data?.stored ? <Pill tone="ok">{t('Stored')}</Pill> : <Pill tone="attention">{t('Not stored')}</Pill>}
      </p>
      <p className="mt-1 text-sm text-muted">
        {key.data?.secureStorageAvailable === false
          ? t('This computer cannot protect secrets right now, so a key cannot be stored.')
          : t('IT creates it in the Claude Console, one per employee. It is stored encrypted by the operating system, never shown again, and never written to settings or backups.')}
      </p>
      <form
        className="mt-2 flex gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          if (await run('host.setClaudeKey', { key: secret }, t('Key stored securely'))) {
            setSecret('');
            refresh();
          }
        }}
      >
        <TextInput type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder={t('Paste the key from IT')} aria-label={t('Claude API key')} />
        <Button type="submit" disabled={secret.trim().length < 8 || key.data?.secureStorageAvailable === false} busy={busy === 'host.setClaudeKey'}>
          {t('Store key')}
        </Button>
        {key.data?.stored ? (
          <Button
            variant="danger"
            onClick={async () => {
              await run('host.clearClaudeKey', {}, t('Key removed'));
              refresh();
            }}
          >
            {t('Remove')}
          </Button>
        ) : null}
      </form>
    </div>
  );
}

function TaskLevel({ group, label, hint, value, onChange }: { group: TaskGroup; label: string; hint: string; value: ClaudeSettings[TaskGroup]; onChange: (patch: Partial<ClaudeSettings>) => void }) {
  const t = useT();
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <Select id={id} value={value} onChange={(event) => onChange({ [group]: event.target.value })}>
          <option value="auto">{t('Automatic (recommended)')}</option>
          <option value="fast">{t('Always {model}', { model: CLAUDE_MODELS.fast.label })}</option>
          <option value="standard">{t('Always {model}', { model: CLAUDE_MODELS.standard.label })}</option>
          <option value="strong">{t('Always {model}', { model: CLAUDE_MODELS.strong.label })}</option>
        </Select>
      )}
    </Field>
  );
}

/** Direct Claude connection: the key, the monthly budget and which model does which work. */
export function ClaudeSetup() {
  const t = useT();
  const { language, timeZone } = useLocale();
  const { run } = useAction();
  const app = useUi((state) => state.app);
  const usage = useQuery('usage.summary', {}, ['runs', 'workspace']);
  if (!app) return null;
  const { claude, runtime } = app.settings;
  const update = (patch: Partial<ClaudeSettings>) => run('settings.update', { patch: { claude: patch } });
  const spent = usage.data?.monthCostNanoUsd ?? 0;
  return (
    <>
      <KeyForm />
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field
          label={t('Monthly budget (US dollars)')}
          hint={t('About {spent} used this month, estimated from list prices of {date}. Deskfolk stops asking Claude at the budget. Set a limit in the Claude Console too.', {
            spent: formatUsd(spent),
            date: formatDate(`${PRICES_CHECKED_ON}T12:00:00Z`, language, timeZone),
          })}
        >
          {(id) => <TextInput id={id} type="number" min={1} max={1000} defaultValue={claude.monthlyBudgetUsd} onBlur={(event) => update({ monthlyBudgetUsd: Math.min(1000, Math.max(1, Math.round(Number(event.target.value)) || 20)) })} />}
        </Field>
        <Field label={t('Requests per day, at most')}>
          {(id) => <TextInput id={id} type="number" min={1} max={5000} defaultValue={runtime.dailyRequestLimit} onBlur={(event) => run('settings.update', { patch: { runtime: { dailyRequestLimit: Number(event.target.value) || 300 } } })} />}
        </Field>
      </div>
      <fieldset>
        <legend className="font-semibold">{t('Which model does what')}</legend>
        <p className="mt-0.5 mb-3 max-w-[68ch] text-sm text-muted">
          {t('Automatic uses the cheapest model that suits the task. If an answer fails Deskfolk’s checks, the next model up gets one try.')}
        </p>
        <div className="grid grid-cols-3 gap-4">
          <TaskLevel group="reading" label={t('Reading messages')} hint={t('Automatic: {fast}; {standard} for Albanian or long messages.', { fast: CLAUDE_MODELS.fast.label, standard: CLAUDE_MODELS.standard.label })} value={claude.reading} onChange={update} />
          <TaskLevel group="writing" label={t('Writing replies')} hint={t('Automatic: {standard}.', { standard: CLAUDE_MODELS.standard.label })} value={claude.writing} onChange={update} />
          <TaskLevel group="summaries" label={t('Summaries and notes')} hint={t('Automatic: {fast}; {standard} for Albanian or long texts.', { fast: CLAUDE_MODELS.fast.label, standard: CLAUDE_MODELS.standard.label })} value={claude.summaries} onChange={update} />
        </div>
      </fieldset>
      <label className="flex items-start gap-3">
        <Toggle checked={claude.strongerAllowed} label={t('Allow the stronger model')} onChange={(next) => update({ strongerAllowed: next })} />
        <span>
          <span className="font-medium">{t('Allow the stronger model')}</span>
          <span className="block text-sm text-muted">{t('{model}, for difficult replies: when the employee asks for it, or when a cheaper answer fails the checks. Costs at least twice as much as {standard}.', { model: CLAUDE_MODELS.strong.label, standard: CLAUDE_MODELS.standard.label })}</span>
        </span>
      </label>
      <label className="flex items-start gap-3">
        <Toggle checked={claude.topAllowed} label={t('Allow the most capable model')} onChange={(next) => update({ topAllowed: next })} />
        <span>
          <span className="font-medium">{t('Allow the most capable model')}</span>
          <span className="block text-sm text-muted">{t('{model}, only when the employee asks for it on a reply. Never used automatically. Costs at least four times as much as {standard}.', { model: CLAUDE_MODELS.top.label, standard: CLAUDE_MODELS.standard.label })}</span>
        </span>
      </label>
    </>
  );
}
