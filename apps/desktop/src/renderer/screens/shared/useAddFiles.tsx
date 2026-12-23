import type { NewerCopyQuestion } from '@deskfolk/core/contracts';
import { useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { filesAdded } from '../../lib/labels';
import { useAction } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/overlay';

/**
 * Adds company files. When one looks like a later copy of a list already in
 * use, the employee is asked before anything is looked up in it: two versions
 * of the same list would contradict each other in every reply.
 */
export function useAddFiles(): { add: () => Promise<void>; question: ReactNode } {
  const t = useT();
  const { run, busy } = useAction();
  const toast = useUi((state) => state.toast);
  const [questions, setQuestions] = useState<NewerCopyQuestion[]>([]);
  const current = questions[0];

  const add = async () => {
    const result = await run('host.importDocuments', { scope: 'organization' });
    if (!result || result.cancelled) return;
    for (const rejected of result.rejected) toast('error', `${rejected.filename}: ${rejected.reason}`);
    if (result.imported.length > 0) toast('ok', filesAdded(t, result.imported.length));
    setQuestions((waiting) => [...waiting, ...result.questions]);
  };

  const settle = async (answer: 'replace' | 'both' | 'neither') => {
    if (!current || busy) return;
    const done = answer === 'replace' ? t('New version in use. Open cases that rely on it were re-checked.') : answer === 'both' ? t('Both are in use.') : t('{file} was not added.', { file: current.document.title });
    const result = await run('documents.settleCopy', { id: current.document.id, earlierId: current.earlier.id, answer }, done);
    if (result !== undefined) setQuestions((waiting) => waiting.slice(1));
  };

  const question = current ? (
    <Dialog
      key={current.document.id}
      open
      onClose={() => void settle('neither')}
      title={t('Is this a newer copy?')}
      width={560}
      footer={
        <>
          <Button variant="ghost" onClick={() => void settle('neither')}>
            {t('Do not add it')}
          </Button>
          <Button onClick={() => void settle('both')}>{t('No, use both')}</Button>
          <Button variant="primary" data-autofocus busy={busy === 'documents.settleCopy'} onClick={() => void settle('replace')}>
            {t('Yes, replace the old one')}
          </Button>
        </>
      }
    >
      <p>{t('“{new}” looks like a newer copy of “{old}”, which your assistants use now.', { new: current.document.title, old: current.earlier.title })}</p>
      <p className="mt-2 text-muted">{t('If you replace it, replies use only the new numbers. The old copy stays in the history. If you use both and they disagree, you will be asked which one is right.')}</p>
    </Dialog>
  ) : null;

  return { add, question };
}
