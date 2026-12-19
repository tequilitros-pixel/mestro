"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { businessDayStart, parseDateOnly, todayDateOnly } from "@/lib/dateOnly";
import {
  carryDailySalaryForward,
  readDailySalaries,
  readHireDate,
  writeDailySalary,
  writeHireDate,
} from "@/lib/payroll/baseData";
import type { UserRole } from "@prisma/client";
import { normalizeMexicanPhone } from "@/lib/phone";

export async function getPersonnel(includeArchived = false) {
  return prisma.user.findMany({
    where: includeArchived ? undefined : { active: true },
    select: {
      id: true,
      name: true,
      username: true,
      email: true,
      phone: true,
      role: true,
      active: true,
      branches: { include: { branch: { select: { id: true, name: true } } } },
    },
    orderBy: { name: "asc" },
  });
}

export async function getPersonnelById(userId: string) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      username: true,
      email: true,
      phone: true,
      role: true,
      active: true,
      hourlyRate: true,
      payrollSupplementRates: { where: { effectiveTo: null }, select: { percent: true }, take: 1 },
      salaryRates: {
        where: { scheme: "HORA", branchId: { not: null }, effectiveTo: null },
        select: { branchId: true, amount: true },
      },
      pinHash: true,
      branches: { include: { branch: { select: { id: true, name: true } } } },
    },
  });

  if (!user) return null;

  // Datos base 2027 (fecha de ingreso y salario diario explícito): se
  // leen por la vía defensiva de lib/payroll/baseData.ts, NUNCA en el
  // select principal, para que esta ficha no se rompa si la migración
  // 20261220090000 aún no se aplicó en la base (lección PR #77/#78).
  const [hireDate, dailySalaries] = await Promise.all([
    readHireDate(userId),
    readDailySalaries(userId),
  ]);

  // El hash del PIN nunca debe llegar al cliente — solo si tiene uno.
  const { pinHash, ...rest } = user;
  return {
    ...rest,
    hasPin: pinHash !== null,
    hireDate,
    dailySalary: dailySalaries.general,
    salaryRates: rest.salaryRates.map(
      (rate: { branchId: string | null; amount: unknown }) => ({
        ...rate,
        dailySalary: rate.branchId
          ? (dailySalaries.byBranch.get(rate.branchId) ?? null)
          : null,
      }),
    ),
  };
}

export async function getBranchesForAssignment() {
  return prisma.branch.findMany({
    where: { active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

interface CreatePersonnelInput {
  name: string;
  username: string;
  email?: string;
  phone?: string;
  password: string;
  role: UserRole;
  branchIds: string[];
}

export async function createPersonnel(input: CreatePersonnelInput) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") {
    return { error: "No tienes permiso para crear usuarios" };
  }

  if (input.password.length < 8) {
    return { error: "La contraseña debe tener al menos 8 caracteres" };
  }

  const existing = await prisma.user.findUnique({
    where: { username: input.username },
  });
  if (existing) {
    return { error: "Ese nombre de usuario ya existe" };
  }

  const hashedPassword = await bcrypt.hash(input.password, 10);
  const phone = input.phone?.trim() ? normalizeMexicanPhone(input.phone) : null;
  if (input.phone?.trim() && !phone) return { error: "El teléfono debe tener 10 dígitos." };
  if (phone && await prisma.user.findUnique({ where: { phone } })) {
    return { error: "Ese teléfono ya está registrado." };
  }

  const user = await prisma.user.create({
    data: {
      name: input.name,
      username: input.username,
      email: input.email || undefined,
      phone,
      password: hashedPassword,
      role: input.role,
      branches: {
        create: input.branchIds.map((branchId) => ({ branchId })),
      },
    },
  });

  revalidatePath("/administration/personnel");
  return { user };
}

interface UpdatePersonnelInput {
  userId: string;
  name: string;
  username: string;
  email?: string;
  phone?: string;
  role: UserRole;
  branchIds: string[];
  newPassword?: string;
}

export async function updatePersonnel(input: UpdatePersonnelInput) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") {
    return { error: "No tienes permiso para editar usuarios" };
  }

  if (input.newPassword && input.newPassword.length < 8) {
    return { error: "La contraseña debe tener al menos 8 caracteres" };
  }

  const existing = await prisma.user.findFirst({
    where: { username: input.username, NOT: { id: input.userId } },
  });
  if (existing) {
    return { error: "Ese nombre de usuario ya lo usa otro trabajador" };
  }

  const phone = input.phone?.trim() ? normalizeMexicanPhone(input.phone) : null;
  if (input.phone?.trim() && !phone) return { error: "El teléfono debe tener 10 dígitos." };
  if (phone && await prisma.user.findFirst({ where: { phone, NOT: { id: input.userId } } })) {
    return { error: "Ese teléfono ya está registrado." };
  }

  const data: {
    name: string;
    username: string;
    email: string | undefined;
    phone: string | null;
    role: UserRole;
    password?: string;
  } = {
    name: input.name,
    username: input.username,
    email: input.email || undefined,
    phone,
    role: input.role,
  };

  if (input.newPassword) {
    data.password = await bcrypt.hash(input.newPassword, 10);
  }

  await prisma.$transaction([
    prisma.user.update({ where: { id: input.userId }, data }),
    prisma.userBranch.deleteMany({ where: { userId: input.userId } }),
    prisma.userBranch.createMany({
      data: input.branchIds.map((branchId) => ({
        userId: input.userId,
        branchId,
      })),
    }),
  ]);

  revalidatePath("/administration/personnel");
  revalidatePath(`/administration/personnel/${input.userId}`);

  return { success: true };
}

export async function updateHourlyRate(userId: string, hourlyRate: number | null) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  if (hourlyRate !== null && (!Number.isFinite(hourlyRate) || hourlyRate < 0 || hourlyRate > 99999999.99 || Math.abs(Math.round(hourlyRate * 100) - hourlyRate * 100) > 0.000001)) {
    return { error: "Captura una tarifa válida con máximo dos decimales" };
  }

  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { hourlyRate },
    });

    // Cierra la tarifa por hora vigente (si había) y abre una nueva,
    // para que la nómina de semanas pasadas siga usando lo que se
    // pagaba entonces aunque el sueldo cambie hoy.
    await tx.salaryRate.updateMany({
      where: { userId, branchId: null, scheme: "HORA", effectiveTo: null },
      data: { effectiveTo: now },
    });

    if (hourlyRate !== null) {
      await tx.salaryRate.create({
        data: {
          userId,
          scheme: "HORA",
          amount: hourlyRate,
          effectiveFrom: now,
          createdById: currentUser.id,
        },
      });
    }
  });

  // El salario diario explícito vive en la fila de tarifa: al abrir la
  // fila nueva se copia desde la anterior, en el mejor esfuerzo (si la
  // columna aún no existe en la base, se ignora en silencio).
  await carryDailySalaryForward(userId, null);

  revalidatePath("/administration/personnel");
  revalidatePath(`/administration/personnel/${userId}`);

  return { success: true };
}

/**
 * Fecha de ingreso del trabajador (antigüedad). Es de la persona, no
 * de una sucursal. Se guarda por la vía defensiva: si la columna aún
 * no existe en la base, la ficha sigue funcionando y se avisa.
 */
export async function updateHireDate(userId: string, hireDate: string | null) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  let parsed: Date | null = null;
  if (hireDate !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(hireDate)) return { error: "Fecha de ingreso inválida." };
    if (hireDate > todayDateOnly()) return { error: "La fecha de ingreso no puede ser futura." };
    try {
      parsed = parseDateOnly(hireDate);
    } catch {
      return { error: "Fecha de ingreso inválida." };
    }
  }

  const result = await writeHireDate(userId, parsed);
  if (!result.ok) {
    return { error: "La fecha de ingreso estará disponible cuando se aplique la actualización de base de datos pendiente." };
  }

  revalidatePath("/administration/personnel");
  revalidatePath(`/administration/personnel/${userId}`);
  return { success: true };
}

/**
 * Salario diario explícito junto a la tarifa vigente (general o por
 * sucursal). Es un dato de referencia para aguinaldo/vacaciones; no
 * cambia ningún cálculo de pago. Vacío (null) = se deriva de la
 * tarifa como siempre (tarifa × 8 en esquema por hora).
 */
export async function updateDailySalary(userId: string, branchId: string | null, dailySalary: number | null) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  if (dailySalary !== null && (!Number.isFinite(dailySalary) || dailySalary < 0 || dailySalary > 99999999.99 || Math.abs(Math.round(dailySalary * 100) - dailySalary * 100) > 0.000001)) {
    return { error: "Captura un salario diario válido con máximo dos decimales" };
  }

  const result = await writeDailySalary(userId, branchId, dailySalary);
  if (!result.ok) {
    return {
      error: result.unavailable
        ? "El salario diario estará disponible cuando se aplique la actualización de base de datos pendiente."
        : "Primero captura la tarifa por hora vigente; el salario diario se guarda sobre esa tarifa.",
    };
  }

  revalidatePath("/administration/personnel");
  revalidatePath(`/administration/personnel/${userId}`);
  revalidatePath("/timeclock/payroll");
  return { success: true };
}

export async function updateBranchHourlyRate(userId: string, branchId: string, hourlyRate: number | null) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") return { error: "No tienes permiso" };
  if (hourlyRate !== null && (!Number.isFinite(hourlyRate) || hourlyRate < 0 || hourlyRate > 99999999.99 || Math.abs(Math.round(hourlyRate * 100) - hourlyRate * 100) > 0.000001)) {
    return { error: "Captura una tarifa válida con máximo dos decimales" };
  }

  const [employee, branch] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
    prisma.branch.findUnique({ where: { id: branchId }, select: { id: true, active: true } }),
  ]);
  if (!employee || !branch?.active) return { error: "Trabajador o sucursal no disponible" };

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.salaryRate.updateMany({
      where: { userId, branchId, scheme: "HORA", effectiveTo: null },
      data: { effectiveTo: now },
    });
    if (hourlyRate !== null) {
      await tx.salaryRate.create({
        data: { userId, branchId, scheme: "HORA", amount: hourlyRate, effectiveFrom: now, createdById: currentUser.id },
      });
    }
  });

  // Igual que en la tarifa general: el salario diario explícito de la
  // fila anterior se copia a la nueva, en el mejor esfuerzo.
  await carryDailySalaryForward(userId, branchId);

  revalidatePath(`/administration/personnel/${userId}`);
  revalidatePath("/timeclock/payroll");
  return { success: true };
}

export async function updatePersonnelActive(userId: string, active: boolean) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") {
    return { error: "No tienes permiso" };
  }

  await prisma.user.update({ where: { id: userId }, data: { active } });
  revalidatePath("/administration/personnel");
  return { success: true };
}

/**
 * Porcentaje adicional contractual (no finiquito legal) por trabajador.
 * Es opt-in y entra en vigor al guardarse; conserva periodos anteriores.
 */
export async function updatePayrollSupplementPercent(userId: string, percent: number, effectiveDate: string) {
  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "ADMIN") return { error: "No tienes permiso" };
  if (!Number.isFinite(percent) || percent < 0 || percent > 30 || Math.abs(Math.round(percent * 100) - percent * 100) > 0.000001) {
    return { error: "Captura un porcentaje entre 0 y 30, con hasta dos decimales." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return { error: "Fecha de vigencia inválida." };
  let effectiveFrom: Date;
  try {
    effectiveFrom = businessDayStart(effectiveDate);
  } catch {
    return { error: "Fecha de vigencia inválida." };
  }
  if (effectiveFrom.getTime() > Date.now() + 24 * 60 * 60 * 1000) return { error: "La fecha futura no está permitida." };
  const previous = await prisma.payrollSupplementRate.findFirst({
    where: { userId, effectiveTo: null }, orderBy: { effectiveFrom: "desc" },
    select: { effectiveFrom: true },
  });
  if (previous && effectiveFrom < previous.effectiveFrom) {
    return { error: "La nueva vigencia debe ser igual o posterior a la anterior." };
  }
  await prisma.$transaction(async (tx) => {
    await tx.payrollSupplementRate.updateMany({
      where: { userId, effectiveTo: null },
      data: { effectiveTo: effectiveFrom },
    });
    await tx.payrollSupplementRate.create({
      data: { userId, percent, effectiveFrom, createdById: currentUser.id },
    });
  });
  revalidatePath("/timeclock/payroll");
  revalidatePath(`/administration/personnel/${userId}`);
  return { success: true };
}
