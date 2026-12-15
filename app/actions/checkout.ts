"use server";
import { redirect } from "next/navigation";
import Stripe from "stripe";
import { allow, clientIp } from "@/lib/rate-limit";
import { siteUrl } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabase/server";
import { visitorId } from "@/lib/visitor";
import { hashIp } from "@/lib/privacy";
import { TERMS_VERSION } from "@/lib/legal";
import { verifyTurnstile } from "@/lib/turnstile";
import { cancelPendingOrder, firstRow, sendCartOrderEmail } from "@/lib/orders";
import { readCart, rememberCheckout, writeCart, loadCart } from "@/lib/cart";
import { checkoutBlockers, checkoutClosed, parseCheckout, priceChanged } from "@/lib/checkout";
import { DeliveryError, getDigitalMarkets, getShippingMarkets, revalidateCartShippingSelection } from "@/lib/dropship/logistics";
import { formValues } from "@/lib/form";
import type { FormState } from "./contact";

type CartOrderRow = {
  order_id: string | null; amount_cents: number; subtotal_cents: number; shipping_cents: number; has_physical: boolean;
  items: { title: string; variant_label: string | null; unit_price_cents: number; qty: number }[]; error: string | null;
};

export async function startCartCheckout(_: FormState, form: FormData): Promise<FormState> {
  const fail = (message: string): FormState => ({ ok: false, message, values: formValues(form) });
  if (String(form.get("website") ?? "") !== "") return { ok: false, message: "Demande refusée." };
  const lines = await readCart();
  if (!lines.length) redirect("/panier");
  const cart = await loadCart(lines);
  if (cart.blocked || !cart.items.length) redirect("/panier");
  // Ne créer ni commande, ni réservation si la boutique ne peut pas les honorer.
  if (checkoutBlockers(cart.hasPhysical || cart.total > 0).length) return fail(checkoutClosed);
  // Une bascule explicite de l’admin complète, sans remplacer, le kill switch de déploiement.
  const { data: storeSettings, error: settingsError } = await supabaseAdmin()
    .from("store_settings").select("checkout_enabled,physical_sales_enabled").eq("id", 1).maybeSingle();
  if (settingsError || !storeSettings?.checkout_enabled) return fail(checkoutClosed);
  // Recheck the physical kill switch against the database on every submit; cart/cache state is not authoritative.
  if (cart.hasPhysical && !storeSettings.physical_sales_enabled) return fail("Les ventes physiques sont actuellement fermées. Retirez ces articles du panier puis réessayez.");
  const parsed = parseCheckout(form, cart);
  if (!parsed.ok) return fail(parsed.message);
  if (!(await allow("checkout", 8, 600))) return fail("Trop de tentatives. Réessayez dans quelques minutes.");
  const ip = await clientIp();
  if (!(await verifyTurnstile(String(form.get("cf-turnstile-response") ?? ""), ip))) return fail("La vérification anti-robot a échoué. Réessayez.");

  const { email, shipping, country, expectedTotal } = parsed;
  let markets;
  try { markets = cart.hasPhysical ? await getShippingMarkets() : await getDigitalMarkets(); }
  catch { return fail("Les destinations de vente ne peuvent pas être vérifiées. Réessayez dans un instant."); }
  if (!markets.some((market) => market.code === country)) return fail("Cette destination n’est pas actuellement ouverte à la vente pour ce type de produit.");
  let shippingPayload: Record<string, unknown> | null = shipping ? null : { buyer_country: country };
  let supplierCents: number | null = null;
  let shippingQuote: Record<string, unknown> | null = null;
  let shippingMethodLabel: string | null = null;
  if (shipping) {
    const { shipping_method: method, ...address } = shipping;
    shippingPayload = address;
    try {
      shippingPayload = address;
      if (cart.shippingDynamic) {
        const selected = await revalidateCartShippingSelection(cart, address.country, method, address, email);
        supplierCents = selected.priceCents;
        shippingMethodLabel = selected.label;
        shippingQuote = selected.snapshot;
      } else {
        if (method !== "standard") return fail("Choisissez la livraison standard.");
        shippingMethodLabel = "Standard";
      }
    } catch (error) {
      return fail(error instanceof DeliveryError ? error.message : "La livraison ne peut pas être vérifiée. Réessayez dans un instant.");
    }
  }
  // Les frais fixes sont déjà inclus dans cart.total et recalculés par la RPC.
  const total = cart.total + (supplierCents ?? 0);
  if (total !== expectedTotal) return fail(priceChanged);
  if ((total > 0 || cart.hasPhysical) && total < 50) return fail("Le montant minimum de paiement est de 0,50 €.");

  const db = supabaseAdmin();
  const { data, error } = await db.rpc("create_cart_order", {
    p_lines: lines,
    p_email: email,
    p_visitor: await visitorId(true),
    p_terms: TERMS_VERSION,
    p_waiver: parsed.waiver,
    p_ip_hash: hashIp(ip),
    p_shipping: shippingPayload,
    p_shipping_cents: supplierCents,
    p_shipping_method_code: shipping?.shipping_method ?? null,
    p_shipping_method_label: shippingMethodLabel,
    p_shipping_quote: shippingQuote,
  });
  if (error) {
    console.error("[checkout] commande", error.code);
    return fail("Le service est momentanément indisponible. Aucun paiement n'a été demandé. Réessayez dans un instant.");
  }
  const order = firstRow<CartOrderRow>(data);
  if (!order?.order_id) return fail(order?.error ?? "La commande n'a pas pu être créée.");
  const orderId = order.order_id;
  const cancel = async (message: string, sessionId: string | null = null) => {
    try { await cancelPendingOrder(db, orderId, sessionId); }
    catch { console.error("[checkout] annulation à vérifier", orderId); }
    return fail(message);
  };
  if (order.amount_cents !== total || order.subtotal_cents !== cart.subtotal || order.shipping_cents !== total - cart.subtotal || order.has_physical !== cart.hasPhysical) {
    return cancel(priceChanged);
  }

  if (order.amount_cents === 0) {
    const { data: f, error: fe } = await db.rpc("fulfil_cart_order", {
      p_order_id: orderId, p_session_id: null, p_amount: 0, p_currency: "eur", p_payment_intent: null, p_email: email,
      p_paid_at: new Date().toISOString(), p_shipping: null, p_billing: null, p_ttl_days: 30,
    });
    const result = firstRow<{ result: string }>(f)?.result;
    if (fe || (result !== "fulfilled" && result !== "already")) {
      console.error("[checkout] gratuit", orderId, fe?.code ?? result);
      return cancel("Nous n'avons pas pu finaliser votre commande. Réessayez dans un instant.");
    }
    await writeCart([]);
    await sendCartOrderEmail(db, orderId);
    redirect(`/paiement/retour?commande=${orderId}`);
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
  const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = order.items.filter((i) => i.unit_price_cents > 0).map((i) => ({
    quantity: i.qty,
    price_data: { currency: "eur", unit_amount: i.unit_price_cents, tax_behavior: "inclusive", product_data: { name: i.variant_label ? `${i.title} (${i.variant_label})` : i.title } },
  }));
  if (order.shipping_cents > 0) line_items.push({ quantity: 1, price_data: { currency: "eur", unit_amount: order.shipping_cents, tax_behavior: "inclusive", product_data: { name: shippingMethodLabel ? "Livraison · " + shippingMethodLabel : "Livraison" } } });
  let url: string;
  let sessionId: string | null = null;
  try {
    const session = await stripe.checkout.sessions.create({
      ui_mode: "hosted_page",
      mode: "payment",
      customer_email: email,
      client_reference_id: orderId,
      locale: "fr",
      billing_address_collection: "auto",
      automatic_tax: { enabled: process.env.STRIPE_TAX_ENABLED === "true" },
      allow_promotion_codes: false,
      invoice_creation: { enabled: true },
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      line_items,
      metadata: { orderId, shippingMethod: shipping?.shipping_method ?? "", marketCountry: country },
      payment_intent_data: { metadata: { orderId } },
      success_url: siteUrl + "/paiement/retour?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: siteUrl + "/commande?paiement=annule" + (shipping ? `&pays=${shipping.country}` : ""),
    }, { idempotencyKey: "checkout-" + orderId });
    sessionId = session.id;
    if (!session.url || session.amount_total !== total || session.currency !== "eur") throw new Error("Session Stripe incohérente");
    const { error: linkError } = await db.from("orders").update({ stripe_session_id: sessionId }).eq("id", orderId).eq("status", "pending").select("id").single();
    if (linkError) throw linkError;
    await rememberCheckout(sessionId);
    url = session.url;
  } catch (e) {
    console.error("[checkout] Stripe", orderId, e instanceof Stripe.errors.StripeError ? e.type : "session indisponible");
    if (sessionId) {
      try { await stripe.checkout.sessions.expire(sessionId); }
      catch { console.error("[checkout] expiration à vérifier", orderId); }
    }
    return cancel("Le paiement n'a pas pu être lancé. Aucun montant n'a été prélevé. Réessayez dans un instant.", sessionId);
  }
  redirect(url);
}
