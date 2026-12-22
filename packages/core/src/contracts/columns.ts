import { z } from 'zod';

/** What a spreadsheet column can mean to Deskfolk's lookups. */
export const COLUMN_FIELDS = ['product-code', 'unit-price', 'currency', 'tax-basis', 'available-units', 'delivery-date', 'order-id', 'customer', 'quantity', 'status', 'tracking', 'record-id', 'record-name'] as const;
export type ColumnField = (typeof COLUMN_FIELDS)[number];

export const FILE_CURRENCIES = ['EUR', 'ALL', 'MKD', 'RSD', 'USD', 'CHF', 'GBP'] as const;

export const columnChoiceSchema = z.strictObject({
  /** Null says the file has no such column. */
  columns: z.partialRecord(z.enum(COLUMN_FIELDS), z.string().max(500).nullable()),
  currency: z.enum(FILE_CURRENCIES).nullable(),
  tax: z.enum(['excl', 'incl']).nullable(),
  /** Further columns the employee allows in replies to clients. Everything else stays inside. */
  share: z.array(z.string().max(500)).max(100).default([]),
});
export type ColumnChoice = z.input<typeof columnChoiceSchema>;

/**
 * Whether Deskfolk can use a spreadsheet:
 *  - `none`: not a file it looks things up in;
 *  - `check`: something it needs is unclear, and only the employee can say;
 *  - `recognised`: understood from the names alone;
 *  - `confirmed`: the employee checked it.
 */
export type ColumnStatus = 'none' | 'check' | 'recognised' | 'confirmed';

export interface ColumnOverview {
  status: ColumnStatus;
  /** Every column with a few of its values, so a choice can be checked at a glance, what it says about money,
   *  and whether its name suggests it is not meant for clients. */
  columns: { name: string; samples: string[]; currency: string | null; tax: 'excl' | 'incl' | null; internal: boolean }[];
  fields: { field: ColumnField; required: boolean; column: string | null; state: 'confirmed' | 'recognised' | 'suggested' | 'gone' | 'none' }[];
  /** What the employee chose for the whole file, if anything. */
  currency: string | null;
  tax: 'excl' | 'incl' | null;
  /** Further columns allowed in replies. */
  share: string[];
  /** Set when an earlier file with the same columns was already confirmed. */
  copiedFrom: string | null;
}
