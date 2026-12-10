"use client";

import type { OfflineOperation } from "./types";
import { conflictingClockIn, isComparableClockIn, validateClockInDiscardReason } from "./review";

const DATABASE_NAME = "maestro-offline";
const DATABASE_VERSION = 1;
const OPERATIONS_STORE = "operations";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(OPERATIONS_STORE)) {
        const store = database.createObjectStore(OPERATIONS_STORE, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt");
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transactStore<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(OPERATIONS_STORE, mode);
    const request = operation(transaction.objectStore(OPERATIONS_STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function enqueueOperation(
  operation: Omit<OfflineOperation, "attempts" | "status">,
) {
  await transactStore("readwrite", (store) =>
    store.add({ ...operation, attempts: 0, status: "pending" } satisfies OfflineOperation),
  );
  window.dispatchEvent(new Event("maestro:queue-changed"));
}

export async function listOperations(): Promise<OfflineOperation[]> {
  const operations = await transactStore<OfflineOperation[]>("readonly", (store) =>
    store.getAll(),
  );
  return operations.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function updateOperation(operation: OfflineOperation) {
  await transactStore("readwrite", (store) => store.put(operation));
  window.dispatchEvent(new Event("maestro:queue-changed"));
}

export async function removeOperation(id: string) {
  await transactStore("readwrite", (store) => store.delete(id));
  window.dispatchEvent(new Event("maestro:queue-changed"));
}

/**
 * Cambios de estado atómicos en IndexedDB. Lectura+escritura ocurren dentro
 * de UNA transacción readwrite para que otra pestaña no reenvíe una venta
 * cancelada ni reclame el mismo cobro dos veces.
 */
async function mutateOperation<T>(
  id: string,
  allowedStatuses: OfflineOperation["status"][],
  mutate: (operation: OfflineOperation, store: IDBObjectStore) => T,
): Promise<T | null> {
  const db = await openDatabase();
  return new Promise<T | null>((resolve, reject) => {
    const tx = db.transaction(OPERATIONS_STORE, "readwrite");
    const store = tx.objectStore(OPERATIONS_STORE);
    let value: T | null = null;
    const get = store.get(id);
    get.onsuccess = () => {
      const operation = get.result as OfflineOperation | undefined;
      if (operation && allowedStatuses.includes(operation.status)) {
        value = mutate(operation, store);
      }
    };
    tx.oncomplete = () => {
      db.close();
      if (value !== null) window.dispatchEvent(new Event("maestro:queue-changed"));
      resolve(value);
    };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Error al guardar la cola offline")); };
    tx.onerror = () => { /* onabort rejects with the transaction error */ };
  });
}

/** Reclama solamente operaciones pendientes, de manera indivisible. */
export async function claimQueuedOperation(id: string): Promise<OfflineOperation | null> {
  return mutateOperation(id, ["pending"], (operation, store) => {
    store.put({ ...operation, status: "syncing", syncStartedAt: new Date().toISOString() } satisfies OfflineOperation);
    return operation;
  });
}

export async function failClaimedOperation(id: string, reason: string) {
  return (await mutateOperation(id, ["syncing"], (operation, store) => {
    store.put({
      ...operation,
      status: "failed",
      attempts: operation.attempts + 1,
      lastError: reason,
      syncStartedAt: undefined,
    } satisfies OfflineOperation);
    return true;
  })) === true;
}

/**
 * Un fallo de RED no es un rechazo: la operación reclamada vuelve a
 * "pending" (con el motivo traducido y el intento contado) para que el
 * siguiente ciclo de sincronización la reintente automáticamente.
 * Reenviar es seguro: el servidor deduplica por clientOperationId.
 */
export async function releaseClaimedOperationForRetry(id: string, reason: string) {
  return (await mutateOperation(id, ["syncing"], (operation, store) => {
    store.put({
      ...operation,
      status: "pending",
      attempts: operation.attempts + 1,
      lastError: reason,
      syncStartedAt: undefined,
    } satisfies OfflineOperation);
    return true;
  })) === true;
}

export async function completeClaimedOperation(id: string) {
  return (await mutateOperation(id, ["syncing"], (_operation, store) => {
    store.delete(id);
    return true;
  })) === true;
}

/** Cancelar jamás borra un cobro ni interrumpe uno que el servidor ya procesa. */
export async function cancelQueuedOperation(id: string, reason?: string) {
  return (await mutateOperation(id, ["pending", "failed"], (operation, store) => {
    if (operation.kind !== "pos.sale.create") return false;
    store.put({
      ...operation,
      status: "cancelled",
      lastError: reason?.trim() || "Cancelada en el dispositivo antes de sincronizar.",
    } satisfies OfflineOperation);
    return true;
  })) === true;
}

/** Preserve the local audit trail and never orphan a queued clock-out. */
export async function discardDuplicateClockIn(
  id: string,
  open: { id: string; branchId: string; clockIn: Date | string },
): Promise<"discarded" | "dependent-clock-out" | "not-matching"> {
  const result = await mutateOperation(id, ["failed"], (operation, store) => {
    const outcome: { status: "discarded" | "dependent-clock-out" | "not-matching" } = { status: "not-matching" };
    const local = conflictingClockIn(operation);
    if (!local || !isComparableClockIn(local, open)) return outcome;
    const request = store.getAll();
    request.onsuccess = () => {
      const operations = request.result as OfflineOperation[];
      if (open.id !== id && operations.some((item) => item.kind === "timeclock.clock-out" && item.status !== "cancelled"
        && (item.payload as Record<string, unknown>).entryId === id)) {
        outcome.status = "dependent-clock-out";
        return;
      }
      store.put({
        ...operation,
        status: "cancelled",
        lastError: `Entrada local descartada por duplicada; turno conservado: ${open.id}.`,
      } satisfies OfflineOperation);
      outcome.status = "discarded";
    };
    return outcome;
  });
  return result?.status ?? "not-matching";
}

/**
 * Descarta una entrada local rechazada por conflicto de turno que NO
 * coincide con el turno activo (el caso de discardDuplicateClockIn no
 * aplica: no hay turno conservado que la represente). El rechazo del
 * servidor es determinista —reintentarla nunca la aplicará—, así que
 * la salida segura es cancelarla con motivo obligatorio: queda como
 * evidencia local, jamás se transmite, y el llamador reporta el
 * descarte al registro de auditoría. Si una salida en cola depende de
 * esta entrada, no se descarta: esa salida quedaría huérfana.
 */
export async function discardUnmatchedClockIn(
  id: string,
  reason: string,
): Promise<"discarded" | "dependent-clock-out" | "not-matching" | "reason-required"> {
  const validReason = validateClockInDiscardReason(reason);
  if (!validReason) return "reason-required";
  const result = await mutateOperation(id, ["failed"], (operation, store) => {
    const outcome: { status: "discarded" | "dependent-clock-out" | "not-matching" } = { status: "not-matching" };
    if (!conflictingClockIn(operation)) return outcome;
    const request = store.getAll();
    request.onsuccess = () => {
      const operations = request.result as OfflineOperation[];
      if (operations.some((item) => item.kind === "timeclock.clock-out" && item.status !== "cancelled"
        && (item.payload as Record<string, unknown>).entryId === id)) {
        outcome.status = "dependent-clock-out";
        return;
      }
      store.put({
        ...operation,
        status: "cancelled",
        lastError: `Entrada local descartada; el servidor la rechazó ("Ya existe un turno abierto") y no coincidía con un turno activo de la misma sucursal. Motivo: ${validReason}`,
      } satisfies OfflineOperation);
      outcome.status = "discarded";
    };
    return outcome;
  });
  return result?.status ?? "not-matching";
}

/**
 * Vuelve a activar una operación fallida. Lo usa el reintento manual de
 * la persona y también la reactivación automática de operaciones que
 * quedaron "failed" por un fallo de red con versiones anteriores: un
 * error de red nunca debió ser terminal.
 */
export async function retryQueuedOperation(id: string) {
  return (await mutateOperation(id, ["failed"], (operation, store) => {
    store.put({ ...operation, status: "pending", lastError: undefined } satisfies OfflineOperation);
    return true;
  })) === true;
}

/**
 * El servidor pudo haber cobrado aunque el navegador se cerrara.
 * Solo una acción explícita del usuario marca una operación antigua
 * "syncing" como fallida para iniciar una conciliación MANUAL.
 */
export async function flagInterruptedOperationForReview(id: string) {
  return (await mutateOperation(id, ["syncing"], (operation, store) => {
    const timestamp = new Date(operation.syncStartedAt ?? operation.createdAt).getTime();
    if (Number.isFinite(timestamp) && Date.now() - timestamp < 5 * 60_000) return false;
    store.put({
      ...operation,
      status: "failed",
      lastError: "Sin confirmación del servidor. Revisa el historial de ventas antes de reintentar.",
      syncStartedAt: undefined,
    } satisfies OfflineOperation);
    return true;
  })) === true;
}
