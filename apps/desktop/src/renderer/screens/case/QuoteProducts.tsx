import { MAX_QUOTE_ITEMS, byProduct, type CaseDetail, type Fact } from '@deskfolk/core/contracts';
import { Pencil, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { useAction } from '../../lib/query';
import { Button, IconButton, TextInput } from '../../ui/controls';
import { Dialog } from '../../ui/overlay';
import { SourceLink } from './SourceLink';

const OPEN_STATUSES = ['new', 'in_progress', 'waiting_for_information', 'blocked', 'awaiting_review', 'approved_for_copy'];

function Value({ fact, caseId, align = 'right' }: { fact: Fact | undefined; caseId: string; align?: 'left' | 'right' }) {
  if (!fact) return null;
  const tone = fact.status === 'missing' ? 'text-attention' : fact.status === 'conflict' ? 'text-block' : 'text-ink';
  return (
    <div className={`flex flex-col gap-0.5 ${align === 'right' ? 'items-end text-right' : 'items-start'}`}>
      <span className={`font-semibold tabular-nums ${tone}`}>{fact.display}</span>
      {fact.evidence.map((evidence) => (
        <SourceLink key={evidence.id} evidence={evidence} caseId={caseId} />
      ))}
    </div>
  );
}

/** Every product of a quotation in one table: what was asked, what the lists say, and the calculated amounts. */
export function QuoteProducts({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const caseId = detail.summary.id;
  const products = byProduct(detail.facts);
  const total = detail.facts.find((fact) => fact.key === 'quote_total');
  const firstTotal = detail.facts.find((fact) => fact.key === 'first_shipment_total');
  if (products.length < 2) return null;
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="border-b border-line-strong text-sm text-muted">
          <th className="py-1.5 pr-3 text-left font-normal">{t('Product')}</th>
          <th className="py-1.5 pr-3 text-right font-normal">{t('Quantity')}</th>
          <th className="py-1.5 pr-3 text-right font-normal">{t('Unit price')}</th>
          <th className="py-1.5 pr-3 text-right font-normal">{t('In stock')}</th>
          <th className="py-1.5 text-right font-normal">{t('Subtotal')}</th>
        </tr>
      </thead>
      <tbody>
        {products.map((product) => {
          const notes = [product.unit_price, product.requested_units, product.available_units].filter((fact) => fact?.status === 'missing').map((fact) => fact?.detail);
          const short = product.shortage && product.shortage.raw !== '0' ? product.shortage.display : null;
          return (
            <tr key={product.item?.id} className="border-b border-line align-top">
              <th scope="row" className="py-2 pr-3 text-left font-normal">
                <span className="font-semibold">{product.item?.display}</span>
                {product.item_label ? <span className="block text-sm text-muted">{product.item_label.display}</span> : null}
                {short ? <span className="block text-sm text-attention">{t('{n} short', { n: short })}</span> : null}
                {product.confirmed_delivery?.status === 'verified' ? <span className="block text-sm text-muted">{t('Delivery confirmed for {date}', { date: product.confirmed_delivery.display })}</span> : null}
                {product.first_shipment_units ? (
                  <span className="block text-sm text-muted">
                    {t('First shipment: {n} units, {amount}', { n: product.first_shipment_units.display, amount: product.first_shipment_subtotal?.display ?? '' })}
                  </span>
                ) : null}
                {notes.map((note) => (note ? <span key={note} className="block text-sm text-attention">{note}</span> : null))}
              </th>
              <td className="py-2 pr-3">
                <Value fact={product.requested_units} caseId={caseId} />
              </td>
              <td className="py-2 pr-3">
                <Value fact={product.unit_price} caseId={caseId} />
              </td>
              <td className="py-2 pr-3">
                <Value fact={product.available_units} caseId={caseId} />
              </td>
              <td className="py-2">
                <Value fact={product.subtotal ? { ...product.subtotal, evidence: [] } : undefined} caseId={caseId} />
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        {[total, firstTotal].map((fact) =>
          fact ? (
            <tr key={fact.id} className="align-top">
              <th scope="row" colSpan={3} className="py-2 pr-3 text-left font-normal">
                <span className="font-semibold">{fact.label}</span>
                {fact.detail ? <span className={`block text-sm ${fact.status === 'missing' ? 'text-attention' : 'text-muted'}`}>{fact.detail}</span> : null}
              </th>
              <td colSpan={2} className={`py-2 text-right text-lg font-semibold tabular-nums ${fact.status === 'missing' ? 'text-attention' : 'text-ink'}`}>
                {fact.display}
              </td>
            </tr>
          ) : null,
        )}
      </tfoot>
    </table>
  );
}

interface Row {
  id: number;
  identifier: string;
  quantity: string;
}

function ProductsDialog({ detail, onClose }: { detail: CaseDetail; onClose: () => void }) {
  const t = useT();
  const { run, busy } = useAction();
  const [rows, setRows] = useState<Row[]>(() => {
    const current = byProduct(detail.facts).map((product, id) => ({ id, identifier: product.item?.raw ?? '', quantity: product.requested_units?.raw ?? '' })).filter((row) => row.identifier);
    return current.length > 0 ? current : [{ id: 0, identifier: '', quantity: '' }];
  });
  const change = (id: number, patch: Partial<Row>) => setRows(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const valid = rows.every((row) => row.identifier.trim() !== '' && (row.quantity === '' || /^[1-9]\d{0,5}$/.test(row.quantity)));
  const save = async () => {
    const items = rows.map((row) => ({ identifier: row.identifier.trim(), quantity: row.quantity === '' ? null : Number(row.quantity) }));
    const saved = await run('cases.setItems', { id: detail.summary.id, items }, t('Products changed. Prices and totals were calculated again.'));
    if (saved !== undefined) onClose();
  };
  return (
    <Dialog open onClose={onClose} title={t('Products in this quote')} width={520}>
      <div className="flex flex-col gap-3">
        <p className="text-muted">{t('Use the product codes from your price list. Leave the quantity empty if the client did not say.')}</p>
        <ul className="flex flex-col gap-2">
          {rows.map((row, index) => (
            <li key={row.id} className="flex items-center gap-2">
              <TextInput value={row.identifier} maxLength={40} onChange={(event) => change(row.id, { identifier: event.target.value })} aria-label={t('Code of product {n}', { n: index + 1 })} placeholder={t('Product code')} />
              <TextInput value={row.quantity} inputMode="numeric" onChange={(event) => change(row.id, { quantity: event.target.value.trim() })} aria-label={t('Quantity of product {n}', { n: index + 1 })} placeholder={t('Quantity')} className="w-28" />
              <IconButton label={t('Remove product {n}', { n: index + 1 })} disabled={rows.length === 1} onClick={() => setRows(rows.filter((entry) => entry.id !== row.id))}>
                <X />
              </IconButton>
            </li>
          ))}
        </ul>
        <div>
          <Button size="sm" icon={<Plus />} disabled={rows.length >= MAX_QUOTE_ITEMS} onClick={() => setRows([...rows, { id: Math.max(...rows.map((row) => row.id)) + 1, identifier: '', quantity: '' }])}>
            {t('Add a product')}
          </Button>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="primary" disabled={!valid} busy={busy === 'cases.setItems'} onClick={save}>
            {t('Use these products')}
          </Button>
          {!valid ? <span className="text-sm text-muted">{t('Every line needs a code, and quantities must be whole numbers.')}</span> : null}
        </div>
      </div>
    </Dialog>
  );
}

/** Corrects what was read from the message. Only while the reply can still change. */
export function ChangeProductsButton({ detail }: { detail: CaseDetail }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (detail.summary.workflow !== 'quote-reply' || !OPEN_STATUSES.includes(detail.summary.status)) return null;
  return (
    <>
      <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => setOpen(true)}>
        {t('Change products')}
      </Button>
      {open ? <ProductsDialog detail={detail} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
