import type { OfflineOperationStatus } from "./types";

/**
 * Qué hacer con una cuenta/mesa cuyo cobro se encoló offline (H5):
 * - "confirmed": la operación ya no está en la cola — el servidor la
 *   aceptó y la operación se eliminó al completarse. Recién entonces la
 *   cuenta puede marcarse PAGADA.
 * - "pending": la operación sigue en cola o enviándose; la cuenta queda
 *   visible como pendiente de conciliación, nunca como pagada.
 * - "failed": el servidor la rechazó (p. ej. el corte ya cerró) o quedó
 *   interrumpida; la cuenta sigue por conciliar y debe mostrar el motivo.
 * - "released": el usuario canceló el envío; el cobro no ocurrió y la
 *   cuenta vuelve a estar simplemente pendiente.
 */
export type SaleReconciliation = "confirmed" | "pending" | "failed" | "released";

export function saleReconciliation(
  operationStatus: OfflineOperationStatus | undefined,
): SaleReconciliation {
  if (operationStatus === undefined) return "confirmed";
  if (operationStatus === "cancelled") return "released";
  if (operationStatus === "failed") return "failed";
  return "pending";
}
