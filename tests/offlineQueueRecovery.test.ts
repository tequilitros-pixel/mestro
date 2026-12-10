import assert from "node:assert/strict";
import test from "node:test";
import { syncOfflineQueue } from "../lib/offline/sync";
import { cancelQueuedOperation, discardDuplicateClockIn, discardUnmatchedClockIn, retryQueuedOperation } from "../lib/offline/queue";
import type { OfflineOperation } from "../lib/offline/types";

// Simula operaciones IndexedDB readwrite con get+put dentro de la MISMA
// transacción, incluida la notificación de commit después del último write.
const rows = new Map<string, OfflineOperation>();
let storageFails = false;
type MockRequest = { result?: unknown; onsuccess?: () => void; onerror?: () => void };
type MockTransaction = {
  oncomplete?: () => void;
  onabort?: () => void;
  onerror?: () => void;
  error?: Error;
};
Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  setItem() { if (storageFails) throw new Error("Storage denied"); },
} });
Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {
  open() {
    const opening: MockRequest = {};
    queueMicrotask(() => {
      opening.result = {
        close() {},
        transaction() {
          const tx: MockTransaction & { objectStore?: () => object } = {};
          let pending = 0;
          let done = false;
          const request = (work: () => unknown) => {
            const req: MockRequest = {};
            pending++;
            queueMicrotask(() => {
              if (done) return;
              try {
                req.result = work();
                req.onsuccess?.();
              } catch (error) {
                done = true;
                tx.error = error instanceof Error ? error : new Error(String(error));
                tx.onerror?.();
                tx.onabort?.();
              } finally {
                pending--;
                queueMicrotask(() => {
                  if (!done && pending === 0) {
                    done = true;
                    tx.oncomplete?.();
                  }
                });
              }
            });
            return req;
          };
          tx.objectStore = () => ({
            getAll: () => request(() => structuredClone([...rows.values()])),
            get: (id: string) => request(() => rows.has(id) ? structuredClone(rows.get(id)) : undefined),
            put: (row: OfflineOperation) => request(() => { rows.set(row.id, structuredClone(row)); return row.id; }),
            add: (row: OfflineOperation) => request(() => {
              if (rows.has(row.id)) throw new Error("ConstraintError");
              rows.set(row.id, structuredClone(row)); return row.id;
            }),
            delete: (id: string) => request(() => rows.delete(id)),
          });
          return tx;
        },
      };
      opening.onsuccess?.();
    });
    return opening;
  },
} });
const operation = (id: string, kind: OfflineOperation["kind"] = "pos.sale.create"): OfflineOperation => ({
  id, kind, payload: { clientOperationId: id }, createdAt: `2026-09-05T00:00:0${id}Z`, attempts: 0, status: "pending",
});
function reset(...operations: OfflineOperation[]) { rows.clear(); storageFails = false; for (const row of operations) rows.set(row.id, row); }

test("venta fallida detiene la cola; solo el reintento manual usa el mismo ID", async () => {
  reset(operation("1"), operation("2"));
  const sent: string[] = [];
  let fail = true;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    sent.push(body.clientOperationId);
    return Response.json({ error: "Rejected" }, { status: body.clientOperationId === "1" && fail ? 422 : 200 });
  };
  await syncOfflineQueue();
  assert.deepEqual(sent, ["1"]);
  assert.equal(rows.get("1")?.status, "failed");
  assert.equal(rows.get("2")?.status, "pending");
  fail = false;
  await syncOfflineQueue();
  assert.deepEqual(sent, ["1"]); // no auto retry
  assert.equal(await retryQueuedOperation("1"), true);
  await syncOfflineQueue();
  assert.deepEqual(sent, ["1", "1", "2"]);
  assert.equal(rows.size, 0);
});

test("respuesta perdida (fallo de red): vuelve a pendiente y el reintento automático conserva la idempotencia", async () => {
  reset(operation("1"));
  const committed = new Map<string, string>();
  let effects = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (!committed.has(body.clientOperationId)) {
      committed.set(body.clientOperationId, String(init?.body)); effects++;
      throw new TypeError("Response lost after commit");
    }
    assert.equal(String(init?.body), committed.get(body.clientOperationId));
    return Response.json({ id: body.clientOperationId });
  };
  await syncOfflineQueue();
  // Sin respuesta HTTP no hay rechazo: queda pendiente de reintento, no
  // "failed", y el motivo se muestra en español, no el crudo del navegador.
  assert.equal(rows.get("1")?.status, "pending");
  assert.equal(rows.get("1")?.attempts, 1);
  assert.match(rows.get("1")!.lastError!, /Sin conexión con el servidor/);
  assert.equal(effects, 1);
  // El siguiente ciclo la reintenta SOLO, con el mismo clientOperationId:
  // el servidor deduplica y no hay doble venta.
  await syncOfflineQueue();
  assert.equal(effects, 1);
  assert.equal(rows.size, 0);
});

test("fallo de red 'Load failed' detiene solo la pasada; el siguiente ciclo drena la cola en orden", async () => {
  reset(operation("1"), operation("2"));
  const sent: string[] = [];
  let networkDown = true;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    sent.push(body.clientOperationId);
    if (networkDown) throw new TypeError("Load failed");
    return Response.json({ id: body.clientOperationId });
  };
  await syncOfflineQueue();
  assert.deepEqual(sent, ["1"]); // la pasada se detiene, sin quemar la cola
  assert.equal(rows.get("1")?.status, "pending");
  assert.equal(rows.get("2")?.status, "pending");
  networkDown = false;
  await syncOfflineQueue();
  assert.deepEqual(sent, ["1", "1", "2"]); // FIFO conservado, sin adelantos
  assert.equal(rows.size, 0);
});

test("operación legada 'failed' por 'Load failed' se reactiva sola al sincronizar", async () => {
  const legacy = operation("1");
  legacy.status = "failed"; legacy.attempts = 1; legacy.lastError = "Load failed";
  reset(legacy, operation("2"));
  const sent: string[] = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)).clientOperationId);
    return Response.json({ id: JSON.parse(String(init?.body)).clientOperationId });
  };
  await syncOfflineQueue();
  assert.deepEqual(sent, ["1", "2"]);
  assert.equal(rows.size, 0);
});

test("operación legada 'failed' por rechazo del servidor NO se reactiva sola y sigue bloqueando", async () => {
  const rejected = operation("1");
  rejected.status = "failed"; rejected.attempts = 1;
  rejected.lastError = "No tienes un corte de caja abierto en esta sucursal.";
  reset(rejected, operation("2"));
  let requests = 0;
  globalThis.fetch = async () => { requests++; return Response.json({}); };
  await syncOfflineQueue();
  assert.equal(requests, 0);
  assert.equal(rows.get("1")?.status, "failed");
  assert.equal(rows.get("2")?.status, "pending");
});

test("IDs antiguos distintos quedan retenidos para conciliación y bloquean la siguiente", async () => {
  const legacy = operation("1"); legacy.payload = { clientOperationId: "original" };
  reset(legacy, operation("2"));
  const sent: string[] = [];
  globalThis.fetch = async (_url, init) => { sent.push(JSON.parse(String(init?.body)).clientOperationId); return Response.json({}); };
  await syncOfflineQueue();
  assert.deepEqual(sent, []);
  assert.equal(rows.get("1")?.id, "1");
  assert.deepEqual(rows.get("1")?.payload, legacy.payload);
  assert.match(rows.get("1")!.lastError!, /POS_IDENTITY_REVIEW_REQUIRED/);
  assert.equal(rows.get("2")?.status, "pending");
});

test("fallo POS conserva cierre de caja y operaciones siguientes sin transmitir", async () => {
  reset(operation("1"), operation("2", "cash-cut.close"), operation("3"));
  let requests = 0;
  globalThis.fetch = async () => { requests++; return Response.json({}, { status: 500 }); };
  await syncOfflineQueue();
  assert.equal(requests, 1);
  assert.equal(rows.get("2")?.status, "pending");
  assert.equal(rows.get("3")?.status, "pending");
});

test("cancelación es auditable y nunca se envía", async () => {
  reset(operation("1"), operation("2"));
  assert.equal(await cancelQueuedOperation("1", "Cliente desistió"), true);
  assert.equal(rows.get("1")?.status, "cancelled");
  assert.equal(await retryQueuedOperation("1"), false);
  const sent: string[] = [];
  globalThis.fetch = async (_url, init) => { sent.push(JSON.parse(String(init?.body)).clientOperationId); return Response.json({}); };
  await syncOfflineQueue();
  assert.deepEqual(sent, ["2"]);
  assert.equal(rows.get("1")?.status, "cancelled");
});

test("una operación atrapada en syncing requiere conciliación, nunca reenvío automático", async () => {
  const inFlight = operation("1"); inFlight.status = "syncing";
  reset(inFlight, operation("2"));
  let requests = 0;
  globalThis.fetch = async () => { requests++; return Response.json({}); };
  await syncOfflineQueue();
  assert.equal(requests, 0);
  assert.equal(rows.get("1")?.status, "syncing");
  assert.equal(rows.get("2")?.status, "pending");
});

test("falla de localStorage después de respuesta exitosa no revive la venta", async () => {
  reset(operation("1")); storageFails = true;
  globalThis.fetch = async () => Response.json({});
  await assert.doesNotReject(syncOfflineQueue());
  assert.equal(rows.size, 0);
});

test("rechazo por sucursal distinta conserva el error y no manda recibos ni cierra caja", async () => {
  const sale = operation("1");
  sale.payload = { clientOperationId: "1", branchId: "canoas" };
  const receipt = operation("2", "pos.sale.email");
  receipt.payload = { saleId: "1" };
  reset(sale, receipt, operation("3", "cash-cut.close"));
  const message = "Tienes un corte abierto en Colotlán Centro. Cierra ese corte antes de operar en otra sucursal.";
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json({ error: { code: "CASH_SESSION_NOT_OPEN", message, retryable: false } }, { status: 409 });
  };
  await syncOfflineQueue();
  assert.equal(requests, 1);
  assert.equal(rows.get("1")?.status, "failed");
  assert.equal(rows.get("1")?.lastError, message);
  assert.deepEqual(rows.get("1")?.payload, sale.payload);
  assert.equal(rows.get("2")?.status, "pending");
  assert.equal(rows.get("3")?.status, "pending");
});

const localClockIn: OfflineOperation = {
  ...operation("1", "timeclock.clock-in"),
  status: "failed", lastError: "Ya existe un turno abierto",
  payload: { branchId: "bar", clockIn: "2026-12-04T01:40:00Z" },
};
const existingShift = { id: "server-shift", branchId: "bar", clockIn: "2026-12-03T23:30:00Z" };

test("confirmed duplicate timeclock entry is preserved locally and the following operation can sync", async () => {
  reset(localClockIn, operation("2"));
  const sent: string[] = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)).clientOperationId);
    return Response.json({ success: true }, { status: 201 });
  };
  assert.equal(await discardDuplicateClockIn("1", existingShift), "discarded");
  assert.equal(rows.get("1")?.status, "cancelled");
  assert.match(rows.get("1")?.lastError ?? "", /server-shift/);
  assert.deepEqual(rows.get("1")?.payload, localClockIn.payload);
  assert.deepEqual(sent, []);
  await syncOfflineQueue();
  assert.deepEqual(sent, ["2"]);
  assert.ok(rows.has("1"));
});

test("never discards a clock-in if a queued clock-out would lose its entry", async () => {
  reset(localClockIn, { ...operation("2", "timeclock.clock-out"), payload: { entryId: "1" } });
  assert.equal(await discardDuplicateClockIn("1", existingShift), "dependent-clock-out");
  assert.equal(rows.get("1")?.status, "failed");
  assert.equal(rows.get("2")?.status, "pending");
});

test("never discards a sale, another clock-in error, a different branch, or an old shift", async () => {
  reset(localClockIn, { ...operation("2"), status: "failed", lastError: localClockIn.lastError }, {
    ...localClockIn, id: "3", lastError: "Sucursal no autorizada",
  });
  assert.equal(await discardDuplicateClockIn("2", existingShift), "not-matching");
  assert.equal(await discardDuplicateClockIn("3", existingShift), "not-matching");
  assert.equal(await discardDuplicateClockIn("1", { ...existingShift, branchId: "other" }), "not-matching");
  assert.equal(await discardDuplicateClockIn("1", { ...existingShift, clockIn: "2026-12-01T23:30:00Z" }), "not-matching");
  assert.ok([...rows.values()].every((row) => row.status === "failed"));
});

// ── Incidente 9 dic 2026 ─────────────────────────────────────────────
// Una entrada de checador creada sin conexión el 26 nov 2026 fue
// rechazada por el servidor ("Ya existe un turno abierto") y, como la
// cola era FIFO estricta, bloqueó las ventas del evento de Villa
// Guerrero. La política nueva bloquea solo dependientes y misma
// familia: las ventas avanzan aunque la entrada siga "con error".

const staleClockIn: OfflineOperation = {
  id: "9390168e-0000-4000-8000-000000000001", kind: "timeclock.clock-in",
  payload: { branchId: "bar", clockIn: "2026-11-26T15:54:00.000Z" },
  createdAt: "2026-11-26T15:54:00.000Z", attempts: 1, status: "failed",
  lastError: "Ya existe un turno abierto",
};
const eventSale = (id: string, minute: string): OfflineOperation => ({
  id, kind: "pos.sale.create", payload: { clientOperationId: id },
  createdAt: `2026-12-10T05:${minute}:00.000Z`, attempts: 0, status: "pending",
});

test("incidente 9 dic: la entrada rechazada del 26 nov no bloquea las ventas del evento", async () => {
  reset(staleClockIn, eventSale("venta-1", "10"), eventSale("venta-2", "11"));
  const sent: string[] = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)).clientOperationId);
    return Response.json({ id: JSON.parse(String(init?.body)).clientOperationId });
  };
  await syncOfflineQueue();
  assert.deepEqual(sent, ["venta-1", "venta-2"]);
  assert.equal(rows.get(staleClockIn.id)?.status, "failed");
  assert.equal(rows.get(staleClockIn.id)?.lastError, "Ya existe un turno abierto");
  assert.equal(rows.size, 1);
});

test("rechazo en la misma pasada: otros tipos avanzan; la familia y los dependientes esperan", async () => {
  const clockIn: OfflineOperation = {
    id: "c1", kind: "timeclock.clock-in", payload: { branchId: "bar", clockIn: "2026-12-10T05:00:00.000Z" },
    createdAt: "2026-12-10T05:00:00.000Z", attempts: 0, status: "pending",
  };
  const dependentOut: OfflineOperation = {
    id: "c2", kind: "timeclock.clock-out", payload: { entryId: "c1", clockOut: "2026-12-10T06:00:00.000Z" },
    createdAt: "2026-12-10T05:01:00.000Z", attempts: 0, status: "pending",
  };
  const sale = eventSale("venta-1", "02");
  const secondClockIn: OfflineOperation = {
    ...clockIn, id: "c3", createdAt: "2026-12-10T05:03:00.000Z",
    payload: { branchId: "bar", clockIn: "2026-12-10T05:03:00.000Z" },
  };
  reset(clockIn, dependentOut, sale, secondClockIn);
  const sentUrls: string[] = [];
  globalThis.fetch = async (url, init) => {
    sentUrls.push(String(url));
    if (String(url) === "/api/timeclock/sync") {
      return Response.json({ success: false, error: "Ya existe un turno abierto" }, { status: 409 });
    }
    return Response.json({ id: JSON.parse(String(init?.body)).clientOperationId });
  };
  await syncOfflineQueue();
  assert.deepEqual(sentUrls, ["/api/timeclock/sync", "/api/pos/sales"]);
  assert.equal(rows.get("c1")?.status, "failed");
  assert.equal(rows.get("c1")?.lastError, "Ya existe un turno abierto");
  assert.equal(rows.get("c2")?.status, "pending"); // salida dependiente de c1
  assert.equal(rows.get("c3")?.status, "pending"); // misma familia
  assert.equal(rows.has("venta-1"), false); // la venta sí subió
});

test("una venta rechazada no bloquea al checador, pero sí el cierre de su corte", async () => {
  const sale = eventSale("venta-1", "00");
  const clockIn: OfflineOperation = {
    id: "c1", kind: "timeclock.clock-in", payload: { branchId: "bar", clockIn: "2026-12-10T05:01:00.000Z" },
    createdAt: "2026-12-10T05:01:00.000Z", attempts: 0, status: "pending",
  };
  const close: OfflineOperation = {
    id: "k1", kind: "cash-cut.close", payload: { cashCutId: "cut-1" },
    createdAt: "2026-12-10T05:02:00.000Z", attempts: 0, status: "pending",
  };
  reset(sale, clockIn, close);
  const sentUrls: string[] = [];
  globalThis.fetch = async (url) => {
    sentUrls.push(String(url));
    if (String(url) === "/api/pos/sales") return Response.json({ error: "Rejected" }, { status: 422 });
    return Response.json({ success: true });
  };
  await syncOfflineQueue();
  assert.deepEqual(sentUrls, ["/api/pos/sales", "/api/timeclock/sync"]);
  assert.equal(rows.get("venta-1")?.status, "failed");
  assert.equal(rows.has("c1"), false); // el checador sí subió
  assert.equal(rows.get("k1")?.status, "pending"); // el cierre espera conciliación
});

// ── Descarte de la entrada sin turno (salida manual segura) ─────────

test("descartar la entrada sin turno exige motivo y la deja cancelada con el motivo guardado", async () => {
  reset(staleClockIn, eventSale("venta-1", "10"));
  assert.equal(await discardUnmatchedClockIn(staleClockIn.id, "  "), "reason-required");
  assert.equal(await discardUnmatchedClockIn(staleClockIn.id, "ab"), "reason-required");
  assert.equal(rows.get(staleClockIn.id)?.status, "failed");
  assert.equal(
    await discardUnmatchedClockIn(staleClockIn.id, "La entrada real quedó registrada en línea; esta era la copia sin conexión."),
    "discarded",
  );
  assert.equal(rows.get(staleClockIn.id)?.status, "cancelled");
  assert.match(rows.get(staleClockIn.id)?.lastError ?? "", /Motivo: La entrada real quedó registrada en línea/);
  assert.equal(await retryQueuedOperation(staleClockIn.id), false); // cancelada: nunca se reenvía
  const sent: string[] = [];
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)).clientOperationId);
    return Response.json({ id: JSON.parse(String(init?.body)).clientOperationId });
  };
  await syncOfflineQueue();
  assert.deepEqual(sent, ["venta-1"]); // la descartada jamás se transmite
});

test("no se descarta la entrada sin turno si una salida en cola depende de ella", async () => {
  const dependentOut: OfflineOperation = {
    id: "c-out", kind: "timeclock.clock-out", payload: { entryId: staleClockIn.id, clockOut: "2026-11-26T23:00:00.000Z" },
    createdAt: "2026-11-26T23:00:00.000Z", attempts: 0, status: "pending",
  };
  reset(staleClockIn, dependentOut);
  assert.equal(await discardUnmatchedClockIn(staleClockIn.id, "Entrada duplicada sin turno."), "dependent-clock-out");
  assert.equal(rows.get(staleClockIn.id)?.status, "failed");
  assert.equal(rows.get("c-out")?.status, "pending");
});

test("el descarte sin turno no aplica a ventas ni a otros motivos de rechazo", async () => {
  const otherError: OfflineOperation = { ...staleClockIn, id: "c9", lastError: "Sucursal no autorizada" };
  const failedSale: OfflineOperation = { ...eventSale("venta-9", "10"), status: "failed", lastError: "Ya existe un turno abierto" };
  reset(otherError, failedSale);
  assert.equal(await discardUnmatchedClockIn("c9", "Motivo válido de descarte."), "not-matching");
  assert.equal(await discardUnmatchedClockIn("venta-9", "Motivo válido de descarte."), "not-matching");
  assert.equal(rows.get("c9")?.status, "failed");
  assert.equal(rows.get("venta-9")?.status, "failed");
});
