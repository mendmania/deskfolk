import type { ConflictOption, DocumentRow, Message } from '../contracts/domain.ts';
import type { ColumnField } from '../contracts/columns.ts';
import { productKey, splitFactKey, type QuoteItem } from '../contracts/quote.ts';
import { currencyIn, parseCountCell, parseDateCell, parsePriceCell, taxBasisIn, type TaxBasis } from '../domain/cells.ts';
import { isDispatched, orderStatus } from '../domain/columns.ts';
import { extractIdentifiers, findExact, lookalikes, normalizeKey } from '../domain/matching.ts';
import { keysIn, sameCompany } from '../domain/records.ts';
import { formatMoney, multiply, type Money } from '../domain/money.ts';
import { phrase, type Tr } from '../i18n/index.ts';
import type { Understanding } from '../runtime/types.ts';
import type { CaseService } from './cases.ts';
import type { ColleagueNotes } from './colleague-notes.ts';
import type { OfficeContext } from './context.ts';
import type { DocumentService, ScopedSource } from './documents.ts';
import type { FactStore, NewEvidence, NewFact } from './facts.ts';

const TAX_LABEL: Record<TaxBasis, string> = { excl: phrase('excluding VAT'), incl: phrase('including VAT') };

/** More rows than this for one name is a question, not an answer. */
const MAX_ROWS_PER_KEY = 3;
const MAX_RECORDS = 6;
/** Keeps the keys of an order's columns apart from those of products and tables. */
const ORDER_GROUP = 90;

interface PricedProduct {
  unit: Money;
  tax: TaxBasis | null;
  taxNote: string | null;
}

type TableRecord = { state: 'found'; name: string; hit: Hit } | { state: 'withheld'; name: string; reason: string };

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
    private readonly notes: ColleagueNotes,
  ) {}

  /** Recomputes the facts of a case from its current sources and stores them. */
  run(caseId: string): ResearchOutcome {
    const summary = this.cases.get(caseId);
    const context = this.cases.context(caseId);
    const understanding = context.understanding;
    // Real lists are never mixed into a made-up example, nor sent to an AI because of one.
    const { sources, refused } = this.documents.sourcesForCase(caseId, summary.clientId, { attachedOnly: context.example !== undefined });
    const request = this.requestMessage(caseId, context.understoodMessageId);

    const client = summary.clientName;
    let outcome = emptyOutcome();
    const requested: string[] = [];
    const foreign = new Set<string>();

    if (understanding && summary.workflow === 'quote-reply') {
      outcome = this.quote(caseId, understanding, context.latestReply ?? null, sources, request, requested, foreign);
    } else if (understanding && summary.workflow === 'order-status-reply') {
      outcome = this.order(understanding, sources, request, requested, foreign, client);
    } else if (understanding) {
      outcome = this.general(caseId, understanding, context.latestReply ?? null, sources, request, requested, foreign, client);
    }

    for (const filename of refused) {
      outcome.findings.push(this.ctx.tr('Skipped {file}: it belongs to a different client.', { file: filename }));
    }

    const fromColleagues = this.notes.factsFor(caseId);
    const answered = new Set(fromColleagues.answers.values());
    if (answered.size > 0) {
      outcome.facts = outcome.facts.filter((fact) => fact.status !== 'missing' || !answered.has(fact.key));
      outcome.missing = outcome.facts.filter((fact) => fact.status === 'missing').map((fact) => fact.label);
    }
    outcome.facts.push(...fromColleagues.facts);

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

  /**
   * Rows whose key matches exactly, from sources of the given kinds that have both the key and the value.
   * A price list may also hold stock, and the other way round, so the columns decide, not the label alone.
   */
  private lookup(sources: ScopedSource[], kinds: ScopedSource['category'][], keyField: ColumnField, valueField: ColumnField, wanted: string, seen: Set<string>): Hit[] {
    const hits: Hit[] = [];
    for (const source of sources.filter((s) => kinds.includes(s.category))) {
      const keyColumn = source.reading.fields[keyField].use;
      if (!keyColumn || !source.reading.fields[valueField].use) continue;
      const rows = this.documents.rows(source.versionId);
      for (const row of rows) {
        const key = row.cells[keyColumn];
        if (key) seen.add(key.trim().toUpperCase());
      }
      for (const row of findExact(rows, (r) => r.cells[keyColumn], wanted)) hits.push({ source, row });
    }
    return hits;
  }

  /** Why a value was not found: no such list, a list nobody has explained yet, or simply not in it. */
  private notFound(sources: ScopedSource[], kind: ScopedSource['category'], fields: ColumnField[], notListed: string, noList: string): string {
    const tr = this.ctx.tr;
    const unclear = sources.find((s) => s.category === kind && fields.some((field) => s.reading.fields[field].use === null));
    if (unclear) return tr('Deskfolk is not sure what the columns of {file} mean. Check them in the Library.', { file: unclear.filename });
    if (sources.some((s) => s.category === kind)) return notListed;
    const other = sources.find((s) => fields.every((field) => s.reading.fields[field].column !== null) && fields.some((field) => s.reading.fields[field].state === 'suggested'));
    return other ? tr('{file} may contain this. Check what its columns mean in the Library.', { file: other.filename }) : noList;
  }

  private deliveryDate(hit: Hit): { column: string | null; written: string; date: string | null } {
    const column = hit.source.reading.fields['delivery-date'].use;
    const written = column ? (hit.row.cells[column] ?? '').trim() : '';
    if (!column || !written) return { column, written, date: null };
    const others = this.documents.rows(hit.source.versionId).map((row) => row.cells[column] ?? '');
    return { column, written, date: parseDateCell(written, others) };
  }

  /** Unit price, VAT and subtotal of one product, with any disagreement between price lists left to the employee. */
  private priceOf(caseId: string, identifier: string, quantity: number | null, sources: ScopedSource[], hits: Hit[], { facts, missing, findings, openConflicts }: ResearchOutcome): { unitPrice: Money | null; tax: TaxBasis | null; taxNote: string | null } {
    const tr = this.ctx.tr;
    const item = { identifier };
    const priceOptions: (ConflictOption & { money: Money; tax: TaxBasis | null })[] = [];
    let unusable: string | null = null;
    for (const hit of hits) {
      const { fields, currency, tax } = hit.source.reading;
      const priceColumn = fields['unit-price'].use ?? '';
      const written = hit.row.cells[priceColumn] ?? '';
      const stated = fields.currency.use ? (hit.row.cells[fields.currency.use] ?? '').trim().toUpperCase() : '';
      const money = parsePriceCell(written, stated || currency);
      if (!money) {
        const where = { file: hit.source.filename, row: hit.row.rowNo, value: written || '(empty)' };
        const readable = parsePriceCell(written, 'EUR') !== null;
        unusable = readable
          ? tr('The price in {file}, row {row} has no currency. Choose it in the Library.', where)
          : tr('The price in {file}, row {row} is "{value}", which cannot be read safely.', where);
        continue;
      }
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
        tax: (fields['tax-basis'].use ? taxBasisIn(hit.row.cells[fields['tax-basis'].use] ?? '') : null) ?? tax,
      });
    }
    const settledPrice = this.facts.settle(
      caseId,
      `unit_price:${normalizeKey(item.identifier)}`,
      tr('the unit price of {item}', { item: item.identifier }),
      priceOptions.map(({ money: _m, tax: _t, ...option }) => option),
    );

    let unitPrice: Money | null = null;
    let taxNote: string | null = null;
    let tax: TaxBasis | null = null;
    if (settledPrice.state === 'none') {
      facts.push({
        key: 'unit_price',
        label: tr('Unit price'),
        display: tr('Not found'),
        raw: null,
        unit: 'money',
        status: 'missing',
        detail:
          unusable ??
          this.notFound(sources, 'price-list', ['product-code', 'unit-price'], tr('{item} is not in any active price list.', { item: item.identifier }), tr('No price list is available to this case.')),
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
      tax = chosen?.tax ?? null;
      taxNote = tax ? tr(TAX_LABEL[tax]) : null;
      const decided = settledPrice.state === 'resolved' ? tr('You chose this value when sources disagreed.') : null;
      facts.push({
        key: 'unit_price',
        label: tr('Unit price'),
        display: settledPrice.option.display,
        raw: unitPrice ? String(unitPrice.minor) : null,
        unit: 'money',
        currency: unitPrice?.currency ?? null,
        status: 'verified',
        detail: [taxNote, decided].filter(Boolean).join(' \u00b7 ') || null,
        evidence: [optionEvidence(settledPrice.option)],
      });
      facts.push(
        chosen?.tax
          ? { key: 'tax_basis', label: tr('VAT'), display: tr(TAX_LABEL[chosen.tax]), raw: chosen.tax, unit: 'text', status: 'verified', evidence: [optionEvidence(settledPrice.option)] }
          : { key: 'tax_basis', label: tr('VAT'), display: tr('Not stated'), raw: null, unit: 'text', status: 'missing', detail: tr('{file} does not say whether prices include VAT. Choose it in the Library.', { file: settledPrice.option.filename }) },
      );
      findings.push(tr('Found the unit price in {file}, row {row}.', { file: settledPrice.option.filename, row: settledPrice.option.rowNo }));
    }

    if (unitPrice && quantity !== null) {
      const subtotal = multiply(unitPrice, quantity);
      facts.push({
        key: 'subtotal',
        label: taxNote ? tr('Subtotal ({tax})', { tax: taxNote }) : tr('Subtotal'),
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
    return { unitPrice, tax, taxNote };
  }

  /** Units in stock, the shortage against what was asked for, and a confirmed delivery date. */
  private stockOf(identifier: string, quantity: number | null, sources: ScopedSource[], hits: Hit[], { facts, missing, findings }: ResearchOutcome): number | null {
    const tr = this.ctx.tr;
    const item = { identifier };
    const stockHit = hits[0];
    let available: number | null = null;
    if (!stockHit) {
      facts.push({
        key: 'available_units',
        label: tr('Units available'),
        display: tr('Not found'),
        raw: null,
        unit: 'count',
        status: 'missing',
        detail: this.notFound(sources, 'stock-list', ['product-code', 'available-units'], tr('{item} is not in any active stock list.', { item: item.identifier }), tr('No stock list is available to this case.')),
      });
      missing.push(tr('Stock for {item}', { item: item.identifier }));
    } else {
      const stockColumn = stockHit.source.reading.fields['available-units'].use ?? '';
      available = parseCountCell(stockHit.row.cells[stockColumn] ?? '');
      const evidence = [rowEvidence(stockHit, stockColumn)];
      facts.push(
        available === null
          ? { key: 'available_units', label: tr('Units available'), display: tr('Unreadable'), raw: null, unit: 'count', status: 'missing', detail: tr('The stock value is "{value}", which cannot be read safely as a whole number.', { value: stockHit.row.cells[stockColumn] || '(empty)' }), evidence }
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

      const delivery = this.deliveryDate(stockHit);
      if (delivery.date && delivery.column) {
        facts.push({ key: 'confirmed_delivery', label: tr('Confirmed delivery date'), display: delivery.date, raw: delivery.date, unit: 'date', status: 'verified', evidence: [rowEvidence(stockHit, delivery.column)] });
      } else {
        facts.push({
          key: 'confirmed_delivery',
          label: tr('Confirmed delivery date'),
          display: tr('Unknown'),
          raw: null,
          unit: 'date',
          status: 'missing',
          detail: !delivery.column
            ? tr('The stock list has no delivery date column.')
            : delivery.written
              ? tr('The delivery date is written as "{value}", which cannot be read safely.', { value: delivery.written })
              : tr('The delivery date for {item} is empty in the stock list.', { item: item.identifier }),
          evidence: delivery.column ? [{ ...rowEvidence(stockHit, delivery.column), quote: delivery.written || '(empty)' }] : [],
        });
        missing.push(tr('A confirmed delivery date for {item}', { item: item.identifier }));
      }
    }
    return available;
  }

  /** The columns the employee allowed in replies, from one row. Nothing else in the row leaves the file. */
  private sharedFacts(hit: Hit, name: string, group: number): NewFact[] {
    const { source, row } = hit;
    return source.reading.share.flatMap((column, index) => {
      const written = (row.cells[column] ?? '').trim();
      if (!written) return [];
      return [{ key: `record:${group}:${index}`, label: `${column} (${name})`, status: 'verified' as const, evidence: [rowEvidence(hit, column)], ...this.valueOf(source, column, written) }];
    });
  }

  /** Amounts, dates and counts are recognised as such, so the draft can be checked against them. */
  private valueOf(source: ScopedSource, column: string, written: string): Pick<NewFact, 'display' | 'raw' | 'unit' | 'currency'> {
    const money = parsePriceCell(written, currencyIn(column));
    if (money) return { display: formatMoney(money), raw: String(money.minor), unit: 'money', currency: money.currency };
    const date = parseDateCell(written) ?? (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}/.test(written) ? parseDateCell(written, this.documents.rows(source.versionId).map((row) => row.cells[column] ?? '')) : null);
    if (date) return { display: date, raw: date, unit: 'date' };
    if (/^\d{1,9}$/.test(written)) return { display: written, raw: written, unit: 'count' };
    return { display: written.slice(0, 300), raw: written.slice(0, 300), unit: 'text' };
  }

  /**
   * What the lists say about one product. With several products in a case,
   * each keeps its own keys and names itself in every label.
   */
  private product(caseId: string, item: QuoteItem, index: number, several: boolean, sources: ScopedSource[], foreign: Set<string>): ResearchOutcome & { price: PricedProduct | null; available: number | null } {
    const own = emptyOutcome();
    const priceHits = this.lookup(sources, ['price-list', 'stock-list'], 'product-code', 'unit-price', item.identifier, foreign);
    const stockHits = this.lookup(sources, ['stock-list', 'price-list'], 'product-code', 'available-units', item.identifier, foreign);
    const { unitPrice, tax, taxNote } = this.priceOf(caseId, item.identifier, item.quantity, sources, priceHits, own);
    const available = this.stockOf(item.identifier, item.quantity, sources, stockHits, own);
    const facts = own.facts.map((fact) => forProduct(fact, item.identifier, index, several));
    facts.push(...[priceHits[0], stockHits[0]].flatMap((hit, side) => (hit ? this.sharedFacts(hit, item.identifier, index * 2 + side) : [])));
    return { ...own, facts, price: unitPrice ? { unit: unitPrice, tax, taxNote } : null, available };
  }

  private quote(caseId: string, understanding: Understanding, reply: Understanding | null, sources: ScopedSource[], request: Message | null, requested: string[], foreign: Set<string>): ResearchOutcome {
    const tr = this.ctx.tr;
    const outcome = emptyOutcome();
    const { facts, missing, findings, openConflicts } = outcome;
    const messageEvidence = (needle: string): NewEvidence[] => (request ? [messageQuote(request, needle)] : []);
    const { items, corrected, latest } = this.quoteItems(caseId, understanding, reply);

    if (items.length === 0) {
      facts.push({ key: 'item', label: tr('Product'), display: tr('Not stated'), raw: null, unit: 'text', status: 'missing', detail: tr('The message does not name a product code. Add the products yourself.') });
      return { ...outcome, missing: ['Which product is the client asking about?'] };
    }
    requested.push(...items.map((item) => item.identifier));
    const several = items.length > 1;

    const products = items.map((item, index) => {
      const found = this.product(caseId, item, index, several, sources, foreign);
      const similar = lookalikes([...foreign], item.identifier).filter((other) => !items.some((entry) => normalizeKey(entry.identifier) === normalizeKey(other)));
      const said = corrected ? tr('Entered by you.') : null;
      const add = (fact: NewFact) => facts.push(forProduct(fact, item.identifier, index, several));
      add({
        key: 'item',
        label: tr('Product'),
        display: item.identifier,
        raw: item.identifier,
        unit: 'text',
        status: 'stated',
        detail: [said, similar.length > 0 ? tr('Matched exactly. Not the same as {others}.', { others: similar.join(', ') }) : tr('Matched exactly.')].filter(Boolean).join(' '),
        evidence: corrected ? [] : messageEvidence(item.identifier),
      });
      if (item.label) add({ key: 'item_label', label: tr('Described as'), display: item.label, raw: item.label, unit: 'text', status: 'stated', evidence: messageEvidence(item.label) });
      add(
        item.quantity === null
          ? { key: 'requested_units', label: tr('Requested units'), display: tr('Not stated'), raw: null, unit: 'count', status: 'missing', detail: item.quantities.length > 1 ? tr('The message gives several quantities: {list}. Choose one.', { list: item.quantities.join(', ') }) : tr('The message does not give a quantity.') }
          : { key: 'requested_units', label: tr('Requested units'), display: String(item.quantity), raw: String(item.quantity), unit: 'count', status: 'stated', detail: said, evidence: corrected ? [] : messageEvidence(String(item.quantity)) },
      );
      if (item.quantity === null) missing.push(several ? tr('How many units of {item}', { item: item.identifier }) : 'How many units does the client need?');
      facts.push(...found.facts);
      missing.push(...found.missing);
      findings.push(...found.findings);
      openConflicts.push(...found.openConflicts);
      return { ...found, item };
    });
    if (several) facts.push(this.totalOf('quote_total', tr('Total'), products.map(({ price, item }) => ({ price, units: item.quantity }))));

    // Whoever read the message, a code that is written in it must not get lost.
    const text = `${request?.subject ?? ''}\n${request?.body ?? ''}`;
    const listed = new Set([...items.map((item) => item.identifier), ...understanding.orderIds].map(normalizeKey));
    const written = [...this.named(sources, ['price-list', 'stock-list'], 'product-code', 'code', text, []).map((entry) => entry.written), ...extractIdentifiers(text)];
    const unread = corrected ? [] : [...new Map(written.map((code) => [normalizeKey(code), code])).entries()].filter(([key]) => !listed.has(key)).map(([, code]) => code);
    if (unread.length > 0) {
      facts.push({ key: 'unread_items', label: tr('Also named in the message'), display: unread.join(', '), raw: null, unit: 'text', status: 'missing', detail: tr('It was not read as part of the request. If the client wants it, add it with "Change products".'), evidence: messageEvidence(unread[0] ?? '') });
      missing.push(tr('Whether the client also wants {items}', { items: unread.join(', ') }));
    }
    if (latest) {
      facts.push({ key: 'changed_items', label: tr('Latest message mentions'), display: latest, raw: null, unit: 'text', status: 'missing', detail: tr('This quote still uses the products above. Change them if the client changed the request.') });
      missing.push(tr('Whether the client changed the request: {items}', { items: latest }));
    }
    if (understanding.deadlineText) {
      facts.push({ key: 'deadline', label: tr('Client\u2019s deadline'), display: understanding.deadlineText, raw: understanding.deadlineText, unit: 'text', status: 'stated', evidence: messageEvidence(understanding.deadlineText) });
    }

    // --- follow-up questions from the client's latest reply --------------
    if (reply?.asks.includes('partial-shipment-cost')) {
      const shipments = products.map(({ price, available, item }) => ({ price, units: available !== null && item.quantity !== null ? Math.min(available, item.quantity) : null }));
      shipments.forEach(({ price, units }, index) => {
        if (!price || units === null) return;
        const first = multiply(price.unit, units);
        const add = (fact: NewFact) => facts.push(forProduct(fact, items[index]?.identifier ?? '', index, several));
        add({ key: 'first_shipment_units', label: tr('First shipment'), display: String(units), raw: String(units), unit: 'count', status: 'computed', detail: tr('Units available now') });
        add({
          key: 'first_shipment_subtotal',
          label: price.taxNote ? tr('First shipment subtotal ({tax})', { tax: price.taxNote }) : tr('First shipment subtotal'),
          display: formatMoney(first),
          raw: String(first.minor),
          unit: 'money',
          currency: first.currency,
          status: 'computed',
          detail: tr('{quantity} \u00d7 {price}, calculated by Deskfolk', { quantity: units, price: formatMoney(price.unit) }),
        });
      });
      if (several) facts.push(this.totalOf('first_shipment_total', tr('First shipment total'), shipments));
    }
    if (reply?.asks.includes('shipping-cost')) {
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
    return outcome;
  }

  /** The products to quote: as the employee corrected them, or as the message was read, each product once. */
  private quoteItems(caseId: string, understanding: Understanding, reply: Understanding | null) {
    const context = this.cases.context(caseId);
    const merged = new Map<string, { identifier: string; label: string | null; quantities: number[] }>();
    for (const item of understanding.items) {
      const key = normalizeKey(item.identifier);
      const entry = merged.get(key) ?? { identifier: item.identifier, label: null, quantities: [] };
      entry.label ??= item.label;
      if (item.quantity !== null && item.quantity > 0 && !entry.quantities.includes(item.quantity)) entry.quantities.push(item.quantity);
      merged.set(key, entry);
    }
    const read = [...merged.values()].map((item) => ({ ...item, quantity: item.quantities.length === 1 ? (item.quantities[0] ?? null) : null }));
    const items = context.items ? context.items.map((item) => ({ ...item, label: null, quantities: [] as number[] })) : read;

    // A later message may ask for something else. That is for the employee to decide, not for Deskfolk to assume.
    const seen = context.items !== undefined && context.itemsMessageId === (context.latestReplyMessageId ?? null);
    const changed = (seen ? [] : (reply?.items ?? [])).filter((item) => {
      const current = items.find((entry) => normalizeKey(entry.identifier) === normalizeKey(item.identifier));
      return !current || (item.quantity !== null && item.quantity !== current.quantity);
    });
    const latest = changed.map((item) => [item.quantity, item.identifier].filter((part) => part !== null).join(' ')).join(', ');
    return { items, corrected: context.items !== undefined, latest: latest || null };
  }

  /** A sum only when nothing is missing and everything is in one currency on one VAT basis. Otherwise it says why not. */
  private totalOf(key: string, label: string, lines: { price: PricedProduct | null; units: number | null }[]): NewFact {
    const tr = this.ctx.tr;
    const none = (detail: string): NewFact => ({ key, label, display: tr('Not calculated'), raw: null, unit: 'money', status: 'missing', detail });
    const complete = lines.flatMap(({ price, units }) => (price && units !== null ? [{ price, units }] : []));
    const [first] = complete;
    if (!first || complete.length < lines.length) return none(tr('Not every product has a price and a quantity yet.'));
    if (complete.some(({ price }) => price.unit.currency !== first.price.unit.currency)) return none(tr('The prices are in different currencies.'));
    if (complete.some(({ price }) => price.tax !== first.price.tax)) return none(tr('Some prices include VAT and others do not, or do not say.'));
    const minor = complete.reduce((sum, { price, units }) => sum + multiply(price.unit, units).minor, 0);
    if (!Number.isSafeInteger(minor)) return none(tr('The amount is too large to calculate safely.'));
    const total = { minor, currency: first.price.unit.currency };
    const { taxNote } = first.price;
    return { key, label: taxNote ? `${label} (${taxNote})` : label, display: formatMoney(total), raw: String(minor), unit: 'money', currency: total.currency, status: 'computed', detail: tr('Sum of {n} products, calculated by Deskfolk', { n: complete.length }) };
  }

  private order(
    understanding: Understanding,
    sources: ScopedSource[],
    request: Message | null,
    requested: string[],
    foreign: Set<string>,
    client: string | null,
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
    const hits = this.lookup(sources, ['order-list'], 'order-id', 'order-id', orderId, foreign);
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
        detail: this.notFound(sources, 'order-list', ['order-id'], tr('{order} is not in any active order list.', { order: orderId }), tr('No order list is available to this case.')),
      });
      missing.push(tr('The status of {order}', { order: orderId }));
      if (understanding.deadlineText) facts.push({ key: 'deadline', label: tr('Client\u2019s deadline'), display: understanding.deadlineText, raw: understanding.deadlineText, unit: 'text', status: 'stated', evidence: messageEvidence(understanding.deadlineText) });
      return { facts, missing, openConflicts: [], findings, companyFromSource: null };
    }

    const cell = (field: ColumnField) => {
      const name = hit.source.reading.fields[field].use;
      return { name, value: name ? (hit.row.cells[name] ?? '').trim() : '' };
    };
    const company = cell('customer');
    if (client && company.value && !sameCompany(company.value, client)) {
      facts.push({ key: 'order_status', label: tr('Order status'), display: tr('Not used'), raw: null, unit: 'text', status: 'missing', ...this.belongsToOther(hit, company.value, client) });
      missing.push(tr('Whether {record} belongs to this client', { record: orderId }));
      return { facts, missing, openConflicts: [], findings, companyFromSource: null };
    }
    const boxes = cell('quantity');
    const status = cell('status');
    const tracking = cell('tracking');
    const delivery = this.deliveryDate(hit);
    findings.push(tr('Found {order} in {file}, row {row}.', { order: orderId, file: hit.source.filename, row: hit.row.rowNo }));

    if (company.name && company.value) {
      facts.push({ key: 'company', label: tr('Customer'), display: company.value, raw: company.value, unit: 'text', status: 'verified', evidence: [rowEvidence(hit, company.name)] });
    }
    const boxCount = parseCountCell(boxes.value);
    if (boxes.name && boxCount !== null) {
      facts.push({ key: 'boxes', label: titleCase(boxes.name), display: String(boxCount), raw: String(boxCount), unit: 'count', status: 'verified', evidence: [rowEvidence(hit, boxes.name)] });
    }
    if (status.name && status.value) {
      facts.push({ key: 'order_status', label: tr('Order status'), display: status.value, raw: orderStatus(status.value) ?? status.value.toLowerCase(), unit: 'text', status: 'verified', evidence: [rowEvidence(hit, status.name)] });
    } else {
      facts.push({ key: 'order_status', label: tr('Order status'), display: tr('Unknown'), raw: null, unit: 'text', status: 'missing', detail: status.name ? tr('The status is empty in the order list.') : this.notFound(sources, 'order-list', ['status'], '', tr('The order list has no status column.')) });
      missing.push(tr('The status of {order}', { order: orderId }));
    }

    const dispatched = isDispatched(status.value) || tracking.value !== '';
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

    if (delivery.column && delivery.date) {
      facts.push({ key: 'confirmed_delivery', label: tr('Confirmed delivery date'), display: delivery.date, raw: delivery.date, unit: 'date', status: 'verified', evidence: [rowEvidence(hit, delivery.column)] });
    } else {
      facts.push({
        key: 'confirmed_delivery',
        label: tr('Confirmed delivery date'),
        display: tr('Unknown'),
        raw: null,
        unit: 'date',
        status: 'missing',
        detail: !delivery.column
          ? tr('The order list has no delivery date column.')
          : delivery.written
            ? tr('The delivery date is written as "{value}", which cannot be read safely.', { value: delivery.written })
            : tr('The delivery date for {order} is empty in the order list.', { order: orderId }),
        evidence: delivery.column ? [{ ...rowEvidence(hit, delivery.column), quote: delivery.written || '(empty)' }] : [],
      });
      missing.push(tr('A confirmed delivery date for {order}', { order: orderId }));
    }
    if (understanding.deadlineText) {
      facts.push({ key: 'deadline', label: tr('Client\u2019s deadline'), display: understanding.deadlineText, raw: understanding.deadlineText, unit: 'text', status: 'stated', evidence: messageEvidence(understanding.deadlineText) });
    }

    facts.push(...this.sharedFacts(hit, orderId, ORDER_GROUP));
    return { facts, missing, openConflicts: [], findings, companyFromSource: company.value || null };
  }

  private belongsToOther(hit: Hit, owner: string, client: string): Pick<NewFact, 'detail'> {
    return { detail: this.ctx.tr('Row {row} of {file} belongs to {owner}, not to {client}. Nothing from it was used.', { row: hit.row.rowNo, file: hit.source.filename, owner, client }) };
  }

  /**
   * Any other message: finds the rows it names, in every file the employee has
   * explained, and uses only what those files allow in replies.
   */
  private general(caseId: string, understanding: Understanding, latest: Understanding | null, sources: ScopedSource[], request: Message | null, requested: string[], foreign: Set<string>, client: string | null): ResearchOutcome {
    const tr = this.ctx.tr;
    const outcome = emptyOutcome();
    const { facts, missing, findings } = outcome;
    const text = this.cases.messages(caseId).filter((m) => m.direction === 'inbound').map((m) => `${m.subject ?? ''}\n${m.body}`).join('\n');
    const named = [understanding, latest].flatMap((reading) => (reading ? [...reading.items.map((item) => item.identifier), ...reading.orderIds] : []));

    // Orders and products first: they have their own rules for prices, stock and dates.
    const [order] = this.named(sources, ['order-list'], 'order-id', 'code', text, named);
    if (order) {
      const found = this.order({ ...understanding, orderIds: [order.written], deadlineText: null }, sources, request, requested, foreign, client);
      facts.push(...found.facts);
      missing.push(...found.missing);
      findings.push(...found.findings);
    }
    const products = this.named(sources, ['price-list', 'stock-list'], 'product-code', 'code', text, named).slice(0, MAX_RECORDS);
    products.forEach(({ written }, index) => {
      requested.push(written);
      const about = this.product(caseId, { identifier: written, quantity: null }, index, products.length > 1, sources, foreign);
      facts.push(forProduct({ key: 'item', label: tr('Product'), display: written, raw: written, unit: 'text', status: 'stated', evidence: request ? [messageQuote(request, written)] : [] }, written, index, products.length > 1));
      // Nobody asked for a quote, so what the lists do not say is not a gap in the answer.
      facts.push(...about.facts.filter((fact) => fact.status !== 'missing' || (splitFactKey(fact.key).key === 'tax_basis' && about.price !== null)));
      findings.push(...about.findings);
      outcome.openConflicts.push(...about.openConflicts);
    });

    this.tableRecords(sources, text, named, client).forEach((record, index) => {
      const group = MAX_RECORDS * 2 + index;
      if (record.state === 'found') {
        requested.push(record.name);
        facts.push(...this.sharedFacts(record.hit, record.name, group));
        findings.push(tr('Found {record} in {file}, row {row}.', { record: record.name, file: record.hit.source.filename, row: record.hit.row.rowNo }));
      } else {
        facts.push({ key: `record:${group}`, label: record.name, display: tr('Not used'), raw: null, unit: 'text', status: 'missing', detail: record.reason });
        missing.push(record.name);
      }
    });

    const known = new Set(requested.map(normalizeKey));
    facts.push(...statedFacts(understanding, request, tr).filter((fact) => !fact.key.startsWith('mentioned_') || !known.has(normalizeKey(fact.display))));
    return outcome;
  }

  /** Codes or names from these files that the text mentions, without repeats. */
  private named(sources: ScopedSource[], kinds: ScopedSource['category'][], field: ColumnField, kind: 'code' | 'name', text: string, certain: string[]): { written: string }[] {
    const found = new Map<string, { written: string }>();
    for (const source of sources.filter((s) => kinds.includes(s.category))) {
      const column = source.reading.fields[field].use;
      if (!column) continue;
      for (const match of keysIn(text, this.documents.keyIndex(source.versionId, column), kind, certain)) found.set(normalizeKey(match.written), { written: match.written });
    }
    return [...found.values()];
  }

  /**
   * Rows of explained tables the text names by code or name; when it names
   * none, the client's own rows. A row that says it belongs to somebody else,
   * or to nobody, is reported to the employee and never used.
   */
  private tableRecords(sources: ScopedSource[], text: string, certain: string[], client: string | null): TableRecord[] {
    const tr = this.ctx.tr;
    const records: TableRecord[] = [];
    const tables = sources.filter((source) => source.category === 'data-table' && isExplained(source));
    for (const source of tables) {
      const { fields } = source.reading;
      const seen = new Set<number>();
      for (const [column, kind] of [[fields['record-id'].use, 'code'], [fields['record-name'].use, 'name']] as const) {
        if (!column) continue;
        for (const match of keysIn(text, this.documents.keyIndex(source.versionId, column), kind, certain)) {
          const ids = match.ids.filter((id) => !seen.has(id));
          ids.forEach((id) => seen.add(id));
          records.push(...this.admit(source, ids, match.written, client));
        }
      }
    }
    if (records.length > 0 || !client) return records.slice(0, MAX_RECORDS);
    for (const source of tables) {
      const own = this.rowsOfClient(source, client);
      if (own.length > 0 && own.length <= MAX_ROWS_PER_KEY) records.push(...this.admit(source, own, client, client));
      else if (own.length > 0) records.push({ state: 'withheld', name: source.filename, reason: tr('{n} rows of {file} belong to this client. Ask which one is meant.', { n: own.length, file: source.filename }) });
    }
    return records.slice(0, MAX_RECORDS);
  }

  private rowsOfClient(source: ScopedSource, client: string): readonly number[] {
    const column = source.reading.fields.customer.use ?? source.reading.fields['record-name'].use;
    if (!column) return [];
    const index = this.documents.keyIndex(source.versionId, column);
    return [...index.rows.values()].filter((entry) => sameCompany(entry.written, client)).flatMap((entry) => entry.ids);
  }

  private admit(source: ScopedSource, ids: readonly number[], name: string, client: string | null): TableRecord[] {
    const tr = this.ctx.tr;
    if (ids.length === 0) return [];
    if (ids.length > MAX_ROWS_PER_KEY) return [{ state: 'withheld', name, reason: tr('{n} rows of {file} match "{name}". Ask which one is meant.', { n: ids.length, file: source.filename, name }) }];
    const ownerColumn = source.reading.fields.customer.use;
    return this.documents.rowsById(ids).map((row) => {
      const hit = { source, row };
      const label = ids.length > 1 ? tr('{name}, row {row}', { name, row: row.rowNo }) : name;
      if (!ownerColumn) return { state: 'found', name: label, hit };
      const owner = (row.cells[ownerColumn] ?? '').trim();
      if (!owner) return { state: 'withheld', name: label, reason: tr('Row {row} of {file} does not say which client it belongs to. Nothing from it was used.', { row: row.rowNo, file: source.filename }) };
      if (!client) return { state: 'withheld', name: label, reason: tr('Row {row} of {file} belongs to {owner}. Choose the client of this case first.', { row: row.rowNo, file: source.filename, owner }) };
      if (!sameCompany(owner, client)) return { state: 'withheld', name: label, reason: this.belongsToOther(hit, owner, client).detail ?? '' };
      return { state: 'found', name: label, hit };
    });
  }

  /** The employee's own question, answered from their files without AI. They may see whole rows: it is their library. */
  quickLookup(text: string): { title: string; detail: string }[] {
    const tr = this.ctx.tr;
    const answers: { title: string; detail: string }[] = [];
    for (const source of this.documents.librarySources()) {
      const { fields } = source.reading;
      const keys: [string | null, 'code' | 'name'][] =
        source.category === 'data-table' ? [[fields['record-id'].use, 'code'], [fields['record-name'].use, 'name']] : source.category === 'order-list' ? [[fields['order-id'].use, 'code']] : [[fields['product-code'].use, 'code']];
      if (!['data-table', 'order-list', 'price-list', 'stock-list'].includes(source.category)) continue;
      const seen = new Set<number>();
      for (const [column, kind] of keys) {
        if (!column) continue;
        for (const match of keysIn(text, this.documents.keyIndex(source.versionId, column), kind)) {
          for (const row of this.documents.rowsById(match.ids.filter((id) => !seen.has(id)).slice(0, MAX_ROWS_PER_KEY))) {
            answers.push({
              title: tr('{name} in {file}, row {row}', { name: match.written, file: source.filename, row: row.rowNo }),
              detail: Object.entries(row.cells).filter(([name, value]) => value && name !== column).map(([name, value]) => `${name}: ${value}`).join(' \u00b7 ').slice(0, 600),
            });
          }
          match.ids.forEach((id) => seen.add(id));
        }
      }
    }
    return answers.slice(0, 12);
  }
}

function forProduct(fact: NewFact, identifier: string, index: number, several: boolean): NewFact {
  if (!several) return fact;
  return { ...fact, key: productKey(fact.key, index), label: fact.key === 'item' ? fact.label : `${fact.label} (${identifier})` };
}

function emptyOutcome(): ResearchOutcome {
  return { facts: [], missing: [], openConflicts: [], findings: [], companyFromSource: null };
}

/** The employee has said how to find a row and what may be used from it. */
function isExplained(source: ScopedSource): boolean {
  const { fields, share } = source.reading;
  return share.length > 0 && [fields['record-id'], fields['record-name']].some((field) => field.state === 'confirmed' && field.use !== null);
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

function titleCase(text: string): string {
  const spaced = text.replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
