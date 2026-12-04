import assert from "node:assert/strict";
import { test } from "node:test";
import { blindCashCount, canReviewCashCount, cashCloseReceipt } from "../../lib/cash-cuts/blindCount";

const closed = { responsibleId: "cashier", status: "CERRADO" };

test("cashiers and a manager counting their own cash cannot review the comparison", () => {
  const scope = (id: string, role: string, canSeeHistory: boolean) => ({ user: { id, role }, canSeeHistory });
  assert.equal(canReviewCashCount(scope("cashier", "ENCARGADO", false), closed), false);
  assert.equal(canReviewCashCount(scope("cashier", "GERENTE", true), closed), false);
  assert.equal(canReviewCashCount(scope("admin", "ADMIN", true), closed), true);
  assert.equal(canReviewCashCount(scope("other", "GERENTE", true), closed), true);
  assert.equal(canReviewCashCount(scope("other", "GERENTE", true), { ...closed, status: "ABIERTO" }), false);
});

test("the offline copy cannot disclose expected cash, variance, or audit detail", () => {
  const cut = { cashCounted: 982, cashExpected: 876, difference: 106, canReviewCashCount: true, auditEntries: [{ newValue: "diferencia: 106" }] };
  const local = blindCashCount(cut);
  assert.equal(local.cashExpected, null);
  assert.equal(local.difference, null);
  assert.equal(local.canReviewCashCount, false);
  assert.deepEqual(local.auditEntries, []);
  assert.equal(local.cashCounted, 982);
  assert.equal(cut.cashExpected, 876);
});

test("close receipt exposes only the quantities that the cashier declared", () => {
  const fields = { id: "cut", status: "CERRADO", closedAt: new Date(), cashCounted: 982, envelopeAmount: 900, envelopeNumber: "S-1", nextFund: 82 };
  const full = { ...fields, cashExpected: 876, difference: 106, auditEntries: [], startingFund: 400 };
  assert.deepEqual(cashCloseReceipt(full), fields);
});
