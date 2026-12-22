import type { ConflictOption, DocumentRow, Message } from '../contracts/domain.ts';
import { extractIdentifiers, findExact, lookalikes, normalizeKey } from '../domain/matching.ts';
import { formatMoney, multiply, parseCount, parseMoney, type Money } from '../domain/money.ts';
import { phrase, type Tr } from '../i18n/index.ts';
import type { Understanding } from '../runtime/types.ts';
import type { CaseService } from './cases.ts';
import type { OfficeContext } from './context.ts';
import { findColumn, type DocumentService, type ScopedSource } from './documents.ts';
import type { FactStore, NewEvidence, NewFact } from './facts.ts';

const KEY_COLUMNS = ['sku', 'product_code', 'product code', 'code', 'article', 'item'];
const PRICE_COLUMNS = ['unit_price', 'unit price', 'price'];
const STOCK_COLUMNS = ['available_units', 'available', 'stock', 'in_stock', 'quantity', 'qty'];
const DELIVERY_COLUMNS = ['confirmed_delivery', 'delivery_date', 'delivery'];
const ORDER_COLUMNS = ['order_id', 'order id', 'order', 'order_number', 'po'];
const DISPATCHED_STATUSES = ['shipped', 'dispatched', 'in transit', 'delivered', 'out for delivery'];

interface Hit {
  source: ScopedSource;
  row: DocumentRow;
}

export interface ResearchOutcome {
  facts: NewFact[];
  missing: string[];
  openConflicts: string[];
  /** Short, human sentences describing what was found, for the activity trail. */
  findings: string[];
  /** Company named by the matched source row, when there is one (e.g. the order's customer). */
  companyFromSource: string | null;
}

/**
 * The Research Analyst's deterministic core: exact lookups in scoped sources
 * and arithmetic in application code. No model is involved here.
 */
export class ResearchService {
  constructor(
    private readonly ctx: OfficeContext,
    private readonly cases: CaseService,
    private readonly documents: DocumentService,
    private readonly facts: FactStore,
  ) {}

  /** Recomputes the facts of a case from its current sources and stores them. */
  run(caseId: string): ResearchOutcome {
    const summary = this.cases.get(caseId);
    const context = this.cases.context(caseId);
    const understanding = context.understanding;
    const { sources, refused } = this.documents.sourcesForCase(caseId, summary.clientId);
    const request = this.requestMessage(caseId, context.understoodMessageId);

    let outcome: ResearchOutcome = { facts: [], missing: [], openConflicts: [], findings: [], companyFromSource: null };
    const requested: string[] = [];
    const foreign = new Set<string>();

    if (understanding && summary.workflow === 'quote-reply') {
      outcome = this.quote(caseId, understanding, context.latestReply ?? null, sources, request, requested, foreign);
    } else if (understanding && summary.workflow === 'order-status-reply') {
      outcome = this.order(understanding, sources, request, requested, foreign);
    } else if (understanding) {
      outcome.facts.push(...statedFacts(understanding, request, this.ctx.tr));
    }

    for (const filename of refused) {
      outcome.findings.push(this.ctx.tr('Skipped {file}: it belongs to a different client.', { file: filename }));
    }

    this.ctx.db.tx(() => {
      this.facts.replace(caseId, outcome.facts);
      this.cases.patchContext(caseId, {
        requestedIdentifiers: requested,
        foreignIdentifiers: [...foreign].filter((id) => !requested.some((r) => normalizeKey(r) === normalizeKey(id))),
        refusedSources: refused,
      });
    });
    this.ctx.emit('cases');
    return outcome;
  }

  private requestMessage(caseId: string, messageId: string | undefined): Message | null {
    const messages = this.cases.messages(caseId).filter((m) => m.direction === 'inbound');
    return messages.find((m) => m.id === messageId) ?? messages[0] ?? null;
  }

  private lookup(sources: ScopedSource[], category: ScopedSource['category'], keyColumns: string[], wanted: string, seen: Set<string>): Hit[] {
    const hits: Hit[] = [];
    for (const source of sources.filter((s) => s.category === category)) {
      const keyColumn = findColumn(source.columns, keyColumns);
      if (!keyColumn) continue;
      const rows = this.documents.rows(source.versionId);
      for (const row of rows) {
        const key = row.cells[keyColumn];
        if (key) seen.add(key.trim().toUpperCase());
      }
      for (const row of findExact(rows, (r) => r.cells[keyColumn], wanted)) hits.push({ source, row });
    }
    return hits;
  }

  private quote(
    caseId: string,
    understanding: Understanding,
    reply: Understanding | null,
    sources: ScopedSource[],
    request: Message | null,
    requested: string[],
    foreign: Set<string>,
  ): ResearchOutcome {
    const tr = this.ctx.tr;
    const facts: NewFact[] = [];
    const missing: string[] = [];
    const findings: string[] = [];
    const openConflicts: string[] = [];
    const item = understanding.items[0];
    const messageEvidence = (needle: string): NewEvidence[] => (request ? [messageQuote(request, needle)] : []);

    if (!item) {
      facts.push({ key: 'item', label: tr('Product'), display: tr('Not stated'), raw: null, unit: 'text', status: 'missing', detail: tr('The message does not name a product code.') });
      return { facts, missing: ['Which product is the client asking about?'], openConflicts, findings, companyFromSource: null };
    }
    requested.push(item.identifier);
    const quantity = item.quantity;

    const priceHits = this.lookup(sources, 'price-list', KEY_COLUMNS, item.identifier, foreign);
    const stockHits = this.lookup(sources, 'stock-list', KEY_COLUMNS, item.identifier, foreign);
    const similar = lookalikes([...foreign], item.identifier);

    facts.push({
      key: 'item',
      label: tr('Product'),
      display: item.identifier,
      raw: item.identifier,
      unit: 'text',
      status: 'stated',
      detail: similar.length > 0 ? tr('Matched exactly. Not the same as {others}.', { others: similar.join(', ') }) : tr('Matched exactly.'),
      evidence: messageEvidence(item.identifier),
    });
    if (item.label) {
      facts.push({ key: 'item_label', label: tr('Described as'), display: item.label, raw: item.label, unit: 'text', status: 'stated', evidence: messageEvidence(item.label) });
    }
    facts.push(
      quantity === null
        ? { key: 'requested_units', label: tr('Requested units'), display: tr('Not stated'), raw: null, unit: 'count', status: 'missing', detail: tr('The message does not give a quantity.') }
        : { key: 'requested_units', label: tr('Requested units'), display: String(quantity), raw: String(quantity), unit: 'count', status: 'stated', evidence: messageEvidence(String(quantity)) },
    );
    if (quantity === null) missing.push('How many units does the client need?');

    // --- price ---------------------------------------------------------
    const priceOptions: (ConflictOption & { money: Money; taxNote: string | null })[] = [];
    for (const hit of priceHits) {
      const priceColumn = findColumn(hit.source.columns, PRICE_COLUMNS);
      const currencyColumn = findColumn(hit.source.columns, ['currency']);
      const taxColumn = findColumn(hit.source.columns, ['tax_basis', 'tax basis']);
      const money = priceColumn && currencyColumn ? parseMoney(hit.row.cells[priceColumn] ?? '', hit.row.cells[currencyColumn] ?? '') : null;
      if (!money || !priceColumn || !money.currency) continue;
      priceOptions.push({
        display: formatMoney(money),
        raw: `${money.currency}:${money.minor}`,
        versionId: hit.source.versionId,
        documentId: hit.source.documentId,
        filename: hit.source.filename,
        sheet: hit.row.sheet,
        rowNo: hit.row.rowNo,
        columnName: priceColumn,
        money,
        taxNote: taxColumn ? taxLabel(hit.row.cells[taxColumn] ?? '') : null,
      });
    }
    const settledPrice = this.facts.settle(
      caseId,
      `unit_price:${normalizeKey(item.identifier)}`,
      tr('the unit price of {item}', { item: item.identifier }),
      priceOptions.map(({ money: _m, taxNote: _t, ...option }) => option),
    );

    let unitPrice: Money | null = null;
    if (settledPrice.state === 'none') {
      facts.push({
        key: 'unit_price',
        label: tr('Unit price'),
        display: tr('Not found'),
        raw: null,
        unit: 'money',
        status: 'missing',
        detail: sources.some((s) => s.category === 'price-list')
          ? tr('{item} is not in any active price list.', { item: item.identifier })
          : tr('No price list is available to this case.'),
      });
      missing.push(tr('A price for {item}', { item: item.identifier }));
    } else if (settledPrice.state === 'open') {
      openConflicts.push(settledPrice.conflict.label);
      facts.push({
        key: 'unit_price',
        label: tr('Unit price'),
        display: settledPrice.conflict.options.map((o) => o.display).join(' or '),
        raw: null,
        unit: 'money',
        status: 'conflict',
        detail: tr('Two active sources disagree. Choose which one applies.'),
        evidence: settledPrice.conflict.options.map(optionEvidence),
      });
    } else {
      const chosen = priceOptions.find((o) => o.raw === settledPrice.option.raw && o.versionId === settledPrice.option.versionId) ?? priceOptions.find((o) => o.raw === settledPrice.option.raw);
      unitPrice = chosen?.money ?? null;
      const decided = settledPrice.state === 'resolved' ? tr('You chose this value when sources disagreed.') : null;
      facts.push({
        key: 'unit_price',
        label: tr('Unit price'),
        display: settledPrice.option.display,
        raw: unitPrice ? String(unitPrice.minor) : null,
        unit: 'money',
        currency: unitPrice?.currency ?? null,
        status: 'verified',
        detail: [chosen?.taxNote, decided].filter(Boolean).join(' \u00b7 ') || null,
        evidence: [optionEvidence(settledPrice.option)],
      });
      findings.push(tr('Found the unit price in {file}, row {row}.', { file: settledPrice.option.filename, row: settledPrice.option.rowNo }));
    }

    if (unitPrice && quantity !== null) {
      const subtotal = multiply(unitPrice, quantity);
      const tax = priceOptions.find((o) => o.money.minor === unitPrice?.minor)?.taxNote;
      facts.push({
        key: 'subtotal',
        label: tax ? tr('Subtotal ({tax})', { tax: tr(tax) }) : tr('Subtotal'),
        display: formatMoney(subtotal),
        raw: String(subtotal.minor),
        unit: 'money',
        currency: subtotal.currency,
        status: 'computed',
        detail: tr('{quantity} \u00d7 {price}, calculated by Deskfolk', { quantity, price: formatMoney(unitPrice) }),
        evidence: settledPrice.state === 'single' || settledPrice.state === 'resolved' ? [optionEvidence(settledPrice.option)] : [],
      });
    } else if (settledPrice.state === 'open' && quantity !== null) {
      facts.push({ key: 'subtotal', label: tr('Subtotal'), display: tr('Waiting for the price decision'), raw: null, unit: 'money', status: 'conflict', detail: tr('Calculated once the unit price is decided.') });
    }

    // --- stock ---------------------------------------------------------
    const stockHit = stockHits[0];
    let available: number | null = null;
    if (!stockHit) {
      facts.push({
        key: 'available_units',
        label: tr('Units available'),
        display: tr('Not found'),
        raw: null,
        unit: 'count',
        status: 'missing',
        detail: sources.some((s) => s.category === 'stock-list') ? tr('{item} is not in any active stock list.', { item: item.identifier }) : tr('No stock list is available to this case.'),
      });
      missing.push(tr('Stock for {item}', { item: item.identifier }));
    } else {
      const stockColumn = findColumn(stockHit.source.columns, STOCK_COLUMNS);
      available = stockColumn ? parseCount(stockHit.row.cells[stockColumn] ?? '') : null;
      const evidence = stockColumn ? [rowEvidence(stockHit, stockColumn)] : [];
      facts.push(
        available === null
          ? { key: 'available_units', label: tr('Units available'), display: tr('Unreadable'), raw: null, unit: 'count', status: 'missing', detail: tr('The stock value is not a whole number.'), evidence }
          : { key: 'available_units', label: tr('Units available'), display: String(available), raw: String(available), unit: 'count', status: 'verified', detail: stockHit.source.effectiveDate ? tr('As of {date}', { date: stockHit.source.effectiveDate }) : null, evidence },
      );
      if (available !== null) findings.push(tr('Found {n} units in {file}, row {row}.', { n: available, file: stockHit.source.filename, row: stockHit.row.rowNo }));

      if (available !== null && quantity !== null) {
        const shortage = Math.max(0, quantity - available);
        facts.push({
          key: 'shortage',
          label: tr('Shortage'),
          display: String(shortage),
          raw: String(shortage),
          unit: 'count',
          status: 'computed',
          detail: shortage > 0 ? tr('{requested} requested \u2212 {available} available, calculated by Deskfolk', { requested: quantity, available }) : tr('The full quantity is in stock.'),
          evidence,
        });
      }

      const deliveryColumn = findColumn(stockHit.source.columns, DELIVERY_COLUMNS);
      const delivery = deliveryColumn ? (stockHit.row.cells[deliveryColumn] ?? '').trim() : '';
      if (delivery && /^\d{4}-\d{2}-\d{2}$/.test(delivery) && deliveryColumn) {
        facts.push({ key: 'confirmed_delivery', label: tr('Confirmed delivery date'), display: delivery, raw: delivery, unit: 'date', status: 'verified', evidence: [rowEvidence(stockHit, deliveryColumn)] });
      } else {
        facts.push({
          key: 'confirmed_delivery',
          label: tr('Confirmed delivery date'),
          display: tr('Unknown'),
          raw: null,
          unit: 'date',
          status: 'missing',
          detail: deliveryColumn ? tr('The delivery date for {item} is empty in the stock list.', { item: item.identifier }) : tr('The stock list has no delivery date column.'),
          evidence: deliveryColumn ? [{ ...rowEvidence(stockHit, deliveryColumn), quote: '(empty)' }] : [],
        });
        missing.push(tr('A confirmed delivery date for {item}', { item: item.identifier }));
      }
    }

    if (understanding.deadlineText) {
      facts.push({ key: 'deadline', label: tr('Client\u2019s deadline'), display: understanding.deadlineText, raw: understanding.deadlineText, unit: 'text', status: 'stated', evidence: messageEvidence(understanding.deadlineText) });
    }

    // --- follow-up questions from the client's latest reply --------------
    if (reply) {
      if (reply.asks.includes('partial-shipment-cost') && unitPrice && available !== null && quantity !== null) {
        const units = Math.min(available, quantity);
        const first = multiply(unitPrice, units);
        facts.push({ key: 'first_shipment_units', label: tr('First shipment'), display: String(units), raw: String(units), unit: 'count', status: 'computed', detail: tr('Units available now') });
        facts.push({
          key: 'first_shipment_subtotal',
          label: tr('First shipment subtotal (excluding VAT)'),
          display: formatMoney(first),
          raw: String(first.minor),
          unit: 'money',
          currency: first.currency,
          status: 'computed',
          detail: tr('{quantity} \u00d7 {price}, calculated by Deskfolk', { quantity: units, price: formatMoney(unitPrice) }),
        });
      }
      if (reply.asks.includes('shipping-cost')) {
        const rates = sources.filter((s) => s.category === 'shipping-rates');
        facts.push({
          key: 'shipping_cost',
          label: tr('Shipping cost'),
          display: tr('Unknown'),
          raw: null,
          unit: 'money',
          status: 'missing',
          detail: rates.length > 0 ? tr('A shipping rate source exists, but the rate for this shipment must be confirmed.') : tr('No shipping rate source is available.'),
        });
        missing.push('The shipping cost for the first shipment');
      }
    }

    return { facts, missing, openConflicts, findings, companyFromSource: null };
  }

  private order(
    understanding: Understanding,
    sources: ScopedSource[],
    request: Message | null,
    requested: string[],
    foreign: Set<string>,
  ): ResearchOutcome {
    const tr = this.ctx.tr;
    const facts: NewFact[] = [];
    const missing: string[] = [];
    const findings: string[] = [];
    const orderId = understanding.orderIds[0];
    const messageEvidence = (needle: string): NewEvidence[] => (request ? [messageQuote(request, needle)] : []);

    if (!orderId) {
      facts.push({ key: 'order_id', label: tr('Order'), display: tr('Not stated'), raw: null, unit: 'text', status: 'missing', detail: tr('The message does not name an order number.') });
      return { facts, missing: ['Which order is this about?'], openConflicts: [], findings, companyFromSource: null };
    }
    requested.push(orderId);
    const hits = this.lookup(sources, 'order-list', ORDER_COLUMNS, orderId, foreign);
    const similar = lookalikes([...foreign], orderId);
    facts.push({
      key: 'order_id',
      label: tr('Order'),
      display: orderId,
      raw: orderId,
      unit: 'text',
      status: 'stated',
      detail: similar.length > 0 ? tr('Matched exactly. Not the same as {others}.', { others: similar.join(', ') }) : tr('Matched exactly.'),
      evidence: messageEvidence(orderId),
    });

    const hit = hits[0];
    if (!hit) {
      facts.push({
        key: 'order_status',
        label: tr('Order status'),
        display: tr('Not found'),
        raw: null,
        unit: 'text',
        status: 'missing',
        detail: sources.some((s) => s.category === 'order-list') ? tr('{order} is not in any active order list.', { order: orderId }) : tr('No order list is available to this case.'),
      });
      missing.push(tr('The status of {order}', { order: orderId }));
      if (understanding.deadlineText) facts.push({ key: 'deadline', label: tr('Client\u2019s deadline'), display: understanding.deadlineText, raw: understanding.deadlineText, unit: 'text', status: 'stated', evidence: messageEvidence(understanding.deadlineText) });
      return { facts, missing, openConflicts: [], findings, companyFromSource: null };
    }

    const column = (names: string[]) => findColumn(hit.source.columns, names);
    const cell = (names: string[]) => {
      const name = column(names);
      return { name, value: name ? (hit.row.cells[name] ?? '').trim() : '' };
    };
    const company = cell(['company', 'customer', 'client']);
    const boxes = cell(['boxes', 'units', 'quantity', 'qty']);
    const status = cell(['status', 'order_status']);
    const tracking = cell(['tracking_id', 'tracking', 'tracking_number']);
    const delivery = cell(DELIVERY_COLUMNS);
    findings.push(tr('Found {order} in {file}, row {row}.', { order: orderId, file: hit.source.filename, row: hit.row.rowNo }));

    if (company.name && company.value) {
      facts.push({ key: 'company', label: tr('Customer'), display: company.value, raw: company.value, unit: 'text', status: 'verified', evidence: [rowEvidence(hit, company.name)] });
    }
    const boxCount = parseCount(boxes.value);
    if (boxes.name && boxCount !== null) {
      facts.push({ key: 'boxes', label: titleCase(boxes.name), display: String(boxCount), raw: String(boxCount), unit: 'count', status: 'verified', evidence: [rowEvidence(hit, boxes.name)] });
    }
    if (status.name && status.value) {
      facts.push({ key: 'order_status', label: tr('Order status'), display: status.value, raw: status.value.toLowerCase(), unit: 'text', status: 'verified', evidence: [rowEvidence(hit, status.name)] });
    } else {
      facts.push({ key: 'order_status', label: tr('Order status'), display: tr('Unknown'), raw: null, unit: 'text', status: 'missing', detail: tr('The status is empty in the order list.') });
      missing.push(tr('The status of {order}', { order: orderId }));
    }

    const dispatched = DISPATCHED_STATUSES.includes(status.value.toLowerCase()) || tracking.value !== '';
    facts.push(
      dispatched
        ? { key: 'dispatch', label: tr('Dispatch'), display: tracking.value ? tr('Dispatched (tracking {id})', { id: tracking.value }) : tr('Dispatched'), raw: 'dispatched', unit: 'text', status: 'verified', evidence: [rowEvidence(hit, tracking.value && tracking.name ? tracking.name : (status.name ?? ''))] }
        : {
            key: 'dispatch',
            label: tr('Dispatch'),
            display: tr('Not confirmed'),
            raw: null,
            unit: 'text',
            status: 'missing',
            detail: tr('Status is "{status}" and there is no tracking number.', { status: status.value || tr('unknown') }),
            evidence: tracking.name ? [{ ...rowEvidence(hit, tracking.name), quote: '(empty)' }] : [],
          },
    );
    if (!dispatched) missing.push(tr('Dispatch confirmation for {order}', { order: orderId }));

    if (delivery.name && /^\d{4}-\d{2}-\d{2}$/.test(delivery.value)) {
      facts.push({ key: 'confirmed_delivery', label: tr('Confirmed delivery date'), display: delivery.value, raw: delivery.value, unit: 'date', status: 'verified', evidence: [rowEvidence(hit, delivery.name)] });
    } else {
      facts.push({
        key: 'confirmed_delivery',
        label: tr('Confirmed delivery date'),
        display: tr('Unknown'),
        raw: null,
        unit: 'date',
        status: 'missing',
        detail: tr('The delivery date for {order} is empty in the order list.', { order: orderId }),
        evidence: delivery.name ? [{ ...rowEvidence(hit, delivery.name), quote: '(empty)' }] : [],
      });
      missing.push(tr('A confirmed delivery date for {order}', { order: orderId }));
    }
    if (understanding.deadlineText) {
      facts.push({ key: 'deadline', label: tr('Client\u2019s deadline'), display: understanding.deadlineText, raw: understanding.deadlineText, unit: 'text', status: 'stated', evidence: messageEvidence(understanding.deadlineText) });
    }

    return { facts, missing, openConflicts: [], findings, companyFromSource: company.value || null };
  }
}

function statedFacts(understanding: Understanding, request: Message | null, tr: Tr): NewFact[] {
  const facts: NewFact[] = [];
  for (const id of extractIdentifiers(request?.body ?? '').slice(0, 5)) {
    facts.push({ key: `mentioned_${id}`, label: tr('Mentioned'), display: id, raw: id, unit: 'text', status: 'stated', evidence: request ? [messageQuote(request, id)] : [] });
  }
  if (understanding.deadlineText) {
    facts.push({ key: 'deadline', label: tr('Client\u2019s deadline'), display: understanding.deadlineText, raw: understanding.deadlineText, unit: 'text', status: 'stated', evidence: request ? [messageQuote(request, understanding.deadlineText)] : [] });
  }
  return facts;
}

function rowEvidence(hit: Hit, columnName: string): NewEvidence {
  return {
    versionId: hit.source.versionId,
    sheet: hit.row.sheet,
    rowNo: hit.row.rowNo,
    columnName,
    quote: hit.row.cells[columnName] ?? '',
  };
}

function optionEvidence(option: ConflictOption): NewEvidence {
  return { versionId: option.versionId, sheet: option.sheet, rowNo: option.rowNo, columnName: option.columnName, quote: option.display };
}

function messageQuote(message: Message, needle: string): NewEvidence {
  const sentence = message.body.split(/(?<=[.?!])\s+|\n+/).find((s) => s.toLowerCase().includes(needle.toLowerCase()));
  return { messageId: message.id, locator: 'Client message', quote: (sentence ?? needle).trim().slice(0, 400) };
}

function taxLabel(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  if (['excl_vat', 'excl vat', 'excluding vat', 'net'].includes(normalized)) return phrase('excluding VAT');
  if (['incl_vat', 'incl vat', 'including vat', 'gross'].includes(normalized)) return phrase('including VAT');
  return null;
}

function titleCase(text: string): string {
  const spaced = text.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
