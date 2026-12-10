import assert from "node:assert/strict";
import test from "node:test";
import {
  createSyncBlockers,
  isOperationBlocked,
  offlineQueueDecision,
  operationFamily,
  registerBlockedOperation,
} from "../lib/offline/syncPolicy";
import type { OfflineOperation } from "../lib/offline/types";

test("una operación POS cancelada nunca se reenvía automáticamente", () => {
  assert.equal(offlineQueueDecision("cancelled"), "skip");
});
test("un cobro fallido no se reenvía solo, pero ya no detiene la pasada entera", () => {
  // Antes devolvía "stop" y UNA operación rechazada congelaba la cola
  // completa (incidente del 9 dic 2026). Ahora se salta y solo bloquea
  // a sus dependientes y a su misma familia vía SyncBlockers.
  assert.equal(offlineQueueDecision("failed"), "skip");
});
test("una operación sin confirmación al cerrar la pestaña no se reenvía a ciegas", () => {
  assert.equal(offlineQueueDecision("syncing"), "stop");
});
test("solo una operación nueva puede reclamar turno de envío", () => {
  assert.equal(offlineQueueDecision("pending"), "claim");
});

const op = (id: string, kind: OfflineOperation["kind"], payload: Record<string, unknown> = {}): OfflineOperation => ({
  id, kind, payload, createdAt: "2026-12-09T00:00:00Z", attempts: 1, status: "failed", lastError: "Rechazada",
});

test("la familia es el prefijo del kind", () => {
  assert.equal(operationFamily("pos.sale.create"), "pos");
  assert.equal(operationFamily("timeclock.clock-in"), "timeclock");
  assert.equal(operationFamily("cash-cut.close"), "cash-cut");
  assert.equal(operationFamily("boiler.session.start"), "boiler");
});

test("una entrada de checador rechazada bloquea al checador, no a las ventas", () => {
  const blockers = createSyncBlockers();
  registerBlockedOperation(blockers, op("c1", "timeclock.clock-in", { branchId: "bar", clockIn: "2026-11-26T15:54:00Z" }));
  assert.equal(isOperationBlocked(op("c2", "timeclock.clock-out", { entryId: "otra" }), blockers), true);
  assert.equal(isOperationBlocked(op("v1", "pos.sale.create"), blockers), false);
  assert.equal(isOperationBlocked(op("k1", "cash-cut.open"), blockers), false);
  assert.equal(isOperationBlocked(op("b1", "boiler.session.start"), blockers), false);
});

test("la salida ligada a la entrada rechazada queda bloqueada aunque cambie la familia", () => {
  const blockers = createSyncBlockers();
  registerBlockedOperation(blockers, op("c1", "timeclock.clock-in"));
  const clockOut = op("c2", "timeclock.clock-out", { entryId: "c1" });
  assert.equal(isOperationBlocked(clockOut, blockers), true);
});

test("una venta rechazada bloquea a su familia y al cierre de caja, no al checador", () => {
  const blockers = createSyncBlockers();
  registerBlockedOperation(blockers, op("v1", "pos.sale.create"));
  assert.equal(isOperationBlocked(op("v2", "pos.sale.create"), blockers), true);
  assert.equal(isOperationBlocked(op("r1", "pos.sale.email", { saleId: "v1" }), blockers), true);
  assert.equal(isOperationBlocked(op("k1", "cash-cut.close", { cashCutId: "x" }), blockers), true);
  assert.equal(isOperationBlocked(op("k2", "cash-cut.venta.set", { cashCutId: "x" }), blockers), true);
  assert.equal(isOperationBlocked(op("k3", "cash-cut.open"), blockers), false);
  assert.equal(isOperationBlocked(op("c1", "timeclock.clock-in"), blockers), false);
});
