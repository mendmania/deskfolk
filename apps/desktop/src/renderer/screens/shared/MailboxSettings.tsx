import { KeyRound, LogIn, LogOut, Mail } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button, Field, TextInput, Toggle } from '../../ui/controls';
import { Notice, Pill } from '../../ui/feedback';

/**
 * Connects the employee's Gmail so approved replies can be placed there as
 * drafts and, when switched on, clients' e-mails and chosen Google Chat
 * conversations appear in the Inbox. IT enters the company's OAuth client once; the employee signs in
 * with Google in their own browser. Deskfolk never sees the password and never sends.
 */
export function MailboxSettings() {
  const t = useT();
  const app = useUi((state) => state.app);
  const setApp = useUi((state) => state.setApp);
  const toast = useUi((state) => state.toast);
  const { run, busy } = useAction();
  const status = useQuery('host.mailboxStatus', {}, ['workspace']);
  const [secret, setSecret] = useState('');
  if (!app) return null;
  const mailbox = app.settings.mailbox;
  const enabled = mailbox.provider === 'gmail';
  const connected = Boolean(status.data?.connected);
  const signIn = async () => {
    const state = await run('host.mailboxConnect', {});
    if (state) {
      setApp(state);
      const { readInbox, canRead, readChat, canReadChat } = state.settings.mailbox;
      const refused = (readInbox && !canRead) || (readChat && !canReadChat);
      toast(refused ? 'error' : 'ok', refused ? t('Google is connected, but reading was not allowed.') : t('Google connected'));
      if (canRead && readInbox) void run('inbox.refresh', {});
    }
    status.refetch();
  };

  return (
    <div className="flex flex-col gap-4">
      <label className="flex items-start gap-3">
        <Toggle
          checked={enabled}
          disabled={connected}
          label={t('Place approved replies in Gmail as drafts')}
          onChange={(next) => run('settings.update', { patch: { mailbox: { provider: next ? 'gmail' : 'none' } } })}
        />
        <span>
          <span className="font-medium">{t('Place approved replies in Gmail as drafts')}</span>
          <span className="block text-sm text-muted">{t('After you approve a reply, Deskfolk can create it as a draft in your Gmail. You check it and press Send there yourself.')}</span>
        </span>
      </label>

      {enabled ? (
        <>
          <label className="flex items-start gap-3">
            <Toggle
              checked={mailbox.readInbox}
              label={t('Show my clients’ e-mails in Deskfolk')}
              onChange={async (next) => {
                const state = await run('settings.update', { patch: { mailbox: { readInbox: next } } });
                if (state) setApp(state);
              }}
            />
            <span>
              <span className="font-medium">{t('Show my clients’ e-mails in Deskfolk')}</span>
              <span className="block text-sm text-muted">
                {t('Adds an Inbox, files clients’ answers in their case and notices when you have sent a reply. No AI reads an e-mail until you start work on it.')}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3">
            <Toggle
              checked={mailbox.readChat}
              label={t('Show chosen Google Chat conversations in Deskfolk')}
              onChange={async (next) => {
                const state = await run('settings.update', { patch: { mailbox: { readChat: next } } });
                if (state) setApp(state);
              }}
            />
            <span>
              <span className="font-medium">{t('Show chosen Google Chat conversations in Deskfolk')}</span>
              <span className="block text-sm text-muted">{t('You choose the chats in the Inbox. Until then none are read. No AI reads a message until you start work on it.')}</span>
            </span>
          </label>
          {connected && ((mailbox.readInbox && !mailbox.canRead) || (mailbox.readChat && !mailbox.canReadChat)) ? (
            <Notice
              tone="attention"
              title={t('Google has not allowed this yet')}
              action={
                <Button size="sm" variant="primary" icon={<LogIn />} busy={busy === 'host.mailboxConnect'} onClick={signIn}>
                  {t('Sign in again')}
                </Button>
              }
            >
              {t('Sign in once more and tick every permission Google shows. If Google refuses, your Workspace administrator has to allow it first.')}
            </Notice>
          ) : null}

          {connected ? (
            <div className="flex flex-wrap items-center gap-3 rounded-md border border-line px-3 py-2.5">
              <Mail className="size-4 text-ok" aria-hidden />
              <span className="font-medium">{status.data?.account}</span>
              <Pill tone="ok">{t('Connected')}</Pill>
              <Button
                size="sm"
                variant="ghost"
                icon={<LogOut />}
                className="ml-auto"
                busy={busy === 'host.mailboxDisconnect'}
                onClick={async () => {
                  const state = await run('host.mailboxDisconnect', {}, t('Google disconnected. Deskfolk no longer has access.'));
                  if (state) setApp(state);
                  status.refetch();
                }}
              >
                {t('Disconnect')}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div>
                <Button
                  variant="primary"
                  icon={<LogIn />}
                  disabled={!mailbox.clientId.trim()}
                  busy={busy === 'host.mailboxConnect'}
                  onClick={signIn}
                >
                  {t('Connect Google account')}
                </Button>
              </div>
              <p className="text-sm text-muted">
                {mailbox.clientId.trim()
                  ? t('Your browser opens Google’s sign-in page. Sign in there and allow access; Deskfolk never sees your password.')
                  : t('IT needs to enter the company’s Google client ID below first.')}
              </p>
            </div>
          )}

          <Notice tone="info" title={mailbox.readChat ? t('What Deskfolk can do in your Gmail and Google Chat') : t('What Deskfolk can do in your Gmail')}>
            {t('Google offers no permission that only creates drafts: the permission Deskfolk asks for ("Manage drafts and send emails") also allows sending. Deskfolk only ever creates, replaces and checks drafts. It has no way to send, and its tests check this.')}
            {mailbox.readInbox ? (
              <p className="mt-2">
                {t('Google’s permission to read covers your whole mailbox. Deskfolk searches it only for your clients’ addresses and the label “Deskfolk”, and keeps nothing about other e-mails.')}
              </p>
            ) : null}
            {mailbox.readChat ? (
              <p className="mt-2">
                {t('Google’s permission to read Google Chat covers every chat you are in, private ones too. Deskfolk reads messages only in the chats you choose, and it cannot write in any.')}
              </p>
            ) : null}
          </Notice>

          <details>
            <summary className="cursor-default font-medium text-accent">{t('Google app settings (set by IT)')}</summary>
            <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
              <Field label={t('OAuth client ID')} hint={t('From the company’s internal Google Cloud app, client type “Desktop app”.')}>
                {(id) => (
                  <TextInput
                    id={id}
                    defaultValue={mailbox.clientId}
                    disabled={connected}
                    onBlur={(event) => event.target.value.trim() !== mailbox.clientId && run('settings.update', { patch: { mailbox: { clientId: event.target.value.trim() } } })}
                  />
                )}
              </Field>
              <Field label={t('OAuth client secret')} hint={status.data?.clientSecretStored ? t('Stored securely. Enter a new one to replace it.') : t('Shown next to the client ID in Google Cloud. Stored encrypted by the operating system.')}>
                {(id) => (
                  <div className="flex gap-2">
                    <TextInput id={id} type="password" autoComplete="off" value={secret} disabled={connected} onChange={(event) => setSecret(event.target.value)} />
                    <Button
                      icon={<KeyRound />}
                      disabled={connected || !secret.trim()}
                      onClick={async () => {
                        await run('host.mailboxSetClientSecret', { secret }, t('Stored securely'));
                        setSecret('');
                        status.refetch();
                      }}
                    >
                      {t('Store')}
                    </Button>
                  </div>
                )}
              </Field>
            </div>
            <p className="mt-2 text-sm text-muted">{t('Disconnect first to change these. Setup steps are in docs/GMAIL-SETUP.md.')}</p>
          </details>
        </>
      ) : null}
    </div>
  );
}
