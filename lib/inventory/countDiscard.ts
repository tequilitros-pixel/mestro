import type { Prisma } from "@prisma/client";
import { sanitizeAuditMetadata } from "../pos2/auditMetadata";

/**
 * Descarte de un conteo de inventario por sucursal que quedó en borrador
 * por error. A diferencia del cierre, el descarte NO concilia diferencias:
 * no crea movimientos de inventario ni modifica saldos; solo cambia el
 * estado del conteo a ANULADO y deja el evento en el AuditEvent central
 * con actor, sucursal y motivo obligatorio.
 *
 * El estado ANULADO ya existe en el enum InventoryCountStatus y en la
 * interfaz (listado y detalle ya lo muestran como "Anulado"); lo que no
 * existía era la acción para llegar a él.
 */

export const INVENTORY_COUNT_DISCARD_ACTION = "inventory.count.discarded";
export const INVENTORY_COUNT_DISCARD_ENTITY_TYPE = "InventoryCount";
export const INVENTORY_COUNT_DISCARDED_STATUS = "ANULADO" as const;
export const INVENTORY_COUNT_DRAFT_STATUS = "BORRADOR" as const;
export const INVENTORY_COUNT_DISCARD_REASON_MIN_LENGTH = 3;
export const INVENTORY_COUNT_DISCARD_REASON_MAX_LENGTH = 500;

export type InventoryCountDiscardErrorCode =
  | "PERMISSION_DENIED"
  | "COUNT_NOT_DRAFT"
  | "DISCARD_REASON_REQUIRED"
  | "DISCARD_REASON_TOO_SHORT"
  | "DISCARD_REASON_TOO_LONG";

export type InventoryCountDiscardValidation =
  | { ok: true; reason: string }
  | { ok: false; code: InventoryCountDiscardErrorCode };

export function validateInventoryCountDiscard(input: {
  role: string;
  status: string;
  reason: string;
}): InventoryCountDiscardValidation {
  if (input.role !== "ADMIN") return { ok: false, code: "PERMISSION_DENIED" };
  if (input.status !== INVENTORY_COUNT_DRAFT_STATUS) {
    return { ok: false, code: "COUNT_NOT_DRAFT" };
  }
  const reason = input.reason.trim();
  if (!reason) return { ok: false, code: "DISCARD_REASON_REQUIRED" };
  if (reason.length < INVENTORY_COUNT_DISCARD_REASON_MIN_LENGTH) {
    return { ok: false, code: "DISCARD_REASON_TOO_SHORT" };
  }
  if (reason.length > INVENTORY_COUNT_DISCARD_REASON_MAX_LENGTH) {
    return { ok: false, code: "DISCARD_REASON_TOO_LONG" };
  }
  return { ok: true, reason };
}

/**
 * Aplica el descarte dentro de la transacción abierta por la acción.
 * Solo escribe el propio conteo y el AuditEvent: por construcción no
 * puede crear movimientos de inventario ni modificar saldos.
 */
export async function applyInventoryCountDiscard(
  tx: Prisma.TransactionClient,
  input: {
    countId: string;
    actorId: string;
    branchId: string;
    countType: string;
    reason: string;
  },
): Promise<void> {
  await tx.inventoryCount.update({
    where: { id: input.countId },
    data: { status: INVENTORY_COUNT_DISCARDED_STATUS },
  });
  await tx.auditEvent.create({
    data: {
      actorId: input.actorId,
      branchId: input.branchId,
      action: INVENTORY_COUNT_DISCARD_ACTION,
      entityType: INVENTORY_COUNT_DISCARD_ENTITY_TYPE,
      entityId: input.countId,
      metadata: sanitizeAuditMetadata({
        reason: input.reason,
        countType: input.countType,
        previousStatus: INVENTORY_COUNT_DRAFT_STATUS,
        newStatus: INVENTORY_COUNT_DISCARDED_STATUS,
      }),
    },
  });
}
