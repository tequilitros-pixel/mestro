import assert from "node:assert/strict";
import test from "node:test";
import { shouldQueueCashCutOpenOnFailure } from "../../lib/offline/failure";

/*
 * Respaldo de la apertura de corte: si el POST en línea se rechaza a
 * nivel red (el dispositivo se creía en línea pero la red está muerta),
 * la apertura debe caer a la cola local en vez de dejar al trabajador
 * en un error sin salida. Con evento vinculado nunca: esa apertura
 * valida inventario contra el servidor.
 */

test("un fallo de red sin evento cae a la cola local", () => {
  assert.equal(
    shouldQueueCashCutOpenOnFailure(new TypeError("Load failed"), { hasEvent: false }),
    true,
  );
  assert.equal(
    shouldQueueCashCutOpenOnFailure(new TypeError("Failed to fetch"), { hasEvent: false }),
    true,
  );
  assert.equal(
    shouldQueueCashCutOpenOnFailure(
      new Error("The Internet connection appears to be offline."),
      { hasEvent: false },
    ),
    true,
  );
});

test("con evento vinculado nunca se respalda a la cola", () => {
  assert.equal(
    shouldQueueCashCutOpenOnFailure(new TypeError("Load failed"), { hasEvent: true }),
    false,
  );
});

test("un rechazo del servidor no se disfraza de apertura offline", () => {
  assert.equal(
    shouldQueueCashCutOpenOnFailure(new Error("Ya tienes un corte abierto"), { hasEvent: false }),
    false,
  );
  assert.equal(
    shouldQueueCashCutOpenOnFailure(new Error("Error de sincronización (500)"), { hasEvent: false }),
    false,
  );
});
