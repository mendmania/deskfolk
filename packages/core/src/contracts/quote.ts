import { z } from 'zod';

/** One product a client asked about. A null quantity means the client did not say. */
export const quoteItemSchema = z.strictObject({
  identifier: z.string().trim().min(1).max(40),
  quantity: z.number().int().min(1).max(1_000_000).nullable(),
});
export type QuoteItem = z.infer<typeof quoteItemSchema>;

export const MAX_QUOTE_ITEMS = 20;

/**
 * Facts about the first product of a case have plain keys ("unit_price");
 * those of further products end in "@2", "@3" and so on.
 */
export function productKey(key: string, index: number): string {
  return index === 0 ? key : `${key}@${index + 1}`;
}

export function splitFactKey(key: string): { key: string; product: number } {
  const match = /^(.*)@(\d+)$/.exec(key);
  return match ? { key: match[1] ?? key, product: Number(match[2]) - 1 } : { key, product: 0 };
}

/** Facts that describe one product. Everything else belongs to the case as a whole. */
export const PRODUCT_FACTS = ['item', 'item_label', 'requested_units', 'unit_price', 'tax_basis', 'subtotal', 'available_units', 'shortage', 'confirmed_delivery', 'first_shipment_units', 'first_shipment_subtotal'] as const;

/** The facts of each product, in the order the client named them. */
export function byProduct<F extends { key: string }>(facts: readonly F[]): Partial<Record<(typeof PRODUCT_FACTS)[number], F>>[] {
  const products: Partial<Record<string, F>>[] = [];
  for (const fact of facts) {
    const { key, product } = splitFactKey(fact.key);
    if ((PRODUCT_FACTS as readonly string[]).includes(key)) (products[product] ??= {})[key] = fact;
  }
  return [...products].map((entry) => entry ?? {}).filter((entry) => entry.item !== undefined);
}
