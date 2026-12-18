import {
  supplementFromSnapshotAdjustments,
  type PayrollSupplementBreakdown,
} from "@/lib/payroll/contractualSupplement";

/**
 * Acumulados del año en curso (year-to-date) para el recibo semanal,
 * estilo talón de pago: percepciones, referencias del adicional
 * contractual (aguinaldo, vacaciones y prima vacacional) y deducciones.
 *
 * Es SOLO presentación: se calcula al consultar/renderizar sumando los
 * datos que ya existen en los recibos semanales del trabajador. No
 * cambia montos, ni la lógica del salario compuesto, ni el esquema.
 */
export type PayrollWeekTotals = {
  /** Percepciones brutas de la semana: total pagado + deducciones. */
  earnings: number;
  aguinaldoReference: number;
  vacationsReference: number;
  vacationPremiumReference: number;
  /** Deducciones documentadas de la semana (importe positivo). */
  deductions: number;
};

export type PayrollYearToDate = PayrollWeekTotals & {
  /** Año calendario al que pertenecen los acumulados. */
  year: number;
};

const cents = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

export const EMPTY_WEEK_TOTALS: PayrollWeekTotals = {
  earnings: 0,
  aguinaldoReference: 0,
  vacationsReference: 0,
  vacationPremiumReference: 0,
  deductions: 0,
};

type ReceiptAdjustmentLike = {
  type: "BONO" | "DEDUCCION";
  amount: number;
  origin?: string;
  concept?: string;
};

/** Deducciones documentadas de una semana: ajustes DEDUCCION ajenos al desglose informativo del adicional. */
export function deductionsFromAdjustments(adjustments: ReceiptAdjustmentLike[]): number {
  return cents(
    adjustments
      .filter((item) => item.origin !== "CONTRACTUAL_SUPPLEMENT" && item.type === "DEDUCCION")
      .reduce((sum, item) => sum + item.amount, 0),
  );
}

/** Totales de la semana del propio recibo, desde el detalle ya calculado (en vivo o snapshot). */
export function weekTotalsFromDetail(detail: {
  finalPay: number;
  adjustments: ReceiptAdjustmentLike[];
  supplement?: PayrollSupplementBreakdown | null;
}): PayrollWeekTotals {
  const deductions = deductionsFromAdjustments(detail.adjustments);
  const supplement = detail.supplement ?? {
    aguinaldoReference: 0,
    vacationsReference: 0,
    vacationPremiumReference: 0,
    total: 0,
  };
  return {
    earnings: cents(detail.finalPay + deductions),
    aguinaldoReference: supplement.aguinaldoReference,
    vacationsReference: supplement.vacationsReference,
    vacationPremiumReference: supplement.vacationPremiumReference,
    deductions,
  };
}

/** Totales de una semana previa ya congelada, desde su snapshot de nómina (PayrollEntry). */
export function weekTotalsFromSnapshotEntry(entry: {
  totalPay: number;
  adjustmentsSnapshot: unknown;
}): PayrollWeekTotals {
  const rows = (Array.isArray(entry.adjustmentsSnapshot) ? entry.adjustmentsSnapshot : []) as {
    type: "BONO" | "DEDUCCION";
    amount: number | string;
    origin?: string;
    concept: string;
  }[];
  const adjustments: ReceiptAdjustmentLike[] = rows.map((row) => ({
    type: row.type,
    amount: Number(row.amount) || 0,
    origin: row.origin,
    concept: row.concept,
  }));
  const deductions = deductionsFromAdjustments(adjustments);
  const supplement = supplementFromSnapshotAdjustments(
    adjustments.map((row) => ({ origin: row.origin, concept: row.concept ?? "", amount: row.amount })),
  );
  return {
    earnings: cents(entry.totalPay + deductions),
    aguinaldoReference: supplement.aguinaldoReference,
    vacationsReference: supplement.vacationsReference,
    vacationPremiumReference: supplement.vacationPremiumReference,
    deductions,
  };
}

/**
 * Una semana previa cuenta para el acumulado solo si su lunes cae en el
 * mismo año calendario que el recibo y es anterior a la semana del recibo.
 * Las fechas son YYYY-MM-DD, así que la comparación lexicográfica es segura.
 */
export function isPriorWeekInSameYear(weekStart: string, receiptWeekStart: string): boolean {
  const year = receiptWeekStart.slice(0, 4);
  return weekStart >= `${year}-01-01` && weekStart < receiptWeekStart;
}

/** Suma las semanas previas del año más la semana del propio recibo. */
export function summarizeYearToDate(
  priorWeeks: PayrollWeekTotals[],
  currentWeek: PayrollWeekTotals,
  receiptWeekStart: string,
): PayrollYearToDate {
  const all = [...priorWeeks, currentWeek];
  const sum = (pick: (week: PayrollWeekTotals) => number) =>
    cents(all.reduce((total, week) => total + pick(week), 0));
  return {
    year: Number(receiptWeekStart.slice(0, 4)),
    earnings: sum((week) => week.earnings),
    aguinaldoReference: sum((week) => week.aguinaldoReference),
    vacationsReference: sum((week) => week.vacationsReference),
    vacationPremiumReference: sum((week) => week.vacationPremiumReference),
    deductions: sum((week) => week.deductions),
  };
}
