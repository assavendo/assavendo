// Panier : stocké dans un cookie httpOnly (identifiants et quantités SEULEMENT). Les prix, le stock et la livraison sont
// toujours recalculés côté serveur et en base au moment de la commande : le cookie ne peut rien imposer.
import { cookies } from "next/headers";
import { z } from "zod";
import { DataUnavailable, fetchStoreProducts } from "./data";
import { isSupabaseConfigured } from "./env";
import { supabasePublic } from "./supabase/server";
import type { Product, Variant } from "./types";
import { wholesaleTierForQuantity, wholesaleUnitPrice } from "./wholesale";

export type CartLine = { p: string; v?: string; q: number };
const NAME = "av_cart", COUNT = "av_cart_n", CHECKOUT = "av_checkout";
export const MAX_LINES = 20, MAX_QTY = 100;
const lineSchema = z.object({ p: z.string().uuid(), v: z.string().uuid().optional(), q: z.number().int().min(1).max(MAX_QTY) });

export async function readCart(): Promise<CartLine[]> {
  const raw = (await cookies()).get(NAME)?.value; if (!raw) return [];
  try { const parsed = z.array(lineSchema).max(MAX_LINES).safeParse(JSON.parse(raw)); return parsed.success ? parsed.data : []; } catch { return []; }
}
/** À appeler uniquement depuis une action serveur ou un gestionnaire de route. */
export async function writeCart(lines: CartLine[]): Promise<void> {
  const store = await cookies();
  store.delete(CHECKOUT); // Un retour Stripe précédent ne doit jamais vider un nouveau panier.
  const base = { sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 };
  if (!lines.length) { store.delete(NAME); store.set(COUNT, "0", { ...base, maxAge: 0 }); return; }
  store.set(NAME, JSON.stringify(lines), { ...base, httpOnly: true });
  store.set(COUNT, String(lines.reduce((s, l) => s + l.q, 0)), base);   // lisible par le menu : aucune donnée sensible
}

export async function rememberCheckout(sessionId: string) {
  (await cookies()).set(CHECKOUT, sessionId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 86400 });
}
export async function isCurrentCheckout(sessionId: string) {
  return (await cookies()).get(CHECKOUT)?.value === sessionId;
}

export type CartItem = {
  line: CartLine; product: Product; variant: Variant | null; unit: number; baseUnit: number; discountPercent: number; total: number; maxQty: number; issue: string | null;
};
export type CartDetail = { items: CartItem[]; unavailable: CartLine[]; subtotal: number; shipping: number; shippingDynamic: boolean; total: number; hasPhysical: boolean; hasPaidDigital: boolean; blocked: boolean };

/** Affichage du panier (le même calcul est refait par la base à la commande). */
export async function loadCart(lines: CartLine[]): Promise<CartDetail> {
  const empty: CartDetail = { items: [], unavailable: [], subtotal: 0, shipping: 0, shippingDynamic: false, total: 0, hasPhysical: false, hasPaidDigital: false, blocked: false };
  if (!lines.length) return empty;
  if (!isSupabaseConfigured) return { ...empty, unavailable: lines, blocked: true };
  const ids = [...new Set(lines.map((l) => l.p))];
  const [prods, variantsResult] = await Promise.all([
    fetchStoreProducts(ids),
    supabasePublic().from("product_variants").select("*").in("product_id", ids).eq("active", true),
  ]);
  if (variantsResult.error) throw new DataUnavailable("variantes du panier", variantsResult.error);
  const P = new Map(prods.map((p) => [p.id, p]));
  const V = (variantsResult.data ?? []) as Variant[];
  const unavailable: CartLine[] = [];
  const items: CartItem[] = []; const shipped = new Set<string>();
  const quantityByProduct = new Map<string, number>();
  const quantityByVariant = new Map<string, number>();
  for (const line of lines) {
    quantityByProduct.set(line.p, (quantityByProduct.get(line.p) ?? 0) + line.q);
    const key = `${line.p}:${line.v ?? ""}`;
    quantityByVariant.set(key, (quantityByVariant.get(key) ?? 0) + line.q);
  }
  let subtotal = 0, shipping = 0, hasPhysical = false, shippingDynamic = false, hasPaidDigital = false, blocked = false;
  for (const line of lines) {
    const product = P.get(line.p); if (!product) { unavailable.push(line); blocked = true; continue; }
    const variants = V.filter((x) => x.product_id === product.id);
    const variant = line.v ? variants.find((x) => x.id === line.v) ?? null : null;
    let issue: string | null = null;
    if (product.kind === "physical" && (quantityByProduct.get(product.id) ?? 0) > MAX_QTY) issue = `Maximum ${MAX_QTY} unités par produit (variantes cumulées). Réduisez les quantités avant de commander.`;
    if (!issue && line.v && !variant) issue = "Cette déclinaison n'est plus disponible.";
    else if (!issue && !line.v && product.kind === "physical" && variants.length) issue = "Choisissez une déclinaison.";
    else if (!issue && product.kind !== "physical" && line.q !== 1) issue = "Cet article se commande en un seul exemplaire.";
    const stock = product.kind !== "physical" || !product.track_stock ? Infinity : variant ? variant.stock_qty : product.stock_qty ?? 0;
    const variantQty = quantityByVariant.get(`${line.p}:${line.v ?? ""}`) ?? line.q;
    if (!issue && stock < variantQty) issue = stock <= 0 ? "Épuisé." : `Il n'en reste que ${stock} pour cette déclinaison.`;
    const baseUnit = variant?.price_cents ?? product.price_cents;
    const tier = product.kind === "physical" ? wholesaleTierForQuantity(product.wholesale_tiers, quantityByProduct.get(product.id) ?? line.q) : null;
    const discountPercent = tier?.discount_percent ?? 0;
    const unit = discountPercent ? wholesaleUnitPrice(baseUnit, discountPercent) : baseUnit;
    if (issue) blocked = true;
    const otherProductQty = (quantityByProduct.get(product.id) ?? line.q) - line.q;
    const productQtyCap = Math.max(1, MAX_QTY - otherProductQty);
    items.push({ line, product, variant, unit, baseUnit, discountPercent, total: unit * line.q, maxQty: product.kind === "physical" ? Math.min(productQtyCap, Number.isFinite(stock) ? Math.max(stock, 1) : MAX_QTY) : 1, issue });
    subtotal += unit * line.q;
    if (product.kind === "physical") { hasPhysical = true; if (product.seller_type === "supplier") shippingDynamic = true; else if (!shipped.has(product.id)) { shipped.add(product.id); shipping += product.shipping_cents ?? 0; } }
    else if (product.kind === "digital" && unit > 0) hasPaidDigital = true;
  }
  const total = subtotal + shipping;
  if (!shippingDynamic && ((total > 0 && total < 50) || (hasPhysical && !total))) blocked = true;
  return { items, unavailable, subtotal, shipping, shippingDynamic, total, hasPhysical, hasPaidDigital, blocked };
}
