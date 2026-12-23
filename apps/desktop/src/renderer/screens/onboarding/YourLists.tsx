import type { DocumentSummary } from '@deskfolk/core/contracts';
import { CircleAlert, CircleCheck, FilePlus2, FlaskConical } from 'lucide-react';
import { useT } from '../../lib/i18n';
import { categoryLabel } from '../../lib/labels';
import { useAction, useQuery } from '../../lib/query';
import { useUi } from '../../lib/store';
import { Button } from '../../ui/controls';
import { ColumnCheckButton } from '../shared/ColumnSetup';

const SAMPLES = ['prices.csv', 'stock.csv', 'orders.csv'] as const;

function ListRow({ document }: { document: DocumentSummary }) {
  const t = useT();
  const { rowCount, chunkCount } = document.current;
  const unclear = document.columnStatus === 'check';
  return (
    <li className="flex min-h-11 items-center gap-2.5 border-b border-line py-1.5">
      {unclear ? <CircleAlert className="size-4 shrink-0 text-attention" aria-hidden /> : <CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="font-medium">{document.title}</span>
        <span className="text-muted">
          {' '}
          {categoryLabel(t, document.category)}, {rowCount > 0 ? t('{n} rows', { n: rowCount }) : t('{n} passages', { n: chunkCount })}
        </span>
        {unclear ? <span className="block text-sm text-attention">{t('Deskfolk is not sure what some columns mean.')}</span> : null}
      </span>
      <ColumnCheckButton document={document} quiet />
    </li>
  );
}

/** The files a colleague looks things up in today. Replies take their numbers from here and nowhere else. */
export function YourLists({ onAdd }: { onAdd: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const demo = useUi((state) => state.app?.mode === 'demo');
  const documents = useQuery('documents.list', {}, ['documents']);
  const there = documents.data ?? [];
  const samples = demo ? SAMPLES.filter((name) => !there.some((document) => document.title === name)) : [];
  const addSamples = async () => {
    for (const name of samples) if ((await run('demo.importSample', { name })) === undefined) return;
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant={there.length === 0 ? 'primary' : 'secondary'} icon={<FilePlus2 />} onClick={onAdd}>
          {t('Choose files')}
        </Button>
        {samples.length > 0 ? (
          <Button icon={<FlaskConical />} busy={busy === 'demo.importSample'} onClick={() => void addSamples()}>
            {t('Use the sample lists')}
          </Button>
        ) : null}
      </div>
      {there.length > 0 ? (
        <ul className="mt-4 border-t border-line">
          {there.map((document) => (
            <ListRow key={document.id} document={document} />
          ))}
        </ul>
      ) : null}
      <p className="mt-4 max-w-[62ch] text-muted">{t('Excel and CSV work best. Deskfolk copies the files in and looks nowhere else on this computer. You can add more at any time in the Library.')}</p>
    </>
  );
}
