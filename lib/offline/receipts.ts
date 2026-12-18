"use client";

import type { ReceiptData } from "@/components/pos/ReceiptTicket";
import {
  buildStoredReceipt,
  isReceiptExpired,
  mergeSyncedSaleCode,
  type StoredReceipt,
} from "@/lib/pos/receiptArchive";

/**
 * Store IndexedDB `maestro-receipts`, separado de la cola offline
 * (`maestro-offline`): la cola borra cada operación al sincronizar,
 * pero el recibo debe sobrevivir para poder reimprimirlo sin
 * internet. Retención de 30 días con limpieza al guardar y al leer.
 *
 * Todas las funciones tragan sus errores: guardar un recibo jamás
 * debe tumbar un cobro que ya se completó.
 */

const DATABASE_NAME = "maestro-receipts";
const DATABASE_VERSION = 1;
const RECEIPTS_STORE = "receipts";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(RECEIPTS_STORE)) {
        const store = database.createObjectStore(RECEIPTS_STORE, { keyPath: "key" });
        store.createIndex("savedAt", "savedAt");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transactStore<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(RECEIPTS_STORE, mode);
    let result: T | undefined;
    const request = operation(transaction.objectStore(RECEIPTS_STORE));
    if (request) {
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error);
    }
    transaction.oncomplete = () => { database.close(); resolve(result); };
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => { database.close(); reject(transaction.error); };
  });
}

async function pruneExpired(store: IDBObjectStore): Promise<void> {
  const all = await new Promise<StoredReceipt[]>((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result as StoredReceipt[]);
    request.onerror = () => reject(request.error);
  });
  for (const record of all) {
    if (isReceiptExpired(record.savedAt)) store.delete(record.key);
  }
}

/** Guarda (o reemplaza) el snapshot fiel de un cobro recién completado. */
export async function saveReceiptSnapshot(
  receipt: ReceiptData,
  operationId?: string,
): Promise<boolean> {
  try {
    const stored = buildStoredReceipt(receipt, operationId);
    await transactStore("readwrite", (store) => {
      store.put(stored);
      void pruneExpired(store);
    });
    window.dispatchEvent(new Event("maestro:receipts-changed"));
    return true;
  } catch {
    return false;
  }
}

/** Busca el snapshot por id de venta u operación local; null si no hay o expiró. */
export async function getReceiptSnapshot(id: string): Promise<StoredReceipt | null> {
  try {
    const record = await transactStore<StoredReceipt | undefined>("readonly", (store) =>
      store.get(id),
    );
    if (!record) {
      // Las ventas offline se guardan con saleId = operationId; por si
      // algún flujo guardó con otra clave, se busca también por operación.
      const all = await listReceiptSnapshots();
      return all.find((item) => item.operationId === id) ?? null;
    }
    if (isReceiptExpired(record.savedAt)) {
      await transactStore("readwrite", (store) => store.delete(id));
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

export async function listReceiptSnapshots(): Promise<StoredReceipt[]> {
  try {
    const all = await transactStore<StoredReceipt[]>("readonly", (store) => store.getAll());
    return (all ?? [])
      .filter((record) => !isReceiptExpired(record.savedAt))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } catch {
    return [];
  }
}

/**
 * Al sincronizar una venta offline, adopta el folio real que asignó
 * el servidor sin tocar el resto del snapshot. No crea recibos
 * nuevos: si no hay snapshot, no hay nada que actualizar.
 */
export async function updateReceiptSaleCode(
  operationId: string,
  saleCode: string,
): Promise<boolean> {
  try {
    const existing = await getReceiptSnapshot(operationId);
    if (!existing) return false;
    const updated = mergeSyncedSaleCode(existing.receipt, saleCode);
    if (updated === existing.receipt) return false;
    await transactStore("readwrite", (store) =>
      store.put({ ...existing, receipt: updated }),
    );
    window.dispatchEvent(new Event("maestro:receipts-changed"));
    return true;
  } catch {
    return false;
  }
}
