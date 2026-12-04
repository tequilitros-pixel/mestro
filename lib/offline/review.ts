import type { OfflineOperation } from "./types";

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
  return operation.lastError?.trim().slice(0, 600)
    || "No se guardó un motivo. Revisa el historial antes de reenviar la operación.";
}
