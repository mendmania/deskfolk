import { FILE_CURRENCIES, type ColumnField, type ColumnOverview, type DocumentSummary } from '@deskfolk/core/contracts';
import { Columns3 } from 'lucide-react';
import { useState } from 'react';
import { useT, type Translate } from '../../lib/i18n';
import { categoryLabel } from '../../lib/labels';
import { useAction, useQuery } from '../../lib/query';
import { Button, Select } from '../../ui/controls';
import { Loading, Notice } from '../../ui/feedback';
import { Dialog } from '../../ui/overlay';

function fieldLabel(t: Translate, field: ColumnField): string {
  const labels: Record<ColumnField, string> = {
    'product-code': t('Product code'),
    'unit-price': t('Price you quote to clients'),
    currency: t('Currency'),
    'tax-basis': t('With or without VAT'),
    'available-units': t('Units in stock now'),
    'delivery-date': t('Confirmed delivery date'),
    'order-id': t('Order number'),
    customer: t('Client the row belongs to'),
    quantity: t('Quantity ordered'),
    status: t('Order status'),
    tracking: t('Tracking number'),
    'record-id': t('Code or number of each row'),
    'record-name': t('Name of each row'),
  };
  return labels[field];
}

type Choices = Partial<Record<ColumnField, string>>;
type Currency = (typeof FILE_CURRENCIES)[number];

/** A guess is never filled in: with money, a wrong column accepted by habit is worse than one more click. */
function initialChoices(overview: ColumnOverview): Choices {
  return Object.fromEntries(overview.fields.filter((entry) => entry.state === 'confirmed' || entry.state === 'recognised').map((entry) => [entry.field, entry.column ?? '']));
}

function ColumnForm({ document, overview, onDone }: { document: DocumentSummary; overview: ColumnOverview; onDone: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const [choices, setChoices] = useState<Choices>(() => initialChoices(overview));
  const [currency, setCurrency] = useState(overview.currency ?? '');
  const [tax, setTax] = useState(overview.tax ?? '');
  const [share, setShare] = useState<string[]>(overview.share);
  const table = document.category === 'data-table';

  const column = (name: string | undefined) => overview.columns.find((entry) => entry.name === name);
  const price = column(choices['unit-price']);
  const priced = Boolean(price);
  const visible = overview.fields.filter((entry) => priced || (entry.field !== 'currency' && entry.field !== 'tax-basis'));
  const missing = overview.fields.some((entry) => entry.required && !choices[entry.field]) || (table && !choices['record-id'] && !choices['record-name']);
  const assigned = new Set(visible.map((entry) => choices[entry.field]).filter(Boolean));
  const free = overview.columns.filter(({ name }) => !assigned.has(name));
  const shared = share.filter((name) => free.some((entry) => entry.name === name));
  const nothingShared = table && shared.length === 0;
  const needsCurrency = priced && !choices.currency && !price?.currency && !currency;
  const taken = (name: string, field: ColumnField) => visible.some((entry) => entry.field !== field && choices[entry.field] === name);

  const save = async () => {
    const saved = await run(
      'documents.setColumns',
      {
        id: document.id,
        choice: {
          columns: Object.fromEntries(overview.fields.map(({ field }) => [field, (visible.some((entry) => entry.field === field) && choices[field]) || null])),
          currency: priced && !choices.currency && currency ? (currency as Currency) : null,
          tax: priced && !choices['tax-basis'] && tax ? (tax as 'excl' | 'incl') : null,
          share: shared,
        },
      },
      t('Columns confirmed. Open cases were checked again.'),
    );
    if (saved) onDone();
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-[64ch] text-muted">
        {t('This file is used as: {category}. Choose the column for each line. Deskfolk remembers it for new versions and for other files with the same columns.', { category: categoryLabel(t, document.category) })}
      </p>
      {overview.copiedFrom ? <Notice tone="info">{t('Filled in from {file}, which has the same columns.', { file: overview.copiedFrom })}</Notice> : null}
      <table className="w-full">
        <thead className="sr-only">
          <tr>
            <th>{t('Meaning')}</th>
            <th>{t('Column in the file')}</th>
            <th>{t('Examples')}</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((entry) => {
            const label = fieldLabel(t, entry.field);
            const chosen = column(choices[entry.field]);
            return (
              <tr key={entry.field} className="border-b border-line align-top last:border-0">
                <td className="w-48 py-2 pr-3">
                  <span className="font-medium">{label}</span>
                  {!entry.required ? <span className="block text-sm text-faint">{table && entry.field !== 'customer' ? t('choose at least one of these two') : t('if the file has it')}</span> : null}
                </td>
                <td className="w-64 py-2 pr-3">
                  <Select aria-label={label} value={choices[entry.field] ?? ''} onChange={(event) => setChoices({ ...choices, [entry.field]: event.target.value })} className="h-8 text-sm">
                    <option value="">{entry.required ? t('Choose a column') : t('Not in this file')}</option>
                    {overview.columns.map(({ name }) => (
                      <option key={name} value={name} disabled={taken(name, entry.field)}>
                        {name}
                      </option>
                    ))}
                  </Select>
                  {!chosen && entry.state === 'suggested' && entry.column ? <p className="mt-1 text-sm text-attention">{t('Perhaps “{column}”?', { column: entry.column })}</p> : null}
                  {!chosen && entry.state === 'gone' && entry.column ? <p className="mt-1 text-sm text-attention">{t('It was “{column}”, which is no longer in the file.', { column: entry.column })}</p> : null}
                </td>
                <td className="py-2 text-sm text-muted tabular-nums">{chosen ? chosen.samples.join(', ') || t('empty') : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {priced && (!choices.currency || !choices['tax-basis']) ? (
        <div className="grid grid-cols-2 gap-4">
          {!choices.currency ? (
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t('Currency of the prices')}</span>
              <Select value={currency} onChange={(event) => setCurrency(event.target.value)}>
                <option value="">{price?.currency ? t('{currency}, as the file says', { currency: price.currency }) : t('Choose the currency')}</option>
                {FILE_CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          {!choices['tax-basis'] ? (
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t('Do these prices include VAT?')}</span>
              <Select value={tax} onChange={(event) => setTax(event.target.value)}>
                <option value="">{price?.tax === 'excl' ? t('Without VAT, as the column says') : price?.tax === 'incl' ? t('With VAT, as the column says') : t('Not stated: replies will not mention VAT')}</option>
                <option value="excl">{t('Without VAT')}</option>
                <option value="incl">{t('With VAT')}</option>
              </Select>
            </label>
          ) : null}
        </div>
      ) : null}
      {table && !choices.customer ? <Notice tone="attention">{t('If rows belong to different clients, choose that column above. Deskfolk then never uses one client’s row in a reply to another.')}</Notice> : null}
      {free.length > 0 ? (
        <fieldset>
          <legend className="font-medium">{table ? t('What may be used in replies?') : t('Anything else that may be used in replies?')}</legend>
          <p className="mb-2 text-sm text-muted">{t('Columns you leave unticked are never used in a reply, and never sent to the AI to write one.')}</p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
            {free.map(({ name, samples, internal }) => (
              <li key={name}>
                <label className="flex items-start gap-2 py-0.5">
                  <input type="checkbox" className="mt-1 accent-[var(--accent)]" checked={share.includes(name)} onChange={(event) => setShare(event.target.checked ? [...share, name] : share.filter((entry) => entry !== name))} />
                  <span className="min-w-0">
                    <span className="font-medium">{name}</span>{' '}
                    {internal ? <span className="text-sm text-attention">{t('looks internal')}</span> : null}{' '}
                    <span className="block truncate text-sm text-muted">{samples.join(', ')}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
      <div className="flex items-center gap-3">
        <Button variant="primary" disabled={missing || needsCurrency || nothingShared} busy={busy === 'documents.setColumns'} onClick={save}>
          {t('Confirm columns')}
        </Button>
        {missing || needsCurrency || nothingShared ? (
          <span className="text-sm text-muted">
            {missing ? (table ? t('Choose the code or the name of each row.') : t('Choose a column for every line that is needed.')) : needsCurrency ? t('Choose the currency of the prices.') : t('Tick at least one column for replies.')}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function ColumnDialog({ document, onClose }: { document: DocumentSummary; onClose: () => void }) {
  const t = useT();
  const overview = useQuery('documents.columns', { id: document.id }, ['documents']);
  return (
    <Dialog open onClose={onClose} title={t('Columns of {file}', { file: document.title })} width={760}>
      {overview.data ? <ColumnForm document={document} overview={overview.data} onDone={onClose} /> : <Loading label={t('Loading')} />}
    </Dialog>
  );
}

/** Opens the column check. Stands out only when Deskfolk cannot use the file without an answer. */
export function ColumnCheckButton({ document, quiet = false }: { document: DocumentSummary; quiet?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (document.columnStatus === 'none') return null;
  const needed = document.columnStatus === 'check';
  if (quiet && !needed) return null;
  return (
    <>
      <Button
        size="sm"
        variant={needed ? 'secondary' : 'ghost'}
        icon={<Columns3 />}
        className={needed ? 'border-attention/60 text-attention' : undefined}
        aria-label={needed ? undefined : t('See what the columns mean')}
        title={needed ? undefined : t('See what the columns mean')}
        onClick={() => setOpen(true)}
      >
        {needed ? t('Check columns') : null}
      </Button>
      {open ? <ColumnDialog document={document} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
