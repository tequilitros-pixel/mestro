"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import {
  addDaysToDateOnly,
  formatDateOnly,
  mondayOfWeek,
  parseDateOnly,
  todayDateOnly,
} from "@/lib/dateOnly";
import {
  detectSupplementWarnings,
  type SupplementEmployeeInput,
  type SupplementWarning,
} from "@/lib/payroll/supplementWarnings";
import {
  buildYearContinuity,
  type PayrollPeriodStatusLike,
  type YearContinuity,
} from "@/lib/payroll/yearContinuity";

export type { SupplementWarning } from "@/lib/payroll/supplementWarnings";
export type { YearContinuity, YearWeek } from "@/lib/payroll/yearContinuity";
import {
  computeHourlyPay,
  payrollBusinessDate,
  payrollWeekInstantRange,
} from "@/lib/payroll/legacyRules";
import { resolveBranchHourlyRate, summarizeHourlyRates, type HourlyRateRow } from "@/lib/payroll/branchRates";
import { formatCivilDate } from "@/lib/dateTime";
import { calculatePayrollHourlyBreakdown, calculatePayrollSupplement, effectiveSupplementPercent, sumPayrollSupplements, supplementFromSnapshotAdjustments, isPayrollRoundingDeduction, type PayrollSupplementBreakdown } from "@/lib/payroll/contractualSupplement";
import {
  EMPTY_WEEK_TOTALS,
  isPriorWeekInSameYear,
  summarizeYearToDate,
  weekTotalsFromDetail,
  weekTotalsFromSnapshotEntry,
  type PayrollWeekTotals,
  type PayrollYearToDate,
} from "@/lib/payroll/yearToDate";
import { sendPayrollReviewEmail } from "@/lib/email";

/**
 * ==========================================================
 * MAESTRO — Nómina
 * ----------------------------------------------------------
 * "El horario programa, el reloj checador demuestra y la nómina
 * paga." Mientras una semana está en BORRADOR (o no existe fila de
 * PayrollPeriod todavía — se crea perezosamente, igual que
 * ScheduleWeek), la tabla y el expediente se calculan EN VIVO a
 * partir de TimeClockEntry, ScheduledShift, OvertimeRecord y
 * PayrollAdjustment: son números estimados.
 *
 * Al enviar la semana a revisión se crea un PayrollEntry por empleado.
 * Los pendientes siguen calculándose en vivo hasta su aprobación; cada
 * aprobación guarda un snapshot y una revisión histórica inmutable.
 * Reabrir una semana aprobada conserva a quienes no se modifican.
 * Una semana PAGADA queda cerrada por completo.
 * ==========================================================
 */

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return null;
  return user;
}

function hoursBetween(start: Date, end: Date) {
  return (end.getTime() - start.getTime()) / (1000 * 60 * 60);
}

function minutesFromHHMM(value: string) {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Minutos desde medianoche EN HORA DE MÉXICO. `Date.getHours()` usa
 * la zona horaria del proceso, que en desarrollo es México pero en
 * producción (Vercel) es UTC — comparar eso contra un horario
 * capturado como "10:00" (hora local, del `<input type="time">` de
 * Horario) daría un desfase de varias horas en producción. Por eso
 * siempre se formatea explícitamente en America/Mexico_City.
 */
function minutesOfDayInMexicoCity(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Mexico_City",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

type RateRow = { amount: number; effectiveFrom: Date; effectiveTo: Date | null };

/**
 * Tarifa por hora vigente en una fecha, según el historial de
 * SalaryRate. Si el empleado nunca tuvo un cambio de sueldo desde que
 * existe el historial, cae de regreso a `User.hourlyRate` (así no se
 * pierde nada de lo que ya funcionaba antes de este historial).
 */
function resolveHourlyRate(rates: RateRow[], date: Date, fallback: number | null) {
  const match = rates.find(
    (r) => r.effectiveFrom <= date && (r.effectiveTo === null || r.effectiveTo > date),
  );
  return match ? match.amount : fallback;
}

const DAY_KEYS_MONDAY_FIRST = 7;

function weekDayKeys(mondayStr: string): string[] {
  return Array.from({ length: DAY_KEYS_MONDAY_FIRST }, (_, i) => addDaysToDateOnly(mondayStr, i));
}

/** Suma neta (bonos positivos, deducciones negativas) de los ajustes de una semana. */
function netAdjustmentAmount(rows: { type: string; amount: number }[]) {
  return rows.reduce(
    (sum, r) => sum + (r.type === "DEDUCCION" ? -r.amount : r.amount),
    0,
  );
}

export type PayrollPeriodStatusValue = "BORRADOR" | "REVISION" | "APROBADA" | "PAGADA";

export type PayrollWeekHistoryItem = {
  weekStart: string;
  paymentDate: string;
  status: PayrollPeriodStatusValue;
};

export type PayrollPeriodInfo = {
  status: PayrollPeriodStatusValue;
  submittedByName: string | null;
  submittedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  paidByName: string | null;
  paidAt: string | null;
  rejectedNotes: string | null;
  approvedEntries: number;
  totalEntries: number;
};

export type PayrollEmployeeApprovalStatus = "BORRADOR" | "REVISION" | "APROBADA" | "PAGADA";

export type PayrollEmployeeApproval = {
  status: PayrollEmployeeApprovalStatus;
  approvedByName: string | null;
  approvedAt: string | null;
  history?: { revision: number; approvedByName: string; approvedAt: string; totalPay: number }[];
};

export type PayrollWeekEmployee = {
  id: string;
  name: string;
  hourlyRate: number | null;
  missingRate: boolean;
  variableRate?: boolean;
  hoursByDay: number[];
  daysWorked: number;
  regularHours: number;
  overtimeHours: number;
  totalHours: number;
  estimatedPay: number;
  supplementTotal?: number;
  supplementHourlyRate?: number | null;
  totalHourlyRate?: number | null;
  adjustmentsTotal: number;
  finalPay: number;
  approval: PayrollEmployeeApproval;
  signature?: {
    signedAt: string | null;
    signedByName: string | null;
  } | null;
};

export type PayrollWeekTable = {
  weekStart: string;
  weekEnd: string;
  employees: PayrollWeekEmployee[];
  totals: {
    activeEmployees: number;
    regularHours: number;
    overtimeHours: number;
    totalHours: number;
    employeesWorked: number;
    estimatedPay: number;
    adjustmentsTotal: number;
    finalPay: number;
  };
  period: PayrollPeriodInfo;
};

export async function getPayrollWeekHistoryAction(): Promise<
  { error: string } | { success: true; data: PayrollWeekHistoryItem[] }
> {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const periods = await prisma.payrollPeriod.findMany({
    orderBy: { weekStart: "desc" },
    take: 104,
    select: { weekStart: true, status: true },
  });

  return {
    success: true,
    data: periods.map((period) => ({
      weekStart: formatDateOnly(period.weekStart),
      paymentDate: addDaysToDateOnly(formatDateOnly(period.weekStart), 7),
      status: period.status,
    })),
  };
}

/**
 * Panel de continuidad (F2, nómina 2027): todas las semanas del año
 * con su estado, marcando FALTANTE las ya transcurridas sin periodo.
 * Solo lectura; reutiliza PayrollPeriod sin duplicar estados.
 */
export async function getPayrollYearContinuity(
  year: number,
): Promise<{ error: string } | { success: true; data: YearContinuity }> {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    return { error: "Año inválido" };
  }

  const firstMonday = mondayOfWeek(`${year}-01-01`);
  const periods = await prisma.payrollPeriod.findMany({
    where: {
      weekStart: {
        gte: parseDateOnly(firstMonday),
        lte: parseDateOnly(`${year}-12-31`),
      },
    },
    select: { weekStart: true, status: true },
  });

  return {
    success: true,
    data: buildYearContinuity(
      year,
      periods.map((period: { weekStart: Date; status: PayrollPeriodStatusLike }) => ({
        weekStart: formatDateOnly(period.weekStart),
        status: period.status,
      })),
      todayDateOnly(),
    ),
  };
}

export type PayrollDayDetail = {
  date: string;
  scheduled: { branchName: string; startTime: string; endTime: string } | null;
  actual: { branchName: string; clockIn: string; clockOut: string | null; source: "CHECADOR" | "MANUAL" } | null;
  entries: {
    id: string;
    branchId: string;
    branchName: string;
    clockIn: string;
    clockOut: string | null;
    source: "CHECADOR" | "MANUAL";
    hourlyRate?: number | null;
    pay?: number;
  }[];
  hoursWorked: number;
  incident: "SIN_SALIDA" | "SIN_TURNO" | "TURNO_NO_TRABAJADO" | "LLEGADA_TARDE" | "SALIDA_ANTICIPADA" | null;
  justified: boolean;
  justifiedNotes: string | null;
  justifiedByName: string | null;
};

export type PayrollAdjustmentRow = {
  id: string;
  type: "BONO" | "DEDUCCION";
  concept: string;
  amount: number;
  notes: string | null;
  createdByName: string;
  createdAt: string;
  origin?: "CONTRACTUAL_SUPPLEMENT";
};

export type PayrollEmployeeDetail = {
  employee: { id: string; name: string; hourlyRate: number | null };
  weekStart: string;
  weekEnd: string;
  branches: { id: string; name: string }[];
  days: PayrollDayDetail[];
  regularHours: number;
  overtimeHours: number;
  totalHours: number;
  basePay: number;
  overtimePay: number;
  supplement?: PayrollSupplementBreakdown;
  totalPay: number;
  adjustments: PayrollAdjustmentRow[];
  adjustmentsTotal: number;
  finalPay: number;
  /** Acumulados del año en curso a la fecha de este recibo (solo presentación). */
  yearToDate?: PayrollYearToDate;
  period: PayrollPeriodInfo;
  approval: PayrollEmployeeApproval;
  signature?: {
    signatureData: string | null;
    signedAt: string | null;
    signedByName: string | null;
  } | null;
};

/** Desglose informativo congelado; no acredita anticipos de prestaciones legales. */
function supplementSnapshotRows(supplement: PayrollSupplementBreakdown): PayrollAdjustmentRow[] {
  const items = [
    ["Referencia presupuestal: aguinaldo", supplement.aguinaldoReference],
    ["Referencia presupuestal: vacaciones", supplement.vacationsReference],
    ["Referencia presupuestal: prima vacacional", supplement.vacationPremiumReference],
  ] as const;
  return items.filter(([, amount]) => amount > 0).map(([concept, amount], index) => ({
    id: `supplement-reference-${index}`, type: "BONO" as const, origin: "CONTRACTUAL_SUPPLEMENT" as const,
    concept, amount,
    notes: "Desglose informativo del adicional contractual; no sustituye prestaciones legales.",
    createdByName: "Maestro", createdAt: "",
  }));
}
type SupplementRateRow = { percent: number; effectiveFrom: Date; effectiveTo: Date | null };
function supplementForDays(days: PayrollDayDetail[], rates: SupplementRateRow[]): PayrollSupplementBreakdown {
  return sumPayrollSupplements(days.flatMap((day) => day.entries
    .filter((entry) => entry.clockOut && (entry.pay ?? 0) > 0)
    .map((entry) => calculatePayrollSupplement(
      entry.pay ?? 0, effectiveSupplementPercent(rates, new Date(entry.clockIn)),
    ))));
}

/**
 * Candado anti-huecos (F2, nómina 2027): trabajadores CON horas en la
 * semana cuyo adicional de prestaciones salió en $0 o con un %
 * distinto de su % configurado vigente. La detección vive en
 * lib/payroll/supplementWarnings.ts; aquí solo se juntan los datos
 * (turnos cerrados de la semana + tarifas de adicional por persona).
 * La alerta no bloquea nada: hace visible el hueco antes de aprobar.
 */
async function computeSupplementWarnings(
  mondayStr: string,
  db: Prisma.TransactionClient = prisma,
  onlyUserId?: string,
): Promise<SupplementWarning[]> {
  const { start: clockStart, end: clockEnd } = payrollWeekInstantRange(mondayStr);
  const entries = await db.timeClockEntry.findMany({
    where: {
      clockIn: { gte: clockStart, lt: clockEnd },
      clockOut: { not: null },
      ...(onlyUserId ? { userId: onlyUserId } : {}),
    },
    select: { userId: true, clockIn: true, clockOut: true },
  });

  const byUser = new Map<string, { totalHours: number; clockIns: Date[] }>();
  for (const entry of entries) {
    if (!entry.clockOut) continue;
    const hours = hoursBetween(entry.clockIn, entry.clockOut);
    if (!(hours > 0)) continue;
    const bucket = byUser.get(entry.userId) ?? { totalHours: 0, clockIns: [] };
    bucket.totalHours += hours;
    bucket.clockIns.push(entry.clockIn);
    byUser.set(entry.userId, bucket);
  }
  if (byUser.size === 0) return [];

  const userIds = Array.from(byUser.keys());
  const [users, supplementRates] = await Promise.all([
    db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    }),
    db.payrollSupplementRate.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, percent: true, effectiveFrom: true, effectiveTo: true },
      orderBy: { effectiveFrom: "desc" },
    }),
  ]);

  const ratesByUser = new Map<string, SupplementRateRow[]>();
  for (const rate of supplementRates) {
    const list = ratesByUser.get(rate.userId) ?? [];
    list.push({
      percent: Number(rate.percent),
      effectiveFrom: rate.effectiveFrom,
      effectiveTo: rate.effectiveTo,
    });
    ratesByUser.set(rate.userId, list);
  }
  const nameByUser = new Map<string, string>(
    users.map((user: { id: string; name: string }) => [user.id, user.name] as [string, string]),
  );

  const rows: SupplementEmployeeInput[] = userIds.map((userId) => {
    const rates = ratesByUser.get(userId) ?? [];
    const bucket = byUser.get(userId)!;
    // % configurado vigente: la fila abierta (effectiveTo nulo) más
    // reciente, la misma que muestra la ficha de Personal.
    const openRate = rates.find((rate) => rate.effectiveTo === null);
    return {
      userId,
      name: nameByUser.get(userId) ?? "—",
      totalHours: bucket.totalHours,
      appliedPercents: bucket.clockIns.map((clockIn) =>
        effectiveSupplementPercent(rates, clockIn),
      ),
      configuredPercent: openRate ? openRate.percent : 0,
    };
  });

  return detectSupplementWarnings(rows);
}

/** Alertas de adicional de prestaciones de una semana, para mostrarlas antes de aprobar. */
export async function getPayrollSupplementWarnings(
  weekStart: string,
): Promise<{ error: string } | { success: true; data: SupplementWarning[] }> {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const mondayStr = mondayOfWeek(weekStart);
  return { success: true, data: await computeSupplementWarnings(mondayStr) };
}

/**
 * Calcula EN VIVO (sin snapshot) las filas de la tabla semanal a
 * partir del checador, tarifas y ajustes manuales.
 */
async function computeLiveWeekEmployees(mondayStr: string, includedUserIds: string[] = []): Promise<{
  employees: PayrollWeekEmployee[];
  totals: PayrollWeekTable["totals"];
}> {
  const dayKeys = weekDayKeys(mondayStr);
  const weekStartDate = parseDateOnly(mondayStr);
  const { start: clockStart, end: clockEnd } = payrollWeekInstantRange(mondayStr);
  // Un instante dentro de la semana (el domingo) para resolver qué
  // tarifa estaba vigente — ver nota en resolveHourlyRate.
  const rateReferenceDate = new Date(clockEnd.getTime() - 1);

  const [entries, employees, salaryRates, adjustments, supplementRates] = await Promise.all([
    prisma.timeClockEntry.findMany({
      where: { clockIn: { gte: clockStart, lt: clockEnd }, clockOut: { not: null } },
      select: { userId: true, branchId: true, clockIn: true, clockOut: true },
    }),
    prisma.user.findMany({
      where: includedUserIds.length > 0
        ? { OR: [{ active: true }, { id: { in: includedUserIds } }] }
        : { active: true },
      select: { id: true, name: true, hourlyRate: true },
      orderBy: { name: "asc" },
    }),
    prisma.salaryRate.findMany({
      where: { scheme: "HORA" },
      select: { userId: true, branchId: true, amount: true, effectiveFrom: true, effectiveTo: true },
      orderBy: { effectiveFrom: "desc" },
    }),
    prisma.payrollAdjustment.findMany({
      where: { weekStart: weekStartDate },
      select: { userId: true, type: true, amount: true },
    }),
    prisma.payrollSupplementRate.findMany({
      where: { effectiveFrom: { lt: clockEnd }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: clockStart } }] },
      select: { userId: true, percent: true, effectiveFrom: true, effectiveTo: true },
      orderBy: { effectiveFrom: "desc" },
    }),
  ]);

  const adjustmentsByUser = new Map<string, { type: string; amount: number }[]>();
  for (const adj of adjustments) {
    const list = adjustmentsByUser.get(adj.userId) ?? [];
    list.push({ type: adj.type, amount: Number(adj.amount) });
    adjustmentsByUser.set(adj.userId, list);
  }

  const ratesByUser = new Map<string, HourlyRateRow[]>();
  for (const r of salaryRates) {
    const list = ratesByUser.get(r.userId) ?? [];
    list.push({ branchId: r.branchId, amount: Number(r.amount), effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo });
    ratesByUser.set(r.userId, list);
  }

  const supplementRatesByUser = new Map<string, SupplementRateRow[]>();
  for (const rate of supplementRates) {
    const list = supplementRatesByUser.get(rate.userId) ?? [];
    list.push({ percent: Number(rate.percent), effectiveFrom: rate.effectiveFrom, effectiveTo: rate.effectiveTo });
    supplementRatesByUser.set(rate.userId, list);
  }
  const hoursByUserDay = new Map<string, number[]>();
  const shiftsByUser = new Map<string, { hours: number; branchId: string; clockIn: Date }[]>();
  for (const entry of entries) {
    if (!entry.clockOut) continue;
    const hours = hoursBetween(entry.clockIn, entry.clockOut);
    if (!(hours > 0)) continue;

    const dayKey = payrollBusinessDate(entry.clockIn);
    const dayIndex = dayKeys.indexOf(dayKey);
    if (dayIndex === -1) continue;

    const arr = hoursByUserDay.get(entry.userId) ?? new Array(7).fill(0);
    arr[dayIndex] += hours;
    hoursByUserDay.set(entry.userId, arr);
    const shifts = shiftsByUser.get(entry.userId) ?? [];
    shifts.push({ hours, branchId: entry.branchId, clockIn: entry.clockIn });
    shiftsByUser.set(entry.userId, shifts);
  }

  const employeeRows: PayrollWeekEmployee[] = [];
  let totalRegular = 0;
  let totalOvertime = 0;
  let totalPay = 0;
  let totalAdjustments = 0;
  let employeesWorked = 0;

  for (const employee of employees) {
    const hoursByDay = hoursByUserDay.get(employee.id) ?? new Array(7).fill(0);
    const totalHours = hoursByDay.reduce((sum, h) => sum + h, 0);
    const employeeAdjustments = adjustmentsByUser.get(employee.id) ?? [];

    // La plantilla siempre muestra a todas las personas activas, aunque
    // todavía no tengan horas. `employeesWorked` conserva el indicador
    // operativo de quienes sí registraron trabajo o ajustes.
    if (totalHours > 0 || employeeAdjustments.length > 0) employeesWorked += 1;

    const regularHours = totalHours;
    const overtimeHours = 0;

    const employeeRates = ratesByUser.get(employee.id) ?? [];
    const generalRate = resolveHourlyRate(
      employeeRates.filter((rate) => rate.branchId === null),
      rateReferenceDate,
      employee.hourlyRate !== null ? Number(employee.hourlyRate) : null,
    );
    const ratedShifts = (shiftsByUser.get(employee.id) ?? []).map((shift) => ({
      ...shift,
      rate: resolveBranchHourlyRate(employeeRates, shift.branchId, shift.clockIn, generalRate),
    }));
    const { hourlyRate, missingRate, variableRate } = summarizeHourlyRates(ratedShifts.map((shift) => shift.rate), generalRate);
    const basePay = ratedShifts.reduce((sum, shift) => sum + computeHourlyPay(shift.hours, shift.rate), 0);
    const supplement = sumPayrollSupplements(ratedShifts.map((shift) => calculatePayrollSupplement(
      computeHourlyPay(shift.hours, shift.rate),
      effectiveSupplementPercent(supplementRatesByUser.get(employee.id) ?? [], shift.clockIn),
    )));
    const hourlyBreakdown = variableRate
      ? null
      : calculatePayrollHourlyBreakdown(hourlyRate, totalHours, supplement.total);
    const estimatedPay = basePay + supplement.total;
    const adjustmentsTotal = netAdjustmentAmount(employeeAdjustments);
    const finalPay = estimatedPay + adjustmentsTotal;

    employeeRows.push({
      id: employee.id,
      name: employee.name,
      hourlyRate,
      missingRate,
      variableRate,
      hoursByDay,
      daysWorked: hoursByDay.filter((h) => h > 0).length,
      regularHours,
      overtimeHours,
      totalHours,
      estimatedPay,
      supplementTotal: supplement.total,
      supplementHourlyRate: hourlyBreakdown?.supplementHourlyRate ?? null,
      totalHourlyRate: hourlyBreakdown?.totalHourlyRate ?? null,
      adjustmentsTotal,
      finalPay,
      approval: { status: "BORRADOR", approvedByName: null, approvedAt: null },
      signature: null,
    });

    totalRegular += regularHours;
    totalOvertime += overtimeHours;
    totalPay += estimatedPay;
    totalAdjustments += adjustmentsTotal;
  }

  employeeRows.sort((a, b) => b.totalHours - a.totalHours);

  return {
    employees: employeeRows,
    totals: {
      activeEmployees: employees.length,
      regularHours: totalRegular,
      overtimeHours: totalOvertime,
      totalHours: totalRegular + totalOvertime,
      employeesWorked,
      estimatedPay: totalPay,
      adjustmentsTotal: totalAdjustments,
      finalPay: totalPay + totalAdjustments,
    },
  };
}

/**
 * Calcula EN VIVO el expediente de un empleado: programado
 * (ScheduledShift) vs real (TimeClockEntry) día por día, más ajustes
 * manuales de la semana.
 */
async function computeLiveEmployeeDetail(
  userId: string,
  mondayStr: string,
  db: Prisma.TransactionClient = prisma,
): Promise<{ error: string } | Omit<PayrollEmployeeDetail, "period">> {
  const dayKeys = weekDayKeys(mondayStr);
  const weekStartDate = parseDateOnly(mondayStr);
  const weekEndDate = parseDateOnly(addDaysToDateOnly(mondayStr, 7));
  const { start: clockStart, end: clockEnd } = payrollWeekInstantRange(mondayStr);
  const rateReferenceDate = new Date(clockEnd.getTime() - 1);

  const [employee, entries, shifts, salaryRates, userBranches, adjustments, supplementRates] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, hourlyRate: true },
    }),
    db.timeClockEntry.findMany({
      where: { userId, clockIn: { gte: clockStart, lt: clockEnd } },
      include: { branch: { select: { name: true } } },
      orderBy: { clockIn: "asc" },
    }),
    db.scheduledShift.findMany({
      where: { userId, type: "TURNO", date: { gte: weekStartDate, lt: weekEndDate } },
      include: { branch: { select: { name: true } } },
    }),
    db.salaryRate.findMany({
      where: { userId, scheme: "HORA" },
      select: { branchId: true, amount: true, effectiveFrom: true, effectiveTo: true },
      orderBy: { effectiveFrom: "desc" },
    }),
    db.userBranch.findMany({
      where: { userId },
      include: { branch: { select: { id: true, name: true } } },
      orderBy: { branch: { name: "asc" } },
    }),
    db.payrollAdjustment.findMany({
      where: { userId, weekStart: weekStartDate },
      include: { createdBy: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.payrollSupplementRate.findMany({
      where: { userId, effectiveFrom: { lt: clockEnd }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: clockStart } }] },
      select: { percent: true, effectiveFrom: true, effectiveTo: true },
      orderBy: { effectiveFrom: "desc" },
    }),
  ]);

  if (!employee) {
    return { error: "Empleado no encontrado" };
  }

  const entriesByDay = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = payrollBusinessDate(entry.clockIn);
    const list = entriesByDay.get(key) ?? [];
    list.push(entry);
    entriesByDay.set(key, list);
  }

  const shiftsByDay = new Map<string, (typeof shifts)[number]>();
  for (const shift of shifts) {
    shiftsByDay.set(formatDateOnly(shift.date), shift);
  }

  const employeeRates: HourlyRateRow[] = salaryRates.map((rate) => ({
    branchId: rate.branchId, amount: Number(rate.amount), effectiveFrom: rate.effectiveFrom, effectiveTo: rate.effectiveTo,
  }));
  const generalRate = resolveHourlyRate(
    employeeRates.filter((rate) => rate.branchId === null),
    rateReferenceDate,
    employee.hourlyRate !== null ? Number(employee.hourlyRate) : null,
  );

  const days: PayrollDayDetail[] = dayKeys.map((dateKey) => {
    const dayEntries = entriesByDay.get(dateKey) ?? [];
    const shift = shiftsByDay.get(dateKey) ?? null;

    const closedEntries = dayEntries.filter((e) => e.clockOut);
    const hoursWorked = closedEntries.reduce(
      (sum, e) => sum + hoursBetween(e.clockIn, e.clockOut!),
      0,
    );

    const firstEntry = dayEntries[0] ?? null;
    const lastClosedEntry = closedEntries[closedEntries.length - 1] ?? null;
    const dayShiftEntries = dayEntries.map((entry) => ({
      id: entry.id,
      branchId: entry.branchId,
      branchName: entry.branch.name,
      clockIn: entry.clockIn.toISOString(),
      clockOut: entry.clockOut ? entry.clockOut.toISOString() : null,
      source: entry.source,
      hourlyRate: resolveBranchHourlyRate(employeeRates, entry.branchId, entry.clockIn, generalRate),
      pay: entry.clockOut ? computeHourlyPay(hoursBetween(entry.clockIn, entry.clockOut), resolveBranchHourlyRate(employeeRates, entry.branchId, entry.clockIn, generalRate)) : 0,
    }));
    const hasOpenEntry = dayEntries.some((e) => !e.clockOut);

    let incident: PayrollDayDetail["incident"] = null;
    if (hasOpenEntry) {
      incident = "SIN_SALIDA";
    } else if (firstEntry && !shift) {
      incident = "SIN_TURNO";
    } else if (shift && dayEntries.length === 0) {
      incident = "TURNO_NO_TRABAJADO";
    } else if (shift && firstEntry && shift.startTime) {
      const scheduledMinutes = minutesFromHHMM(shift.startTime);
      const actualMinutes = minutesOfDayInMexicoCity(firstEntry.clockIn);
      if (actualMinutes - scheduledMinutes > 10) {
        incident = "LLEGADA_TARDE";
      }
    }

    if (!incident && shift && lastClosedEntry && shift.endTime) {
      const scheduledEndMinutes = minutesFromHHMM(shift.endTime);
      const actualEndMinutes = minutesOfDayInMexicoCity(lastClosedEntry.clockOut!);
      if (scheduledEndMinutes - actualEndMinutes > 10) {
        incident = "SALIDA_ANTICIPADA";
      }
    }

    return {
      date: dateKey,
      scheduled: shift
        ? { branchName: shift.branch?.name ?? "Sin sucursal", startTime: shift.startTime ?? "—", endTime: shift.endTime ?? "—" }
        : null,
      actual: firstEntry
        ? {
            branchName: firstEntry.branch.name,
            clockIn: firstEntry.clockIn.toISOString(),
            clockOut: lastClosedEntry?.clockOut?.toISOString() ?? null,
            source: firstEntry.source,
          }
        : null,
      entries: dayShiftEntries,
      hoursWorked,
      incident,
      justified: false,
      justifiedNotes: null,
      justifiedByName: null,
    };
  });

  const totalHours = days.reduce((sum, d) => sum + d.hoursWorked, 0);
  const regularHours = totalHours;
  const overtimeHours = 0;

  const closedRates = days.flatMap((day) => day.entries.filter((entry) => entry.clockOut).map((entry) => entry.hourlyRate ?? null));
  const { hourlyRate } = summarizeHourlyRates(closedRates, generalRate);

  const overtimePay = 0;
  const basePay = days.reduce((sum, day) => sum + day.entries.reduce((daySum, entry) => daySum + (entry.pay ?? 0), 0), 0);
  const supplement = supplementForDays(days, supplementRates.map((rate) => ({
    percent: Number(rate.percent), effectiveFrom: rate.effectiveFrom, effectiveTo: rate.effectiveTo,
  })));
  const totalPay = basePay + supplement.total;

  const adjustmentRows: PayrollAdjustmentRow[] = adjustments.map((adj) => ({
    id: adj.id,
    type: adj.type,
    concept: adj.concept,
    amount: Number(adj.amount),
    notes: adj.notes,
    createdByName: adj.createdBy.name,
    createdAt: adj.createdAt.toISOString(),
  }));
  const adjustmentsTotal = netAdjustmentAmount(
    adjustmentRows.map((a) => ({ type: a.type, amount: a.amount })),
  );

  const justifications = await loadJustificationsMap(userId, mondayStr, db);

  return {
    employee: { id: employee.id, name: employee.name, hourlyRate },
    branches: userBranches
      .filter((item) => item.branch)
      .map((item) => ({ id: item.branchId, name: item.branch.name })),
    weekStart: mondayStr,
    weekEnd: addDaysToDateOnly(mondayStr, 6),
    days: applyJustifications(days, justifications),
    regularHours,
    overtimeHours,
    totalHours,
    basePay,
    overtimePay,
    totalPay,
    supplement,
    adjustments: [...adjustmentRows, ...supplementSnapshotRows(supplement)],
    adjustmentsTotal,
    finalPay: totalPay + adjustmentsTotal,
    approval: { status: "BORRADOR", approvedByName: null, approvedAt: null },
  };
}

/**
 * Versión en lote de `computeLiveEmployeeDetail`. Ejecuta UNA consulta
 * por tabla para todos los empleados y construye el expediente de cada
 * uno en memoria, eliminando el patrón N+1 de la presentación a revisión.
 *
 * @returns Map keyed by userId. Each value is either the employee detail
 *          (without `period`) or `{ error: string }` when the user record
 *          is missing from the database.
 */
async function computeLiveEmployeeDetailsBatch(
  userIds: string[],
  mondayStr: string,
  db: Prisma.TransactionClient = prisma,
): Promise<Map<string, Omit<PayrollEmployeeDetail, "period"> | { error: string }>> {
  if (userIds.length === 0) return new Map();

  const dayKeys = weekDayKeys(mondayStr);
  const weekStartDate = parseDateOnly(mondayStr);
  const weekEndDate = parseDateOnly(addDaysToDateOnly(mondayStr, 7));
  const { start: clockStart, end: clockEnd } = payrollWeekInstantRange(mondayStr);
  const rateReferenceDate = new Date(clockEnd.getTime() - 1);

  // ── One query per table ──────────────────────────────────────────────────
  const [employees, allEntries, allShifts, allSalaryRates, allUserBranches, allAdjustments, allJustifications, allSupplementRates] =
    await Promise.all([
      db.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true, hourlyRate: true },
      }),
      db.timeClockEntry.findMany({
        where: { userId: { in: userIds }, clockIn: { gte: clockStart, lt: clockEnd } },
        include: { branch: { select: { name: true } } },
        orderBy: { clockIn: "asc" },
      }),
      db.scheduledShift.findMany({
        where: { userId: { in: userIds }, type: "TURNO", date: { gte: weekStartDate, lt: weekEndDate } },
        include: { branch: { select: { name: true } } },
      }),
      db.salaryRate.findMany({
        where: { userId: { in: userIds }, scheme: "HORA" },
        select: { userId: true, branchId: true, amount: true, effectiveFrom: true, effectiveTo: true },
        orderBy: { effectiveFrom: "desc" },
      }),
      db.userBranch.findMany({
        where: { userId: { in: userIds } },
        include: { branch: { select: { id: true, name: true } } },
        orderBy: { branch: { name: "asc" } },
      }),
      db.payrollAdjustment.findMany({
        where: { userId: { in: userIds }, weekStart: weekStartDate },
        include: { createdBy: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      }),
      db.payrollIncidentJustification.findMany({
        where: { userId: { in: userIds }, date: { gte: weekStartDate, lt: weekEndDate } },
        include: { justifiedBy: { select: { name: true } } },
      }),
      db.payrollSupplementRate.findMany({
        where: { userId: { in: userIds }, effectiveFrom: { lt: clockEnd }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: clockStart } }] },
        select: { userId: true, percent: true, effectiveFrom: true, effectiveTo: true },
        orderBy: { effectiveFrom: "desc" },
      }),
    ]);

  // ── Index results by userId for O(1) look-ups ───────────────────────────
  const employeesById = new Map(employees.map((e) => [e.id, e]));

  const entriesByUser = new Map<string, typeof allEntries>(userIds.map((id) => [id, []]));
  for (const entry of allEntries) {
    entriesByUser.get(entry.userId)?.push(entry);
  }

  const shiftsByUser = new Map<string, typeof allShifts>(userIds.map((id) => [id, []]));
  for (const shift of allShifts) {
    shiftsByUser.get(shift.userId)?.push(shift);
  }

  const salaryRatesByUser = new Map<string, typeof allSalaryRates>(userIds.map((id) => [id, []]));
  for (const rate of allSalaryRates) {
    salaryRatesByUser.get(rate.userId)?.push(rate);
  }

  const supplementRatesByUser = new Map<string, SupplementRateRow[]>(userIds.map((id) => [id, []]));
  for (const rate of allSupplementRates) {
    supplementRatesByUser.get(rate.userId)?.push({
      percent: Number(rate.percent), effectiveFrom: rate.effectiveFrom, effectiveTo: rate.effectiveTo,
    });
  }
  const userBranchesByUser = new Map<string, typeof allUserBranches>(userIds.map((id) => [id, []]));
  for (const ub of allUserBranches) {
    userBranchesByUser.get(ub.userId)?.push(ub);
  }

  const adjustmentsByUser = new Map<string, typeof allAdjustments>(userIds.map((id) => [id, []]));
  for (const adj of allAdjustments) {
    adjustmentsByUser.get(adj.userId)?.push(adj);
  }

  const justificationsByUser = new Map<
    string,
    Map<string, { notes: string | null; justifiedByName: string }>
  >(userIds.map((id) => [id, new Map()]));
  for (const j of allJustifications) {
    justificationsByUser.get(j.userId)?.set(formatDateOnly(j.date), {
      notes: j.notes,
      justifiedByName: j.justifiedBy.name,
    });
  }

  // ── Build each employee's detail in memory ───────────────────────────────
  const result = new Map<string, Omit<PayrollEmployeeDetail, "period"> | { error: string }>();

  for (const userId of userIds) {
    const employee = employeesById.get(userId);
    if (!employee) {
      result.set(userId, { error: "Empleado no encontrado" });
      continue;
    }

    const entries = entriesByUser.get(userId) ?? [];
    const shifts = shiftsByUser.get(userId) ?? [];
    const salaryRates = salaryRatesByUser.get(userId) ?? [];
    const userBranches = userBranchesByUser.get(userId) ?? [];
    const adjustments = adjustmentsByUser.get(userId) ?? [];
    const justifications = justificationsByUser.get(userId) ?? new Map<string, { notes: string | null; justifiedByName: string }>();

    // -- Rate helpers -------------------------------------------------------
    const employeeRates: HourlyRateRow[] = salaryRates.map((rate) => ({
      branchId: rate.branchId,
      amount: Number(rate.amount),
      effectiveFrom: rate.effectiveFrom,
      effectiveTo: rate.effectiveTo,
    }));
    const generalRate = resolveHourlyRate(
      employeeRates.filter((rate) => rate.branchId === null),
      rateReferenceDate,
      employee.hourlyRate !== null ? Number(employee.hourlyRate) : null,
    );

    // -- Group entries and shifts by day ------------------------------------
    const entriesByDay = new Map<string, typeof entries>();
    for (const entry of entries) {
      const key = payrollBusinessDate(entry.clockIn);
      const list = entriesByDay.get(key) ?? [];
      list.push(entry);
      entriesByDay.set(key, list);
    }

    const shiftsByDay = new Map<string, (typeof shifts)[number]>();
    for (const shift of shifts) {
      shiftsByDay.set(formatDateOnly(shift.date), shift);
    }

    // -- Build day-level details (mirrors computeLiveEmployeeDetail) ---------
    const days: PayrollDayDetail[] = dayKeys.map((dateKey) => {
      const dayEntries = entriesByDay.get(dateKey) ?? [];
      const shift = shiftsByDay.get(dateKey) ?? null;

      const closedEntries = dayEntries.filter((e) => e.clockOut);
      const hoursWorked = closedEntries.reduce(
        (sum, e) => sum + hoursBetween(e.clockIn, e.clockOut!),
        0,
      );

      const firstEntry = dayEntries[0] ?? null;
      const lastClosedEntry = closedEntries[closedEntries.length - 1] ?? null;
      const dayShiftEntries = dayEntries.map((entry) => ({
        id: entry.id,
        branchId: entry.branchId,
        branchName: entry.branch.name,
        clockIn: entry.clockIn.toISOString(),
        clockOut: entry.clockOut ? entry.clockOut.toISOString() : null,
        source: entry.source,
        hourlyRate: resolveBranchHourlyRate(employeeRates, entry.branchId, entry.clockIn, generalRate),
        pay: entry.clockOut
          ? computeHourlyPay(
              hoursBetween(entry.clockIn, entry.clockOut),
              resolveBranchHourlyRate(employeeRates, entry.branchId, entry.clockIn, generalRate),
            )
          : 0,
      }));
      const hasOpenEntry = dayEntries.some((e) => !e.clockOut);

      let incident: PayrollDayDetail["incident"] = null;
      if (hasOpenEntry) {
        incident = "SIN_SALIDA";
      } else if (firstEntry && !shift) {
        incident = "SIN_TURNO";
      } else if (shift && dayEntries.length === 0) {
        incident = "TURNO_NO_TRABAJADO";
      } else if (shift && firstEntry && shift.startTime) {
        const scheduledMinutes = minutesFromHHMM(shift.startTime);
        const actualMinutes = minutesOfDayInMexicoCity(firstEntry.clockIn);
        if (actualMinutes - scheduledMinutes > 10) {
          incident = "LLEGADA_TARDE";
        }
      }

      if (!incident && shift && lastClosedEntry && shift.endTime) {
        const scheduledEndMinutes = minutesFromHHMM(shift.endTime);
        const actualEndMinutes = minutesOfDayInMexicoCity(lastClosedEntry.clockOut!);
        if (scheduledEndMinutes - actualEndMinutes > 10) {
          incident = "SALIDA_ANTICIPADA";
        }
      }

      return {
        date: dateKey,
        scheduled: shift
          ? { branchName: shift.branch?.name ?? "Sin sucursal", startTime: shift.startTime ?? "—", endTime: shift.endTime ?? "—" }
          : null,
        actual: firstEntry
          ? {
              branchName: firstEntry.branch.name,
              clockIn: firstEntry.clockIn.toISOString(),
              clockOut: lastClosedEntry?.clockOut?.toISOString() ?? null,
              source: firstEntry.source,
            }
          : null,
        entries: dayShiftEntries,
        hoursWorked,
        incident,
        justified: false,
        justifiedNotes: null,
        justifiedByName: null,
      };
    });

    // -- Totals and pay -------------------------------------------------------
    const totalHours = days.reduce((sum, d) => sum + d.hoursWorked, 0);
    const regularHours = totalHours;
    const overtimeHours = 0;

    const closedRates = days.flatMap((day) =>
      day.entries.filter((entry) => entry.clockOut).map((entry) => entry.hourlyRate ?? null),
    );
    const { hourlyRate } = summarizeHourlyRates(closedRates, generalRate);

    const overtimePay = 0;
    const basePay = days.reduce(
      (sum, day) => sum + day.entries.reduce((daySum, entry) => daySum + (entry.pay ?? 0), 0),
      0,
    );
    const supplement = supplementForDays(days, supplementRatesByUser.get(userId) ?? []);
    const totalPay = basePay + supplement.total;

    const adjustmentRows: PayrollAdjustmentRow[] = adjustments.map((adj) => ({
      id: adj.id,
      type: adj.type,
      concept: adj.concept,
      amount: Number(adj.amount),
      notes: adj.notes,
      createdByName: adj.createdBy.name,
      createdAt: adj.createdAt.toISOString(),
    }));
    const adjustmentsTotal = netAdjustmentAmount(
      adjustmentRows.map((a) => ({ type: a.type, amount: a.amount })),
    );

    result.set(userId, {
      employee: { id: employee.id, name: employee.name, hourlyRate },
      branches: userBranches
        .filter((item) => item.branch)
        .map((item) => ({ id: item.branchId, name: item.branch.name })),
      weekStart: mondayStr,
      weekEnd: addDaysToDateOnly(mondayStr, 6),
      days: applyJustifications(days, justifications),
      regularHours,
      overtimeHours,
      totalHours,
      basePay,
      overtimePay,
      totalPay,
      supplement,
      adjustments: [...adjustmentRows, ...supplementSnapshotRows(supplement)],
      adjustmentsTotal,
      finalPay: totalPay + adjustmentsTotal,
      approval: { status: "BORRADOR", approvedByName: null, approvedAt: null },
    });
  }

  return result;
}

/**
 * Justificaciones vigentes de un empleado en una semana. Se cargan
 * siempre en vivo (aunque la semana ya esté congelada en
 * PayrollEntry) porque justificar una incidencia es documentación,
 * no un número de pago — se puede justificar antes o después de que
 * la nómina se apruebe o se pague.
 */
async function loadJustificationsMap(userId: string, mondayStr: string, db: Prisma.TransactionClient = prisma) {
  const start = parseDateOnly(mondayStr);
  const end = parseDateOnly(addDaysToDateOnly(mondayStr, 7));

  const justifications = await db.payrollIncidentJustification.findMany({
    where: { userId, date: { gte: start, lt: end } },
    include: { justifiedBy: { select: { name: true } } },
  });

  const map = new Map<string, { notes: string | null; justifiedByName: string }>();
  for (const j of justifications) {
    map.set(formatDateOnly(j.date), { notes: j.notes, justifiedByName: j.justifiedBy.name });
  }
  return map;
}

/** Sobrepone las justificaciones vigentes sobre un arreglo de días ya construido. */
function applyJustifications(
  days: PayrollDayDetail[],
  justifications: Map<string, { notes: string | null; justifiedByName: string }>,
): PayrollDayDetail[] {
  return days.map((day) => {
    const justification = justifications.get(day.date) ?? null;
    return {
      ...day,
      justified: justification !== null,
      justifiedNotes: justification?.notes ?? null,
      justifiedByName: justification?.justifiedByName ?? null,
    };
  });
}

async function loadPeriodWithEntries(mondayStr: string) {
  return prisma.payrollPeriod.findUnique({
    where: { weekStart: parseDateOnly(mondayStr) },
    include: {
      submittedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      paidBy: { select: { name: true } },
      entries: {
        include: {
          user: { select: { id: true, name: true } },
          approvedBy: { select: { name: true } },
          approvals: {
            select: { revision: true, approvedByName: true, approvedAt: true, totalPay: true },
            orderBy: { revision: "asc" },
          },
        },
      },
    },
  });
}

function periodInfoFrom(
  period: Awaited<ReturnType<typeof loadPeriodWithEntries>> | null,
): PayrollPeriodInfo {
  if (!period) {
    return {
      status: "BORRADOR",
      submittedByName: null,
      submittedAt: null,
      approvedByName: null,
      approvedAt: null,
      paidByName: null,
      paidAt: null,
      rejectedNotes: null,
      approvedEntries: 0,
      totalEntries: 0,
    };
  }

  return {
    status: period.status,
    submittedByName: period.submittedBy?.name ?? null,
    submittedAt: period.submittedAt?.toISOString() ?? null,
    approvedByName: period.approvedBy?.name ?? null,
    approvedAt: period.approvedAt?.toISOString() ?? null,
    paidByName: period.paidBy?.name ?? null,
    paidAt: period.paidAt?.toISOString() ?? null,
    rejectedNotes: period.rejectedNotes,
    approvedEntries: period.entries.filter((entry) => entry.status !== "REVISION").length,
    totalEntries: period.entries.length,
  };
}

/**
 * Vista semanal principal: pendientes en vivo, aprobados desde su snapshot.
 */
export async function getPayrollWeekTable(
  weekStart: string,
): Promise<{ error: string } | { success: true; data: PayrollWeekTable }> {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const mondayStr = mondayOfWeek(weekStart);
  const weekEnd = addDaysToDateOnly(mondayStr, 6);
  const period = await loadPeriodWithEntries(mondayStr);

  if (period && period.status !== "BORRADOR") {
    const [activeUsers, live] = await Promise.all([
      prisma.user.findMany({
        where: { active: true },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      period.status === "REVISION"
        ? computeLiveWeekEmployees(mondayStr, period.entries.map((entry) => entry.userId))
        : Promise.resolve(null),
    ]);
    const entriesByUserId = new Map(period.entries.map((entry) => [entry.userId, entry]));
    const liveByUserId = new Map(live?.employees.map((employee) => [employee.id, employee]) ?? []);
    const visibleUsers = new Map(activeUsers.map((user) => [user.id, user]));
    for (const entry of period.entries) visibleUsers.set(entry.userId, entry.user);
    const employees: PayrollWeekEmployee[] = Array.from(visibleUsers.values())
      .map((user) => {
        const entry = entriesByUserId.get(user.id);
        if (!entry) {
          return {
            id: user.id,
            name: user.name,
            hourlyRate: null,
            missingRate: false,
            hoursByDay: new Array(7).fill(0),
            daysWorked: 0,
            regularHours: 0,
            overtimeHours: 0,
            totalHours: 0,
            estimatedPay: 0,
            supplementTotal: 0,
            adjustmentsTotal: 0,
            finalPay: 0,
            approval: { status: "BORRADOR" as const, approvedByName: null, approvedAt: null },
            signature: null,
          };
        }
        if (period.status === "REVISION" && entry.status === "REVISION") {
          const pending = liveByUserId.get(user.id);
          if (pending) {
            return {
              ...pending,
              approval: {
                status: "REVISION" as const,
                approvedByName: entry.approvedBy?.name ?? null,
                approvedAt: entry.approvedAt?.toISOString() ?? null,
                history: entry.approvals.map((approval) => ({
                  revision: approval.revision,
                  approvedByName: approval.approvedByName,
                  approvedAt: approval.approvedAt.toISOString(),
                  totalPay: Number(approval.totalPay),
                })),
              },
            };
          }
        }
        const hoursByDay = entry.hoursByDay as number[];
        const snapshotDays = entry.daysSnapshot as PayrollDayDetail[];
        const snapshotRates = snapshotDays.flatMap((day) => (day.entries ?? [])
          .filter((shift) => shift.clockOut)
          .map((shift) => shift.hourlyRate === undefined ? (entry.hourlyRate === null ? null : Number(entry.hourlyRate)) : shift.hourlyRate));
        const snapshotSummary = summarizeHourlyRates(snapshotRates, entry.hourlyRate === null ? null : Number(entry.hourlyRate));
        const supplement = supplementFromSnapshotAdjustments(entry.adjustmentsSnapshot as PayrollAdjustmentRow[]);
        const hourlyBreakdown = snapshotSummary.variableRate
          ? null
          : calculatePayrollHourlyBreakdown(
              entry.hourlyRate !== null ? Number(entry.hourlyRate) : null,
              Number(entry.totalHours),
              supplement.total,
            );
        return {
          id: user.id,
          name: user.name,
          hourlyRate: entry.hourlyRate !== null ? Number(entry.hourlyRate) : null,
          missingRate: snapshotSummary.missingRate,
          variableRate: snapshotSummary.variableRate,
          hoursByDay,
          daysWorked: hoursByDay.filter((h) => h > 0).length,
          regularHours: Number(entry.regularHours),
          overtimeHours: Number(entry.overtimeHours),
          totalHours: Number(entry.totalHours),
          estimatedPay: Number(entry.totalPay) - Number(entry.adjustmentsTotal),
          supplementTotal: supplement.total,
          supplementHourlyRate: hourlyBreakdown?.supplementHourlyRate ?? null,
          totalHourlyRate: hourlyBreakdown?.totalHourlyRate ?? null,
          adjustmentsTotal: Number(entry.adjustmentsTotal),
          finalPay: Number(entry.totalPay),
          approval: {
            status: entry.status,
            approvedByName: entry.approvedBy?.name ?? null,
            approvedAt: entry.approvedAt?.toISOString() ?? null,
            history: entry.approvals.map((approval) => ({
              revision: approval.revision,
              approvedByName: approval.approvedByName,
              approvedAt: approval.approvedAt.toISOString(),
              totalPay: Number(approval.totalPay),
            })),
          },
          signature: entry.signedAt
            ? {
                signedAt: entry.signedAt.toISOString(),
                signedByName: entry.signedByName ?? null,
              }
            : null,
        };
      })
      .sort((a, b) => b.totalHours - a.totalHours || a.name.localeCompare(b.name, "es-MX"));

    const totals = employees.reduce(
      (acc, e) => {
        acc.regularHours += e.regularHours;
        acc.overtimeHours += e.overtimeHours;
        acc.estimatedPay += e.estimatedPay;
        acc.adjustmentsTotal += e.adjustmentsTotal;
        acc.finalPay += e.finalPay;
        return acc;
      },
      { activeEmployees: activeUsers.length, regularHours: 0, overtimeHours: 0, totalHours: 0, employeesWorked: period.entries.length, estimatedPay: 0, adjustmentsTotal: 0, finalPay: 0 },
    );
    totals.totalHours = totals.regularHours + totals.overtimeHours;

    return {
      success: true,
      data: { weekStart: mondayStr, weekEnd, employees, totals, period: periodInfoFrom(period) },
    };
  }

  const live = await computeLiveWeekEmployees(mondayStr);

  return {
    success: true,
    data: {
      weekStart: mondayStr,
      weekEnd,
      employees: live.employees,
      totals: live.totals,
      period: periodInfoFrom(period),
    },
  };
}

/**
 * Acumulados del año en curso (year-to-date) para el recibo: suma las
 * semanas previas del mismo año calendario que ya quedaron aprobadas o
 * pagadas (desde su snapshot de PayrollEntry) más la semana del propio
 * recibo. Solo presentación; no altera montos ni la lógica de nómina.
 */
async function loadYearToDateTotals(
  userId: string,
  mondayStr: string,
  currentWeek: PayrollWeekTotals,
): Promise<PayrollYearToDate> {
  const year = mondayStr.slice(0, 4);
  const periods: {
    weekStart: Date;
    entries: { totalPay: unknown; adjustmentsSnapshot: unknown }[];
  }[] = await prisma.payrollPeriod.findMany({
    where: {
      weekStart: {
        gte: parseDateOnly(`${year}-01-01`),
        lt: parseDateOnly(mondayStr),
      },
    },
    select: {
      weekStart: true,
      entries: {
        where: { userId, status: { in: ["APROBADA", "PAGADA"] } },
        select: { totalPay: true, adjustmentsSnapshot: true },
      },
    },
  });
  const priorWeeks = periods
    .filter((period) => isPriorWeekInSameYear(formatDateOnly(period.weekStart), mondayStr))
    .flatMap((period) =>
      period.entries.map((entry) =>
        weekTotalsFromSnapshotEntry({
          totalPay: Number(entry.totalPay),
          adjustmentsSnapshot: entry.adjustmentsSnapshot,
        }),
      ),
    );
  return summarizeYearToDate(priorWeeks, currentWeek, mondayStr);
}

/**
 * Expediente semanal: pendientes en vivo, aprobados desde su snapshot.
 */
export async function getEmployeePayrollDetail(
  userId: string,
  weekStart: string,
): Promise<{ error: string } | { success: true; data: PayrollEmployeeDetail }> {
  const currentUser = await getCurrentUser();
  if (!currentUser) return { error: "No autorizado" };
  // Únicamente administradores o el propio trabajador consultando un pago aprobado.
  // Las consultas en borrador y revisión continúan restringidas al administrador.
  const isAdmin = currentUser.role === "ADMIN";
  if (!isAdmin && currentUser.id !== userId) {
    return { error: "No tienes permiso" };
  }

  const mondayStr = mondayOfWeek(weekStart);
  const weekEnd = addDaysToDateOnly(mondayStr, 6);
  const period = await loadPeriodWithEntries(mondayStr);
  // Un empleado solo consulta su propio snapshot formalmente aprobado/pagado.
  // Nunca exponer el expediente en borrador o revisión individual.
  if (!isAdmin && (!period || !period.entries.some((e) =>
    e.userId === currentUser.id && (e.status === "APROBADA" || e.status === "PAGADA")
  ))) return { error: "El expediente todavía no está aprobado" };

  if (period && period.status !== "BORRADOR") {
    const employee = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true },
    });
    if (!employee) return { error: "Empleado no encontrado" };

    const entry = period.entries.find((e) => e.userId === userId);
    const periodInfo = periodInfoFrom(period);
    const justifications = await loadJustificationsMap(userId, mondayStr);

    if (period.status === "REVISION" && entry?.status === "REVISION") {
      const live = await computeLiveEmployeeDetail(userId, mondayStr);
      if ("error" in live) return live;
      return {
        success: true,
        data: {
          ...live,
          period: periodInfo,
          approval: {
            status: "REVISION",
            approvedByName: entry.approvedBy?.name ?? null,
            approvedAt: entry.approvedAt?.toISOString() ?? null,
            history: entry.approvals.map((approval) => ({
              revision: approval.revision,
              approvedByName: approval.approvedByName,
              approvedAt: approval.approvedAt.toISOString(),
              totalPay: Number(approval.totalPay),
            })),
          },
          yearToDate: await loadYearToDateTotals(userId, mondayStr, weekTotalsFromDetail(live)),
        },
      };
    }

    if (!entry) {
      // No trabajó ni tuvo ajustes esta semana al momento de congelarla.
      const emptyDays: PayrollDayDetail[] = weekDayKeys(mondayStr).map((date) => ({
        date,
        scheduled: null,
        actual: null,
        entries: [],
        hoursWorked: 0,
        incident: null,
        justified: false,
        justifiedNotes: null,
        justifiedByName: null,
      }));

      return {
        success: true,
        data: {
          employee: { id: employee.id, name: employee.name, hourlyRate: null },
          branches: [],
          weekStart: mondayStr,
          weekEnd,
          days: applyJustifications(emptyDays, justifications),
          regularHours: 0,
          overtimeHours: 0,
          totalHours: 0,
          basePay: 0,
          overtimePay: 0,
          totalPay: 0,
          supplement: { aguinaldoReference: 0, vacationsReference: 0, vacationPremiumReference: 0, total: 0 },
          adjustments: [],
          adjustmentsTotal: 0,
          finalPay: 0,
          yearToDate: await loadYearToDateTotals(userId, mondayStr, EMPTY_WEEK_TOTALS),
          period: periodInfo,
          approval: { status: "BORRADOR", approvedByName: null, approvedAt: null },
        },
      };
    }

    const lockedDays = applyJustifications(
      entry.daysSnapshot as PayrollDayDetail[],
      justifications,
    ).map((day) => ({ ...day, entries: day.entries ?? [] }));

    const snapshotAdjustments = entry.adjustmentsSnapshot as PayrollAdjustmentRow[];
    const snapshotYearToDate = await loadYearToDateTotals(
      userId,
      mondayStr,
      weekTotalsFromDetail({
        finalPay: Number(entry.totalPay),
        adjustments: snapshotAdjustments,
        supplement: supplementFromSnapshotAdjustments(snapshotAdjustments),
      }),
    );

    return {
      success: true,
      data: {
        employee: {
          id: employee.id,
          name: employee.name,
          hourlyRate: entry.hourlyRate !== null ? Number(entry.hourlyRate) : null,
        },
        branches: [],
        weekStart: mondayStr,
        weekEnd,
        days: lockedDays,
        regularHours: Number(entry.regularHours),
        overtimeHours: Number(entry.overtimeHours),
        totalHours: Number(entry.totalHours),
        basePay: Number(entry.basePay),
        overtimePay: Number(entry.overtimePay),
        totalPay: Number(entry.totalPay) - Number(entry.adjustmentsTotal),
        supplement: supplementFromSnapshotAdjustments(entry.adjustmentsSnapshot as PayrollAdjustmentRow[]),
        adjustments: entry.adjustmentsSnapshot as PayrollAdjustmentRow[],
        adjustmentsTotal: Number(entry.adjustmentsTotal),
        finalPay: Number(entry.totalPay),
        yearToDate: snapshotYearToDate,
        period: periodInfo,
        approval: {
          status: entry.status,
          approvedByName: entry.approvedBy?.name ?? null,
          approvedAt: entry.approvedAt?.toISOString() ?? null,
          history: entry.approvals.map((approval) => ({
            revision: approval.revision,
            approvedByName: approval.approvedByName,
            approvedAt: approval.approvedAt.toISOString(),
            totalPay: Number(approval.totalPay),
          })),
        },
        signature: {
          signatureData: entry.signatureData ?? null,
          signedAt: entry.signedAt?.toISOString() ?? null,
          signedByName: entry.signedByName ?? null,
        },
      },
    };
  }

  const live = await computeLiveEmployeeDetail(userId, mondayStr);
  if ("error" in live) return live;

  return {
    success: true,
    data: {
      ...live,
      period: periodInfoFrom(period),
      yearToDate: await loadYearToDateTotals(userId, mondayStr, weekTotalsFromDetail(live)),
    },
  };
}

/**
 * Crea un bono o deducción manual para un empleado en una semana
 * específica (propinas repartidas, préstamos, faltas de caja, premios).
 * Solo admins y solo para empleados aún sin aprobar.
 */
async function payrollAdjustmentEditError(userId: string, weekStart: Date) {
  const period = await prisma.payrollPeriod.findUnique({
    where: { weekStart },
    select: { status: true, entries: { where: { userId }, select: { status: true } } },
  });
  if (!period || period.status === "BORRADOR") return null;
  if (period.status === "REVISION" && period.entries[0]?.status === "REVISION") return null;
  return period.status === "REVISION"
    ? "Este empleado ya está aprobado. Ábrelo para corrección antes de modificarlo."
    : "Esta nómina ya está aprobada o pagada.";
}

export async function createPayrollAdjustmentAction(input: {
  userId: string;
  weekStart: string;
  type: "BONO" | "DEDUCCION";
  concept: string;
  amount: number;
  notes?: string;
}) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const concept = input.concept.trim();
  if (!concept) return { error: "Escribe un concepto" };
  if (input.type === "DEDUCCION" && isPayrollRoundingDeduction(`${concept} ${input.notes ?? ""}`)) {
    return { error: "No se permite descontar un ajuste de centavos o redondeo de la nómina." };
  }
  if (!(input.amount > 0)) return { error: "El monto debe ser mayor a cero" };

  const mondayStr = mondayOfWeek(input.weekStart);
  const start = parseDateOnly(mondayStr);

  const editError = await payrollAdjustmentEditError(input.userId, start);
  if (editError) return { error: editError };

  await prisma.payrollAdjustment.create({
    data: {
      userId: input.userId,
      weekStart: start,
      type: input.type,
      concept,
      amount: input.amount,
      notes: input.notes?.trim() || undefined,
      createdById: admin.id,
    },
  });

  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return { success: true };
}

export async function deletePayrollAdjustmentAction(id: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const adjustment = await prisma.payrollAdjustment.findUnique({
    where: { id },
    select: { weekStart: true, userId: true },
  });
  if (!adjustment) return { error: "No encontrado" };

  const editError = await payrollAdjustmentEditError(adjustment.userId, adjustment.weekStart);
  if (editError) return { error: editError };

  await prisma.payrollAdjustment.delete({ where: { id } });

  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return { success: true };
}

/**
 * Envía la semana a revisión y crea los expedientes iniciales. Cada
 * pendiente puede seguir corrigiéndose; se congela al aprobarlo.
 */
export async function submitPayrollPeriodAction(weekStart: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const mondayStr = mondayOfWeek(weekStart);
  const start = parseDateOnly(mondayStr);

  const existing = await prisma.payrollPeriod.findUnique({ where: { weekStart: start } });
  if (existing && existing.status !== "BORRADOR") {
    return { error: "Esta semana ya fue enviada a revisión" };
  }

  const live = await computeLiveWeekEmployees(mondayStr);
  if (live.employees.length === 0) {
    return { error: "No hay horas ni ajustes registrados en esta semana" };
  }

  // Batch all employee detail queries (7 queries total instead of N×6).
  const detailsMap = await computeLiveEmployeeDetailsBatch(
    live.employees.map((e) => e.id),
    mondayStr,
  );

  await prisma.$transaction(async (tx) => {
    const period = await tx.payrollPeriod.upsert({
      where: { weekStart: start },
      create: {
        weekStart: start,
        weekEnd: parseDateOnly(addDaysToDateOnly(mondayStr, 6)),
        status: "REVISION",
        submittedById: admin.id,
        submittedAt: new Date(),
      },
      update: {
        status: "REVISION",
        submittedById: admin.id,
        submittedAt: new Date(),
        rejectedNotes: null,
      },
    });

    await tx.payrollEntry.deleteMany({ where: { periodId: period.id } });

    for (const liveEmployee of live.employees) {
      const detail = detailsMap.get(liveEmployee.id);
      if (!detail || "error" in detail) continue;

      await tx.payrollEntry.create({
        data: {
          periodId: period.id,
          userId: detail.employee.id,
          hourlyRate: detail.employee.hourlyRate,
          regularHours: detail.regularHours,
          overtimeHours: detail.overtimeHours,
          totalHours: detail.totalHours,
          basePay: detail.basePay,
          overtimePay: detail.overtimePay,
          adjustmentsTotal: detail.adjustmentsTotal,
          totalPay: detail.finalPay,
          hoursByDay: liveEmployee.hoursByDay,
          daysSnapshot: detail.days,
          adjustmentsSnapshot: detail.adjustments,
        },
      });
    }
  });

  // Notificación asíncrona a administradores (no bloquea la respuesta al usuario)
  void (async () => {
    try {
      const admins = await prisma.user.findMany({
        where: { role: "ADMIN", active: true, email: { not: null } },
        select: { email: true },
      });

      const toEmails = admins.map((a) => a.email!).filter(Boolean);
      if (toEmails.length > 0) {
        const startCivil = formatCivilDate(`${mondayStr}T00:00:00.000Z`, { day: "numeric", month: "short" });
        const endCivil = formatCivilDate(`${addDaysToDateOnly(mondayStr, 6)}T00:00:00.000Z`, { day: "numeric", month: "short", year: "numeric" });
        const weekRange = `${startCivil} – ${endCivil}`;
        const payrollUrl = `${process.env.NEXT_PUBLIC_APP_URL ?? "https://maestro-destiladora.space"}/timeclock/payroll`;
        await sendPayrollReviewEmail({
          to: toEmails,
          weekRange,
          employeeCount: live.employees.length,
          estimatedTotal: live.totals.finalPay,
          submittedByName: admin.name,
          payrollUrl,
        });
      }
    } catch (err) {
      console.error("[submitPayrollPeriodAction] Error sending review notifications:", err);
    }
  })();

  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return { success: true };
}

/**
 * Conserva bloqueada la aprobación semanal masiva. Los clientes viejos que
 * todavía intenten llamarla no pueden saltarse la revisión por empleado.
 */
export async function approvePayrollPeriodAction() {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  return { error: "La aprobación ahora es individual. Abre cada empleado para aprobarlo." };
}

/** Aprueba únicamente el snapshot de un empleado dentro de la semana. */
export async function approvePayrollEntryAction(weekStart: string, userId: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const mondayStr = mondayOfWeek(weekStart);
  const result = await prisma.$transaction(async (tx) => {
    const periods = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status"::text AS "status"
      FROM "PayrollPeriod"
      WHERE "weekStart" = ${parseDateOnly(mondayStr)}
      FOR UPDATE
    `;
    const period = periods[0];
    if (!period || period.status !== "REVISION") {
      return { error: "Esta semana no está en revisión" };
    }

    const entry = await tx.payrollEntry.findUnique({
      where: { periodId_userId: { periodId: period.id, userId } },
      select: { id: true, status: true },
    });
    if (!entry) return { error: "Este empleado no forma parte de la nómina enviada" };
    if (entry.status !== "REVISION") return { success: true, completed: false };

    const live = await computeLiveEmployeeDetail(userId, mondayStr, tx);
    if ("error" in live) return live;
    if (live.days.some((day) => day.entries.some((shift) => shift.clockOut && shift.hourlyRate === null))) {
      return { error: "Hay horas trabajadas sin tarifa. Configura la tarifa general o la de esa sucursal antes de aprobar." };
    }
    // Candado anti-huecos (F2): si este empleado trae el adicional de
    // prestaciones en $0 o con % distinto del configurado, la
    // aprobación NO se bloquea, pero la advertencia queda registrada
    // en el snapshot de esta aprobación (la bitácora existente de
    // PayrollEntryApproval): consta que se aprobó sabiendo.
    const supplementWarning = (await computeSupplementWarnings(mondayStr, tx, userId))
      .find((warning) => warning.userId === userId) ?? null;
    const hoursByDay = live.days.map((day) => day.hoursWorked);
    const snapshot = {
      hourlyRate: live.employee.hourlyRate,
      regularHours: live.regularHours,
      overtimeHours: live.overtimeHours,
      totalHours: live.totalHours,
      basePay: live.basePay,
      overtimePay: live.overtimePay,
      adjustmentsTotal: live.adjustmentsTotal,
      totalPay: live.finalPay,
      hoursByDay,
      daysSnapshot: live.days,
      adjustmentsSnapshot: live.adjustments,
      ...(supplementWarning
        ? {
            supplementWarningAcknowledged: {
              kind: supplementWarning.kind,
              appliedPercents: supplementWarning.appliedPercents,
              configuredPercent: supplementWarning.configuredPercent,
            },
          }
        : {}),
    };
    const approvedAt = new Date();
    await tx.payrollEntry.update({
      where: { id: entry.id },
      data: {
        status: "APROBADA", approvedById: admin.id, approvedAt,
        hourlyRate: live.employee.hourlyRate,
        regularHours: live.regularHours,
        overtimeHours: live.overtimeHours,
        totalHours: live.totalHours,
        basePay: live.basePay,
        overtimePay: live.overtimePay,
        adjustmentsTotal: live.adjustmentsTotal,
        totalPay: live.finalPay,
        hoursByDay,
        daysSnapshot: live.days,
        adjustmentsSnapshot: live.adjustments,
      },
    });
    const previous = await tx.payrollEntryApproval.findFirst({
      where: { entryId: entry.id },
      orderBy: { revision: "desc" },
      select: { revision: true },
    });
    const revision = (previous?.revision ?? 0) + 1;
    await tx.payrollEntryApproval.create({
      data: {
        entryId: entry.id,
        revision,
        approvedById: admin.id,
        approvedByName: admin.name,
        approvedAt,
        totalPay: live.finalPay,
        snapshot,
      },
    });

    const pending = await tx.payrollEntry.count({
      where: { periodId: period.id, status: "REVISION" },
    });
    if (pending === 0) {
      await tx.payrollPeriod.update({
        where: { id: period.id },
        data: { status: "APROBADA", approvedById: admin.id, approvedAt },
      });
    }

    return { success: true, completed: pending === 0, revision };
  });

  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return result;
}

/** APROBADA -> PAGADA. Solo administración; la firma se conserva como comprobante posterior. */
export async function markPayrollPeriodPaidAction(weekStart: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const mondayStr = mondayOfWeek(weekStart);
  const result = await prisma.$transaction(async (tx) => {
    const periods = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status"::text AS "status"
      FROM "PayrollPeriod"
      WHERE "weekStart" = ${parseDateOnly(mondayStr)}
      FOR UPDATE
    `;
    const period = periods[0];
    if (!period || period.status !== "APROBADA") {
      return { error: "Esta semana no está aprobada para pago" };
    }

    await tx.payrollEntry.updateMany({
      where: { periodId: period.id, status: "APROBADA" },
      data: { status: "PAGADA" },
    });
    await tx.payrollPeriod.update({
      where: { id: period.id },
      data: { status: "PAGADA", paidById: admin.id, paidAt: new Date() },
    });
    return { success: true };
  });

  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return result;
}

/**
 * Reabre una semana aprobada para correcciones individuales. Conserva los
 * snapshots y aprobaciones; solo quien se abra para edición requerirá otra.
 */
export async function reopenPayrollPeriodAction(weekStart: string, notes?: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const mondayStr = mondayOfWeek(weekStart);
  const reopenReason = notes?.trim();
  if (!reopenReason) return { error: "Es obligatorio escribir el motivo de reapertura" };

  const result = await prisma.$transaction(async (tx) => {
    const periods = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status"::text AS "status"
      FROM "PayrollPeriod"
      WHERE "weekStart" = ${parseDateOnly(mondayStr)}
      FOR UPDATE
    `;
    const period = periods[0];
    if (!period) return { error: "No hay nada que reabrir" };
    if (period.status === "PAGADA") return { error: "Ya está pagada, no se puede reabrir" };
    if (period.status !== "APROBADA") return { error: "La semana ya admite revisión" };
    await tx.payrollPeriod.update({
      where: { id: period.id },
      data: { status: "REVISION", rejectedNotes: reopenReason },
    });
    return { success: true };
  });

  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return result;
}

/** Un empleado aprobado solo se desbloquea de forma explícita. */
export async function reopenPayrollEntryAction(weekStart: string, userId: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  const mondayStr = mondayOfWeek(weekStart);
  const result = await prisma.$transaction(async (tx) => {
    const periods = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status"::text AS "status"
      FROM "PayrollPeriod"
      WHERE "weekStart" = ${parseDateOnly(mondayStr)}
      FOR UPDATE
    `;
    const period = periods[0];
    if (!period || period.status !== "REVISION") return { error: "La semana no está en revisión" };
    const entry = await tx.payrollEntry.findUnique({
      where: { periodId_userId: { periodId: period.id, userId } },
      select: { id: true, status: true, signedAt: true },
    });
    if (!entry || entry.status !== "APROBADA") return { error: "Este empleado no está aprobado" };
    if (entry.signedAt) return { error: "Este recibo ya fue firmado y no se puede alterar. Registra las correcciones mediante un expediente adicional." };
    await tx.payrollEntry.update({ where: { id: entry.id }, data: { status: "REVISION" } });
    return { success: true };
  });
  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return result;
}

/** Cierra una revisión reabierta en la que no hubo cambios pendientes. */
export async function closePayrollReviewAction(weekStart: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };
  const mondayStr = mondayOfWeek(weekStart);
  const result = await prisma.$transaction(async (tx) => {
    const periods = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status"::text AS "status"
      FROM "PayrollPeriod"
      WHERE "weekStart" = ${parseDateOnly(mondayStr)}
      FOR UPDATE
    `;
    const period = periods[0];
    if (!period || period.status !== "REVISION") return { error: "La semana no está en revisión" };
    const [pending, approved] = await Promise.all([
      tx.payrollEntry.count({ where: { periodId: period.id, status: "REVISION" } }),
      tx.payrollEntry.count({ where: { periodId: period.id, status: "APROBADA" } }),
    ]);
    if (pending > 0 || approved === 0) return { error: "Hay empleados pendientes de aprobación" };
    await tx.payrollPeriod.update({
      where: { id: period.id },
      data: { status: "APROBADA", approvedById: admin.id, approvedAt: new Date() },
    });
    return { success: true };
  });
  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return result;
}

/**
 * Justifica la incidencia de un día específico (llegada tarde, turno
 * no trabajado, etc.) con una nota. No cambia horas ni pago — es
 * documentación para que quede claro por qué pasó y no cuente como
 * una alerta real en los reportes. Funciona incluso si la semana ya
 * está congelada/pagada.
 */
export async function justifyIncidentAction(input: {
  userId: string;
  date: string;
  notes?: string;
}) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  await prisma.payrollIncidentJustification.upsert({
    where: { userId_date: { userId: input.userId, date: parseDateOnly(input.date) } },
    update: { notes: input.notes?.trim() || null, justifiedById: admin.id, justifiedAt: new Date() },
    create: {
      userId: input.userId,
      date: parseDateOnly(input.date),
      notes: input.notes?.trim() || null,
      justifiedById: admin.id,
    },
  });

  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return { success: true };
}

/** Quita la justificación de un día (vuelve a mostrarse como incidencia sin justificar). */
export async function unjustifyIncidentAction(userId: string, date: string) {
  const admin = await requireAdmin();
  if (!admin) return { error: "No tienes permiso" };

  await prisma.payrollIncidentJustification.deleteMany({
    where: { userId, date: parseDateOnly(date) },
  });

  revalidatePath("/timeclock/payroll");
  revalidateTag("payroll-analytics", "max");
  return { success: true };
}
