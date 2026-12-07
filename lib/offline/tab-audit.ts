"use client";

import type { TabAuditEventInput } from "@/lib/pos/tabAudit";

export type LocalTabAuditEvent = TabAuditEventInput & { recordedAt: string };

const DATABASE_NAME = "maestro-pospress-audit";
const STORE_NAME = "tab_events";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "eventId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function recordLocalTabAuditEvent(event: TabAuditEventInput): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put({ ...event, recordedAt: new Date().toISOString() } satisfies LocalTabAuditEvent);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

export async function listLocalTabAuditEvents(): Promise<LocalTabAuditEvent[]> {
  const database = await openDatabase();
  const events = await new Promise<LocalTabAuditEvent[]>((resolve, reject) => {
    const request = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result as LocalTabAuditEvent[]);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return events.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
}

/**
 * Guarda el evento en el dispositivo y, si hay conexión, lo envía al
 * servidor para que quede en el AuditEvent central. Si el envío falla,
 * el registro local se conserva: la acción sobre la cuenta no se bloquea
 * por un fallo de red, pero nunca queda sin huella en el dispositivo.
 */
export async function reportTabAuditEvent(event: TabAuditEventInput): Promise<void> {
  try {
    await recordLocalTabAuditEvent(event);
  } catch {
    // Sin IndexedDB disponible no hay dónde guardar: se intenta el servidor.
  }
  if (typeof navigator !== "undefined" && navigator.onLine) {
    try {
      await fetch("/api/pos/tab-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(event),
      });
    } catch {
      // El registro local ya quedó guardado.
    }
  }
}
