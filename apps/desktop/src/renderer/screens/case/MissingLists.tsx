import type { CaseDetail } from '@deskfolk/core/contracts';
import { FilePlus2, FlaskConical } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { categoryLabel } from '../../lib/labels';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button } from '../../ui/controls';
import { Notice } from '../../ui/feedback';
import { ColumnCheckButton } from '../shared/ColumnSetup';
import { useAddFiles } from '../shared/useAddFiles';

/**
 * A price reply without a price list cannot be right, and a new colleague
 * cannot know why. This says what is missing and takes them straight to it.
 */
export function MissingLists({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const { run, busy } = useAction();
  const files = useAddFiles();
  const demo = useUi((state) => state.app?.mode === 'demo');
  const { missingLists } = detail;
  const documents = useQuery('documents.list', {}, ['documents'], { enabled: missingLists.length > 0 });
  if (missingLists.length === 0) return null;

  // The list may be there already, only not understood yet.
  const unclear = documents.data?.find((document) => document.columnStatus === 'check');
  if (unclear) {
    return (
      <Notice tone="attention" title={t('Deskfolk is not sure what the columns of {file} mean', { file: unclear.title })} action={<ColumnCheckButton document={unclear} />}>
        {t('Explain them once. The numbers then go into this reply, and later replies use them too.')}
      </Notice>
    );
  }

  const samples = missingLists.includes('order-list') ? (['orders.csv'] as const) : (['prices.csv', 'stock.csv'] as const);
  const addSamples = async () => {
    for (const name of samples) if ((await run('demo.importSample', { name })) === undefined) return;
  };
  return (
    <>
      <Notice
        tone="attention"
        title={t('Not in Deskfolk yet: {lists}', { lists: missingLists.map((category) => categoryLabel(t, category).toLowerCase()).join(', ') })}
        action={
          demo ? (
            <Button size="sm" variant="primary" icon={<FlaskConical />} busy={busy === 'demo.importSample'} onClick={() => void addSamples()}>
              {t('Use the sample lists')}
            </Button>
          ) : (
            <Button size="sm" variant="primary" icon={<FilePlus2 />} busy={busy === 'host.importDocuments'} onClick={() => void files.add()}>
              {t('Add files')}
            </Button>
          )
        }
      >
        {t('Add the file you use today, such as an Excel sheet. The numbers then go into this reply, and later replies use them too.')}
      </Notice>
      {files.question}
    </>
  );
}
