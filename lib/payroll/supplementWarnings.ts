/**
 * Candado anti-huecos de la nómina 2027 (F2): detectar, ANTES de
 * aprobar la semana, a los trabajadores con horas cuyo adicional de
 * prestaciones (contractual) salió en $0 o con un porcentaje distinto
 * de su % configurado vigente.
 *
 * En octubre de 2026 el adicional fue $0/h para todos y nadie se
 * enteró hasta la conciliación de diciembre: de ahí salió la mayor
 * parte de la diferencia del aguinaldo. La alerta NO bloquea la
 * aprobación; hace visible el hueco para aprobar sabiendo.
 */

export type SupplementWarningKind = "SIN_ADICIONAL" | "PORCENTAJE_DISTINTO";

export type SupplementEmployeeInput = {
  userId: string;
  name: string;
  /** Horas trabajadas (con salida registrada) en la semana. */
  totalHours: number;
  /**
   * Porcentajes efectivamente aplicados a los turnos de la semana
   * (el vigente en la fecha de cada turno). Puede traer repetidos.
   */
  appliedPercents: number[];
  /** % configurado vigente hoy para el trabajador (0 si no tiene). */
  configuredPercent: number;
};

export type SupplementWarning = {
  userId: string;
  name: string;
  kind: SupplementWarningKind;
  /** Porcentajes aplicados en la semana, únicos y ordenados. */
  appliedPercents: number[];
  configuredPercent: number;
};

const roundPercent = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

function uniqueSorted(values: number[]): number[] {
  return Array.from(new Set(values.map(roundPercent))).sort((a, b) => a - b);
}

/**
 * Devuelve las alertas de la semana. Solo entran trabajadores CON
 * horas: sin horas no hay adicional que revisar.
 *
 * - SIN_ADICIONAL: todos los turnos se calcularon con 0% (el
 *   adicional de la semana es $0), tenga o no % configurado. Es el
 *   caso octubre-2026 y el de quien nunca tuvo % capturado.
 * - PORCENTAJE_DISTINTO: hubo adicional, pero al menos un turno se
 *   calculó con un % distinto del configurado vigente (p. ej. el %
 *   cambió a mitad de camino o la vigencia quedó mal capturada).
 */
export function detectSupplementWarnings(
  rows: SupplementEmployeeInput[],
): SupplementWarning[] {
  const warnings: SupplementWarning[] = [];

  for (const row of rows) {
    if (!Number.isFinite(row.totalHours) || row.totalHours <= 0) continue;

    const appliedPercents = uniqueSorted(row.appliedPercents);
    const configuredPercent = roundPercent(row.configuredPercent);

    const appliedZero =
      appliedPercents.length === 0 || appliedPercents.every((percent) => percent === 0);

    if (appliedZero) {
      warnings.push({
        userId: row.userId,
        name: row.name,
        kind: "SIN_ADICIONAL",
        appliedPercents: appliedPercents.length > 0 ? appliedPercents : [0],
        configuredPercent,
      });
      continue;
    }

    if (appliedPercents.some((percent) => percent !== configuredPercent)) {
      warnings.push({
        userId: row.userId,
        name: row.name,
        kind: "PORCENTAJE_DISTINTO",
        appliedPercents,
        configuredPercent,
      });
    }
  }

  return warnings.sort((a, b) => a.name.localeCompare(b.name, "es-MX"));
}

/** Texto corto de la alerta para listados y confirmaciones. */
export function describeSupplementWarning(warning: SupplementWarning): string {
  const applied = warning.appliedPercents.map((percent) => `${percent}%`).join(", ");
  if (warning.kind === "SIN_ADICIONAL") {
    return warning.configuredPercent > 0
      ? `sin adicional de prestaciones esta semana (su % configurado es ${warning.configuredPercent}%)`
      : "sin adicional de prestaciones esta semana (no tiene % configurado)";
  }
  return `se aplicó ${applied} y su % configurado vigente es ${warning.configuredPercent}%`;
}
