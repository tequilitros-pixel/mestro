import type { UserRole } from "@prisma/client";

/*
 * ============================================================
 * Corte ciego: efectivo esperado y diferencia solo para ADMIN
 * ------------------------------------------------------------
 * Quien opera la caja (GERENTE, ENCARGADO, CONSULTA) captura el
 * conteo fisico, pero NUNCA debe ver cuanto se esperaba ni si
 * falto o sobro: con esos dos numeros podria ajustar su conteo.
 * El calculo y el guardado en BD no cambian; la redaccion ocurre
 * SOLO al serializar la respuesta, en el servidor. El cliente
 * recibe null y no renderiza las tarjetas.
 *
 * Tambien se redactan los valores de auditoria que incrustan la
 * diferencia en texto (p. ej. el asiento de cierre guarda
 * `diferencia: -50`): sin esto, la bitacora filtraria el numero
 * aunque el campo `difference` viniera en null.
 *
 * Modulo puro a proposito (sin prisma ni server-only): la regla
 * se prueba directamente en tests/cash-cuts/blindCut.test.ts.
 * ============================================================
 */

/** Solo ADMIN ve efectivo esperado y diferencia de un corte. */
export function canSeeCashExpected(role: UserRole): boolean {
  return role === "ADMIN";
}

const DIFFERENCE_AUDIT_VALUE = /^diferencia\s*:/i;

function isDifferenceAuditValue(value: string | null | undefined): boolean {
  return typeof value === "string" && DIFFERENCE_AUDIT_VALUE.test(value.trim());
}

type AuditEntryLike = {
  field?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
};

/** Oculta los valores de un asiento de auditoria que revelan la diferencia. */
export function redactDifferenceAuditEntry<T extends AuditEntryLike>(
  entry: T,
  role: UserRole,
): T {
  if (canSeeCashExpected(role)) return entry;
  const exposesDifference =
    entry.field === "difference" ||
    entry.field === "cashExpected" ||
    isDifferenceAuditValue(entry.oldValue) ||
    isDifferenceAuditValue(entry.newValue);
  if (!exposesDifference) return entry;
  return { ...entry, oldValue: null, newValue: null };
}

type CutWithExpected = {
  cashExpected?: number | null;
  difference?: number | null;
  auditEntries?: AuditEntryLike[];
};

/**
 * Devuelve el corte listo para responder a un rol: para no ADMIN,
 * cashExpected y difference van en null y los asientos de auditoria
 * que incrustan la diferencia quedan sin valores. ADMIN recibe el
 * objeto intacto (misma referencia).
 */
export function redactCutForRole<T extends CutWithExpected>(cut: T, role: UserRole): T {
  if (canSeeCashExpected(role) || !cut) return cut;
  const redacted: T = { ...cut, cashExpected: null, difference: null };
  if (Array.isArray(cut.auditEntries)) {
    redacted.auditEntries = cut.auditEntries.map((entry) =>
      redactDifferenceAuditEntry(entry, role),
    );
  }
  return redacted;
}
