import { z } from 'zod';

const name = z.string().trim().min(1).max(80);
const field = z.string().trim().min(1).max(120);

/** How to get past the first page of a long list. */
export const pagingSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('none') }),
  /** ?page=1&limit=100, until a page comes back empty or short. */
  z.strictObject({ kind: z.literal('page'), param: field, start: z.number().int().min(0).max(1), sizeParam: field.nullable(), size: z.number().int().min(1).max(5000).nullable() }),
  /** Each answer names the address of the next one, for example in "links.next". */
  z.strictObject({ kind: z.literal('next'), path: field }),
]);
export type Paging = z.infer<typeof pagingSchema>;

export const UPDATE_INTERVALS = [0, 15, 60, 240, 1440] as const;

/** A read-only address in one of the company's own systems. Holds no key. */
export const apiSourceSchema = z.strictObject({
  name,
  url: z.string().trim().min(8).max(1000),
  auth: z.enum(['none', 'bearer', 'header']),
  headerName: z.string().trim().regex(/^[A-Za-z0-9-]{1,60}$/).nullable(),
  /** Where the list is in the answer, such as "data.products"; null lets Deskfolk take the longest one. */
  recordPath: z.string().trim().max(200).nullable(),
  paging: pagingSchema,
  /** Minutes between automatic updates. 0: only when the employee asks. */
  everyMinutes: z.number().int().refine((value) => (UPDATE_INTERVALS as readonly number[]).includes(value)),
});
export type ApiSourceInput = z.infer<typeof apiSourceSchema>;

export interface ApiSource extends ApiSourceInput {
  id: string;
  documentId: string;
  /** The server's name, for display. */
  host: string;
  records: number;
  lastTriedAt: string | null;
  lastOkAt: string | null;
  /** Why the last update did not work. The earlier copy stays in use. */
  lastError: string | null;
}

/** What an address answers, before anything is stored. */
export interface ApiSourcePreview {
  records: number;
  /** How many the system says there are, when it says so. */
  total: number | null;
  /** False when there are more records than were read. */
  complete: boolean;
  columns: { name: string; samples: string[] }[];
  recordPath: string;
  lists: { path: string; records: number }[];
  /** A way to read the rest, when the answer shows one. */
  suggestedPaging: Paging | null;
}
