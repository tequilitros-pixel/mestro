import "server-only";

import type { Prisma } from "@prisma/client";
import { rawPrisma as prisma } from "@/lib/prisma";
import { canAccessModule } from "@/lib/permission-modules";
import { getCurrentPospressCashCut } from "@/lib/pos/currentCashCut";

/** Permiso que habilita los reportes de ventas de toda la sucursal. */
export const SALES_REPORTS_MODULE_KEY = "/pos/sales/reports";

/**
 * Alcance de lectura de ventas para reportes y pantallas de consulta.
 *
 * Regla de negocio: cada trabajador solo ve lo de su corte en turno.
 * - `branch`: ADMIN o quien tenga el permiso de reportes de ventas ve
 *   todas las ventas de sus sucursales accesibles.
 * - `ownCut`: el resto solo ve las ventas de su corte POSpress abierto.
 * - `none`: sin corte abierto no hay ventas que mostrar.
 */
export type SalesReadScope =
  | { kind: "branch" }
  | { kind: "ownCut"; cashCutId: string }
  | { kind: "none" };

export async function userHasSalesReportsAccess(user: {
  id: string;
  role: string;
}): Promise<boolean> {
  if (user.role === "ADMIN") return true;

  const permissions = await prisma.modulePermission.findMany({
    where: { userId: user.id },
    select: { moduleKey: true },
  });

  return canAccessModule(
    user.role,
    permissions.map((permission) => permission.moduleKey),
    SALES_REPORTS_MODULE_KEY,
  );
}

export async function getSalesReadScope(user: {
  id: string;
  role: string;
}): Promise<SalesReadScope> {
  if (await userHasSalesReportsAccess(user)) return { kind: "branch" };

  const currentCut = await getCurrentPospressCashCut(user);
  return currentCut
    ? { kind: "ownCut", cashCutId: currentCut.id }
    : { kind: "none" };
}

/**
 * Filtro `where` de PosSale equivalente al alcance. Para `none` regresa
 * un filtro que no coincide con ninguna venta, así las superficies no
 * necesitan un camino especial para "sin acceso".
 */
export function salesReadScopeFilter(
  scope: SalesReadScope,
): Prisma.PosSaleWhereInput {
  if (scope.kind === "branch") return {};
  if (scope.kind === "ownCut") return { cashCutId: scope.cashCutId };
  return { id: { in: [] } };
}
