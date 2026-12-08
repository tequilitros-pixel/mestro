import assert from "node:assert/strict";
import test from "node:test";
import {
  NETWORK_FAILURE_MESSAGE,
  classifySyncFailure,
  isNetworkFailureMessage,
  syncFailureMessage,
} from "../lib/offline/failure";
import { describeFailedOperation } from "../lib/offline/review";
import { formatSyncStatusLabel } from "../lib/offline/status";
import type { OfflineOperation } from "../lib/offline/types";

const failedSale = (lastError?: string): OfflineOperation => ({
  id: "ee7939b8-0000-4000-8000-000000000000",
  kind: "pos.sale.create",
  payload: { clientOperationId: "ee7939b8-0000-4000-8000-000000000000" },
  createdAt: "2026-12-07T06:41:00.000Z",
  attempts: 1,
  status: "failed",
  lastError,
});

test("el TypeError del fetch es fallo de red, nunca rechazo del servidor", () => {
  assert.equal(classifySyncFailure(new TypeError("Load failed")), "network"); // Safari
  assert.equal(classifySyncFailure(new TypeError("Failed to fetch")), "network"); // Chrome
  assert.equal(classifySyncFailure(new TypeError("NetworkError when attempting to fetch resource.")), "network"); // Firefox
  assert.equal(classifySyncFailure(new Error("Failed to fetch")), "network"); // por mensaje
  assert.equal(classifySyncFailure("Load failed"), "network"); // lastError legado guardado
});

test("los rechazos con respuesta HTTP son del servidor y quedan terminales", () => {
  assert.equal(classifySyncFailure(new Error("La sesión no está autorizada para sincronizar")), "server"); // 401/403
  assert.equal(classifySyncFailure(new Error("Error de sincronización (409)")), "server");
  assert.equal(classifySyncFailure(new Error("No tienes un corte de caja abierto en esta sucursal.")), "server");
  assert.equal(classifySyncFailure(new Error("Ya existe un turno abierto")), "server");
  assert.equal(classifySyncFailure(new Error("INSUFFICIENT_STOCK")), "server");
});

test("la identidad duplicada legada exige revisión, no reintento", () => {
  assert.equal(
    classifySyncFailure(new Error("POS_IDENTITY_REVIEW_REQUIRED: El cobro conserva dos identificadores.")),
    "review",
  );
});

test("el motivo de un fallo de red se muestra en español, jamás 'Load failed'", () => {
  assert.equal(syncFailureMessage(new TypeError("Load failed")), NETWORK_FAILURE_MESSAGE);
  assert.match(NETWORK_FAILURE_MESSAGE, /Sin conexión con el servidor/);
  assert.match(NETWORK_FAILURE_MESSAGE, /reintentará/i);
  // El motivo del servidor se conserva tal cual.
  assert.equal(syncFailureMessage(new Error("Sin corte abierto")), "Sin corte abierto");
});

test("describeFailedOperation traduce el 'Load failed' legado y conserva motivos del servidor", () => {
  assert.equal(describeFailedOperation(failedSale("Load failed")), NETWORK_FAILURE_MESSAGE);
  assert.equal(describeFailedOperation(failedSale("Failed to fetch")), NETWORK_FAILURE_MESSAGE);
  assert.equal(
    describeFailedOperation(failedSale("No tienes un corte de caja abierto en esta sucursal.")),
    "No tienes un corte de caja abierto en esta sucursal.",
  );
});

test("isNetworkFailureMessage no confunde mensajes del dominio", () => {
  assert.equal(isNetworkFailureMessage("Load failed"), true);
  assert.equal(isNetworkFailureMessage("The network connection was lost."), true);
  assert.equal(isNetworkFailureMessage(NETWORK_FAILURE_MESSAGE), true);
  assert.equal(isNetworkFailureMessage("Ya existe un turno abierto"), false);
  assert.equal(isNetworkFailureMessage("Error de sincronización (500)"), false);
});

test("el contador distingue pendientes de sincronizar de errores del servidor", () => {
  // Tras un fallo de red la operación cuenta como pendiente (se
  // reintentará sola), no como "con error".
  assert.equal(
    formatSyncStatusLabel({ online: true, syncing: false, failed: 0, pending: 17, lastSyncedAt: null }),
    "17 pendientes",
  );
  assert.equal(
    formatSyncStatusLabel({ online: true, syncing: false, failed: 1, pending: 16, lastSyncedAt: null }),
    "1 con error · 16 pendientes · Revisar",
  );
});
