import { ExternalLink, PackagePlus, Plug } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button } from '../../ui/controls';
import { Notice, Pill } from '../../ui/feedback';

/** Whether the add-on in the Claude app has connected to this office. Undefined while that is not known yet. */
function useConnected(): boolean | undefined {
  const status = useQuery('runtime.status', {}, ['workspace']);
  return status.data ? status.data.runtime === 'claude-app' && status.data.ready : undefined;
}

/** Opens a new chat in the Claude app with the request already written. */
export function useOpenClaude(): { open: () => Promise<void>; busy: boolean } {
  const t = useT();
  const toast = useUi((state) => state.toast);
  const { run, busy } = useAction();
  return {
    open: async () => {
      const result = await run('host.openClaudeApp', {});
      if (result?.opened) toast('ok', t('Now press Enter in the Claude app. The replies appear here.'));
      else if (result) toast('error', t('The Claude app did not open. The sentence is copied: paste it into a new chat there.'));
    },
    busy: busy === 'host.openClaudeApp',
  };
}

function OpenClaude({ size }: { size?: 'sm' }) {
  const t = useT();
  const { open, busy } = useOpenClaude();
  return (
    <Button size={size} variant="primary" icon={<ExternalLink />} busy={busy} onClick={open}>
      {t('Open Claude')}
    </Button>
  );
}

/** The one button for work that waits for the Claude app: connect it first, or open it. */
export function AskClaude({ size }: { size?: 'sm' }) {
  const t = useT();
  const connected = useConnected();
  const openSettings = useUi((state) => state.openSettings);
  if (connected === undefined) return null;
  if (connected) return <OpenClaude size={size} />;
  return (
    <Button size={size} variant="primary" icon={<Plug />} onClick={() => openSettings('ai')}>
      {t('Connect your Claude app')}
    </Button>
  );
}

/** On the first screen: how much is waiting, and the click that starts it. */
export function ClaudeWaiting({ n }: { n: number }) {
  const t = useT();
  if (n === 0) return null;
  return (
    <section aria-label={t('Waiting for Claude')} className="mb-5 rounded-md border border-ink/60 bg-surface px-3.5 py-3 shadow-pixel">
      <h2 className="font-semibold">{n === 1 ? t('1 case is waiting for Claude') : t('{n} cases are waiting for Claude', { n })}</h2>
      <p className="mt-1 mb-2 text-muted">{t('Open Claude and press Enter there. The replies appear here for you to check.')}</p>
      <AskClaude size="sm" />
    </section>
  );
}

/** The employee's own Claude app: how to connect it, or the offer to use it where a company key is missing. */
export function OwnClaudeApp() {
  const t = useT();
  const kind = useUi((state) => state.app?.settings.runtime.kind);
  const status = useQuery('runtime.status', {}, ['workspace']);
  const { run, busy } = useAction();
  if (kind === 'claude-app') return <ClaudeAppSetup />;
  if (kind !== 'claude' || !status.data || status.data.ready) return null;
  return (
    <div className="flex items-start gap-4 rounded-md border border-ink/60 bg-surface px-4 py-3.5 shadow-pixel">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t('Do you already pay for Claude?')}</p>
        <p className="mt-0.5 max-w-[62ch] text-muted">{t('Your own Claude app can write the replies on your subscription, at no extra cost. You ask it when messages are waiting. With a key from IT, replies start by themselves.')}</p>
      </div>
      <Button variant="primary" busy={busy === 'settings.update'} onClick={() => run('settings.update', { patch: { runtime: { kind: 'claude-app' } } })}>
        {t('Use my Claude app')}
      </Button>
    </div>
  );
}

/** Words the employee can copy into a chat in the Claude app, and when to use them. */
function Sentence({ text, children }: { text: string; children: string }) {
  return (
    <div>
      <p className="max-w-[66ch] text-muted">{children}</p>
      <p className="mt-1 inline-block rounded-sm border border-line bg-sunken px-2.5 py-1 font-medium select-all">{text}</p>
    </div>
  );
}

/** Adding Deskfolk to the employee's own Claude app. Deskfolk never sees their Claude sign-in. */
export function ClaudeAppSetup() {
  const t = useT();
  const toast = useUi((state) => state.toast);
  const { run, busy } = useAction();
  const status = useQuery('runtime.status', {}, ['workspace']);
  const connected = useConnected();
  const outdated = status.data?.addOnOutdated === true;
  const add = async () => {
    const result = await run('host.addToClaudeApp', {});
    if (result?.opened) toast('ok', t('The Claude app asks whether to install Deskfolk. Click Install there.'));
    else if (result) toast('error', t('Nothing opened the add-on. Is the Claude app installed on this computer?'));
  };
  return (
    <div className="rounded-md border border-line p-3">
      <p className="flex items-center gap-2 font-semibold">
        <PackagePlus className="size-4" aria-hidden />
        {t('Your Claude app')}
        {connected === undefined ? null : connected ? <Pill tone="ok">{t('Connected')}</Pill> : <Pill tone="attention">{t('Not connected yet')}</Pill>}
      </p>
      <p className="mt-1 max-w-[68ch] text-sm text-muted">{t('Claude writes your replies on the plan you already pay for. You stay signed in to the Claude app; Deskfolk never sees that sign-in.')}</p>
      {outdated ? (
        <div className="mt-3">
          <Notice
            tone="attention"
            title={t('There is a newer add-on')}
            action={
              <Button size="sm" variant="primary" busy={busy === 'host.addToClaudeApp'} onClick={add}>
                {t('Add it again')}
              </Button>
            }
          >
            {t('Some things only work with it, such as pasting a client’s message into Claude. Click “Add it again”, then Install in the Claude app.')}
          </Notice>
        </div>
      ) : null}
      <ol className="mt-3 flex list-decimal flex-col gap-3.5 pl-5">
        <li>
          <p className="font-medium">{t('Add Deskfolk to the Claude app')}</p>
          <p className="mb-1.5 max-w-[66ch] text-muted">{t('The Claude app opens and asks whether to install it. You only do this once.')}</p>
          <Button size="sm" variant={connected ? 'secondary' : 'primary'} busy={busy === 'host.addToClaudeApp'} onClick={add}>
            {connected ? t('Add it again') : t('Add to Claude')}
          </Button>
          {connected ? null : (
            <p className="mt-1.5 max-w-[66ch] text-sm text-muted">
              {t('Nothing happened?')}{' '}
              <button type="button" onClick={() => run('host.showClaudeAddon', {})} className="text-accent underline decoration-accent-line underline-offset-2">
                {t('Show the file')}
              </button>
              {t(', then install it in the Claude app: Settings, Desktop app, Manage extensions, Advanced settings, Install Extension.')}
            </p>
          )}
        </li>
        <li>
          <p className="font-medium">{t('Protect your clients’ messages')}</p>
          <p className="max-w-[66ch] text-muted">{t('On a personal plan, open the privacy settings of the Claude app and switch off the use of your chats for training. Ask your company first whether you may use your own account.')}</p>
        </li>
        <li>
          <p className="font-medium">{t('Ask Claude for your replies')}</p>
          <div className="flex flex-col gap-2">
            <Sentence text={t('Prepare my Deskfolk replies.')}>{t('When something is waiting, Deskfolk shows the button “Open Claude”. You can also write this in a new chat there:')}</Sentence>
            <Sentence text={t('Answer this with Deskfolk.')}>{t('You can also paste a client’s message there. Write this under it, so that Deskfolk finds the facts and checks the reply:')}</Sentence>
          </div>
          <p className="mt-1.5 max-w-[66ch] text-sm text-muted">{t('Claude may ask whether it can use Deskfolk: allow it. You choose the model there; a standard one is enough for replies. Deskfolk has to stay open.')}</p>
        </li>
      </ol>
      <button type="button" onClick={() => run('settings.update', { patch: { runtime: { kind: 'claude' } } })} className="mt-3.5 text-sm text-muted underline decoration-line-strong underline-offset-2 hover:text-ink">
        {t('Use a company key from IT instead')}
      </button>
    </div>
  );
}
