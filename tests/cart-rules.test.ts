import test from "node:test";
import assert from "node:assert/strict";
import { cartQuantityLimit, MAX_LINES, MAX_QTY, normalizeCartLines } from "../lib/cart-rules.ts";

const product = "11111111-1111-4111-8111-111111111111";
const variant = "22222222-2222-4222-8222-222222222222";

test("normalizes malformed, duplicate, and over-limit cookie rows", () => {
  const lines = normalizeCartLines([
    { p: product, q: 40 }, { p: product, q: 80 },
    { p: product, v: variant, q: 2 }, { p: "invalid", q: 4 },
    ...Array.from({ length: MAX_LINES + 2 }, (_, i) => ({
      p: `${String(i + 3).padStart(8, "0")}-1111-4111-8111-111111111111`, q: 1,
    })),
  ]);
  assert.equal(lines[0].q, MAX_QTY);
  assert.equal(lines.length, MAX_LINES);
  assert.equal(lines[1].v, variant);
  assert.equal(lines.every((line) => line.q <= MAX_QTY), true);
});

test("quantity cap respects tracked stock and cumulative product limit", () => {
  assert.equal(cartQuantityLimit(4, true, 3), 3);
  assert.equal(cartQuantityLimit(99, false, 0), 1);
  assert.equal(cartQuantityLimit(100, false, 30), 0);
  assert.equal(cartQuantityLimit(0, true, null), 0);
});
