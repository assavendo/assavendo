import { z } from "zod";

export const MAX_LINES = 20;
export const MAX_QTY = 100;

export type CartLine = { p: string; v?: string; q: number };
const lineSchema = z.object({ p: z.string().uuid(), v: z.string().uuid().optional(), q: z.number().int().min(1).max(MAX_QTY) });

/** Ignore malformed cookie entries, merge duplicate lines and cap the number of distinct cart rows. */
export function normalizeCartLines(value: unknown): CartLine[] {
  if (!Array.isArray(value)) return [];
  const merged = new Map<string, CartLine>();
  for (const candidate of value) {
    const parsed = lineSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const line = parsed.data;
    const key = `${line.p}:${line.v ?? ""}`;
    const existing = merged.get(key);
    if (existing) existing.q = Math.min(MAX_QTY, existing.q + line.q);
    else if (merged.size < MAX_LINES) merged.set(key, { ...line });
  }
  return [...merged.values()];
}

/** Maximum quantity for this cart row, accounting for this product's other variants and live stock. */
export function cartQuantityLimit(otherProductQuantity: number, trackStock: boolean, stockQuantity: number | null | undefined): number {
  const productRemainder = Math.max(0, MAX_QTY - Math.max(0, otherProductQuantity));
  const stockRemainder = trackStock ? Math.max(0, stockQuantity ?? 0) : MAX_QTY;
  return Math.min(productRemainder, stockRemainder);
}
