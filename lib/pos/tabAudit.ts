/**
 * Registro auditable de acciones sensibles sobre las cuentas abiertas
 * locales de POSpress (mesas y cuentas pendientes): cerrar o borrar una
 * cuenta sin cobrar y quitar productos de una cuenta abierta.
 *
 * Esas cuentas viven en el dispositivo, así que el motivo es obligatorio
 * y el evento se guarda localmente y, cuando hay conexión, también en el
 * AuditEvent del servidor vía POST /api/pos/tab-audit.
 */

export const TAB_AUDIT_KINDS = [
  "TABLE_CLOSED_UNPAID",
  "TAB_DELETED_UNPAID",
  "LINE_REMOVED",
] as const;

export type TabAuditKind = (typeof TAB_AUDIT_KINDS)[number];

export type TabAuditLineSnapshot = {
  name: string;
  quantity: number;
  unitPrice: number;
};

export type TabAuditEventInput = {
  eventId: string;
  kind: TabAuditKind;
  branchId: string;
  /** Mesa ("Mesa 3") o cliente de la cuenta pendiente. */
  label: string;
  reason: string;
  lines: TabAuditLineSnapshot[];
  total: number;
};

export const TAB_AUDIT_REASON_MIN_LENGTH = 3;

export function validateTabAuditEventInput(
  body: unknown,
): { event: TabAuditEventInput } | { error: string } {
  if (!body || typeof body !== "object") return { error: "Datos inválidos." };
  const input = body as Record<string, unknown>;

  if (typeof input.eventId !== "string" || !input.eventId.trim() || input.eventId.length > 64) {
    return { error: "El identificador del evento no es válido." };
  }
  if (!TAB_AUDIT_KINDS.includes(input.kind as TabAuditKind)) {
    return { error: "El tipo de evento no es válido." };
  }
  if (typeof input.branchId !== "string" || !input.branchId.trim()) {
    return { error: "Selecciona la sucursal." };
  }
  if (typeof input.label !== "string" || !input.label.trim() || input.label.length > 120) {
    return { error: "La mesa o cuenta no es válida." };
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < TAB_AUDIT_REASON_MIN_LENGTH) {
    return { error: "Escribe el motivo: es obligatorio para cerrar o modificar una cuenta sin cobrar." };
  }
  if (!Array.isArray(input.lines) || input.lines.length > 100) {
    return { error: "El detalle de la cuenta no es válido." };
  }
  const lines: TabAuditLineSnapshot[] = [];
  for (const raw of input.lines) {
    const line = raw as Record<string, unknown>;
    const quantity = Number(line?.quantity);
    const unitPrice = Number(line?.unitPrice);
    if (
      !line || typeof line !== "object" ||
      typeof line.name !== "string" || !line.name.trim() ||
      !Number.isInteger(quantity) || quantity <= 0 ||
      !Number.isFinite(unitPrice) || unitPrice < 0
    ) {
      return { error: "El detalle de la cuenta no es válido." };
    }
    lines.push({ name: line.name.trim().slice(0, 160), quantity, unitPrice });
  }
  const total = Number(input.total);
  if (!Number.isFinite(total) || total < 0) {
    return { error: "El total de la cuenta no es válido." };
  }

  return {
    event: {
      eventId: input.eventId.trim(),
      kind: input.kind as TabAuditKind,
      branchId: input.branchId.trim(),
      label: input.label.trim(),
      reason,
      lines,
      total,
    },
  };
}

export const TAB_AUDIT_ACTIONS: Record<TabAuditKind, string> = {
  TABLE_CLOSED_UNPAID: "pospress.table.closed-unpaid",
  TAB_DELETED_UNPAID: "pospress.tab.deleted-unpaid",
  LINE_REMOVED: "pospress.tab.line-removed",
};
