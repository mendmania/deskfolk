import type { Diagnostics, EmployeeProfile, HostOutputs } from '@deskfolk/core/contracts';
import { DatabaseBackup, FolderOpen, LifeBuoy, RotateCcw, UserCog } from 'lucide-react';
import { useEffect, useState } from 'react';
import { bytes } from '../lib/format';
import { useT } from '../lib/i18n';
import { COPIED_KEYS, isMac } from '../lib/keys';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Field, Segmented, TextInput, Toggle } from '../ui/controls';
import { Notice, Section } from '../ui/feedback';
import { Page } from '../ui/page';
import { MailboxSettings } from './shared/MailboxSettings';
import { PermissionsOverview } from './shared/Permissions';
import { ProfileForm } from './shared/ProfileForm';
import { OwnClaudeApp } from './shared/ClaudeApp';
import { RuntimeSetup, RuntimeStatusPanel } from './shared/RuntimePanel';

function ProfileSection() {
  const t = useT();
  const app = useUi((state) => state.app);
  const { run, busy } = useAction();
  const [draft, setDraft] = useState<EmployeeProfile | null>(app?.profile ?? null);
  useEffect(() => {
    setDraft(app?.profile ?? null);
  }, [app?.profile]);
  if (!app || !draft) return null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(app.profile);
  return (
    <Section title={t('Profile, language and working hours')}>
      <ProfileForm value={draft} onChange={setDraft} />
      <div className="mt-3 flex items-center gap-2">
        <Button variant="primary" disabled={!dirty} busy={busy === 'profile.update'} onClick={() => run('profile.update', { profile: draft }, t('Saved'))}>
          {t('Save changes')}
        </Button>
        {dirty ? (
          <Button variant="ghost" onClick={() => setDraft(app.profile)}>
            {t('Discard changes')}
          </Button>
        ) : null}
      </div>
    </Section>
  );
}

/** The switch shows whether the keys really work here, which another program can prevent. */
function CopiedMessageKeys() {
  const t = useT();
  const { run } = useAction();
  const shortcut = useQuery('host.shortcut', {}, ['workspace']);
  if (!shortcut.data) return null;
  const { state } = shortcut.data;
  const label = t('Take a copied message with {keys}', { keys: COPIED_KEYS });
  return (
    <div>
      <label className="flex items-center gap-3">
        <Toggle checked={state !== 'off'} label={label} onChange={(on) => run('host.setBackground', { shortcut: on })} />
        <span>{label}</span>
      </label>
      <p className={`mt-1 max-w-[72ch] pl-12 text-sm ${state === 'taken' ? 'text-attention' : 'text-muted'}`}>
        {state === 'taken'
          ? t('Another program uses these keys. Close it, then switch this off and on again.')
          : t('Copy a client’s message in any program, press {keys}, and it opens here. What you copied is read only when you press them.', { keys: COPIED_KEYS })}
        {state === 'on' && isMac ? ` ${t('If macOS asks whether Deskfolk may paste from another app, allow it.')}` : null}
      </p>
    </div>
  );
}

/** Whether reminders appear is the computer’s decision, so the employee can find out before one matters. */
function NotificationCheck() {
  const t = useT();
  const { run, busy } = useAction();
  const [result, setResult] = useState<HostOutputs['host.tryNotification']['result'] | null>(null);
  const say = {
    shown: t('Sent. If nothing appeared in the corner of your screen, your computer may be asking first: allow Deskfolk there, then try again.'),
    refused: t('Your computer did not allow it. Switch on Deskfolk in its notification settings. Until then, the Deskfolk icon moves when something needs you.'),
    'not-installed': t('This copy runs from the source code, and your computer shows no notifications from it. The installed app does.'),
  };
  return (
    <div className="flex flex-wrap items-center gap-3 pl-12">
      <Button size="sm" busy={busy === 'host.tryNotification'} onClick={async () => setResult((await run('host.tryNotification', {}))?.result ?? null)}>
        {t('Show me one now')}
      </Button>
      <p role="status" className={`max-w-[60ch] flex-1 text-sm ${result === 'refused' ? 'text-attention' : 'text-muted'}`}>
        {result ? say[result] : null}
      </p>
    </div>
  );
}

function BackupSection() {
  const t = useT();
  const { run, busy } = useAction();
  const [passphrase, setPassphrase] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [staged, setStaged] = useState<string | null>(null);
  return (
    <Section title={t('Backup and restore')}>
      <div className="grid grid-cols-2 gap-6">
        <div className="flex flex-col gap-2">
          <p className="font-semibold">{t('Create an encrypted backup')}</p>
          <p className="text-sm text-muted">{t('Contains your cases, documents, memory and reminders. It does not contain the AI gateway token. Without the passphrase it cannot be opened by anyone, including IT.')}</p>
          <Field label={t('Passphrase (12 characters or more)')}>
            {(id) => <TextInput id={id} type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />}
          </Field>
          <div>
            <Button
              icon={<DatabaseBackup />}
              disabled={passphrase.length < 12}
              busy={busy === 'host.createBackup'}
              onClick={async () => {
                const result = await run('host.createBackup', { passphrase });
                if (result && !result.cancelled) {
                  setPassphrase('');
                  useUi.getState().toast('ok', t('Backup saved'));
                }
              }}
            >
              {t('Save backup')}
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <p className="font-semibold">{t('Restore from a backup')}</p>
          <p className="text-sm text-muted">{t('The backup is checked completely before anything changes. Your current workspace is kept as a rollback copy. Approvals must be given again after a restore.')}</p>
          <Field label={t('Passphrase of the backup')}>
            {(id) => <TextInput id={id} type="password" autoComplete="off" value={restorePass} onChange={(event) => setRestorePass(event.target.value)} />}
          </Field>
          <div className="flex gap-2">
            <Button
              icon={<RotateCcw />}
              disabled={!restorePass}
              busy={busy === 'host.restoreBackup'}
              onClick={async () => {
                const result = await run('host.restoreBackup', { passphrase: restorePass });
                if (result?.staged) {
                  setRestorePass('');
                  setStaged(result.createdAt);
                }
              }}
            >
              {t('Choose backup file')}
            </Button>
          </div>
          {staged ? (
            <Notice tone="ok" title={t('Backup verified')} action={<Button size="sm" variant="primary" onClick={() => run('host.restart', {})}>{t('Restart to finish')}</Button>}>
              {t('It will replace this workspace when Deskfolk restarts.')}
            </Notice>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

function DiagnosticsSection() {
  const t = useT();
  const { run } = useAction();
  const info = useQuery('host.diagnostics', {}, []);
  const rows = (d: Diagnostics): [string, string][] => [
    [t('Deskfolk version'), `${d.appVersion}${d.packaged ? '' : ` (${t('development build, unsigned')})`}`],
    [t('Platform'), `${d.platform} ${d.arch}, Electron ${d.electron}, Node ${d.node}`],
    [t('Data folder'), d.dataDir],
    [t('Database'), `${bytes(d.databaseBytes)}, ${t('schema {n}', { n: d.schemaVersion })}`],
    [t('Secret storage'), d.secureStorage.available ? d.secureStorage.backend : t('Not available on this computer')],
    [t('Started in'), d.startupMs !== null ? `${d.startupMs} ms` : '—'],
    [t('Memory in use (main process)'), `${d.memoryMb} MB`],
    [t('Records'), Object.entries(d.counts).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(', ')],
  ];
  return (
    <Section title={t('Diagnostics and support')}>
      {info.data ? (
        <dl className="grid grid-cols-[220px_1fr] gap-x-3 gap-y-1 text-sm">
          {rows(info.data).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          icon={<LifeBuoy />}
          onClick={async () => {
            const result = await run('host.exportSupportBundle', {});
            if (result && !result.cancelled) useUi.getState().toast('ok', t('Support file saved'));
          }}
        >
          {t('Save support file')}
        </Button>
        <Button icon={<FolderOpen />} onClick={() => run('host.openDataFolder', {})}>
          {t('Open data folder')}
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted">{t('The support file holds versions, settings and error messages. It contains no messages, drafts, documents, client names or credentials.')}</p>
      <p className="mt-1 text-sm text-muted">{t('Updates are installed by IT with a new signed installer. Your data lives outside the application and is kept across updates.')}</p>
    </Section>
  );
}

export function Settings() {
  const t = useT();
  const app = useUi((state) => state.app);
  const go = useUi((state) => state.go);
  const section = useUi((state) => state.settingsSection);
  const { run } = useAction();
  useEffect(() => {
    if (section) document.getElementById(`settings-${section}`)?.scrollIntoView({ block: 'start' });
  }, [section]);
  if (!app) return null;
  const { settings } = app;
  return (
    <Page title={t('Settings')} width="max-w-[900px]" actions={<Button onClick={() => go('setup')}>{t('See what is set up')}</Button>}>
      <div className="flex flex-col gap-9">
        <div id="settings-profile">
          <ProfileSection />
        </div>

        <Section title={t('Appearance')}>
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <label className="flex items-center gap-3">
              <span className="font-medium">{t('Theme')}</span>
              <Segmented label={t('Theme')} value={settings.theme} onChange={(theme) => run('settings.update', { patch: { theme } })} options={[{ value: 'system', label: t('Match system') }, { value: 'light', label: t('Light') }, { value: 'dark', label: t('Dark') }]} />
            </label>
            <label className="flex items-center gap-3">
              <span className="font-medium">{t('Office animation')}</span>
              <Segmented label={t('Office animation')} value={settings.reducedMotion} onChange={(reducedMotion) => run('settings.update', { patch: { reducedMotion } })} options={[{ value: 'system', label: t('Match system') }, { value: 'off', label: t('On') }, { value: 'on', label: t('Reduced') }]} />
            </label>
          </div>
        </Section>

        <Section title={t('Notifications and background')}>
          <div className="flex flex-col gap-3">
            <label className="flex items-center gap-3">
              <Toggle checked={settings.notifications.enabled} label={t('Show desktop notifications')} onChange={(enabled) => run('settings.update', { patch: { notifications: { enabled } } })} />
              <span>{t('Show desktop notifications for reminders and drafts ready for review')}</span>
            </label>
            {settings.notifications.enabled ? <NotificationCheck /> : null}
            <div className="flex items-center gap-2">
              <span>{t('Quiet between')}</span>
              <TextInput type="time" value={settings.notifications.quietStart} onChange={(event) => event.target.value && run('settings.update', { patch: { notifications: { quietStart: event.target.value } } })} aria-label={t('Quiet hours start')} className="h-8 w-28" />
              <span>{t('and')}</span>
              <TextInput type="time" value={settings.notifications.quietEnd} onChange={(event) => event.target.value && run('settings.update', { patch: { notifications: { quietEnd: event.target.value } } })} aria-label={t('Quiet hours end')} className="h-8 w-28" />
            </div>
            <label className="flex items-center gap-3">
              <Toggle checked={settings.background.tray} label={t('Keep running in the background')} onChange={(tray) => run('host.setBackground', { tray })} />
              <span>{t('Keep running in the background when the window is closed, so reminders still appear')}</span>
            </label>
            <label className="flex items-center gap-3">
              <Toggle checked={settings.background.startAtLogin} label={t('Start when I sign in')} onChange={(startAtLogin) => run('host.setBackground', { startAtLogin })} />
              <span>{t('Start Deskfolk when I sign in to this computer')}</span>
            </label>
            <CopiedMessageKeys />
            <p className="text-sm text-muted">{t('Deskfolk cannot remind you while the computer is asleep, shut down or signed out. Reminders that came due in the meantime appear once when you return.')}</p>
          </div>
        </Section>

        <Section title={t('AI connection')} id="settings-ai">
          <div className="flex flex-col gap-5">
            <RuntimeStatusPanel />
            <OwnClaudeApp />
            <details open={section === 'ai' && settings.runtime.kind !== 'claude-app'}>
              <summary className="cursor-default font-medium text-accent">{t('Connection settings (normally set by IT)')}</summary>
              <div className="mt-3">
                <RuntimeSetup />
              </div>
            </details>
          </div>
        </Section>

        <Section title={t('Email')} id="settings-email">
          <MailboxSettings />
        </Section>

        <Section
          title={t('Data sources')}
          action={
            <Button size="sm" variant="ghost" onClick={() => go('library')}>
              {t('Open Library')}
            </Button>
          }
        >
          <p className="text-muted">{t('Assistants read only what you added in the Library or attached to a case. Nothing else on this computer is opened.')}</p>
        </Section>

        <Section title={t('Permissions')}>
          <p className="mb-3 text-muted">{t('Set by the application, version {v}. A profile or a document cannot change them.', { v: app.policyVersion })}</p>
          <PermissionsOverview />
        </Section>

        <Section title={t('Privacy')}>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t('Everything you see in Deskfolk is stored on this computer, in your user account.')}</li>
            <li>{t('When an assistant uses AI, it sends only the facts for that one task, the client’s message and your writing preferences.')}</li>
            <li>{t('The AI gateway keeps its own transcript of each request on this computer. How long is set by IT.')}</li>
            <li>{t('Deskfolk does not track how you work and reports nothing to anyone.')}</li>
          </ul>
        </Section>

        <BackupSection />
        <DiagnosticsSection />

        <Section title={t('For administrators')}>
          <div className="flex flex-wrap gap-2">
            <Button icon={<UserCog />} onClick={() => go('admin')}>
              {t('Prepare a profile for a colleague')}
            </Button>
            <Button onClick={() => run('host.switchMode', { mode: app.mode === 'demo' ? 'live' : 'demo' })}>{app.mode === 'demo' ? t('Leave the demo office') : t('Open the demo office')}</Button>
          </div>
          <p className="mt-2 text-sm text-muted">{t('The demo office uses its own separate data and fictional clients. Switching restarts Deskfolk.')}</p>
        </Section>
      </div>
    </Page>
  );
}
