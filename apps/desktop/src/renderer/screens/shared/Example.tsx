import type { SetupStepId } from '@deskfolk/core/contracts';
import { FlaskConical, Trash2 } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { useAction, useQuery } from '../../lib/query';
import { SETUP_TOPICS } from '../../lib/setup';
import { useUi } from '../../lib/store';
import { Button } from '../../ui/controls';
import { Notice } from '../../ui/feedback';

/**
 * A made-up request, to see a whole reply being prepared before there are any
 * lists or clients. Null while no AI could write it, and once the employee has
 * approved a reply of their own.
 */
export function useExample(): { label: string; open: () => Promise<void>; busy: boolean } | null {
  const t = useT();
  const live = useUi((state) => state.app?.mode === 'live');
  const { run, busy } = useAction();
  const setup = useQuery('setup.status', {}, SETUP_TOPICS, { enabled: live }).data;
  const done = (id: SetupStepId) => setup?.steps.find((step) => step.id === id)?.state === 'done';
  if (!live || !setup || !done('ai') || done('first-reply')) return null;
  return {
    label: setup.example ? t('Open the example') : t('Try an example'),
    open: async () => {
      const example = await run('example.start', {});
      if (example) useUi.getState().openCase(example.id);
    },
    busy: busy === 'example.start',
  };
}

export function TryExample() {
  const example = useExample();
  if (!example) return null;
  return (
    <Button icon={<FlaskConical />} busy={example.busy} onClick={example.open}>
      {example.label}
    </Button>
  );
}

/** For an empty first screen: what the example is, and the click that opens it. */
export function ExampleOffer() {
  const t = useT();
  if (!useExample()) return null;
  return (
    <div className="mt-3">
      <p className="mb-2 max-w-[52ch] text-muted">{t('Want to see how it works? Open a made-up client message and watch the reply being prepared. You can remove it afterwards.')}</p>
      <TryExample />
    </div>
  );
}

/** Marks the case with made-up data, and takes all of it away again. */
export function ExampleNotice({ caseId }: { caseId: string }) {
  const t = useT();
  const { run } = useAction();
  const remove = () => {
    const ui = useUi.getState();
    // Leaves the case first: once it is gone, its screen could only report that it cannot be found.
    ui.showEvidence(null);
    ui.openCase(null);
    ui.setDraftEdit(caseId, null);
    void run('example.remove', {}, t('The example was removed.'));
  };
  return (
    <Notice
      tone="info"
      title={t('This is an example')}
      action={
        <Button size="sm" icon={<Trash2 />} onClick={remove}>
          {t('Remove the example')}
        </Button>
      }
    >
      {t('The client, the message and both lists are made up. Your own data is not used, and nobody receives the reply.')}
    </Notice>
  );
}
