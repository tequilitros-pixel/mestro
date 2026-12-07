import assert from "node:assert/strict";
import test from "node:test";
import { catalogPriceMap, findPriceDifferences } from "../../lib/pos/priceDifferences";

test("sin cambios de precio no hay diferencias", () => {
  const prices = new Map([["v1", 90], ["v2", 120]]);
  const diffs = findPriceDifferences(
    [
      { variantId: "v1", name: "Cantarito", unitPrice: 90 },
      { variantId: "v2", name: "Paloma", unitPrice: 120 },
    ],
    prices,
  );
  assert.deepEqual(diffs, []);
});

test("detecta subida y bajada de precio con precios de la cuenta y vigentes", () => {
  const prices = new Map([["v1", 100], ["v2", 80]]);
  const diffs = findPriceDifferences(
    [
      { variantId: "v1", name: "Cantarito", unitPrice: 90 },
      { variantId: "v2", name: "Paloma", unitPrice: 95 },
    ],
    prices,
  );
  assert.deepEqual(diffs, [
    { variantId: "v1", name: "Cantarito", accountPrice: 90, currentPrice: 100 },
    { variantId: "v2", name: "Paloma", accountPrice: 95, currentPrice: 80 },
  ]);
});

test("ignora líneas personalizadas y variantes repetidas", () => {
  const prices = new Map([["v1", 100]]);
  const diffs = findPriceDifferences(
    [
      { variantId: "custom", name: "Cobro personalizado", unitPrice: 50 },
      { variantId: "v1", name: "Cantarito", unitPrice: 90 },
      { variantId: "v1", name: "Cantarito", unitPrice: 90 },
    ],
    prices,
  );
  assert.equal(diffs.length, 1);
});

test("catalogPriceMap toma solo variantes activas", () => {
  const map = catalogPriceMap([
    {
      products: [
        {
          name: "Cantarito",
          variants: [
            { id: "v1", price: 90, active: true },
            { id: "v2", price: 70, active: false },
          ],
        },
      ],
    },
  ]);
  assert.equal(map.get("v1"), 90);
  assert.equal(map.has("v2"), false);
});
