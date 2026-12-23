import { DOCUMENT_CATEGORIES, type ApiSource, type DocumentCategory, type DocumentSummary } from '@deskfolk/core/contracts';
import { Eye, FilePlus2, FlaskConical, RefreshCw, Settings2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { bytes, formatDateTime } from '../lib/format';
import { useLocale, useT } from '../lib/i18n';
import { categoryLabel } from '../lib/labels';
import { useAction, useQuery } from '../lib/query';
import { useUi } from '../lib/store';
import { Button, Select } from '../ui/controls';
import { Empty, ErrorNote, Notice, Pill } from '../ui/feedback';
import { Page } from '../ui/page';
import { ApiSourceDialog, ConnectSystemButton, intervalLabel } from './shared/ApiSourceSetup';
import { ColumnCheckButton } from './shared/ColumnSetup';
import { useAddFiles } from './shared/useAddFiles';

function Versions({ documentId }: { documentId: string }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const showEvidence = useUi((state) => state.showEvidence);
  const detail = useQuery('documents.get', { id: documentId }, ['documents']);
  if (!detail.data) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1 border-l-2 border-line pl-3">
      {detail.data.versions.map((version) => (
        <li key={version.id} className="flex items-center gap-2 text-sm">
          <span className="font-medium">{t('Version {n}', { n: version.versionNo })}</span>
          {version.isCurrent ? <Pill tone="ok">{t('in use')}</Pill> : <Pill>{t('replaced')}</Pill>}
          <span className="text-muted">
            {formatDateTime(version.importedAt, language, timeZone)}, {version.rowCount > 0 ? t('{n} rows', { n: version.rowCount }) : t('{n} passages', { n: version.chunkCount })}
          </span>
          <span className="font-mono text-xs text-faint" title={version.sha256}>
            {version.sha256.slice(0, 10)}
          </span>
          <button
            type="button"
            className="text-accent underline decoration-accent-line underline-offset-2"
            onClick={() => showEvidence({ versionId: version.id, messageId: null, caseId: null, sheet: null, rowNo: null, columnName: null, quote: '', filename: version.filename })}
          >
            {t('See what was read')}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Where live data comes from, how current it is, and what went wrong if it is not. */
function LiveStatus({ source }: { source: ApiSource }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  return (
    <>
      <p className="mt-0.5 text-sm text-muted">
        {t('Read-only from {host}. Current as of {when}. {schedule}.', { host: source.host, when: formatDateTime(source.lastOkAt, language, timeZone), schedule: intervalLabel(t, source.everyMinutes) })}
      </p>
      {source.lastError ? <p className="mt-1 text-sm text-attention">{t('The last update did not work: {reason}', { reason: source.lastError })}</p> : null}
    </>
  );
}

const RHYTHMS = [1, 7, 30, 90, 0];

/** How often the employee wants to be asked for a newer copy. */
function UpdateRhythm({ document }: { document: DocumentSummary }) {
  const t = useT();
  const { run } = useAction();
  const { updateDays } = document;
  const label = (days: number) =>
    days === 0 ? t('Never') : days === 1 ? t('Every day') : days === 7 ? t('Every week') : days === 30 ? t('Every month') : days === 90 ? t('Every 3 months') : t('Every {n} days', { n: days });
  return (
    <label className="mt-2 flex items-center gap-2 text-sm">
      <span className="text-muted">{t('Ask me for a newer copy')}</span>
      <Select value={updateDays} onChange={(event) => run('documents.update', { id: document.id, patch: { updateDays: Number(event.target.value) } })} className="h-7 w-40 text-sm">
        {(RHYTHMS.includes(updateDays) ? RHYTHMS : [updateDays, ...RHYTHMS]).map((days) => (
          <option key={days} value={days}>
            {label(days)}
          </option>
        ))}
      </Select>
    </label>
  );
}

function SourceRow({ document, source, focused }: { document: DocumentSummary; source: ApiSource | null; focused: boolean }) {
  const t = useT();
  const { language, timeZone } = useLocale();
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) row.current?.scrollIntoView({ block: 'center' });
  }, [focused]);
  const { run, busy } = useAction();
  const [editing, setEditing] = useState(false);
  const toast = useUi((state) => state.toast);
  const showEvidence = useUi((state) => state.showEvidence);
  const clients = useQuery('clients.list', {}, ['clients']);
  const [expanded, setExpanded] = useState(false);
  const { current } = document;
  const scopeValue = document.scope === 'organization' ? 'organization' : document.scope === 'case' ? 'case' : `client:${document.clientId ?? ''}`;

  const replace = async () => {
    const result = await run('host.importDocuments', { scope: document.scope, clientId: document.clientId, replaceDocumentId: document.id });
    if (!result || result.cancelled) return;
    for (const rejected of result.rejected) toast('error', `${rejected.filename}: ${rejected.reason}`);
    if (result.imported.length > 0) toast('ok', t('New version in use. Open cases that rely on it were re-checked.'));
  };

  return (
    <li ref={row} className={`border-b border-line py-3 ${focused ? 'shadow-[inset_3px_0_0_var(--accent)] -ml-3 pl-3' : ''}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setExpanded((v) => !v)} className="font-semibold hover:text-accent" aria-expanded={expanded}>
              {document.title}
            </button>
            {document.versionCount > 1 ? <Pill>{t('{n} versions', { n: document.versionCount })}</Pill> : null}
            {current.extractionStatus !== 'ok' ? <Pill tone="attention">{t('Partly read')}</Pill> : null}
            {document.outdated ? <Pill tone="attention">{document.ageDays === 1 ? t('1 day old') : t('{n} days old', { n: document.ageDays })}</Pill> : null}
          </p>
          {source ? (
            <LiveStatus source={source} />
          ) : (
            <p className="mt-0.5 text-sm text-muted">
              {current.effectiveDate ? t('Dated {date}', { date: current.effectiveDate }) : t('Imported {when}', { when: formatDateTime(current.importedAt, language, timeZone) })}, {current.rowCount > 0 ? t('{n} rows', { n: current.rowCount }) : t('{n} passages', { n: current.chunkCount })}, {bytes(current.sizeBytes)}
            </p>
          )}
          {document.outdated && !source ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="primary" icon={<FilePlus2 />} busy={busy === 'host.importDocuments'} onClick={replace}>
                {t('Choose the newer file')}
              </Button>
              <Button size="sm" onClick={() => run('documents.confirmCurrent', { id: document.id }, t('Noted. It counts as today’s copy.'))}>
                {t('It is still correct')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setExpanded((v) => !v)}>
                {t('Change how often')}
              </Button>
            </div>
          ) : null}
          {document.columnStatus === 'check' ? <p className="mt-1 text-sm text-attention">{document.category === 'data-table' ? t('Your assistants can answer questions from this table once you say what may be used from it.') : t('Deskfolk is not sure what some columns mean, so it does not use this file yet.')}</p> : null}
          {document.category === 'other' && current.rowCount > 0 ? <p className="mt-1 text-sm text-muted">{t('Not used to look things up. If it is a price, stock or order list, choose that on the right.')}</p> : null}
          {current.warnings.map((warning) => (
            <p key={warning} className="mt-1 text-sm text-attention">
              {warning}
            </p>
          ))}
        </div>
        <Select
          aria-label={t('Used as')}
          value={document.category}
          onChange={(event) => run('documents.update', { id: document.id, patch: { category: event.target.value as DocumentCategory } })}
          className="h-8 w-40 shrink-0 text-sm"
        >
          {DOCUMENT_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {categoryLabel(t, category)}
            </option>
          ))}
        </Select>
        <Select
          aria-label={t('Who it applies to')}
          value={scopeValue}
          onChange={(event) => {
            const value = event.target.value;
            if (value === 'organization') void run('documents.update', { id: document.id, patch: { scope: 'organization' } });
            else if (value.startsWith('client:')) void run('documents.update', { id: document.id, patch: { scope: 'client', clientId: value.slice(7) } });
          }}
          className="h-8 w-44 shrink-0 text-sm"
        >
          <option value="organization">{t('Whole company')}</option>
          {document.scope === 'case' ? <option value="case">{t('One case only')}</option> : null}
          {(clients.data ?? []).map((client) => (
            <option key={client.id} value={`client:${client.id}`}>
              {t('Only {client}', { client: client.name })}
            </option>
          ))}
        </Select>
        <div className="flex shrink-0 gap-0.5">
          <ColumnCheckButton document={document} />
          <Button size="sm" variant="ghost" icon={<Eye />} aria-label={t('See what was read')} title={t('See what was read')} onClick={() => showEvidence({ versionId: current.id, messageId: null, caseId: null, sheet: null, rowNo: null, columnName: null, quote: '', filename: document.title })} />
          {source ? (
            <>
              <Button size="sm" variant="ghost" icon={<RefreshCw />} busy={busy === 'sources.refresh'} aria-label={t('Update now')} title={t('Update now')} onClick={() => run('sources.refresh', { id: source.id }, t('{name} is up to date', { name: source.name }))} />
              <Button size="sm" variant="ghost" icon={<Settings2 />} aria-label={t('Change the connection')} title={t('Change the connection')} onClick={() => setEditing(true)} />
            </>
          ) : (
            <Button size="sm" variant="ghost" icon={<RefreshCw />} aria-label={t('Replace with a newer file')} title={t('Replace with a newer file')} onClick={replace} />
          )}
          <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label={t('Stop using this source')} title={t('Stop using this source')} onClick={() => (source ? run('host.removeSource', { id: source.id }, t('Disconnected. The key was deleted from this computer.')) : run('documents.archive', { id: document.id }, t('Source removed from use')))} />
        </div>
      </div>
      {expanded ? (
        <>
          {document.scope !== 'case' && !(source && source.everyMinutes > 0) ? <UpdateRhythm document={document} /> : null}
          <Versions documentId={document.id} />
        </>
      ) : null}
      {editing && source ? <ApiSourceDialog source={source} onClose={() => setEditing(false)} /> : null}
    </li>
  );
}

/** The information assistants are allowed to read: only files chosen here, as snapshots. */
export function Library() {
  const t = useT();
  const { run } = useAction();
  const demo = useUi((state) => state.app?.mode === 'demo');
  const documentId = useUi((state) => state.documentId);
  const files = useAddFiles();
  const documents = useQuery('documents.list', {}, ['documents']);
  const sources = useQuery('sources.list', {}, ['documents']);
  const present = new Set((documents.data ?? []).map((d) => d.title));
  return (
    <Page
      title={t('Library')}
      lead={t('Your assistants can read only what you add here or attach to a case. Deskfolk keeps its own copy and never scans your computer.')}
      actions={
        <>
          <ConnectSystemButton />
          <Button variant="primary" icon={<FilePlus2 />} onClick={() => files.add()}>
            {t('Add files')}
          </Button>
        </>
      }
    >
      {documents.error ? <ErrorNote message={documents.error} onRetry={documents.refetch} /> : null}
      {demo ? (
        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 text-sm text-muted">
            <FlaskConical className="size-3.5" aria-hidden />
            {t('Sample files')}
          </span>
          {(['prices.csv', 'stock.csv', 'orders.csv'] as const)
            .filter((name) => !present.has(name))
            .map((name) => (
              <Button key={name} size="sm" onClick={() => run('demo.importSample', { name }, t('{file} added', { file: name }))}>
                {name}
              </Button>
            ))}
        </div>
      ) : null}
      {documents.data?.length === 0 ? (
        <Empty title={t('No sources yet')}>
          {t('Add your price list, stock list or order export (CSV or Excel), or any text document. Each fact in a draft will link back to the exact row it came from.')}
        </Empty>
      ) : (
        <>
          <Notice tone="info">{t('Formulas are never calculated and macros never run. Text inside a file is treated as data, never as instructions.')}</Notice>
          <ul className="mt-2">
            {documents.data?.map((document) => (
              <SourceRow key={document.id} document={document} focused={document.id === documentId} source={sources.data?.find((source) => source.documentId === document.id) ?? null} />
            ))}
          </ul>
        </>
      )}
      {files.question}
    </Page>
  );
}
