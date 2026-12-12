import test from "node:test";
import assert from "node:assert/strict";
import { planSupplierOrder } from "../lib/dropship/order-plan.ts";

const now = Date.parse("2026-12-12T12:00:00.000Z");
const connection = { id: "cj-1", sync_interval_seconds: 900 };
const lines = [
  { id: "line-1", product_id: "product-1", variant_id: "variant-1", qty: 2 },
  { id: "line-2", product_id: "product-1", variant_id: "variant-2", qty: 1 },
];
const mappings = [
  { id: "map-1", product_id: "product-1", variant_id: "variant-1", supplier_connection_id: "cj-1", external_sku: "SKU-1", external_product_id: "ext-product", external_variant_id: "ext-1", enabled: true, available: true, supplier_qty: 4, last_synced_at: new Date(now - 60_000).toISOString(), supplier_cost_cents: 200, supplier_currency: "EUR", destination_countries: ["FR"] },
  { id: "map-2", product_id: "product-1", variant_id: "variant-2", supplier_connection_id: "cj-1", external_sku: "SKU-2", external_product_id: "ext-product", external_variant_id: "ext-2", enabled: true, available: true, supplier_qty: 1, last_synced_at: new Date(now - 60_000).toISOString(), supplier_cost_cents: 350, supplier_currency: "eur", destination_countries: [] },
];

test("supplier plan groups every matching variant and computes EUR cap including quantities", () => {
  const plan = planSupplierOrder(lines, mappings, connection, "FR", 800, now);
  assert.equal(plan?.items.length, 2);
  assert.equal(plan?.totalCents, 750);
  assert.equal(plan?.items[0].external_variant_id, "ext-1");
  assert.equal(plan?.items[0].quantity, 2);
  assert.equal(planSupplierOrder(lines, mappings, connection, "FR", 749, now), null);
});

test("supplier plan fails closed for missing/stale mappings, wrong country, unavailable stock, currency or connection", () => {
  assert.equal(planSupplierOrder(lines, mappings.slice(0, 1), connection, "FR", 10000, now), null);
  assert.equal(planSupplierOrder(lines, mappings.map((m) => ({ ...m, last_synced_at: new Date(now - 46 * 60_000).toISOString() })), connection, "FR", 10000, now), null);
  assert.equal(planSupplierOrder(lines, mappings, connection, "DE", 10000, now), null);
  assert.equal(planSupplierOrder(lines, mappings.map((m) => ({ ...m, available: false })), connection, "FR", 10000, now), null);
  assert.equal(planSupplierOrder(lines, mappings.map((m) => ({ ...m, supplier_qty: 1 })), connection, "FR", 10000, now), null);
  assert.equal(planSupplierOrder(lines, mappings.map((m) => ({ ...m, supplier_currency: "USD" })), connection, "FR", 10000, now), null);
  assert.equal(planSupplierOrder(lines, mappings.map((m) => ({ ...m, supplier_connection_id: "other" })), connection, "FR", 10000, now), null);
  assert.equal(planSupplierOrder([], mappings, connection, "FR", 10000, now), null);
  assert.equal(planSupplierOrder(lines, mappings, connection, "FR", -1, now), null);
  assert.equal(planSupplierOrder(lines, mappings.map((m) => ({ ...m, last_synced_at: new Date(now + 5 * 60_000).toISOString() })), connection, "FR", 10000, now), null);
  assert.equal(planSupplierOrder(lines, mappings.map((m) => ({ ...m, supplier_cost_cents: -1 })), connection, "FR", 10000, now), null);
});
