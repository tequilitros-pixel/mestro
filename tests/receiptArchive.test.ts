import test from "node:test";
import assert from "node:assert/strict";
import type { ReceiptData } from "@/components/pos/ReceiptTicket";
import {
  RECEIPT_RETENTION_MS,
  buildStoredReceipt,
  isReceiptExpired,
  mergeSyncedSaleCode,
  pruneExpiredReceipts,
  receiptArchiveKey,
} from "@/lib/pos/receiptArchive";

const receipt: ReceiptData = {
  saleId: "op-123",
  saleCode: "LOCAL-OP123",
  branchName: "Colotlán Centro",
  branchAddress: "Hidalgo 33",
  date: "17/12/2026 21:40",
  cashierName: "Rubí Ramos",
  items: [{ name: "Cantarito Grande", quantity: 2, unitPrice: 100, lineTotal: 200 }],
  subtotal: 200,
  discountAmount: 0,
  total: 200,
  payments: [{ method: "EFECTIVO", amount: 200 }],
  cashReceived: 200,
  change: 0,
  isOffline: true,
};

test("la clave del archivo es el id de la venta/operación", () => {
  assert.equal(receiptArchiveKey(receipt), "op-123");
  const stored = buildStoredReceipt(receipt, "op-123", new Date("2026-12-17T21:40:00Z"));
  assert.equal(stored.key, "op-123");
  assert.equal(stored.operationId, "op-123");
  assert.equal(stored.receipt.cashierName, "Rubí Ramos");
});

test("retención de 30 días: dentro se conserva, fuera expira", () => {
  const now = new Date("2026-12-17T12:00:00Z");
  const recent = new Date(now.getTime() - RECEIPT_RETENTION_MS + 60_000).toISOString();
  const old = new Date(now.getTime() - RECEIPT_RETENTION_MS - 60_000).toISOString();
  assert.equal(isReceiptExpired(recent, now), false);
  assert.equal(isReceiptExpired(old, now), true);
  assert.equal(isReceiptExpired("no-es-fecha", now), true);

  const kept = pruneExpiredReceipts(
    [
      { savedAt: recent, id: "a" },
      { savedAt: old, id: "b" },
    ],
    now,
  );
  assert.deepEqual(kept.map((item) => item.id), ["a"]);
});

test("al sincronizar, el snapshot adopta el folio real y conserva todo lo demás", () => {
  const merged = mergeSyncedSaleCode(receipt, "POS-CEN-ABCDEF123456");
  assert.equal(merged.saleCode, "POS-CEN-ABCDEF123456");
  assert.equal(merged.isOffline, false);
  assert.equal(merged.cashierName, "Rubí Ramos");
  assert.equal(merged.items[0].name, "Cantarito Grande");
  assert.equal(merged.total, 200);
  // Sin folio nuevo no se toca el recibo.
  assert.equal(mergeSyncedSaleCode(receipt, ""), receipt);
  assert.equal(mergeSyncedSaleCode(receipt, receipt.saleCode), receipt);
});
