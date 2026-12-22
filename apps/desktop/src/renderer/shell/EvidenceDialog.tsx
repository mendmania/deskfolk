import { useEffect, useRef } from 'react';
import { bytes, formatDateTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { ErrorNote, Loading, Notice, Pill } from '../ui/feedback';
import { Dialog } from '../ui/overlay';

function DocumentEvidence() {
  const t = useT();
  const { language, timeZone } = useLocale();
  const target = useUi((state) => state.evidence);
  const query = useQuery('documents.content', { versionId: target?.versionId ?? '', limit: 500 }, ['documents'], { enabled: Boolean(target?.versionId) });
  const marked = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    // scrollIntoView returns a Promise in current Chromium; an effect must not return it.
    void marked.current?.scrollIntoView({ block: 'center' });
  }, [query.data]);
  if (query.error) return <ErrorNote message={query.error} />;
  if (!query.data || !target) return <Loading label={t('Opening the source')} />;
  const { version, columns, rows, chunks } = query.data;
  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <Pill tone={version.isCurrent ? 'ok' : 'attention'}>{version.isCurrent ? t('Current version') : t('Older version {n}', { n: version.versionNo })}</Pill>
        <span>{t('Imported {when}', { when: formatDateTime(version.importedAt, language, timeZone) })}</span>
        {version.effectiveDate ? <span>{t('Dated {date}', { date: version.effectiveDate })}</span> : null}
        <span>{bytes(version.sizeBytes)}</span>
      </p>
      {version.warnings.map((warning) => (
        <Notice key={warning} tone="attention">
          {warning}
        </Notice>
      ))}
      {rows.length > 0 ? (
        <div className="scroll-area max-h-[48vh] overflow-x-auto rounded-md border border-line">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 bg-sunken">
              <tr>
                <th className="border-b border-line px-2 py-1.5 text-right font-medium text-faint">{t('Row')}</th>
                {columns.map((column) => (
                  <th key={column} className={`border-b border-line px-2.5 py-1.5 text-left font-semibold ${column === target.columnName ? 'text-accent' : 'text-ink'}`}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="text-faint">
                <td className="px-2 py-1 text-right">1</td>
                <td colSpan={columns.length} className="px-2.5 py-1 italic">
                  {t('Header row')}
                </td>
              </tr>
              {rows.map((row) => {
                const hit = row.rowNo === target.rowNo && (target.sheet === null || row.sheet === target.sheet);
                return (
                  <tr key={`${row.sheet ?? ''}-${row.rowNo}`} ref={hit ? marked : undefined} className={hit ? 'bg-accent-soft' : 'even:bg-sunken/50'}>
                    <td className={`px-2 py-1 text-right ${hit ? 'font-bold text-accent' : 'text-faint'}`}>{row.rowNo}</td>
                    {columns.map((column) => {
                      const cell = row.cells[column] ?? '';
                      const exact = hit && column === target.columnName;
                      return (
                        <td key={column} className={`px-2.5 py-1 ${exact ? 'font-bold text-ink outline-2 -outline-offset-2 outline-accent' : ''}`}>
                          {cell === '' ? <span className="text-faint italic">{t('empty')}</span> : cell}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="scroll-area max-h-[48vh] space-y-3 rounded-md border border-line bg-surface p-3">
          {chunks.map((chunk) => (
            <div key={chunk.ordinal}>
              <p className="text-xs font-semibold text-faint">{chunk.locator}</p>
              <p className="leading-relaxed whitespace-pre-wrap">{chunk.text}</p>
            </div>
          ))}
        </div>
      )}
      {target.rowNo ? (
        <p className="text-sm text-muted">
          {t('Highlighted: row {row}, column “{column}”.', { row: target.rowNo, column: target.columnName ?? '' })} {t('This is a snapshot taken when the file was imported; the original file is never changed.')}
        </p>
      ) : null}
    </div>
  );
}

function MessageEvidence() {
  const t = useT();
  const target = useUi((state) => state.evidence);
  const query = useQuery('cases.get', { id: target?.caseId ?? '' }, ['cases'], { enabled: Boolean(target?.caseId) });
  if (query.error) return <ErrorNote message={query.error} />;
  if (!query.data || !target) return <Loading label={t('Opening the message')} />;
  const message = query.data.messages.find((m) => m.id === target.messageId);
  if (!message) return <Notice tone="attention">{t('This message is no longer on the case.')}</Notice>;
  const index = target.quote ? message.body.indexOf(target.quote) : -1;
  return (
    <div className="rounded-md border border-line bg-surface p-3 leading-relaxed whitespace-pre-wrap">
      {index >= 0 ? (
        <>
          {message.body.slice(0, index)}
          <mark className="bg-accent-soft font-semibold text-ink outline-1 outline-accent">{target.quote}</mark>
          {message.body.slice(index + target.quote.length)}
        </>
      ) : (
        message.body
      )}
    </div>
  );
}

/** Shows exactly where a fact came from: the cited row and column, or the client's own sentence. */
export function EvidenceDialog() {
  const target = useUi((state) => state.evidence);
  const close = useUi((state) => state.showEvidence);
  return (
    <Dialog open={target !== null} onClose={() => close(null)} title={target?.filename ?? ''} width={820}>
      {target?.versionId ? <DocumentEvidence /> : <MessageEvidence />}
    </Dialog>
  );
}
