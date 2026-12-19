import "server-only";

import { prisma } from "@/lib/prisma";
import { formatDateOnly } from "@/lib/dateOnly";

/**
 * Acceso defensivo a los datos base de nómina 2027 (F1):
 * `User.hireDate` (fecha de ingreso) y `SalaryRate.dailySalary`
 * (salario diario explícito), agregados por la migración
 * 20261220090000_add_payroll_base_data.
 *
 * LECCIÓN DEL 18/12/2026 (PR #77/#78): un despliegue cuyo código lee
 * columnas que la base de producción aún no tiene tumba la app con
 * P2022. Por eso NINGUNA consulta principal del sistema selecciona
 * estas columnas: todo pasa por estas funciones, que atrapan el error
 * de Prisma y se comportan como si el dato no estuviera capturado.
 * La app funciona igual antes y después de aplicar la migración;
 * mientras no se aplique, los campos se ven vacíos y las escrituras
 * devuelven `unavailable` para que la UI avise sin romperse.
 */

export type BaseDataWriteResult =
  | { ok: true }
  | { ok: false; unavailable: boolean };

const UNAVAILABLE: BaseDataWriteResult = { ok: false, unavailable: true };

/** Fecha de ingreso del trabajador como YYYY-MM-DD, o null si no está capturada (o la columna aún no existe). */
export async function readHireDate(userId: string): Promise<string | null> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { hireDate: true },
    });
    return user?.hireDate ? formatDateOnly(user.hireDate) : null;
  } catch {
    return null;
  }
}

/** Guarda (o limpia, con null) la fecha de ingreso. Nunca lanza: reporta si la columna aún no existe. */
export async function writeHireDate(
  userId: string,
  hireDate: Date | null,
): Promise<BaseDataWriteResult> {
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { hireDate },
    });
    return { ok: true };
  } catch {
    return UNAVAILABLE;
  }
}

export type DailySalaries = {
  /** Salario diario explícito de la tarifa general vigente (sin sucursal). */
  general: number | null;
  /** Salario diario explícito por sucursal, según la tarifa vigente de cada una. */
  byBranch: Map<string, number>;
};

const EMPTY_DAILY_SALARIES: DailySalaries = { general: null, byBranch: new Map() };

/**
 * Salarios diarios explícitos de las tarifas por hora VIGENTES del
 * trabajador. Si la columna aún no existe, todo se reporta sin capturar.
 */
export async function readDailySalaries(userId: string): Promise<DailySalaries> {
  try {
    const rates = await prisma.salaryRate.findMany({
      where: { userId, scheme: "HORA", effectiveTo: null },
      select: { branchId: true, dailySalary: true },
    });
    const result: DailySalaries = { general: null, byBranch: new Map() };
    for (const rate of rates) {
      const value = rate.dailySalary !== null ? Number(rate.dailySalary) : null;
      if (rate.branchId === null) result.general = value;
      else if (value !== null) result.byBranch.set(rate.branchId, value);
    }
    return result;
  } catch {
    return EMPTY_DAILY_SALARIES;
  }
}

/**
 * Guarda el salario diario explícito sobre la tarifa por hora VIGENTE
 * (general o de la sucursal indicada), sin crear una versión nueva de
 * la tarifa: es un dato de referencia, no un monto de pago, y editarlo
 * no debe reescribir el historial de tarifas. Si no hay tarifa vigente
 * no hay dónde guardarlo y se reporta sin `unavailable` (es un error
 * de captura, no de base de datos).
 */
export async function writeDailySalary(
  userId: string,
  branchId: string | null,
  dailySalary: number | null,
): Promise<BaseDataWriteResult> {
  const current = await prisma.salaryRate.findFirst({
    where: { userId, branchId, scheme: "HORA", effectiveTo: null },
    orderBy: { effectiveFrom: "desc" },
    select: { id: true },
  });
  if (!current) return { ok: false, unavailable: false };
  try {
    await prisma.salaryRate.update({
      where: { id: current.id },
      data: { dailySalary },
    });
    return { ok: true };
  } catch {
    return UNAVAILABLE;
  }
}

/**
 * Al cambiar la tarifa por hora se crea una fila nueva de SalaryRate y
 * el salario diario explícito quedaría en la fila anterior. Esta
 * función lo copia a la fila vigente, en el mejor esfuerzo: cualquier
 * fallo (incluida la columna inexistente) se ignora en silencio, para
 * que guardar una tarifa NUNCA se rompa por este dato de referencia.
 */
export async function carryDailySalaryForward(
  userId: string,
  branchId: string | null,
): Promise<void> {
  try {
    const previous = await prisma.salaryRate.findFirst({
      where: {
        userId,
        branchId,
        scheme: "HORA",
        effectiveTo: { not: null },
        dailySalary: { not: null },
      },
      orderBy: { effectiveFrom: "desc" },
      select: { dailySalary: true },
    });
    if (!previous?.dailySalary) return;
    await writeDailySalary(userId, branchId, Number(previous.dailySalary));
  } catch {
    // Mejor esfuerzo: el salario diario es referencia, no pago.
  }
}
