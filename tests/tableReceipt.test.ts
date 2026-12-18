import test from "node:test";
import assert from "node:assert/strict";
import { buildTableReceiptData } from "@/lib/pos/tableReceipt";

const base = {
  branchName: "Veliz Barra",
  branchAddress: "Calle Los Veliz 4",
  cashierName: "Norberto Jimenez",
  saleId: "op-mesa-1",
  saleCode: "LOCAL-MESA1",
  date: "17/12/2026 22:05",
  total: 250,
  payments: [{ method: "EFECTIVO", amount: 250 }],
  isOffline: true,
};

test("el recibo de mesa trae cajero, dirección, líneas y totales fieles", () => {
  const receipt = buildTableReceiptData({
    ...base,
    lines: [
      { variantId: "v1", productName: "Cantarito", variantName: "Grande", unitPrice: 100, quantity: 2 },
      { variantId: "v2", productName: "Refresco", variantName: "Único", unitPrice: 50, quantity: 1 },
    ],
  });
  assert.equal(receipt.cashierName, "Norberto Jimenez");
  assert.equal(receipt.branchAddress, "Calle Los Veliz 4");
  assert.equal(receipt.items[0].name, "Cantarito (Grande)");
  assert.equal(receipt.items[1].name, "Refresco");
  assert.equal(receipt.subtotal, 250);
  assert.equal(receipt.discountAmount, 0);
  assert.equal(receipt.total, 250);
  assert.equal(receipt.isOffline, true);
});

test("aplica descuentos por línea y precios vigentes confirmados", () => {
  const receipt = buildTableReceiptData({
    ...base,
    total: 170,
    payments: [{ method: "TARJETA", amount: 170 }],
    isOffline: false,
    currentPrices: new Map([["v1", 120]]),
    lines: [
      {
        variantId: "v1",
        productName: "Botella",
        variantName: "Único",
        unitPrice: 100,
        quantity: 2,
        discount: { type: "PERCENT", value: 50, kind: "DESCUENTO_NORMAL", reason: "PROMOCION", reasonNote: "" },
      },
      { variantId: "v2", productName: "Hielo", variantName: "Único", unitPrice: 50, quantity: 1 },
    ],
  });
  // Línea 1 con precio vigente 120 y 50% de descuento: 60 c/u × 2 = 120.
  assert.equal(receipt.items[0].unitPrice, 60);
  assert.equal(receipt.items[0].lineTotal, 120);
  assert.equal(receipt.subtotal, 290);
  assert.equal(receipt.discountAmount, 120);
  assert.equal(receipt.total, 170);
});
