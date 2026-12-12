import test from "node:test";
import assert from "node:assert/strict";
import { formatWholesaleTierInput, parseWholesaleTierInput, parseWholesaleTiers, wholesaleTierForQuantity, wholesaleUnitPrice } from "../lib/wholesale.ts";

test("paliers de gros : parsing et cumul quantité produit", () => {
  const tiers = parseWholesaleTierInput("5:5, 10:10");
  assert.deepEqual(tiers, [{ min_qty: 5, discount_percent: 5 }, { min_qty: 10, discount_percent: 10 }]);
  assert.equal(wholesaleTierForQuantity(tiers, 4), null);
  assert.deepEqual(wholesaleTierForQuantity(tiers, 10), { min_qty: 10, discount_percent: 10 });
  assert.equal(formatWholesaleTierInput(tiers), "5:5, 10:10");
});

test("paliers invalides ou remises non croissantes échouent sans inventer de remise", () => {
  assert.equal(parseWholesaleTierInput("5:5, 5:10"), null);
  assert.equal(parseWholesaleTierInput("5:10, 10:5"), null);
  assert.equal(parseWholesaleTierInput("1:5"), null);
  assert.equal(parseWholesaleTierInput("5:90"), null);
  assert.deepEqual(parseWholesaleTiers([{ min_qty: 5, discount_percent: 10 }, { min_qty: 10, discount_percent: 5 }]), []);
  assert.equal(wholesaleTierForQuantity([{ min_qty: "5", discount_percent: 99 }], 10), null);
});

test("prix par unité arrondi au centime, en conservant un montant entier", () => {
  assert.equal(wholesaleUnitPrice(1999, 10), 1799);
  assert.equal(wholesaleUnitPrice(101, 5), 96);
  assert.equal(wholesaleUnitPrice(1000, 0), 1000);
});
