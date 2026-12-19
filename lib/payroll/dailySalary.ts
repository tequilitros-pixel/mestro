/**
 * Salario diario de un trabajador a partir de su tarifa vigente.
 *
 * En 2026 la constancia anual tuvo que reconstruir este dato a mano
 * como "tarifa por hora × 8" porque el sistema no lo guardaba. Desde
 * la nómina 2027 la tarifa (SalaryRate) puede traer el salario diario
 * EXPLÍCITO capturado por administración; ese valor manda. Si no está
 * capturado, se deriva del esquema de la tarifa, igual que antes:
 *
 *   - DIA    → el monto ya es el sueldo diario.
 *   - HORA   → monto × 8 (jornada de 8 horas, el cálculo histórico).
 *   - SEMANA → monto ÷ 7.
 *
 * Es solo una referencia para aguinaldo/vacaciones/prima: ningún
 * cálculo de pago usa este valor.
 */
export type SalarySchemeLike = "HORA" | "DIA" | "SEMANA";

export type DailySalarySource = "EXPLICITO" | "ESQUEMA_DIA" | "TARIFA_X8" | "SEMANA_ENTRE_7";

export type DailySalaryRateLike = {
  scheme: SalarySchemeLike;
  amount: number;
  dailySalary?: number | null;
};

export type ResolvedDailySalary = {
  amount: number;
  source: DailySalarySource;
};

const cents = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

function validMoney(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Resuelve el salario diario vigente de una tarifa. Devuelve null si
 * no hay tarifa o si ni el monto ni el salario explícito son válidos:
 * en ese caso el dato simplemente no existe todavía (no se inventa).
 */
export function resolveDailySalary(
  rate: DailySalaryRateLike | null | undefined,
): ResolvedDailySalary | null {
  if (!rate) return null;

  if (validMoney(rate.dailySalary)) {
    return { amount: cents(rate.dailySalary), source: "EXPLICITO" };
  }

  if (!validMoney(rate.amount)) return null;

  switch (rate.scheme) {
    case "DIA":
      return { amount: cents(rate.amount), source: "ESQUEMA_DIA" };
    case "SEMANA":
      return { amount: cents(rate.amount / 7), source: "SEMANA_ENTRE_7" };
    case "HORA":
    default:
      return { amount: cents(rate.amount * 8), source: "TARIFA_X8" };
  }
}

export const DAILY_SALARY_SOURCE_LABELS: Record<DailySalarySource, string> = {
  EXPLICITO: "capturado",
  ESQUEMA_DIA: "esquema diario",
  TARIFA_X8: "calculado (tarifa × 8)",
  SEMANA_ENTRE_7: "calculado (semanal ÷ 7)",
};
