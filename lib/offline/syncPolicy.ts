import type { OfflineOperation, OfflineOperationStatus } from "./types";

/**
 * Una solicitud que ya fue cancelada no debe volver a enviarse jamás.
 * Una fallida tampoco se reenvía sola, pero desde el incidente del
 * 9 dic 2026 ya NO detiene la pasada completa: queda visible "con
 * error" para revisión y solo bloquea a sus dependientes y a su misma
 * familia (ver SyncBlockers). Una en "syncing" sí detiene la pasada:
 * otra pestaña puede estar recibiendo su confirmación en este momento.
 */
export function offlineQueueDecision(status: OfflineOperationStatus):
  "skip" | "stop" | "claim" {
  if (status === "cancelled" || status === "failed") return "skip";
  if (status === "syncing") return "stop";
  return "claim";
}

/** Familia de una operación: el prefijo de su kind ("pos", "timeclock", "cash-cut", "boiler"…). */
export function operationFamily(kind: OfflineOperation["kind"]): string {
  return kind.split(".")[0] ?? kind;
}

/**
 * Bloqueos con alcance, acumulados durante una pasada de sincronización.
 *
 * Antes, UNA operación rechazada por el servidor detenía la cola FIFO
 * entera: una entrada de checador del 26 nov 2026 rechazada con "Ya
 * existe un turno abierto" dejó 18 operaciones (ventas de un evento)
 * sin subir durante días. El orden FIFO global era una protección
 * mayor que el riesgo real. El orden que SÍ importa es entre
 * operaciones dependientes o del mismo recurso:
 *
 * - Dependientes directos: el recibo por correo de una venta
 *   (payload.saleId) y la salida ligada a una entrada (payload.entryId)
 *   nunca se adelantan a su operación de origen.
 * - Misma familia: dos operaciones del mismo tipo comparten recurso
 *   (dos ventas del mismo corte en curso, entrada y salida del
 *   checador, la sesión de una caldera). Si una falla, las siguientes
 *   de su familia esperan revisión; las de OTRAS familias avanzan.
 * - Cierre de caja: una venta rechazada pertenece al corte abierto del
 *   usuario; cerrar ese corte (cash-cut.close) o fijar sus ventas
 *   (cash-cut.venta.set) antes de conciliar la venta sellaría el corte
 *   sin ella. Por eso una venta fallida también bloquea el cierre.
 */
export type SyncBlockers = {
  operationIds: Set<string>;
  families: Set<string>;
  cashSettlement: boolean;
};

export function createSyncBlockers(): SyncBlockers {
  return { operationIds: new Set(), families: new Set(), cashSettlement: false };
}

/** Registra una operación rechazada (o ya fallida) como origen de bloqueos. */
export function registerBlockedOperation(blockers: SyncBlockers, operation: OfflineOperation): void {
  blockers.operationIds.add(operation.id);
  blockers.families.add(operationFamily(operation.kind));
  if (operation.kind === "pos.sale.create") blockers.cashSettlement = true;
}

export function isOperationBlocked(operation: OfflineOperation, blockers: SyncBlockers): boolean {
  if (blockers.families.has(operationFamily(operation.kind))) return true;
  const payload = operation.payload as Record<string, unknown>;
  if (operation.kind === "timeclock.clock-out"
    && typeof payload.entryId === "string" && blockers.operationIds.has(payload.entryId)) return true;
  if (operation.kind === "pos.sale.email"
    && typeof payload.saleId === "string" && blockers.operationIds.has(payload.saleId)) return true;
  if (blockers.cashSettlement
    && (operation.kind === "cash-cut.close" || operation.kind === "cash-cut.venta.set")) return true;
  return false;
}
