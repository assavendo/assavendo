import test from "node:test";
import assert from "node:assert/strict";
import { quoteConfiguredTariff } from "../lib/dropship/tariffs.ts";

test("shipping tariffs: facture au poids réel et arrondit à l’incrément configuré", () => {
  const quote = quoteConfiguredTariff({
    calculation_basis: "kg", unit_rate: 4, billing_increment: 0.5, minimum_charge: 0, max_billable_quantity: null,
  }, { weightG: 1201, volumeCm3: 80_000 });
  assert.equal(quote.actualQuantity, 1.201);
  assert.equal(quote.billedQuantity, 1.5);
  assert.equal(quote.amount, 6);
});

test("shipping tariffs: facture le volume CBM et applique le minimum", () => {
  const quote = quoteConfiguredTariff({
    calculation_basis: "cbm", unit_rate: 150, billing_increment: 0.01, minimum_charge: 25, max_billable_quantity: null,
  }, { weightG: 200, volumeCm3: 100_000 });
  assert.equal(quote.actualQuantity, 0.1);
  assert.equal(quote.billedQuantity, 0.1);
  assert.equal(quote.amount, 25);
});

test("shipping tariffs: les colis au-delà de la capacité configurée ne reçoivent pas de devis", () => {
  assert.throws(() => quoteConfiguredTariff({
    calculation_basis: "kg", unit_rate: 4, billing_increment: 1, minimum_charge: 0, max_billable_quantity: 2,
  }, { weightG: 2_001, volumeCm3: 1 }), /dépasse la limite/);
  assert.throws(() => quoteConfiguredTariff({
    calculation_basis: "cbm", unit_rate: 150, billing_increment: 0.01, minimum_charge: 0, max_billable_quantity: null,
  }, { weightG: 100, volumeCm3: 0 }), /invalide/);
});
