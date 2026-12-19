import { addDaysToDateOnly, mondayOfWeek } from "../dateOnly";

/**
 * Panel de continuidad de la nómina 2027 (F2): todas las semanas del
 * año con su estado, para ver de un vistazo si falta alguna ANTES de
 * llegar a diciembre. En 2026 la nómina arrancó el 14 de septiembre y
 * el hueco se descubrió en la conciliación de fin de año.
 *
 * Las semanas de nómina son de lunes a domingo y se identifican por
 * su lunes (PayrollPeriod.weekStart), igual que en el resto del
 * sistema. La primera semana del panel es la que contiene el 1 de
 * enero (su lunes puede caer en diciembre del año anterior) y la
 * última es la del último lunes del año.
 */

export type PayrollPeriodStatusLike = "BORRADOR" | "REVISION" | "APROBADA" | "PAGADA";

export type YearWeekStatus = PayrollPeriodStatusLike | "FALTANTE" | "EN_CURSO" | "FUTURA";

export type YearWeek = {
  /** Lunes de la semana, YYYY-MM-DD. */
  weekStart: string;
  /** Domingo de la semana, YYYY-MM-DD. */
  weekEnd: string;
  status: YearWeekStatus;
};

export type YearContinuity = {
  year: number;
  weeks: YearWeek[];
  summary: Record<YearWeekStatus, number>;
};

export const YEAR_WEEK_STATUS_LABELS: Record<YearWeekStatus, string> = {
  PAGADA: "Pagada",
  APROBADA: "Aprobada",
  REVISION: "En revisión",
  BORRADOR: "Borrador",
  FALTANTE: "Faltante",
  EN_CURSO: "En curso",
  FUTURA: "Futura",
};

const EMPTY_SUMMARY: Record<YearWeekStatus, number> = {
  PAGADA: 0,
  APROBADA: 0,
  REVISION: 0,
  BORRADOR: 0,
  FALTANTE: 0,
  EN_CURSO: 0,
  FUTURA: 0,
};

/**
 * Arma el año completo a partir de los periodos que SÍ existen.
 *
 * Una semana sin periodo es:
 * - FALTANTE si ya transcurrió por completo (su domingo ya pasó):
 *   es el hueco que hay que evitar.
 * - EN_CURSO si es la semana actual: aún no necesita periodo, la
 *   nómina la calcula en vivo.
 * - FUTURA si todavía no empieza.
 */
export function buildYearContinuity(
  year: number,
  periods: { weekStart: string; status: PayrollPeriodStatusLike }[],
  today: string,
): YearContinuity {
  const statusByMonday = new Map(periods.map((period) => [period.weekStart, period.status]));
  const lastMondayLimit = `${year}-12-31`;

  const weeks: YearWeek[] = [];
  const summary: Record<YearWeekStatus, number> = { ...EMPTY_SUMMARY };

  for (
    let weekStart = mondayOfWeek(`${year}-01-01`);
    weekStart <= lastMondayLimit;
    weekStart = addDaysToDateOnly(weekStart, 7)
  ) {
    const weekEnd = addDaysToDateOnly(weekStart, 6);
    const existing = statusByMonday.get(weekStart);

    let status: YearWeekStatus;
    if (existing) status = existing;
    else if (weekEnd < today) status = "FALTANTE";
    else if (weekStart <= today) status = "EN_CURSO";
    else status = "FUTURA";

    weeks.push({ weekStart, weekEnd, status });
    summary[status] += 1;
  }

  return { year, weeks, summary };
}
