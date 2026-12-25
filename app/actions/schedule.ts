"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getPayrollSettings } from "@/app/actions/overtime";
import {
  addDaysToDateOnly,
  formatDateOnly,
  mondayOfWeek,
  parseDateOnly,
  todayDateOnly,
} from "@/lib/dateOnly";
import { isPayrollDateLocked, PAYROLL_LOCKED_MESSAGE } from "@/lib/payroll/periodLock";
import {
  planClearEmployeeWeek,
  planCopyPreviousWeekForEmployee,
} from "@/lib/schedule/employeeWeek";
import { availabilityConflict, getAvailabilityMatrix, getEffectiveAvailability } from "@/lib/availability";

/**
 * Granularidad individual por turno (estilo Connecteam):
 * Modificar un turno de lunes o martes ya no despublica los demás días
 * de la semana del trabajador. Únicamente el turno que se crea, edita o
 * mueve pasa a DRAFT, conservando publicados los días no modificados.
 */
export async function ensureEmployeeStartsAsDraft(
  _tx: Prisma.TransactionClient,
  _dateStr: string,
  _userId: string,
) {
  void _tx;
  void _dateStr;
  void _userId;
  // No-op intencional: se preserva la firma para compatibilidad, pero ya
  // no se despublican masivamente los turnos no modificados de la semana.
}

/**
 * Datos completos para la cuadrícula semanal de Horario: empleados
 * (con su costo por hora), sucursales (con su color), turnos y
 * descansos de la semana, plantillas para autocompletar horas, y el
 * estado de publicación individual de cada turno.
 */
export async function getScheduleGridForWeek(weekStart: string) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  const mondayStr = mondayOfWeek(weekStart);
  const start = parseDateOnly(mondayStr);
  const end = parseDateOnly(addDaysToDateOnly(mondayStr, 7));

  const [shifts, employees, branches, templates, weekRow, payrollSettings] = await Promise.all([
    prisma.scheduledShift.findMany({
      where: { date: { gte: start, lt: end } },
      include: {
        user: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, color: true } },
        event: { select: { id: true, name: true, location: true } },
      },
      orderBy: [{ date: "asc" }, { startTime: "asc" }],
    }),
    prisma.user.findMany({
      where: { active: true },
      select: { id: true, name: true, hourlyRate: true },
      orderBy: { name: "asc" },
    }),
    prisma.branch.findMany({
      where: { active: true },
      select: { id: true, name: true, color: true },
      orderBy: { name: "asc" },
    }),
    prisma.branchScheduleTemplate.findMany({ where: { active: true } }),
    prisma.scheduleWeek.findUnique({ where: { weekStart: start } }),
    getPayrollSettings(),
  ]);
  const availability = await getAvailabilityMatrix(employees.map((employee) => employee.id), start, end);
  const allShiftsPublished = shifts.length > 0 && shifts.every((shift) => shift.publicationStatus === "PUBLISHED");

  return {
    success: true,
    weekStart: start,
    weekEnd: end,
    status: allShiftsPublished ? "PUBLISHED" : "DRAFT",
    publishedAt: weekRow?.publishedAt ?? null,
    weeklyHourThreshold: payrollSettings.weeklyHourThreshold,
    employees: employees.map((e) => ({
      id: e.id,
      name: e.name,
      hourlyRate: e.hourlyRate !== null ? Number(e.hourlyRate) : null,
    })),
    branches,
    shifts,
    templates,
    availability,
  };
}

type UpsertShiftInput = {
  id?: string;
  userId: string;
  date: string;
  type?: "TURNO" | "DESCANSO";
  branchId?: string;
  startTime?: string;
  endTime?: string;
  position?: string;
  notes?: string;
  overrideAvailability?: boolean;
  overrideReason?: string;
};

/**
 * Crea o edita (si viene `id`) un turno o descanso de la cuadrícula.
 * DESCANSO ignora sucursal y horas aunque vengan en el input.
 */
export async function upsertScheduledShiftAction(input: UpsertShiftInput) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  if (!input.userId || !input.date) {
    return { error: "Faltan datos del turno" };
  }

  const originalShift = input.id
    ? await prisma.scheduledShift.findUnique({ where: { id: input.id }, select: { date: true, userId: true } })
    : null;
  if (
    (originalShift && await isPayrollDateLocked(originalShift.date)) ||
    await isPayrollDateLocked(input.date)
  ) {
    return { error: PAYROLL_LOCKED_MESSAGE };
  }

  const type = input.type ?? "TURNO";

  if (type === "TURNO" && (!input.branchId || !input.startTime || !input.endTime)) {
    return { error: "Un turno necesita sucursal, hora de entrada y hora de salida." };
  }

  const effectiveAvailability = type === "TURNO"
    ? await getEffectiveAvailability(input.userId, input.date)
    : null;
  const conflict = type === "TURNO"
    ? availabilityConflict(effectiveAvailability, input.startTime!, input.endTime!)
    : null;
  if (conflict && !input.overrideAvailability) {
    return { requiresAvailabilityOverride: true, warning: conflict };
  }

  const data = {
    userId: input.userId,
    date: parseDateOnly(input.date),
    type,
    branchId: type === "TURNO" ? input.branchId! : null,
    startTime: type === "TURNO" ? input.startTime! : null,
    endTime: type === "TURNO" ? input.endTime! : null,
    position: input.position?.trim() || null,
    notes: input.notes?.trim() || null,
    publicationStatus: "DRAFT" as const,
  };

  await prisma.$transaction(async (tx) => {
    if (input.id && originalShift) {
      await ensureEmployeeStartsAsDraft(tx, formatDateOnly(originalShift.date), originalShift.userId);
    }
    await ensureEmployeeStartsAsDraft(tx, input.date, input.userId);

    let shiftId: string;
    if (!input.id) {
      const shift = await tx.scheduledShift.create({ data });
      shiftId = shift.id;
    } else {
      await tx.scheduledShift.update({ where: { id: input.id }, data });
      shiftId = input.id;
    }
    if (conflict && effectiveAvailability && input.overrideAvailability) {
      await tx.availabilityOverrideAudit.create({
        data: {
          shiftId,
          userId: input.userId,
          overriddenById: admin.id,
          availabilitySnapshot: effectiveAvailability,
          reason: input.overrideReason?.trim() || null,
        },
      });
    }
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true };
}

/**
 * Duplica un turno existente a otras fechas (mismo empleado, sucursal,
 * horas, puesto y notas). Sirve tanto para "duplicar a otro día" como
 * para copiar un turno suelto a varios días de una sola vez.
 */
export async function duplicateShiftAction(shiftId: string, targetDates: string[]) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  const dates = Array.from(new Set(targetDates.filter(Boolean)));

  if (dates.length === 0) {
    return { error: "Selecciona al menos una fecha destino." };
  }

  const source = await prisma.scheduledShift.findUnique({ where: { id: shiftId } });

  if (!source) {
    return { error: "Turno no encontrado" };
  }

  for (const date of dates) {
    if (await isPayrollDateLocked(date)) return { error: PAYROLL_LOCKED_MESSAGE };
  }

  await prisma.$transaction(async (tx) => {
    for (const dateStr of dates) {
      await ensureEmployeeStartsAsDraft(tx, dateStr, source.userId);
    }

    for (const dateStr of dates) {
      await tx.scheduledShift.create({
        data: {
          userId: source.userId,
          branchId: source.branchId,
          date: parseDateOnly(dateStr),
          type: source.type,
          startTime: source.startTime,
          endTime: source.endTime,
          position: source.position,
          notes: source.notes,
          publicationStatus: "DRAFT",
        },
      });
    }
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true, count: dates.length };
}

type ShiftIdentityCheck = {
  userId: string;
  date: string;
  type: "TURNO" | "DESCANSO";
  branchId: string | null;
  startTime: string | null;
  endTime: string | null;
  excludeId?: string;
};

/**
 * Busca si ya existe un turno idéntico (mismo empleado, fecha,
 * sucursal y horario) para evitar duplicados accidentales al mover,
 * duplicar o hacer multi-duplicado.
 */
async function findIdenticalShift(check: ShiftIdentityCheck) {
  return prisma.scheduledShift.findFirst({
    where: {
      userId: check.userId,
      date: parseDateOnly(check.date),
      type: check.type,
      branchId: check.branchId,
      startTime: check.startTime,
      endTime: check.endTime,
      ...(check.excludeId ? { id: { not: check.excludeId } } : {}),
    },
    select: { id: true },
  });
}

/**
 * Mueve un turno a otro empleado y/o fecha SIN borrarlo y volverlo a
 * crear (conserva sucursal, horario, puesto, notas y el mismo id).
 *
 * Si el turno ya tiene un fichaje (checada) vinculado, se bloquea: la
 * checada quedaría "apuntando" a un empleado/fecha que ya no
 * corresponde a lo que realmente se trabajó. En ese caso hay que
 * editar o eliminar el turno en vez de moverlo.
 */
export async function moveScheduledShiftAction(
  shiftId: string,
  input: { userId?: string; date?: string },
) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  if (!input.userId && !input.date) {
    return { error: "Indica un empleado y/o una fecha nuevos." };
  }

  const source = await prisma.scheduledShift.findUnique({
    where: { id: shiftId },
    include: { timeClockEntries: { select: { id: true }, take: 1 } },
  });

  if (!source) return { error: "Turno no encontrado" };

  if (await isPayrollDateLocked(source.date)) return { error: PAYROLL_LOCKED_MESSAGE };

  if (source.timeClockEntries.length > 0) {
    return {
      error:
        "Este turno ya tiene un fichaje (checada) registrado — no se puede mover. Edítalo o elimínalo si necesitas corregirlo.",
    };
  }

  const newUserId = input.userId || source.userId;
  const newDateStr = input.date || formatDateOnly(source.date);
  const sourceDateStr = formatDateOnly(source.date);

  if (await isPayrollDateLocked(newDateStr)) return { error: PAYROLL_LOCKED_MESSAGE };

  if (newUserId === source.userId && newDateStr === sourceDateStr) {
    return { error: "El turno ya está en ese empleado y fecha." };
  }

  const duplicate = await findIdenticalShift({
    userId: newUserId,
    date: newDateStr,
    type: source.type,
    branchId: source.branchId,
    startTime: source.startTime,
    endTime: source.endTime,
    excludeId: source.id,
  });

  if (duplicate) {
    return { error: "Ya existe un turno idéntico en ese empleado y fecha." };
  }

  await prisma.$transaction(async (tx) => {
    await ensureEmployeeStartsAsDraft(tx, sourceDateStr, source.userId);
    await ensureEmployeeStartsAsDraft(tx, newDateStr, newUserId);
    await tx.scheduledShift.update({
      where: { id: shiftId },
      data: { userId: newUserId, date: parseDateOnly(newDateStr), publicationStatus: "DRAFT" },
    });
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true };
}

/**
 * Multi-duplicado: crea el mismo turno (sucursal, horario, puesto,
 * notas) para varias combinaciones de empleado + día a la vez. A
 * diferencia de duplicateShiftAction (mismo empleado, varios días),
 * aquí cada destino puede tener un empleado distinto.
 *
 * Salta silenciosamente los destinos donde ya existe un turno
 * idéntico (o que coinciden con el turno origen), para no crear
 * duplicados accidentales; el conteo de saltados se informa al final.
 */
export async function multiDuplicateShiftAction(
  shiftId: string,
  targets: { userId: string; date: string }[],
) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  const seen = new Set<string>();
  const cleanTargets = targets.filter((t) => {
    if (!t.userId || !t.date) return false;
    const key = `${t.userId}|${t.date}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (cleanTargets.length === 0) {
    return { error: "Selecciona al menos un empleado y día destino." };
  }

  const source = await prisma.scheduledShift.findUnique({ where: { id: shiftId } });
  if (!source) return { error: "Turno no encontrado" };

  for (const target of cleanTargets) {
    if (await isPayrollDateLocked(target.date)) return { error: PAYROLL_LOCKED_MESSAGE };
  }

  const sourceDateStr = formatDateOnly(source.date);
  const toCreate: { userId: string; date: string }[] = [];
  let skipped = 0;

  for (const target of cleanTargets) {
    if (target.userId === source.userId && target.date === sourceDateStr) {
      skipped += 1;
      continue;
    }

    const duplicate = await findIdenticalShift({
      userId: target.userId,
      date: target.date,
      type: source.type,
      branchId: source.branchId,
      startTime: source.startTime,
      endTime: source.endTime,
    });

    if (duplicate) {
      skipped += 1;
      continue;
    }

    toCreate.push(target);
  }

  if (toCreate.length === 0) {
    return { error: "No se creó ningún turno nuevo: ya existían todos los destinos seleccionados." };
  }

  await prisma.$transaction(async (tx) => {
    const employeeDates = new Set(toCreate.map((t) => `${t.userId}|${t.date}`));
    for (const employeeDate of employeeDates) {
      const [userId, dateStr] = employeeDate.split("|");
      await ensureEmployeeStartsAsDraft(tx, dateStr, userId);
    }

    await tx.scheduledShift.createMany({
      data: toCreate.map((t) => ({
        userId: t.userId,
        branchId: source.branchId,
        date: parseDateOnly(t.date),
        type: source.type,
        startTime: source.startTime,
        endTime: source.endTime,
        position: source.position,
        notes: source.notes,
        publicationStatus: "DRAFT",
      })),
    });
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true, created: toCreate.length, skipped };
}

/** Duplica un turno directamente hacia otro colaborador y/o fecha (para arrastrar con Alt). */
export async function copyShiftToCellAction(
  shiftId: string,
  targetUserId: string,
  targetDate: string,
) {
  const result = await multiDuplicateShiftAction(shiftId, [
    { userId: targetUserId, date: targetDate },
  ]);
  if ("error" in result) return { error: result.error };
  return { success: true, createdCount: result.created };
}

/** Publica todos los turnos de la semana como acción administrativa global. */
export async function publishWeekAction(weekStart: string) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  const start = parseDateOnly(mondayOfWeek(weekStart));
  const end = parseDateOnly(addDaysToDateOnly(mondayOfWeek(weekStart), 7));

  await prisma.scheduledShift.updateMany({
    where: { date: { gte: start, lt: end } },
    data: { publicationStatus: "PUBLISHED" },
  });

  await prisma.scheduleWeek.upsert({
    where: { weekStart: start },
    update: { status: "PUBLISHED", publishedAt: new Date(), publishedById: admin.id },
    create: { weekStart: start, status: "PUBLISHED", publishedAt: new Date(), publishedById: admin.id },
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true };
}

/** Publica todos los turnos de un trabajador, sin tocar a los demás. */
export async function publishEmployeeScheduleAction(weekStart: string, userId: string) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  if (!userId) return { error: "Empleado no válido" };

  const mondayStr = mondayOfWeek(weekStart);
  const start = parseDateOnly(mondayStr);
  const end = parseDateOnly(addDaysToDateOnly(mondayStr, 7));
  const result = await prisma.scheduledShift.updateMany({
    where: { userId, date: { gte: start, lt: end } },
    data: { publicationStatus: "PUBLISHED" },
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true, count: result.count };
}

/** Regresa todos los turnos de la semana a borrador. */
export async function unpublishWeekAction(weekStart: string) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  const start = parseDateOnly(mondayOfWeek(weekStart));
  const end = parseDateOnly(addDaysToDateOnly(mondayOfWeek(weekStart), 7));

  await prisma.scheduledShift.updateMany({
    where: { date: { gte: start, lt: end } },
    data: { publicationStatus: "DRAFT" },
  });

  await prisma.scheduleWeek.upsert({
    where: { weekStart: start },
    update: { status: "DRAFT" },
    create: { weekStart: start, status: "DRAFT" },
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true };
}

export async function deleteScheduledShiftAction(shiftId: string) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  const shift = await prisma.scheduledShift.findUnique({ where: { id: shiftId }, select: { date: true, userId: true } });
  if (!shift) return { error: "Turno no encontrado" };
  if (await isPayrollDateLocked(shift.date)) return { error: PAYROLL_LOCKED_MESSAGE };

  await prisma.$transaction(async (tx) => {
    await ensureEmployeeStartsAsDraft(tx, formatDateOnly(shift.date), shift.userId);
    await tx.scheduledShift.delete({ where: { id: shiftId } });
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true };
}

export async function copyPreviousWeekAction(weekStart: string) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  const currentMondayStr = mondayOfWeek(weekStart);
  if (await isPayrollDateLocked(currentMondayStr)) return { error: PAYROLL_LOCKED_MESSAGE };
  const previousMondayStr = addDaysToDateOnly(currentMondayStr, -7);
  const previousStart = parseDateOnly(previousMondayStr);
  const previousEnd = parseDateOnly(currentMondayStr);

  const previousShifts = await prisma.scheduledShift.findMany({
    where: { date: { gte: previousStart, lt: previousEnd } },
  });

  if (previousShifts.length === 0) {
    return { error: "No hay turnos en la semana anterior para copiar." };
  }

  await prisma.$transaction(async (tx) => {
    const employeeIds = new Set(previousShifts.map((shift) => shift.userId));
    for (const userId of employeeIds) {
      await ensureEmployeeStartsAsDraft(tx, currentMondayStr, userId);
    }

    await tx.scheduledShift.createMany({
      data: previousShifts.map((shift) => {
        const newDate = parseDateOnly(
          addDaysToDateOnly(formatDateOnly(shift.date), 7)
        );
        return {
          userId: shift.userId,
          branchId: shift.branchId,
          date: newDate,
          type: shift.type,
          startTime: shift.startTime,
          endTime: shift.endTime,
          position: shift.position,
          notes: shift.notes,
          publicationStatus: "DRAFT",
        };
      }),
    });
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true, count: previousShifts.length };
}

/**
 * Copia los turnos de la semana anterior de UN solo trabajador a la
 * semana indicada (como borradores), sin tocar a los demás. Los
 * turnos que ya existen idénticos en la semana destino se saltan:
 * nunca se duplica un turno.
 */
export async function copyPreviousWeekForEmployeeAction(weekStart: string, userId: string) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  if (!userId) return { error: "Empleado no válido" };

  const currentMondayStr = mondayOfWeek(weekStart);
  const previousMondayStr = addDaysToDateOnly(currentMondayStr, -7);
  const previousStart = parseDateOnly(previousMondayStr);
  const previousEnd = parseDateOnly(currentMondayStr);
  const currentEnd = parseDateOnly(addDaysToDateOnly(currentMondayStr, 7));

  const [previousShifts, targetShifts] = await Promise.all([
    prisma.scheduledShift.findMany({
      where: { userId, date: { gte: previousStart, lt: previousEnd } },
    }),
    prisma.scheduledShift.findMany({
      where: { userId, date: { gte: previousEnd, lt: currentEnd } },
    }),
  ]);

  if (previousShifts.length === 0) {
    return { error: "Este trabajador no tiene turnos en la semana anterior para copiar." };
  }

  const plan = planCopyPreviousWeekForEmployee({
    previousWeekShifts: previousShifts.map((s) => ({
      ...s,
      date: formatDateOnly(s.date),
    })),
    targetWeekShifts: targetShifts.map((s) => ({
      ...s,
      date: formatDateOnly(s.date),
    })),
    userId,
  });

  if (plan.toCreate.length === 0) {
    return {
      error:
        "Todos los turnos de la semana anterior ya existen en esta semana; no se creó ningún duplicado.",
    };
  }

  for (const planned of plan.toCreate) {
    if (await isPayrollDateLocked(planned.date)) return { error: PAYROLL_LOCKED_MESSAGE };
  }

  await prisma.$transaction(async (tx) => {
    await ensureEmployeeStartsAsDraft(tx, currentMondayStr, userId);
    await tx.scheduledShift.createMany({
      data: plan.toCreate.map((planned) => ({
        userId: planned.userId,
        branchId: planned.branchId,
        date: parseDateOnly(planned.date),
        type: planned.type,
        startTime: planned.startTime,
        endTime: planned.endTime,
        position: planned.position,
        notes: planned.notes,
        publicationStatus: "DRAFT",
      })),
    });
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return { success: true, created: plan.toCreate.length, skipped: plan.skippedIdentical };
}

/**
 * Elimina TODOS los turnos de un trabajador en la semana indicada
 * (borradores y publicados), sin tocar a otros trabajadores ni a
 * otras semanas. Los turnos que ya tienen una checada vinculada no
 * se borran (quedaría desvinculado el registro ya trabajado) y se
 * reportan como protegidos.
 */
export async function clearEmployeeWeekShiftsAction(weekStart: string, userId: string) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  if (!userId) return { error: "Empleado no válido" };

  const mondayStr = mondayOfWeek(weekStart);
  const start = parseDateOnly(mondayStr);
  const end = parseDateOnly(addDaysToDateOnly(mondayStr, 7));

  const shifts = await prisma.scheduledShift.findMany({
    where: { userId, date: { gte: start, lt: end } },
    include: { timeClockEntries: { select: { id: true }, take: 1 } },
  });

  if (shifts.length === 0) {
    return { error: "Este trabajador no tiene turnos esta semana." };
  }

  const plan = planClearEmployeeWeek(
    shifts.map((s) => ({
      ...s,
      date: formatDateOnly(s.date),
      hasTimeClockEntry: s.timeClockEntries.length > 0,
    })),
    userId,
  );

  const deletableDates = new Set(
    shifts.filter((s) => plan.deletableIds.includes(s.id)).map((s) => formatDateOnly(s.date)),
  );
  for (const dateStr of deletableDates) {
    if (await isPayrollDateLocked(dateStr)) return { error: PAYROLL_LOCKED_MESSAGE };
  }

  if (plan.deletableIds.length === 0) {
    return {
      error:
        "Todos los turnos de este trabajador en la semana ya tienen checada registrada y no se pueden eliminar.",
    };
  }

  await prisma.$transaction(async (tx) => {
    await ensureEmployeeStartsAsDraft(tx, mondayStr, userId);
    await tx.scheduledShift.deleteMany({ where: { id: { in: plan.deletableIds } } });
  });

  revalidatePath("/administration/schedule");
  revalidatePath("/timeclock/calendar");

  return {
    success: true,
    deleted: plan.deletableIds.length,
    draft: plan.draft,
    published: plan.published,
    protectedCount: plan.protectedIds.length,
  };
}

export async function getBranchScheduleTemplates() {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  const [branches, templates] = await Promise.all([
    prisma.branch.findMany({
      where: { active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.branchScheduleTemplate.findMany({
      orderBy: [{ branchId: "asc" }, { dayOfWeek: "asc" }],
    }),
  ]);

  return { success: true, branches, templates };
}

export async function upsertBranchScheduleTemplateAction(input: {
  branchId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  if (
    !input.branchId ||
    input.dayOfWeek < 0 ||
    input.dayOfWeek > 6 ||
    !input.startTime ||
    !input.endTime
  ) {
    return { error: "Faltan datos de la plantilla" };
  }

  await prisma.branchScheduleTemplate.upsert({
    where: {
      branchId_dayOfWeek: {
        branchId: input.branchId,
        dayOfWeek: input.dayOfWeek,
      },
    },
    update: {
      startTime: input.startTime,
      endTime: input.endTime,
      active: true,
    },
    create: {
      branchId: input.branchId,
      dayOfWeek: input.dayOfWeek,
      startTime: input.startTime,
      endTime: input.endTime,
    },
  });

  revalidatePath("/administration/schedule");

  return { success: true };
}

export async function clearBranchScheduleTemplateAction(input: {
  branchId: string;
  dayOfWeek: number;
}) {
  const admin = await getCurrentUser();
  if (!admin || admin.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  await prisma.branchScheduleTemplate.deleteMany({
    where: {
      branchId: input.branchId,
      dayOfWeek: input.dayOfWeek,
    },
  });

  revalidatePath("/administration/schedule");

  return { success: true };
}

/**
 * Turnos del propio empleado para su calendario. Solo se muestran
 * turnos de tipo TURNO que estén publicados individualmente.
 */
export async function getMyScheduleForWeeks(weeksAhead: number = 3) {
  const user = await getCurrentUser();
  if (!user) return { error: "No autorizado" };

  const todayStr = todayDateOnly();
  const today = parseDateOnly(todayStr);
  const end = parseDateOnly(addDaysToDateOnly(todayStr, weeksAhead * 7));

  const shifts = await prisma.scheduledShift.findMany({
    where: {
      userId: user.id,
      publicationStatus: "PUBLISHED",
      date: { gte: today, lt: end },
    },
    include: {
      branch: { select: { id: true, name: true } },
      event: {
        select: { id: true, name: true, description: true, location: true, instructions: true },
      },
    },
    orderBy: { date: "asc" },
  });

  // Un turno normal necesita sucursal; un turno de evento puede no
  // tener sucursal responsable y aun así debe verse (la info viene
  // del evento).
  const visible = shifts.filter((s) => {
    if (s.type === "DESCANSO") return true;
    if (!s.startTime || !s.endTime) return false;
    if (!s.branch && !s.event) return false;
    return s.publicationStatus === "PUBLISHED";
  });

  return {
    success: true,
    shifts: visible.map((s) => ({
      id: s.id,
      date: s.date,
      type: s.type,
      startTime: s.startTime,
      endTime: s.endTime,
      notes: s.notes,
      position: s.position,
      branch: s.branch as { id: string; name: string } | null,
      event: s.event,
    })),
  };
}
