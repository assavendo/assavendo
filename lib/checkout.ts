import { z } from "zod";
import { legalInfo } from "./legal.ts";

/** Indications réservées à l'admin. Seuls les noms des réglages sont retournés. */
export function checkoutBlockers(paid: boolean, env: Record<string, string | undefined> = process.env): string[] {
  const required = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY",
    "RESEND_API_KEY", "CONTACT_FROM_EMAIL", "CONTACT_TO_EMAIL"];
  if (env.NODE_ENV === "production" || env.VERCEL_ENV === "production") {
    required.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "IP_HASH_SALT");
  }
  if (paid) required.push("STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET");
  // Hard, opt-in kill switch for every checkout (paid and free); deployment must not
  // accidentally open real orders merely because Stripe and market settings exist.
  const blockers = [...legalInfo(env).missing, ...required.filter((key) => !env[key]?.trim())];
  if (env.COMMERCE_CHECKOUT_ENABLED !== "true") blockers.push("COMMERCE_CHECKOUT_ENABLED");
  if (paid && env.STRIPE_SECRET_KEY) {
    const live = /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY);
    if (env.VERCEL_ENV === "production" && !live) blockers.push("Stripe : clé Live requise en production");
    if (env.VERCEL_ENV === "preview" && live) blockers.push("Stripe : clé Test requise en préproduction");
  }
  return blockers;
}

export const checkoutClosed = "Les commandes en ligne ne sont pas encore ouvertes. Vous pouvez nous contacter pour une demande de devis.";
export const priceChanged = "Le panier ou le prix de livraison a changé. Aucun paiement demandé. Rechargez la page pour vérifier le nouveau total.";

const orderForm = z.object({
  email: z.string().trim().email("Cette adresse e-mail semble invalide.").max(320).toLowerCase(),
  terms: z.literal("on", { error: "Acceptez les conditions de vente pour continuer." }),
  waiver: z.string().optional(),
  // Ce montant sert uniquement à détecter un changement depuis l'affichage ; jamais à facturer.
  expected_total: z.string({ error: priceChanged }).regex(/^\d{1,10}$/, priceChanged).transform(Number),
});
const buyerCountry = z.string({ error: "Indiquez le pays de résidence ou d’utilisation de la commande." }).trim().regex(/^[A-Z]{2}$/, "Pays invalide.");
const shippingForm = z.object({
  name: z.string({ error: "Indiquez le nom du destinataire." }).trim().min(2, "Indiquez le nom du destinataire.").max(120),
  line1: z.string().trim().min(3, "Indiquez l’adresse de livraison.").max(160),
  line2: z.string().trim().max(160).optional(),
  postal_code: z.string().trim().min(2, "Indiquez le code postal.").max(12),
  city: z.string().trim().min(1, "Indiquez la ville.").max(100),
  state: z.string().trim().max(100).optional(),
  country: z.string().trim().regex(/^[A-Z]{2}$/, "Pays de livraison invalide."),
  phone: z.string().trim().max(30).optional(),
  shipping_method: z.string({ error: "Choisissez une méthode de livraison." }).trim().min(1, "Choisissez une méthode de livraison.").max(120),
});

/** Le panier relu sur le serveur, et non le formulaire, détermine les champs obligatoires. */
export function parseCheckout(form: FormData, cart: { hasPhysical: boolean; hasPaidDigital: boolean }) {
  const input = Object.fromEntries(form);
  const base = orderForm.safeParse(input);
  if (!base.success) return { ok: false, message: base.error.issues[0].message } as const;
  const waiver = cart.hasPaidDigital && base.data.waiver === "on";
  if (cart.hasPaidDigital && !waiver) return { ok: false, message: "Acceptez la livraison immédiate et la renonciation au droit de rétractation pour ce contenu numérique." } as const;
  const shipping = cart.hasPhysical ? shippingForm.safeParse(input) : null;
  if (shipping && !shipping.success) return { ok: false, message: shipping.error.issues[0].message } as const;
  let countryCode: string;
  if (shipping?.success) countryCode = shipping.data.country;
  else {
    const country = buyerCountry.safeParse(input.buyer_country);
    if (!country.success) return { ok: false, message: country.error.issues[0].message } as const;
    countryCode = country.data;
  }
  return { ok: true, email: base.data.email, waiver, expectedTotal: base.data.expected_total, country: countryCode, shipping: shipping?.data ?? null } as const;
}

export type ShippingMarket = { code: string; name: string };
type MarketRow = ShippingMarket & {
  sell_enabled: boolean; digital_sell_enabled: boolean; physical_sell_enabled: boolean; ship_enabled: boolean;
  tax_status: string; shipping_status: string; compliance_status: string; pricing_status: string; payment_status: string;
};
// « legacy » means migrated/unknown, not reviewed; active checkout requires explicit approval.
const ready = (status: string) => status === "approved";

/** Markets whose legal, price and payment reviews are complete, independent of a sale switch. */
export function digitalReadinessMarkets(rows: MarketRow[]): ShippingMarket[] {
  return rows.filter((m) => /^[A-Z]{2}$/.test(m.code)
    && [m.tax_status, m.compliance_status, m.pricing_status, m.payment_status].every(ready))
    .map(({ code, name }) => ({ code, name }));
}

/** Markets ready for physical routing; a carrier service is configured separately. */
export function shippingReadinessMarkets(rows: MarketRow[]): ShippingMarket[] {
  return rows.filter((m) => /^[A-Z]{2}$/.test(m.code)
    && [m.tax_status, m.shipping_status, m.compliance_status, m.pricing_status, m.payment_status].every(ready))
    .map(({ code, name }) => ({ code, name }));
}

/** Physical orders require explicit channel activation and a fully reviewed market. */
export function shippingMarkets(rows: MarketRow[]): ShippingMarket[] {
  return rows.filter((m) => m.physical_sell_enabled && m.ship_enabled
    && shippingReadinessMarkets([m]).length === 1)
    .map(({ code, name }) => ({ code, name }));
}

/** Digital orders require their own activation and retain non-shipping readiness checks. */
export function digitalMarkets(rows: MarketRow[]): ShippingMarket[] {
  return rows.filter((m) => m.digital_sell_enabled && digitalReadinessMarkets([m]).length === 1)
    .map(({ code, name }) => ({ code, name }));
}

/** Le client n'a besoin ni des données brutes du transporteur, ni des règles de routage. */
export type DeliveryOption = { code: string; label: string; priceCents: number; source?: "configured" | "supplier" };
export function deliveryOptions(staticCents: number, supplier: DeliveryOption[] | null): DeliveryOption[] {
  if (!supplier) return [{ code: "standard", label: "Livraison standard", priceCents: staticCents, source: "configured" }];
  return supplier.map(({ code, label, priceCents, source }) => ({ code, label, priceCents: staticCents + priceCents, source }));
}
