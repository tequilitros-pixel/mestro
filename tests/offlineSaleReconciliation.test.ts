import assert from "node:assert/strict";
import test from "node:test";
import { saleReconciliation } from "../lib/offline/saleReconciliation";

test("operación fuera de la cola significa venta confirmada por el servidor", () => {
  assert.equal(saleReconciliation(undefined), "confirmed");
});

test("operación en cola o enviándose sigue pendiente de conciliación, no pagada", () => {
  assert.equal(saleReconciliation("pending"), "pending");
  assert.equal(saleReconciliation("syncing"), "pending");
});

test("operación fallida queda por conciliar con motivo visible", () => {
  assert.equal(saleReconciliation("failed"), "failed");
});

test("operación cancelada por el usuario libera la cuenta sin cobrarla", () => {
  assert.equal(saleReconciliation("cancelled"), "released");
});
