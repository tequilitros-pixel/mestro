import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOpenAccountSaleItems,
  effectiveUnitPrice,
  linesExceedDiscountLimit,
  normalizeLineDiscount,
  settlePayments,
  summarizeLines,
  type LineDiscount,
} from "../../lib/pos/lineDiscount";
import {
  calculatePendingTabTotal,
  normalizePendingTab,
  type PendingTab,
} from "../../lib/offline/pending-tabs";
import { calculateTableOrderTotal } from "../../lib/offline/table-orders";

const CORTESIA: LineDiscount = {
  kind: "CORTESIA",
  type: "PERCENT",
  value: 100,
  reason: "INVITADO",
  reasonNote: "",
};

const DIEZ_PORCIENTO: LineDiscount = {
  kind: "DESCUENTO_NORMAL",
  type: "PERCENT",
  value: 10,
  reason: "PROMOCION",
  reasonNote: "",
};

test("effectiveUnitPrice: la cortesía deja el precio en cero", () => {
  assert.equal(effectiveUnitPrice(120, CORTESIA), 0);
});

test("effectiveUnitPrice: porcentaje y monto fijo con redondeo a centavos", () => {
  assert.equal(effectiveUnitPrice(120, DIEZ_PORCIENTO), 108);
  assert.equal(
    effectiveUnitPrice(120, { ...DIEZ_PORCIENTO, type: "AMOUNT", value: 30 }),
    90,
  );
});

test("effectiveUnitPrice: un monto mayor al precio no baja de cero", () => {
  assert.equal(
    effectiveUnitPrice(120, { ...DIEZ_PORCIENTO, type: "AMOUNT", value: 500 }),
    0,
  );
});

test("summarizeLines: cuenta mixta con cortesía, descuento y línea normal", () => {
  const summary = summarizeLines([
    { unitPrice: 120, quantity: 1, discount: CORTESIA },
    { unitPrice: 100, quantity: 2, discount: DIEZ_PORCIENTO },
    { unitPrice: 45, quantity: 1, discount: null },
  ]);
  assert.deepEqual(summary, { subtotal: 365, discountAmount: 140, total: 225 });
});

test("normalizePendingTab: una cuenta legada sin discount conserva la suma clásica", () => {
  const legacy = {
    id: "tab-1",
    branchId: "branch-1",
    customerName: "Don Beto",
    status: "PENDIENTE",
    lines: [
      { key: "a", variantId: "v1", productName: "Cantarito", variantName: "Único", unitPrice: 120, quantity: 2 },
      { key: "b", variantId: "v2", productName: "Paloma", variantName: "Único", unitPrice: 45, quantity: 1 },
    ],
    total: 285,
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  } as unknown as PendingTab;

  const normalized = normalizePendingTab(legacy);
  assert.equal(normalized.lines[0].discount, null);
  assert.equal(normalized.lines[1].discount, null);
  assert.equal(calculatePendingTabTotal(normalized.lines), 285);
});

test("normalizeLineDiscount: kind inválido se descarta y la cortesía válida se conserva", () => {
  assert.equal(
    normalizeLineDiscount({ kind: "GRATIS", type: "PERCENT", value: 100, reason: "OTRO", reasonNote: "x" }),
    null,
  );
  assert.deepEqual(normalizeLineDiscount({ ...CORTESIA }), CORTESIA);
  assert.equal(normalizeLineDiscount(null), null);
  assert.equal(normalizeLineDiscount("cortesía"), null);
});

test("calculatePendingTabTotal: la línea en cortesía no suma pero las demás sí", () => {
  const total = calculatePendingTabTotal([
    { key: "a", variantId: "v1", productName: "Cantarito", variantName: "Único", unitPrice: 120, quantity: 1, discount: CORTESIA },
    { key: "b", variantId: "v2", productName: "Paloma", variantName: "Único", unitPrice: 45, quantity: 2, discount: null },
  ]);
  assert.equal(total, 90);
});

test("buildOpenAccountSaleItems: incluye discount solo en la línea que lo tiene", () => {
  const items = buildOpenAccountSaleItems([
    { variantId: "v1", productName: "Cantarito", unitPrice: 120, quantity: 1, discount: CORTESIA },
    { variantId: "v2", productName: "Paloma", unitPrice: 45, quantity: 2, discount: null },
  ]);
  assert.deepEqual(items[0], { variantId: "v1", quantity: 1, discount: { ...CORTESIA } });
  assert.deepEqual(items[1], { variantId: "v2", quantity: 2 });
  assert.equal("discount" in items[1], false);
});

test("buildOpenAccountSaleItems: la línea custom de cuenta va como cobro personalizado sin discount", () => {
  const items = buildOpenAccountSaleItems([
    { variantId: "custom", productName: "Renta de bocina", unitPrice: 300, quantity: 1, discount: CORTESIA },
  ]);
  assert.deepEqual(items[0], {
    isCustom: true,
    description: "Renta de bocina",
    amount: 300,
    quantity: 1,
  });
  assert.equal("discount" in items[0], false);
});

test("settlePayments: total cero no genera pagos y total positivo genera uno solo", () => {
  assert.deepEqual(settlePayments(0, "EFECTIVO"), []);
  assert.deepEqual(settlePayments(225, "EFECTIVO"), [{ method: "EFECTIVO", amount: 225 }]);
});

test("linesExceedDiscountLimit: cortesía supera, 10% no y sin límite nunca", () => {
  assert.equal(
    linesExceedDiscountLimit([{ unitPrice: 120, quantity: 1, discount: CORTESIA }], 20),
    true,
  );
  assert.equal(
    linesExceedDiscountLimit([{ unitPrice: 100, quantity: 1, discount: DIEZ_PORCIENTO }], 20),
    false,
  );
  assert.equal(
    linesExceedDiscountLimit([{ unitPrice: 120, quantity: 1, discount: CORTESIA }], null),
    false,
  );
});

test("calculateTableOrderTotal: descuenta la cortesía y suma el resto", () => {
  const total = calculateTableOrderTotal([
    { key: "a", variantId: "v1", productName: "Cantarito", variantName: "Único", unitPrice: 120, quantity: 1, discount: CORTESIA },
    { key: "b", variantId: "v2", productName: "Paloma", variantName: "Único", unitPrice: 45, quantity: 2, discount: null },
  ]);
  assert.equal(total, 90);
});
