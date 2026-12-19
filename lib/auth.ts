import "server-only";
import { cookies } from "next/headers";
import type { Prisma } from "@prisma/client";
import { rawPrisma as prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { hashSessionToken } from "@/lib/session";
import {
  LEGACY_OPERATOR_PERMISSION_KEYS,
  canAccessModule,
  isConfigurablePermissionKey,
  isAdminOnlyPath,
  INVENTORY_COUNT_PERMISSION,
} from "@/lib/permission-modules";



// PUENTE 2026-12-19 — quitar cuando la migración 20261220090000 esté
// aplicada en producción: `User.hireDate` existe en el esquema pero su
// columna aún no existe en la base de producción, y un
// `include: { user: true }` selecciona TODAS las columnas de User, así que
// Prisma truena con P2022 y tumba TODA ruta autenticada. La consulta omite
// solo esa columna; el resultado se expone con la forma completa de
// siempre porque ningún consumidor lee `hireDate` de la sesión (la fecha
// de ingreso vive en Personal/Nómina, con consultas propias).
type SessionWithUser = Prisma.UserSessionGetPayload<{
  include: { user: true };
}>;

export async function getCurrentSession(): Promise<SessionWithUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get("maestro_session")?.value;

  if (!token) return null;

  const session = await prisma.userSession.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: { omit: { hireDate: true } } },
  });

  if (!session || session.expiresAt <= new Date() || !session.user.active) return null;
  return session as SessionWithUser;
}
export async function getCurrentUser() {
  return (await getCurrentSession())?.user ?? null;
}
export async function requireAdmin() {
  const user = await getCurrentUser();

  if (!user || user.role !== "ADMIN") {
    // La portada personalizada se renderiza para cualquier usuario
    // autenticado mostrando solo sus módulos, así que es un destino
    // seguro sin ciclos de redirecciones.
    redirect(user ? "/" : "/login");
  }

  return user;
}

export async function requireAdminAction() {
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") throw new Error("PERMISSION_DENIED");
  return user;
}

export async function requireInventoryCountCaptureAccess() {
  const user = await getCurrentUserWithAnyModuleAccess([INVENTORY_COUNT_PERMISSION]);
  if (!user) {
    redirect((await getCurrentUser()) ? "/" : "/login");
  }
  return user;
}

export async function requireInventoryCountCaptureActionAccess() {
  return requireModuleActionAccess(INVENTORY_COUNT_PERMISSION);
}

export async function requireModuleActionAccess(moduleKey: string) {
  const user = await getCurrentUserWithAnyModuleAccess([moduleKey]);
  if (!user) throw new Error("PERMISSION_DENIED");
  return user;
}

export async function getCurrentUserWithAnyModuleAccess(
  moduleKeys: readonly string[],
) {
  const user = await getCurrentUser();
  if (!user) return null;
  if (user.role === "ADMIN") return user;

  const permissions = await prisma.modulePermission.findMany({
    where: { userId: user.id },
    select: { moduleKey: true },
  });
  const storedKeys = permissions.map((permission) => permission.moduleKey);
  const allowed = moduleKeys.some(
    (moduleKey) =>
      !isAdminOnlyPath(moduleKey) &&
      canAccessModule(user.role, storedKeys, moduleKey),
  );

  return allowed ? user : null;
}

export async function requireAnyModuleActionAccess(moduleKeys: readonly string[]) {
  const user = await getCurrentUserWithAnyModuleAccess(moduleKeys);
  if (!user) throw new Error("PERMISSION_DENIED");
  return user;
}
export async function requireModuleAccess(moduleKey: string) {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  if (user.role === "ADMIN") {
    return user;
  }

  if (isAdminOnlyPath(moduleKey)) redirect("/");

  // Use the same operational cash permission for pages and APIs.
  if (
    user.role === "ENCARGADO" &&
    (moduleKey === "/cash-cuts" || moduleKey === "/cash-cuts/daily")
  ) {
    const permissions = await prisma.modulePermission.findMany({
      where: { userId: user.id },
      select: { moduleKey: true },
    });
    if (!canAccessModule(user.role, permissions.map((p) => p.moduleKey), moduleKey)) {
      redirect("/");
    }
    return user;
  }

  if (user.role === "OPERATOR") {
    const storedPermissions = await prisma.modulePermission.findMany({
      where: { userId: user.id },
      select: { moduleKey: true },
    });
    const hasConfiguredPermissions = storedPermissions.some((permission) =>
      isConfigurablePermissionKey(permission.moduleKey),
    );

    if (
      !hasConfiguredPermissions &&
      LEGACY_OPERATOR_PERMISSION_KEYS.some((key) => key === moduleKey)
    ) {
      return user;
    }
  }

  const permission = await prisma.modulePermission.findUnique({
    where: { userId_moduleKey: { userId: user.id, moduleKey } },
  });

  if (!permission) redirect("/");

  return user;
}
export async function getAccessibleBranchIds(): Promise<string[] | null> {
  const user = await getCurrentUser();

  if (!user) return [];

  if (user.role === "ADMIN") {
    return null;
  }

  // Authentication uses the raw client, but branch membership is RLS-protected.
  const { withRlsContext } = await import("@/lib/rls");
  const branches = await withRlsContext(user, (tx) => tx.userBranch.findMany({
    where: { userId: user.id },
    select: { branchId: true },
  }));

  return branches.map((b) => b.branchId);
}
