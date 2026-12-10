import type { OfflineOperation } from "./types";
import { NETWORK_FAILURE_MESSAGE, isNetworkFailureMessage } from "./failure";

export function localSyncReference(id: string): string {
  return `LOCAL-${id.slice(0, 8).toUpperCase()}`;
}

export function needsSaleIdentityReview(operation: OfflineOperation): boolean {
  if (operation.kind !== "pos.sale.create") return false;
  const originalId = (operation.payload as Record<string, unknown>).clientOperationId;
  return Boolean((originalId && originalId !== operation.id) || operation.lastError?.includes("POS_IDENTITY_REVIEW_REQUIRED"));
}

export function describeFailedOperation(operation: OfflineOperation): string {
  if (needsSaleIdentityReview(operation)) {
    return "El cobro conserva dos identificadores. Requiere conciliación antes de reenviarlo.";
  }
  const reason = operation.lastError?.trim();
  // Nunca mostrar el crudo del navegador ("Load failed", "Failed to
  // fetch"): un fallo de red se explica en español y no es un rechazo.
  if (reason && isNetworkFailureMessage(reason)) return NETWORK_FAILURE_MESSAGE;
  return reason?.slice(0, 600)
    || "No se guardó un motivo. Revisa el historial antes de reenviar la operación.";
}


/** Only the explicit time-clock conflict can be reconciled as a duplicate. */
export function conflictingClockIn(operation: OfflineOperation): { branchId: string; clockIn: string } | null {
  if (operation.kind !== "timeclock.clock-in" || operation.status !== "failed"
    || operation.lastError?.trim() !== "Ya existe un turno abierto") return null;
  const { branchId, clockIn } = operation.payload as Record<string, unknown>;
  return typeof branchId === "string" && branchId && typeof clockIn === "string" && Number.isFinite(Date.parse(clockIn))
    ? { branchId, clockIn }
    : null;
}

export function isComparableClockIn(local: { branchId: string; clockIn: string }, open: { branchId: string; clockIn: Date | string }): boolean {
  return local.branchId === open.branchId
    && Math.abs(Date.parse(local.clockIn) - new Date(open.clockIn).getTime()) < 24 * 60 * 60 * 1000;
}

/**
 * Descarte de una entrada local que el servidor rechazó por conflicto
 * de turno ("Ya existe un turno abierto") y que NO coincide con el
 * turno activo: reintentarla jamás la aplicará (el rechazo es
 * determinista) y conservarla "con error" solo estorba. Descartarla
 * exige motivo, igual que cerrar una cuenta sin cobrar en POSpress:
 * la operación queda "cancelled" en el dispositivo —nunca se envía—
 * con el motivo guardado, y el descarte se reporta al AuditEvent.
 */
export const CLOCK_IN_DISCARD_REASON_MIN_LENGTH = 3;

export function validateClockInDiscardReason(reason: unknown): string | null {
  if (typeof reason !== "string") return null;
  const trimmed = reason.trim();
  return trimmed.length >= CLOCK_IN_DISCARD_REASON_MIN_LENGTH && trimmed.length <= 500
    ? trimmed
    : null;
}
