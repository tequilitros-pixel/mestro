"use client";

import { recordOfflineClockInDiscardAudit } from "@/app/actions/timeclock";

export type ClockInDiscardEvent = {
  operationId: string;
  /** Referencia legible para la persona, p. ej. "LOCAL-9390168E". */
  reference: string;
  branchId: string;
  /** Hora de la entrada local descartada (ISO). */
  clockIn: string;
  /** Motivo con el que el servidor la rechazó. */
  serverError: string;
  /** Motivo del descarte, obligatorio. */
  reason: string;
};

export type LocalClockInDiscardEvent = ClockInDiscardEvent & { recordedAt: string };

const DATABASE_NAME = "maestro-offline-audit";
const STORE_NAME = "discard_events";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "operationId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function recordLocalClockInDiscard(event: ClockInDiscardEvent): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put({ ...event, recordedAt: new Date().toISOString() } satisfies LocalClockInDiscardEvent);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

export async function listLocalClockInDiscards(): Promise<LocalClockInDiscardEvent[]> {
  const database = await openDatabase();
  const events = await new Promise<LocalClockInDiscardEvent[]>((resolve, reject) => {
    const request = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result as LocalClockInDiscardEvent[]);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return events.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
}

/**
 * Guarda el descarte en el dispositivo y, si hay conexión, lo reporta
 * al AuditEvent central del servidor (acción de servidor de Checador).
 * Mismo patrón que las cuentas de POSpress: el descarte nunca queda
 * sin huella local aunque el reporte al servidor falle.
 */
export async function reportDiscardedClockIn(event: ClockInDiscardEvent): Promise<void> {
  try {
    await recordLocalClockInDiscard(event);
  } catch {
    // Sin IndexedDB disponible no hay dónde guardar: se intenta el servidor.
  }
  if (typeof navigator !== "undefined" && navigator.onLine) {
    try {
      await recordOfflineClockInDiscardAudit(event);
    } catch {
      // El registro local ya quedó guardado.
    }
  }
}
