import assert from "node:assert/strict";
import test from "node:test";
import { describeFailedOperation, localSyncReference, needsSaleIdentityReview, validateClockInDiscardReason } from "../lib/offline/review";
import type { OfflineOperation } from "../lib/offline/types";

const failed: OfflineOperation = {
  id: "abcde123-bbbb-4444-9999-123456789abc", kind: "pos.sale.create", payload: {},
  createdAt: "2026-12-04T02:00:00Z", status: "failed", attempts: 1,
};

test("review shows the existing reference and the saved failure without mutating the sale", () => {
  const sale = Object.freeze({ ...failed, lastError: "No tienes un corte de caja propio abierto." });
  assert.equal(localSyncReference(sale.id), "LOCAL-ABCDE123");
  assert.equal(describeFailedOperation(sale), sale.lastError);
  assert.equal(sale.status, "failed");
  assert.equal(needsSaleIdentityReview(sale), false);
  assert.match(describeFailedOperation(failed), /No se guardó un motivo/);
});

test("sales with conflicting IDs require reconciliation even if the old failure has no message", () => {
  const sale = { ...failed, payload: { clientOperationId: "another-id" } };
  assert.equal(needsSaleIdentityReview(sale), true);
  assert.match(describeFailedOperation(sale), /dos identificadores/);
  assert.equal(needsSaleIdentityReview({ ...failed, lastError: "POS_IDENTITY_REVIEW_REQUIRED" }), true);
});

test("el motivo de descarte de una entrada sin turno es obligatorio y acotado", () => {
  assert.equal(validateClockInDiscardReason(undefined), null);
  assert.equal(validateClockInDiscardReason(""), null);
  assert.equal(validateClockInDiscardReason("  ab "), null);
  assert.equal(validateClockInDiscardReason("  Entrada duplicada  "), "Entrada duplicada");
  assert.equal(validateClockInDiscardReason("x".repeat(501)), null);
});
