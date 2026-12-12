export type WholesaleTier = { min_qty: number; discount_percent: number };

/** Parse seller-configured quantity thresholds; invalid values fail closed to retail pricing. */
export function parseWholesaleTiers(value: unknown): WholesaleTier[] {
  if (!Array.isArray(value)) return [];
  const tiers: WholesaleTier[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object") return [];
    const item = candidate as Record<string, unknown>;
    const min_qty = item.min_qty;
    const discount_percent = item.discount_percent;
    if (!Number.isInteger(min_qty) || Number(min_qty) < 2 || Number(min_qty) > 100
      || !Number.isInteger(discount_percent) || Number(discount_percent) < 1 || Number(discount_percent) > 80) return [];
    tiers.push({ min_qty: Number(min_qty), discount_percent: Number(discount_percent) });
  }
  tiers.sort((a, b) => a.min_qty - b.min_qty);
  if (tiers.some((tier, index) => index > 0 && (tier.min_qty === tiers[index - 1].min_qty || tier.discount_percent < tiers[index - 1].discount_percent))) return [];
  return tiers;
}

export function wholesaleTierForQuantity(tiers: unknown, quantity: number): WholesaleTier | null {
  return parseWholesaleTiers(tiers).filter((tier) => tier.min_qty <= quantity).at(-1) ?? null;
}

/** All variants of one product count toward the same tier. Unit price remains integer cents. */
export function wholesaleUnitPrice(basePriceCents: number, discountPercent: number): number {
  if (!Number.isSafeInteger(basePriceCents) || basePriceCents < 0 || !Number.isInteger(discountPercent) || discountPercent < 1 || discountPercent > 80) return basePriceCents;
  return Math.round(basePriceCents * (100 - discountPercent) / 100);
}

/** Admin input syntax: `5:5,10:10` means 5+ units at 5% and 10+ at 10%. */
export function parseWholesaleTierInput(raw: string): WholesaleTier[] | null {
  const input = raw.trim();
  if (!input) return [];
  const tiers: WholesaleTier[] = [];
  for (const part of input.split(",")) {
    const match = part.trim().match(/^(\d{1,3})\s*:\s*(\d{1,2})$/);
    if (!match) return null;
    tiers.push({ min_qty: Number(match[1]), discount_percent: Number(match[2]) });
  }
  const parsed = parseWholesaleTiers(tiers);
  return parsed.length === tiers.length ? parsed : null;
}

export function formatWholesaleTierInput(value: unknown): string {
  return parseWholesaleTiers(value).map(({ min_qty, discount_percent }) => `${min_qty}:${discount_percent}`).join(", ");
}
