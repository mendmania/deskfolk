import type { RuntimeHealthCheck, RuntimeName } from '@deskfolk/core/contracts';
import { CircleCheck, CircleHelp, CircleX, Info, KeyRound, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, Field, Select, TextInput, Toggle } from '../../ui/controls';
import { Loading, Notice, Pill } from '../../ui/feedback';
import { ClaudeSetup } from './ClaudeSetup';

function CheckRow({ check }: { check: RuntimeHealthCheck }) {
  const t = useT();
  const Icon = check.status === 'pass' ? CircleCheck : check.status === 'fail' ? CircleX : check.status === 'info' ? Info : CircleHelp;
  const color = check.status === 'pass' ? 'text-ok' : check.status === 'fail' ? 'text-block' : check.status === 'info' ? 'text-muted' : 'text-attention';
  return (
    <li className="flex items-start gap-2.5 border-b border-line py-2 last:border-0">
      <Icon className={`mt-0.5 size-4 shrink-0 ${color}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{check.label}</span>
          <Pill tone={check.basis === 'verified' ? 'ok' : 'attention'}>{check.basis === 'verified' ? t('Checked by this app') : t('Needs IT confirmation')}</Pill>
        </p>
        <p className="text-sm text-muted">{check.detail}</p>
        {check.action ? <p className="text-sm font-medium text-ink">{check.action}</p> : null}
      </div>
    </li>
  );
}

/** Plain-language diagnostic of the AI connection: what was verified, what only IT can confirm, and what to do. */
export function RuntimeStatusPanel() {
  const t = useT();
  const status = useQuery('runtime.status', {}, ['workspace']);
  if (!status.data) return <Loading label={t('Checking the AI connection')} />;
  const { data } = status;
  const where =
    data.runtime === 'claude'
      ? t('Text for a task is sent to Claude, run by Anthropic.')
      : data.runtime === 'claude-app'
      ? t('Text for a task goes to Claude, run by Anthropic, when you ask your Claude app for it.')
      : data.inferenceLocation === 'none'
      ? t('No AI provider is contacted.')
      : data.inferenceLocation === 'this-computer'
        ? t('Text for a task is processed on this computer.')
        : data.inferenceLocation === 'remote-provider'
          ? t('Text for a task is sent to a remote AI provider through your gateway.')
          : t('It is not declared where processing happens; assume text for a task may leave this computer.');
  return (
    <div className="flex flex-col gap-3">
      <Notice tone={data.ready ? (data.runtime === 'demo' ? 'info' : 'ok') : 'block'} title={data.summary}>
        {where} {t('Your cases, documents and memory are always stored on this computer.')}
      </Notice>
      <ul>
        {data.checks.map((check) => (
          <CheckRow key={check.id} check={check} />
        ))}
      </ul>
      <div>
        <Button size="sm" icon={<RefreshCw />} busy={status.loading} onClick={status.refetch}>
          {t('Check again')}
        </Button>
      </div>
    </div>
  );
}

/** Connection settings, normally completed by IT. Secrets are write-only here. */
export function RuntimeSetup() {
  const t = useT();
  const app = useUi((state) => state.app);
  const { run, busy } = useAction();
  const token = useQuery('host.gatewayTokenStatus', {}, ['workspace']);
  const [secret, setSecret] = useState('');
  if (!app) return null;
  const runtime = app.settings.runtime;
  const update = (patch: Partial<typeof runtime>) => run('settings.update', { patch: { runtime: patch } });
  return (
    <div className="flex flex-col gap-4">
      <Field label={t('Assistant runtime')} hint={t('The demo assistant only understands the sample patterns. A failing AI connection never falls back to it.')}>
        {(id) => (
          <Select id={id} value={runtime.kind} onChange={(event) => update({ kind: event.target.value as RuntimeName })}>
            <option value="claude">{t('Claude, with a company API key')}</option>
            <option value="claude-app">{t('Your own Claude app, with your subscription')}</option>
            <option value="openclaw">{t('Dedicated OpenClaw gateway')}</option>
            <option value="demo">{t('Built-in demo assistant (offline)')}</option>
          </Select>
        )}
      </Field>
      {runtime.kind === 'claude' ? <ClaudeSetup /> : null}
      {runtime.kind === 'openclaw' ? (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Field label={t('Gateway address')} hint={t('Must be on this computer, for example http://127.0.0.1:19789.')}>
              {(id) => <TextInput id={id} defaultValue={runtime.baseUrl} onBlur={(event) => event.target.value !== runtime.baseUrl && update({ baseUrl: event.target.value.trim() })} />}
            </Field>
            <Field label={t('Agent name in the gateway')}>
              {(id) => <TextInput id={id} defaultValue={runtime.agentId} onBlur={(event) => event.target.value !== runtime.agentId && update({ agentId: event.target.value.trim() })} />}
            </Field>
            <Field label={t('Model (as declared by IT)')} hint={t('For display only. The gateway decides which model runs.')}>
              {(id) => <TextInput id={id} defaultValue={runtime.declaredModel ?? ''} onBlur={(event) => update({ declaredModel: event.target.value.trim() || null })} />}
            </Field>
            <Field label={t('Where the model runs (as declared by IT)')}>
              {(id) => (
                <Select id={id} value={runtime.declaredLocation} onChange={(event) => update({ declaredLocation: event.target.value as typeof runtime.declaredLocation })}>
                  <option value="unknown">{t('Not declared')}</option>
                  <option value="this-computer">{t('On this computer')}</option>
                  <option value="remote-provider">{t('At a remote AI provider')}</option>
                </Select>
              )}
            </Field>
            <Field label={t('Give up after (seconds)')}>
              {(id) => <TextInput id={id} type="number" min={5} max={600} defaultValue={runtime.timeoutSeconds} onBlur={(event) => update({ timeoutSeconds: Number(event.target.value) || 60 })} />}
            </Field>
            <Field label={t('Requests per day, at most')}>
              {(id) => <TextInput id={id} type="number" min={1} max={5000} defaultValue={runtime.dailyRequestLimit} onBlur={(event) => update({ dailyRequestLimit: Number(event.target.value) || 300 })} />}
            </Field>
            <Field label={t('Largest request (KB)')}>
              {(id) => <TextInput id={id} type="number" min={16} max={2048} defaultValue={runtime.maxRequestKb} onBlur={(event) => update({ maxRequestKb: Number(event.target.value) || 256 })} />}
            </Field>
            <Field label={t('Retries after a failure')}>
              {(id) => <TextInput id={id} type="number" min={0} max={3} defaultValue={runtime.maxRetries} onBlur={(event) => update({ maxRetries: Number(event.target.value) || 0 })} />}
            </Field>
          </div>
          <div className="rounded-md border border-line p-3">
            <p className="flex items-center gap-2 font-semibold">
              <KeyRound className="size-4" aria-hidden />
              {t('Gateway token')}
              {token.data?.stored ? <Pill tone="ok">{t('Enrolled')}</Pill> : <Pill tone="attention">{t('Not enrolled')}</Pill>}
            </p>
            <p className="mt-1 text-sm text-muted">
              {token.data?.secureStorageAvailable === false
                ? t('This computer cannot protect secrets right now, so a token cannot be stored.')
                : t('Stored encrypted by the operating system. It is never shown again, never written to settings or backups, and never reaches this screen’s code after you save it.')}
            </p>
            <form
              className="mt-2 flex gap-2"
              onSubmit={async (event) => {
                event.preventDefault();
                const stored = await run('host.enrollGatewayToken', { token: secret }, t('Token stored securely'));
                if (stored) {
                  setSecret('');
                  token.refetch();
                  void run('settings.update', { patch: {} });
                }
              }}
            >
              <TextInput type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder={t('Paste the token from IT')} aria-label={t('Gateway token')} />
              <Button type="submit" disabled={secret.length < 8 || token.data?.secureStorageAvailable === false} busy={busy === 'host.enrollGatewayToken'}>
                {t('Store token')}
              </Button>
              {token.data?.stored ? (
                <Button
                  variant="danger"
                  onClick={async () => {
                    await run('host.clearGatewayToken', {}, t('Token removed'));
                    token.refetch();
                  }}
                >
                  {t('Remove')}
                </Button>
              ) : null}
            </form>
          </div>
        </>
      ) : null}
      {runtime.kind !== 'demo' ? (
        <label className="flex items-start gap-3">
          <Toggle checked={runtime.localOnlyRequired} label={t('Require local-only processing')} onChange={(next) => update({ localOnlyRequired: next })} />
          <span>
            <span className="font-medium">{t('Require local-only processing')}</span>
            <span className="block text-sm text-muted">{t('AI steps are refused unless IT declared that the model runs on this computer. Enforcing this on the network is IT’s job.')}</span>
          </span>
        </label>
      ) : null}
    </div>
  );
}
