import { useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { FoldedSection, Notice } from '../../ui/feedback';
import { ClaudeAppSetup } from '../shared/ClaudeApp';
import { KeyForm } from '../shared/ClaudeSetup';
import { PermissionsOverview } from '../shared/Permissions';
import { RuntimeStatusPanel } from '../shared/RuntimePanel';

function Choice({ chosen, title, children, onChoose }: { chosen: boolean; title: string; children: string; onChoose: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      onClick={onChoose}
      className={`flex flex-col items-start rounded-md border px-4 py-3 text-left ${chosen ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface hover:bg-sunken'}`}
    >
      <span className="block font-semibold">{title}</span>
      <span className="mt-0.5 block text-muted">{children}</span>
    </button>
  );
}

/** The two ways to let Claude write, each with the one thing it needs right below it. */
function ConnectClaude() {
  const t = useT();
  const { run } = useAction();
  const kind = useUi((state) => state.app?.settings.runtime.kind);
  const [hasKey, setHasKey] = useState(false);
  const chosen = kind === 'claude-app' ? 'app' : hasKey ? 'key' : null;
  const use = (next: 'claude' | 'claude-app') => {
    setHasKey(next === 'claude');
    if (next !== kind) void run('settings.update', { patch: { runtime: { kind: next } } });
  };
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label={t('Who writes the replies')} className="grid grid-cols-2 gap-3">
        <Choice chosen={chosen === 'app'} title={t('My own Claude app')} onChoose={() => use('claude-app')}>
          {t('You already pay for Claude. It writes on that subscription, at no extra cost. You open it when messages are waiting.')}
        </Choice>
        <Choice chosen={chosen === 'key'} title={t('A key from IT')} onChoose={() => use('claude')}>
          {t('Your company pays for what is used. Each reply starts by itself, as soon as you ask for it.')}
        </Choice>
      </div>
      {chosen === 'app' ? <ClaudeAppSetup /> : null}
      {chosen === 'key' ? <KeyForm /> : null}
      <p className="text-muted">{t('Either way, the text of a task goes to Claude, run by Anthropic. Your cases, lists and memory stay on this computer.')}</p>
      {chosen === null ? <p className="text-muted">{t('Neither of them yet? Just continue. You can connect Claude later, and everything except writing works without it.')}</p> : null}
    </div>
  );
}

function Writer(): ReactNode {
  const t = useT();
  const app = useUi((state) => state.app);
  if (app?.mode === 'demo') {
    return (
      <Notice tone="info" title={t('This is the demo office')}>
        {t('A built-in assistant answers the samples. It is not an AI, and nothing leaves this computer.')}
      </Notice>
    );
  }
  const kind = app?.settings.runtime.kind;
  // A gateway is prepared by IT. What the employee can do here is to see whether it works.
  return kind === 'claude' || kind === 'claude-app' ? <ConnectClaude /> : <RuntimeStatusPanel />;
}

export function ReplyWriter() {
  const t = useT();
  return (
    <>
      <Writer />
      <div className="mt-8">
        <FoldedSection title={t('What your assistants may and may not do')}>
          <p className="mb-4 max-w-[68ch] text-muted">{t('These rules are built into the app. Neither a document nor an AI can change them.')}</p>
          <PermissionsOverview />
        </FoldedSection>
      </div>
    </>
  );
}
