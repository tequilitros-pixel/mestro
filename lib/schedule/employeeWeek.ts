import { addDaysToDateOnly } from "@/lib/dateOnly";

/**
 * Lógica pura de las operaciones de horario POR EMPLEADO sobre una
 * semana: copiar los turnos de la semana anterior de un solo
 * trabajador y limpiar (eliminar) todos sus turnos de la semana.
 *
 * Vive fuera de las server actions para poder probarse sin base de
 * datos: las acciones consultan los turnos y delegan aquí qué crear
 * y qué borrar. En ambos casos el filtro por empleado se aplica
 * también aquí, para que ningún turno de otro trabajador entre al
 * plan aunque la consulta trajera la semana completa.
 */

export type EmployeeWeekShift = {
  id: string;
  userId: string;
  /** Fecha del turno en formato YYYY-MM-DD. */
  date: string;
  type: "TURNO" | "DESCANSO";
  branchId: string | null;
  startTime: string | null;
  endTime: string | null;
  position: string | null;
  notes: string | null;
  publicationStatus: "DRAFT" | "PUBLISHED";
  /** True si el turno ya tiene una checada vinculada. */
  hasTimeClockEntry?: boolean;
};

export type PlannedShiftCopy = {
  userId: string;
  branchId: string | null;
  date: string;
  type: "TURNO" | "DESCANSO";
  startTime: string | null;
  endTime: string | null;
  position: string | null;
  notes: string | null;
};

/** Identidad de un turno para detectar duplicados exactos. */
function shiftIdentityKey(shift: {
  userId: string;
  date: string;
  type: string;
  branchId: string | null;
  startTime: string | null;
  endTime: string | null;
}) {
  return [
    shift.userId,
    shift.date,
    shift.type,
    shift.branchId ?? "",
    shift.startTime ?? "",
    shift.endTime ?? "",
  ].join("|");
}

/**
 * Plan de copia de la semana anterior para UN empleado: toma sus
 * turnos de la semana anterior, los mueve 7 días y salta los que ya
 * existen idénticos en la semana destino (no se duplica nada).
 */
export function planCopyPreviousWeekForEmployee(input: {
  previousWeekShifts: EmployeeWeekShift[];
  targetWeekShifts: EmployeeWeekShift[];
  userId: string;
}): {
  sourceCount: number;
  toCreate: PlannedShiftCopy[];
  skippedIdentical: number;
} {
  const source = input.previousWeekShifts.filter((s) => s.userId === input.userId);
  const existingKeys = new Set(
    input.targetWeekShifts
      .filter((s) => s.userId === input.userId)
      .map((s) => shiftIdentityKey(s)),
  );

  const toCreate: PlannedShiftCopy[] = [];
  let skippedIdentical = 0;

  for (const shift of source) {
    const planned: PlannedShiftCopy = {
      userId: shift.userId,
      branchId: shift.branchId,
      date: addDaysToDateOnly(shift.date, 7),
      type: shift.type,
      startTime: shift.startTime,
      endTime: shift.endTime,
      position: shift.position,
      notes: shift.notes,
    };
    if (existingKeys.has(shiftIdentityKey(planned))) {
      skippedIdentical += 1;
      continue;
    }
    // Evita duplicar también dentro del propio plan si la semana
    // anterior trajera dos turnos idénticos el mismo día.
    existingKeys.add(shiftIdentityKey(planned));
    toCreate.push(planned);
  }

  return { sourceCount: source.length, toCreate, skippedIdentical };
}

/** Resumen de los turnos de un empleado en una semana (para confirmar). */
export function summarizeEmployeeWeek(
  shifts: EmployeeWeekShift[],
  userId: string,
): { total: number; draft: number; published: number } {
  const own = shifts.filter((s) => s.userId === userId);
  return {
    total: own.length,
    draft: own.filter((s) => s.publicationStatus === "DRAFT").length,
    published: own.filter((s) => s.publicationStatus === "PUBLISHED").length,
  };
}

/**
 * Plan de limpieza de la semana de UN empleado: se borran solo sus
 * turnos de esa semana. Los turnos que ya tienen una checada
 * vinculada se protegen (no se borran) para no desvincular el
 * registro de asistencia ya trabajado; se reportan aparte.
 */
export function planClearEmployeeWeek(
  shifts: EmployeeWeekShift[],
  userId: string,
): {
  total: number;
  draft: number;
  published: number;
  deletableIds: string[];
  protectedIds: string[];
} {
  const own = shifts.filter((s) => s.userId === userId);
  const summary = summarizeEmployeeWeek(shifts, userId);
  return {
    ...summary,
    deletableIds: own.filter((s) => !s.hasTimeClockEntry).map((s) => s.id),
    protectedIds: own.filter((s) => s.hasTimeClockEntry).map((s) => s.id),
  };
}
