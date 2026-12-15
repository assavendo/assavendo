import test from "node:test";
import assert from "node:assert/strict";
import { checkoutBlockers, deliveryOptions, digitalMarkets, parseCheckout, shippingMarkets, shippingReadinessMarkets } from "../lib/checkout.ts";

const legal = {
  LEGAL_COUNTRY: "GB", LEGAL_NAME: "Awa Test", LEGAL_FORM: "Sole trader",
  LEGAL_ADDRESS: "1 Test Road, London", LEGAL_EMAIL: "legal@example.uk", COMMERCE_CHECKOUT_ENABLED: "true",
};
const base = {
  NEXT_PUBLIC_SUPABASE_URL: "https://db.example", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "public",
  SUPABASE_SECRET_KEY: "secret", RESEND_API_KEY: "resend", CONTACT_FROM_EMAIL: "noreply@example.fr",
  CONTACT_TO_EMAIL: "contact@example.fr", ...legal,
};
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  return data;
};

test("checkout: toutes les commandes restent fermées sans activation explicite", () => {
  assert.ok(checkoutBlockers(false, { ...base, COMMERCE_CHECKOUT_ENABLED: undefined }).includes("COMMERCE_CHECKOUT_ENABLED"));
  assert.ok(checkoutBlockers(true, { ...base, STRIPE_SECRET_KEY: "sk_test_x" }).includes("STRIPE_WEBHOOK_SECRET"));
  assert.ok(checkoutBlockers(true, { ...base, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x", VERCEL_ENV: "production" }).some((x) => x.includes("Live")));
  assert.ok(checkoutBlockers(true, { ...base, LEGAL_ADDRESS: "", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" }).includes("LEGAL_ADDRESS"));
  assert.ok(!checkoutBlockers(true, { ...base, LEGAL_FORM: "", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" }).includes("LEGAL_FORM"));
  assert.deepEqual(checkoutBlockers(true, { ...base, STRIPE_SECRET_KEY: "sk_live_x", STRIPE_WEBHOOK_SECRET: "whsec_x", VERCEL_ENV: "production", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "turnstile", IP_HASH_SALT: "a stable long random salt" }), []);
  assert.ok(checkoutBlockers(false, { ...base, NODE_ENV: "production" }).includes("TURNSTILE_SECRET_KEY"));
});

test("checkout: champs d'adresse conditionnels, waiver numérique obligatoire et total non fiable", () => {
  const common = { email: " A@Example.fr ", terms: "on", expected_total: "1250", buyer_country: "FR" };
  const digital = parseCheckout(form(common), { hasPhysical: false, hasPaidDigital: false });
  assert.equal(digital.ok, true);
  if (digital.ok) { assert.equal(digital.email, "a@example.fr"); assert.equal(digital.shipping, null); assert.equal(digital.expectedTotal, 1250); assert.equal(digital.country, "FR"); }
  assert.equal(parseCheckout(form({ email: common.email, terms: common.terms, expected_total: common.expected_total }), { hasPhysical: false, hasPaidDigital: false }).ok, false);
  assert.equal(parseCheckout(form(common), { hasPhysical: false, hasPaidDigital: true }).ok, false);
  assert.equal(parseCheckout(form({ ...common, waiver: "on" }), { hasPhysical: false, hasPaidDigital: true }).ok, true);
  assert.equal(parseCheckout(form(common), { hasPhysical: true, hasPaidDigital: false }).ok, false);
  const physical = parseCheckout(form({ ...common, name: "Awa Test", line1: "1 rue de Paris", postal_code: "75000", city: "Paris", country: "FR", shipping_method: "standard" }), { hasPhysical: true, hasPaidDigital: false });
  assert.equal(physical.ok, true);
  assert.equal(parseCheckout(form({ ...common, expected_total: "12.50" }), { hasPhysical: false, hasPaidDigital: false }).ok, false);
});

test("checkout: physique exige un marché explicitement approuvé et une route d'expédition prête", () => {
  const row = { code: "FR", name: "France", sell_enabled: true, digital_sell_enabled: true, physical_sell_enabled: true, ship_enabled: true, tax_status: "approved", shipping_status: "approved", compliance_status: "approved", pricing_status: "approved", payment_status: "approved" };
  const legacy = { ...row, code: "BE", tax_status: "legacy" };
  assert.deepEqual(shippingMarkets([row, legacy, { ...row, code: "DE", physical_sell_enabled: false }, { ...row, code: "GB", payment_status: "pending" }, { ...row, code: "IT", shipping_status: "pending" }]), [{ code: "FR", name: "France" }]);
  assert.deepEqual(deliveryOptions(490, null), [{ code: "standard", label: "Livraison standard", priceCents: 490, source: "configured" }]);
  assert.deepEqual(deliveryOptions(490, [{ code: "cj:air", label: "Express", priceCents: 810, source: "supplier" }]), [{ code: "cj:air", label: "Express", priceCents: 1300, source: "supplier" }]);
});

test("checkout: numérique ne requiert pas de transport, mais garde les contrôles fiscaux, légaux, prix et paiement", () => {
  const row = { code: "FR", name: "France", sell_enabled: true, digital_sell_enabled: true, physical_sell_enabled: true, ship_enabled: true, tax_status: "approved", shipping_status: "approved", compliance_status: "approved", pricing_status: "approved", payment_status: "approved" };
  const noShipping = { ...row, code: "DE", name: "Allemagne", physical_sell_enabled: false, ship_enabled: false, shipping_status: "pending" };
  const pendingTax = { ...noShipping, code: "NL", name: "Pays-Bas", tax_status: "pending" };
  const digitalSwitchOff = { ...noShipping, code: "US", name: "États-Unis", sell_enabled: true, digital_sell_enabled: false };
  const legacy = { ...row, code: "BE", name: "Belgique", tax_status: "legacy" };
  assert.deepEqual(digitalMarkets([row, noShipping, pendingTax, digitalSwitchOff, legacy]), [
    { code: "FR", name: "France" },
    { code: "DE", name: "Allemagne" },
  ]);
  assert.deepEqual(shippingMarkets([row, noShipping, legacy]), [{ code: "FR", name: "France" }]);
  // Le routage logistique doit être préconfigurable avant l'ouverture du canal physique.
  assert.deepEqual(shippingReadinessMarkets([{ ...row, code: "TZ", name: "Tanzanie", physical_sell_enabled: false, ship_enabled: false }]), [{ code: "TZ", name: "Tanzanie" }]);
});
