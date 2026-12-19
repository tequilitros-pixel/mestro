import { getAccessibleBranchIds, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { parseDateOnly, todayDateOnly } from "@/lib/dateOnly";
import {
  periodRange,
  shiftPeriodAnchor,
  validDateOnly,
  type AccountingPeriod,
} from "@/lib/accounting";

// Utilidades compartidas por las páginas de sección de Contabilidad (C1):
// cargan el contexto común (usuario, sucursales accesibles, periodo y
// sucursal seleccionada) con exactamente el mismo criterio que tenía la
// página única anterior, y construyen los enlaces internos de cada sección
// conservando periodo, fecha y sucursal.

export type AccountingSearchParams = Record<
  string,
  string | string[] | undefined
>;

export const singleParam = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : "";

export type AccountingBranchOption = {
  id: string;
  name: string;
  active: boolean;
};

export type AccountingSectionContext = {
  user: Awaited<ReturnType<typeof requireAdmin>>;
  branches: AccountingBranchOption[];
  period: AccountingPeriod;
  anchor: string;
  from: string;
  to: string;
  branchId: string;
  selectedBranch?: AccountingBranchOption;
};

export async function loadAccountingSectionContext(
  query: AccountingSearchParams,
): Promise<AccountingSectionContext> {
  const user = await requireAdmin();
  const accessibleBranchIds = await getAccessibleBranchIds();
  const periodInput = singleParam(query.period);
  const period: AccountingPeriod =
    periodInput === "day" ||
    periodInput === "week" ||
    periodInput === "month" ||
    periodInput === "year"
      ? periodInput
      : "month";
  const dateInput = singleParam(query.date);
  const anchor = validDateOnly(dateInput) ? dateInput : todayDateOnly();
  const { from, to } = periodRange(period, anchor);
  const branches = await prisma.branch.findMany({
    where: {
      active: true,
      ...(accessibleBranchIds === null
        ? {}
        : { id: { in: accessibleBranchIds } }),
    },
    select: { id: true, name: true, active: true },
    orderBy: { name: "asc" },
  });
  // A branch tab is authoritative only when it belongs to the active branches
  // available to this user. This also prevents stale or inactive branch ids
  // from widening a branch-scoped page into an ambiguous view.
  const requestedBranch = singleParam(query.branch);
  const branchId =
    requestedBranch && branches.some((branch) => branch.id === requestedBranch)
      ? requestedBranch
      : "";
  const selectedBranch = branches.find((branch) => branch.id === branchId);
  return { user, branches, period, anchor, from, to, branchId, selectedBranch };
}

export function accountingPeriodLabel(period: AccountingPeriod): string {
  return period === "day"
    ? "Día"
    : period === "week"
      ? "Semana"
      : period === "month"
        ? "Mes"
        : "Año";
}

export function accountingPeriodDescription(
  period: AccountingPeriod,
  anchor: string,
  from: string,
  to: string,
): string {
  return period === "day"
    ? `Día ${from}`
    : period === "week"
      ? `Semana del ${from} al ${to}`
      : period === "month"
        ? new Intl.DateTimeFormat("es-MX", {
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          }).format(parseDateOnly(`${anchor.slice(0, 7)}-01`))
        : `Año ${anchor.slice(0, 4)}`;
}

export type AccountingSectionHrefs = {
  branchHref: (nextBranchId: string) => string;
  periodTypeHref: (nextPeriod: AccountingPeriod) => string;
  anchorHref: (nextAnchor: string) => string;
  previousPeriodHref: string;
  nextPeriodHref: string;
  todayHref: string;
  pageHref: (pageNumber: number) => string;
};

/**
 * Enlaces internos de una sección. `extra` lleva los filtros propios de la
 * sección (p. ej. category/status en Gastos) para conservarlos al cambiar de
 * sucursal o de periodo, igual que hacía el queryBase de la página anterior.
 * Cambiar de sucursal, periodo o fecha siempre reinicia la paginación.
 */
export function accountingSectionHrefs(
  basePath: string,
  context: Pick<AccountingSectionContext, "period" | "anchor" | "branchId">,
  extra: Record<string, string> = {},
): AccountingSectionHrefs {
  const build = (
    overrides: Record<string, string | null>,
    dropPage = true,
  ): string => {
    const params = new URLSearchParams({
      period: context.period,
      date: context.anchor,
      ...(context.branchId ? { branch: context.branchId } : {}),
      ...extra,
    });
    for (const [key, value] of Object.entries(overrides)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    if (dropPage) params.delete("page");
    const query = params.toString();
    return query ? `${basePath}?${query}` : basePath;
  };
  return {
    branchHref: (nextBranchId) =>
      build({ branch: nextBranchId ? nextBranchId : null }),
    periodTypeHref: (nextPeriod) => build({ period: nextPeriod }),
    anchorHref: (nextAnchor) => build({ date: nextAnchor }),
    previousPeriodHref: build({
      date: shiftPeriodAnchor(context.period, context.anchor, -1),
    }),
    nextPeriodHref: build({
      date: shiftPeriodAnchor(context.period, context.anchor, 1),
    }),
    todayHref: build({ date: todayDateOnly() }),
    pageHref: (pageNumber) => build({ page: String(pageNumber) }, false),
  };
}
