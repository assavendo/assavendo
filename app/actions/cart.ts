"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { cartQuantityLimit } from "@/lib/cart-rules";
import { MAX_LINES, MAX_QTY, isCurrentCheckout, readCart, writeCart, type CartLine } from "@/lib/cart";
import { fetchStoreProducts } from "@/lib/data";
import { checkoutReceipt } from "@/lib/orders";
import { supabasePublic } from "@/lib/supabase/server";

const ids = z.object({ p: z.string().uuid(), v: z.string().uuid().optional().or(z.literal("")), q: z.coerce.number().int().min(1).max(MAX_QTY).default(1) });
const variantQtyName = /^variant_qty_([0-9a-f-]{36})$/i;
const same = (a: CartLine, b: CartLine) => a.p === b.p && (a.v ?? "") === (b.v ?? "");

export async function addToCart(form: FormData) {
  const back = String(form.get("back") ?? "/panier");
  const safeBack = back.startsWith("/boutique/") && !back.includes("//") ? back : "/panier";
  const p = z.string().uuid().safeParse(form.get("p"));
  if (!p.success) redirect(`${safeBack}?panier=invalide`);
  const [prod] = await fetchStoreProducts([p.data]);
  if (!prod) redirect(`${safeBack}?panier=indisponible`);
  const { data: vars, error } = await supabasePublic().from("product_variants").select("id,stock_qty").eq("product_id", p.data).eq("active", true);
  if (error) redirect(`${safeBack}?panier=indisponible`);

  const selected: CartLine[] = [];
  const variantFields = [...form.entries()].filter(([name]) => name.startsWith("variant_qty_"));
  if (variantFields.length) {
    if (prod.kind !== "physical" || !vars?.length || variantFields.length > 100) redirect(`${safeBack}?panier=invalide`);
    const seenVariants = new Set<string>();
    for (const [name, value] of variantFields) {
      const match = name.match(variantQtyName); const quantity = z.coerce.number().int().min(0).max(MAX_QTY).safeParse(value);
      if (!match || !quantity.success) redirect(`${safeBack}?panier=invalide`);
      if (quantity.data === 0) continue;
      const variantId = match[1].toLowerCase();
      if (seenVariants.has(variantId)) redirect(`${safeBack}?panier=invalide`);
      seenVariants.add(variantId);
      const variant = vars.find((item) => item.id === variantId);
      if (!variant || (prod.track_stock && quantity.data > variant.stock_qty)) redirect(`${safeBack}?panier=invalide`);
      selected.push({ p: p.data, v: variantId, q: quantity.data });
    }
    if (!selected.length) redirect(`${safeBack}?panier=declinaison`);
  } else {
    const parsed = ids.safeParse({ p: p.data, v: form.get("v") ?? "", q: form.get("q") ?? 1 });
    if (!parsed.success) redirect(`${safeBack}?panier=invalide`);
    if (prod.kind === "physical" && vars?.length) redirect(`${safeBack}?panier=declinaison`);
    selected.push({ p: p.data, ...(parsed.data.v ? { v: parsed.data.v } : {}), q: prod.kind === "physical" ? parsed.data.q : 1 });
  }

  const cart = await readCart();
  const combinedProductQty = [...cart, ...selected].filter((item) => item.p === p.data).reduce((sum, item) => sum + item.q, 0);
  if (prod.kind === "physical" && combinedProductQty > MAX_QTY) redirect(`${safeBack}?panier=invalide`);
  if (prod.kind === "physical" && prod.track_stock) {
    for (const line of selected) {
      const total = [...cart, ...selected].filter((item) => item.p === line.p && item.v === line.v).reduce((sum, item) => sum + item.q, 0);
      const stock = vars?.find((item) => item.id === line.v)?.stock_qty ?? prod.stock_qty ?? 0;
      if (total > stock) redirect(`${safeBack}?panier=invalide`);
    }
  }
  for (const line of selected) {
    const i = cart.findIndex((item) => same(item, line));
    if (i >= 0) {
      const quantity = prod.kind === "physical" ? cart[i].q + line.q : 1;
      if (quantity > MAX_QTY) redirect(`${safeBack}?panier=invalide`);
      cart[i] = { ...cart[i], q: quantity };
    } else {
      if (cart.length >= MAX_LINES) redirect(`${safeBack}?panier=plein`);
      cart.push(line);
    }
  }
  await writeCart(cart);
  redirect(form.get("now") === "1" ? "/commande#top" : "/panier?ajoute=1#top");
}

export async function changeCartQty(form: FormData) {
  const parsed = z.object({ ...ids.pick({ p: true, v: true }).shape, delta: z.enum(["-1", "1"]) }).safeParse({
    p: form.get("p"), v: form.get("v") ?? "", delta: form.get("delta"),
  });
  if (!parsed.success) return { ok: false, message: "Impossible de modifier cette quantité." };
  const cart = await readCart();
  const target: CartLine = { p: parsed.data.p, ...(parsed.data.v ? { v: parsed.data.v } : {}), q: 1 };
  const index = cart.findIndex((line) => same(line, target));
  if (index < 0) return { ok: false, message: "Cet article n’est plus dans le panier." };
  const delta = Number(parsed.data.delta) as -1 | 1;
  if (delta < 0) {
    if (cart[index].q <= 1) return { ok: false, message: "Utilisez « Retirer » pour enlever la dernière unité." };
    cart[index] = { ...cart[index], q: cart[index].q - 1 };
  } else {
    const [product] = await fetchStoreProducts([parsed.data.p]);
    if (!product || product.kind !== "physical") return { ok: false, message: "Ce produit n’est plus disponible à la vente." };
    const { data: variants, error } = await supabasePublic().from("product_variants")
      .select("id,stock_qty").eq("product_id", product.id).eq("active", true);
    if (error) return { ok: false, message: "Le stock ne peut pas être vérifié pour le moment." };
    const variant = parsed.data.v ? (variants ?? []).find((item) => item.id === parsed.data.v) : null;
    if (parsed.data.v && !variant) return { ok: false, message: "Cette déclinaison n’est plus disponible. Retirez-la du panier." };
    if (!parsed.data.v && variants?.length) return { ok: false, message: "Choisissez une déclinaison valide." };
    const otherProductQuantity = cart.filter((line, lineIndex) => lineIndex !== index && line.p === product.id).reduce((sum, line) => sum + line.q, 0);
    const limit = cartQuantityLimit(otherProductQuantity, product.track_stock === true, variant?.stock_qty ?? product.stock_qty);
    if (cart[index].q >= limit) {
      return { ok: false, message: limit === 0 ? "Cette déclinaison est épuisée." : `Maximum disponible : ${limit} unité${limit > 1 ? "s" : ""}.` };
    }
    cart[index] = { ...cart[index], q: cart[index].q + 1 };
  }
  await writeCart(cart);
  revalidatePath("/panier");
  return { ok: true, message: "Quantité mise à jour." };
}

export async function removeFromCart(form: FormData): Promise<void> {
  const parsed = ids.pick({ p: true, v: true }).safeParse({ p: form.get("p"), v: form.get("v") ?? "" });
  if (!parsed.success) return;
  const target: CartLine = { p: parsed.data.p, ...(parsed.data.v ? { v: parsed.data.v } : {}), q: 1 };
  const cart = await readCart();
  await writeCart(cart.filter((line) => !same(line, target)));
  revalidatePath("/panier");
}

export async function clearCart(): Promise<void> {
  await writeCart([]);
  revalidatePath("/panier");
}

export async function clearPaidCart(sessionId: string) {
  if (await isCurrentCheckout(sessionId) && (await checkoutReceipt(sessionId))?.status === "paid") await writeCart([]);
}
