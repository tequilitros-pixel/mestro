import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { computeStockMatrix, totalStockByProduct } from "../lib/stock";
import {
  InventoryFlowChart,
  InventoryBranchComparisonChart,
  InventoryPeriodComparisonChart,
  InventoryRankingChart,
  InventoryShareChart,
} from "../InventoryCharts";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { getInventoryDashboardData } from "../lib/dashboard";
import { formatHumanInventoryQuantity } from "@/lib/inventory/units";
import {
  ClipboardIcon,
  AlertIcon,
  PlusIcon,
  ChartLineIcon,
  StoreIcon,
  PackageIcon,
} from "@/components/ui/icons";
import PageTabs from "@/components/ui/PageTabs";
import { getAccessibleBranchIds, getCurrentUser, requireModuleAccess } from "@/lib/auth";
import { canAccessModule, isInventoryCountCaptureRole } from "@/lib/permission-modules";
import {
  formatBusinessDate,
} from "@/lib/dateTime";

const money = (value: number) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(value);

const formatDate = (value: Date) =>
  formatBusinessDate(value, { day: "2-digit", month: "short" });

const entryTypeLabels: Record<string, string> = {
  COMPRA: "Compra",
  TRASPASO: "Traspaso",
  AJUSTE: "Ajuste",
};

const quickActions = [
  {
    label: "Auditoría y conciliación",
    href: "/administration/audit/conciliacion",
    permissionKey: "/administration/audit/conciliacion",
    adminOnly: true,
  },
  {
    label: "Dashboard de conteos semanales",
    href: "/administration/inventory/branch-counts/statistics",
    permissionKey: "/administration/inventory/branch-counts/statistics",
    adminOnly: true,
  },
  { label: "Nueva entrada", href: "/administration/inventory/branch-entries", permissionKey: "/administration/inventory/branch-entries" },
  { label: "Entrada semanal", href: "/administration/inventory/branch-entries/weekly", permissionKey: "/administration/inventory/branch-entries" },
  {
    label: "Nuevo traspaso",
    href: "/administration/inventory/sucursales/traspasos",
    permissionKey: "/administration/inventory/sucursales/traspasos",
  },
  {
    label: "Nuevo conteo semanal",
    href: "/administration/inventory/branch-counts/new?type=WEEKLY",
    permissionKey: "/administration/inventory/branch-counts",
    captureRoleOnly: true,
  },
  {
    label: "Nuevo conteo mensual",
    href: "/administration/inventory/branch-counts/new?type=MONTHLY",
    permissionKey: "/administration/inventory/branch-counts",
    captureRoleOnly: true,
  },
];

export default async function SucursalesInventoryPage() {
  await requireModuleAccess("/administration/inventory/sucursales");
  const user = await getCurrentUser();
  const allowedBranchIds = await getAccessibleBranchIds();
  const permissionRows = user?.role === "ADMIN" ? [] : await prisma.modulePermission.findMany({
    where: { userId: user?.id ?? "" },
    select: { moduleKey: true },
  });
  const permissionKeys = new Set(permissionRows.map((permission) => permission.moduleKey));
  const visibleQuickActions = quickActions.filter(
    (action) => action.adminOnly
      ? user?.role === "ADMIN"
      : action.captureRoleOnly
        ? Boolean(user && (action.href.endsWith("MONTHLY")
          ? isInventoryCountCaptureRole(user.role)
          : canAccessModule(user.role, [...permissionKeys], action.permissionKey)))
        : user?.role === "ADMIN" || permissionKeys.has(action.permissionKey),
  );
  const branchFilter = allowedBranchIds === null ? {} : { branchId: { in: allowedBranchIds } };

  const [products, recentEntries, dashboard] = await Promise.all([
    prisma.inventoryProduct.findMany({
      where: { isActive: true, archivedAt: null, trackStock: true },
      select: { id: true, name: true, unit: true, category: true, unitCost: true, minimumStock: true },
    }),
    prisma.inventoryEntry.findMany({
      where: branchFilter,
      orderBy: { entryDate: "desc" },
      take: 12,
      include: { product: true, branch: true },
    }),
    getInventoryDashboardData(allowedBranchIds),
  ]);

  const unpricedConsumables = products.filter((product) =>
    (product.unitCost === null || Number(product.unitCost) <= 0) &&
    !["Equipo de stand", "Herramientas", "Trastes"].includes(product.category),
  );
  const matrix = await computeStockMatrix(products.map((p) => p.id), allowedBranchIds);

  const lowStockProducts = products
    .map((product) => ({
      ...product,
      stock: totalStockByProduct(matrix, product.id),
    }))
    .filter(
      (product) =>
        Number(product.minimumStock) > 0 &&
        product.stock < Number(product.minimumStock)
    )
    .sort((a, b) => a.stock - b.stock);

  const control = dashboard.analytics;
  const weekly = dashboard.weeklyAnalytics;
  const mostConsumedProduct = control.topProducts[0] ?? null;
  const mostConsumedProductWeekly = weekly.topProducts[0] ?? null;
  const mostActiveBranch = [...control.branches].sort((a, b) => b.consumedCost - a.consumedCost)[0] ?? null;
  const mostActiveBranchWeekly = [...weekly.branches].sort((a, b) => b.consumedCost - a.consumedCost)[0] ?? null;
  const mostWastefulBranch = [...control.branches].sort((a, b) => b.wasteCost - a.wasteCost)[0] ?? null;
  const mostMismatchedBranch = [...control.branches].sort((a, b) => b.mismatches - a.mismatches)[0] ?? null;
  const mismatchProducts = [...control.topProducts]
    .filter((product) => product.mismatches > 0)
    .sort((a, b) => b.mismatches - a.mismatches)
    .slice(0, 12);
  const branchComparison = [...control.branches]
    .filter((branch) => branch.consumedCost > 0 || branch.wasteCost > 0 || branch.mismatches > 0)
    .sort((a, b) => Math.max(b.consumedCost, b.wasteCost) - Math.max(a.consumedCost, a.wasteCost))
    .slice(0, 10)
    .map((branch) => ({
      name: branch.name,
      consumed: Math.round(branch.consumedCost * 10) / 10,
      waste: Math.round(branch.wasteCost * 10) / 10,
      mismatchUnits: branch.mismatches,
    }));
  const weeklyBranchById = new Map(weekly.branches.map((branch) => [branch.id, branch]));
  const branchPeriodComparison = control.branches
    .map((branch) => ({
      name: branch.name,
      weekly: Math.round((weeklyBranchById.get(branch.id)?.consumedCost ?? 0) * 10) / 10,
      monthly: Math.round(branch.consumedCost * 10) / 10,
    }))
    .filter((branch) => branch.weekly > 0 || branch.monthly > 0)
    .sort((a, b) => b.monthly - a.monthly)
    .slice(0, 10);
  const productPeriodById = new Map<string, { name: string; weekly: number; monthly: number; unit: string }>();
  for (const product of weekly.topProducts) {
    productPeriodById.set(product.id, { name: product.name, weekly: product.cost, monthly: 0, unit: product.baseUnit });
  }
  for (const product of control.topProducts) {
    const current = productPeriodById.get(product.id);
    productPeriodById.set(product.id, {
      name: product.name,
      weekly: current?.weekly ?? 0,
      monthly: product.cost,
      unit: product.baseUnit,
    });
  }
  const productPeriodComparison = Array.from(productPeriodById.values())
    .filter((product) => product.weekly > 0 || product.monthly > 0)
    .sort((a, b) => b.monthly - a.monthly)
    .slice(0, 10)
    .map(({ name, weekly: weeklyConsumed, monthly: monthlyConsumed }) => ({
      name,
      weekly: Math.round(weeklyConsumed * 10) / 10,
      monthly: Math.round(monthlyConsumed * 10) / 10,
    }));
  const productPeriodRows = Array.from(productPeriodById.values())
    .filter((product) => product.weekly > 0 || product.monthly > 0)
    .sort((a, b) => b.monthly - a.monthly)
    .slice(0, 12);
  const negativeRows = dashboard.negativeLegacy.slice(0, 20);
  const negativeByBranch = Array.from(
    dashboard.negativeLegacy.reduce((map, row) => {
      const current = map.get(row.branchId) ?? { branchName: row.branchName, count: 0 };
      current.count += 1;
      map.set(row.branchId, current);
      return map;
    }, new Map<string, { branchName: string; count: number }>()),
  ).map(([branchId, value]) => ({ branchId, ...value })).sort((a, b) => b.count - a.count);
  const countAttentionRows = dashboard.recentDifferences.slice(0, 6);

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-on-surface sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl space-y-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Link
              href="/administration/inventory"
              className="mb-2 inline-block text-sm font-semibold text-on-surface-variant hover:text-on-surface"
            >
              ← Inventario
            </Link>
            <h1 className="text-3xl font-bold sm:text-4xl">
              Inventario de sucursales
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-on-surface-variant sm:text-base">
              Stock por sucursal, movimientos y conteos semanales.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {visibleQuickActions.map((action) => (
              <Link
                key={action.href}
                href={action.href}
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-on-primary transition duration-150 ease-out hover:scale-[1.04] hover:opacity-90 active:scale-[0.97]"
              >
                <PlusIcon className="h-4 w-4" />
                {action.label}
              </Link>
            ))}
          </div>
        </div>

        {unpricedConsumables.length > 0 && (
          <section className="rounded-2xl border border-secondary/40 bg-surface-container p-4 text-sm">
            <h2 className="font-bold text-on-surface">Valorización incompleta: {unpricedConsumables.length} insumos sin costo</h2>
            <p className="mt-1 text-on-surface-variant">
              Los totales de consumo y existencias son estimaciones parciales hasta capturar costos reales.
              No se asignó un costo ficticio ni se cambiaron existencias.
            </p>
            {user?.role === "ADMIN" && (
              <div className="mt-3 flex flex-wrap gap-2">
                {unpricedConsumables.map((product) => (
                  <Link key={product.id} href={`/administration/inventory/products/${product.id}`}
                    className="rounded-lg border border-outline-variant px-3 py-2 font-semibold text-primary hover:bg-surface-container-high">
                    {product.name} · Registrar costo
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}

        {(negativeRows.length > 0 || countAttentionRows.length > 0) && (
          <section aria-labelledby="weekly-count-attention" className="rounded-2xl border border-secondary/35 bg-secondary/10 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <AlertIcon className="h-5 w-5 text-secondary" />
                  <h2 id="weekly-count-attention" className="font-bold text-on-surface">Atención para el conteo semanal</h2>
                </div>
                <p className="mt-1 text-sm text-on-surface-variant">Saldos negativos y diferencias recientes que conviene revisar antes de capturar o surtir.</p>
              </div>
              {user?.role === "ADMIN" && (
                <Link href="/administration/inventory/branch-counts/statistics" className="rounded-lg border border-outline-variant bg-background px-3 py-2 text-sm font-semibold text-on-surface hover:bg-surface-container-high">
                  Ver dashboard de conteos
                </Link>
              )}
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-error/25 bg-error/5 p-4">
                <p className="text-sm font-semibold text-error">Saldos negativos · {dashboard.negativeLegacy.length}</p>
                {negativeRows.length === 0 ? (
                  <p className="mt-2 text-sm text-on-surface-variant">No hay saldos negativos pendientes.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {negativeRows.slice(0, 3).map((row) => (
                      <div key={`${row.branchId}:${row.productId}`} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate"><strong>{row.productName}</strong><span className="text-on-surface-variant"> · {row.branchName}</span></span>
                        <span className="shrink-0 font-semibold text-error">{row.displayQuantity}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-secondary/25 bg-background/60 p-4">
                <p className="text-sm font-semibold text-secondary">Diferencias recientes de conteo · {dashboard.recentDifferences.length}</p>
                {countAttentionRows.length === 0 ? (
                  <p className="mt-2 text-sm text-on-surface-variant">No hay diferencias recientes por revisar.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {countAttentionRows.map((difference) => (
                      <div key={difference.id} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate"><strong>{difference.productName}</strong><span className="text-on-surface-variant"> · {difference.branchName}</span></span>
                        <span className="shrink-0 font-semibold text-secondary">{difference.difference}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        <PageTabs
          tabs={[
            {
              key: "control",
              label: "Control y decisiones",
              icon: <ChartLineIcon className="h-4 w-4" />,
              content: (
                <div className="space-y-6">
                  <div className="flex flex-col gap-1">
                    <p className="text-sm font-semibold text-on-surface">
                      Lectura ejecutiva del inventario
                    </p>
                    <p className="text-sm text-on-surface-variant">
                      Últimos {control.days} días. Sirve para decidir qué surtir, qué revisar y dónde actuar primero.
                    </p>
                  </div>

                  <section className="grid grid-cols-2 gap-4 lg:grid-cols-6">
                    <Card>
                      <CardLabel>Costo del consumo · 30 días</CardLabel>
                      <CardValue>{money(control.totals.consumedCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        valor estimado según presentación comercial
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Costo de mermas · 30 días</CardLabel>
                      <CardValue>{money(control.totals.wasteCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        ajustes negativos registrados
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Diferencias</CardLabel>
                      <CardValue>{control.totals.mismatchCount}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        conteos comparados producto por producto
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Producto más consumido</CardLabel>
                      <p className="mt-1 truncate text-lg font-bold text-on-surface">
                        {mostConsumedProduct?.name ?? "Sin datos"}
                      </p>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        {mostConsumedProduct ? formatHumanInventoryQuantity(mostConsumedProduct.consumed, mostConsumedProduct.baseUnit) : "Todavía no hay salidas"}
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Más consumo</CardLabel>
                      <p className="mt-1 truncate text-lg font-bold text-on-surface">
                        {mostActiveBranch?.name ?? "Sin datos"}
                      </p>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        {mostActiveBranch ? money(mostActiveBranch.consumedCost) : "Todavía no hay salidas"}
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Valor de entradas · 30 días</CardLabel>
                      <CardValue>{money(control.totals.receivedCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        {control.totals.movements} movimientos registrados
                      </p>
                    </Card>
                  </section>

                  <section className="grid grid-cols-2 gap-4 lg:grid-cols-6">
                    <Card>
                      <CardLabel>Costo de consumo · 7 días</CardLabel>
                      <CardValue>{money(weekly.totals.consumedCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        {weekly.totals.movements} movimientos
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Valor de entradas · 7 días</CardLabel>
                      <CardValue>{money(weekly.totals.receivedCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">costo estimado en MXN</p>
                    </Card>
                    <Card>
                      <CardLabel>Costo de mermas · 7 días</CardLabel>
                      <CardValue>{money(weekly.totals.wasteCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">pérdidas registradas</p>
                    </Card>
                    <Card>
                      <CardLabel>Diferencias · 7 días</CardLabel>
                      <CardValue>{weekly.totals.mismatchCount}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">comparaciones por producto; sin sumar ml, g y piezas</p>
                    </Card>
                    <Card>
                      <CardLabel>Producto líder · 7 días</CardLabel>
                      <p className="mt-1 truncate text-lg font-bold text-on-surface">
                        {mostConsumedProductWeekly?.name ?? "Sin datos"}
                      </p>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        {mostConsumedProductWeekly ? formatHumanInventoryQuantity(mostConsumedProductWeekly.consumed, mostConsumedProductWeekly.baseUnit) : "Sin salidas"}
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Sucursal líder · 7 días</CardLabel>
                      <p className="mt-1 truncate text-lg font-bold text-on-surface">
                        {mostActiveBranchWeekly?.name ?? "Sin datos"}
                      </p>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        {mostActiveBranchWeekly ? money(mostActiveBranchWeekly.consumedCost) : "Sin salidas"}
                      </p>
                    </Card>
                  </section>

                  <section className="grid gap-4 lg:grid-cols-2">
                    <Card>
                      <CardLabel>Costo de consumo por sucursal (MXN) · 7 vs 30 días</CardLabel>
                      {branchPeriodComparison.length > 0 ? (
                        <InventoryPeriodComparisonChart data={branchPeriodComparison} money />
                      ) : (
                        <p className="py-12 text-center text-sm text-on-surface-variant">Sin consumo registrado.</p>
                      )}
                    </Card>
                    <Card>
                      <CardLabel>Costo de productos consumidos (MXN) · 7 vs 30 días</CardLabel>
                      {productPeriodComparison.length > 0 ? (
                        <InventoryPeriodComparisonChart data={productPeriodComparison} money />
                      ) : (
                        <p className="py-12 text-center text-sm text-on-surface-variant">Sin consumo registrado.</p>
                      )}
                    </Card>
                  </section>

                  <Card>
                    <CardLabel>Productos con más costo de consumo · 7 y 30 días (MXN)</CardLabel>
                    {productPeriodRows.length === 0 ? (
                      <p className="mt-3 text-sm text-on-surface-variant">No hay consumo registrado en los periodos seleccionados.</p>
                    ) : (
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[620px] text-sm">
                          <thead>
                            <tr className="border-b border-outline-variant text-left text-xs text-outline">
                              <th className="pb-2 font-medium">Producto</th>
                              <th className="pb-2 text-right font-medium">7 días</th>
                              <th className="pb-2 text-right font-medium">30 días</th>
                              <th className="pb-2 text-right font-medium">Unidad</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-outline-variant">
                            {productPeriodRows.map((product) => (
                              <tr key={product.name}>
                                <td className="py-3 font-semibold text-on-surface">{product.name}</td>
                                <td className="py-3 text-right text-secondary">{money(product.weekly)}</td>
                                <td className="py-3 text-right text-on-surface-variant">{money(product.monthly)}</td>
                                <td className="py-3 text-right text-on-surface-variant">{product.unit}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>

                  <section className="grid gap-4 lg:grid-cols-3">
                    <Card>
                      <CardLabel>Valor de movimientos (MXN) · últimos 30 días</CardLabel>
                      <InventoryFlowChart data={control.dailyCost} money />
                    </Card>
                    <Card>
                      <CardLabel>Valor de movimientos (MXN) · últimos 7 días</CardLabel>
                      <InventoryFlowChart data={weekly.dailyCost} money />
                    </Card>
                    <Card>
                      <CardLabel>Tipos de movimiento</CardLabel>
                      {control.movementTypes.length > 0 ? (
                        <InventoryShareChart
                          data={control.movementTypes.map((item) => ({ name: item.name, value: item.movements }))}
                        />
                      ) : (
                        <p className="py-12 text-center text-sm text-on-surface-variant">Sin movimientos en el periodo.</p>
                      )}
                    </Card>
                  </section>

                  <section className="grid gap-4 lg:grid-cols-2">
                    <Card>
                      <CardLabel>Costo de consumo y merma por sucursal (MXN)</CardLabel>
                      {branchComparison.length > 0 ? (
                        <InventoryBranchComparisonChart data={branchComparison} money />
                      ) : (
                        <p className="py-12 text-center text-sm text-on-surface-variant">Sin datos de sucursales en el periodo.</p>
                      )}
                    </Card>
                    <Card>
                      <CardLabel>Productos con mayor costo de consumo</CardLabel>
                      {control.topProducts.length > 0 ? (
                        <InventoryRankingChart
                          data={control.topProducts.slice(0, 8).map((item) => ({ name: item.name, value: Math.round(item.cost * 10) / 10 }))}
                          valueLabel="Costo de consumo (MXN)"
                          money
                        />
                      ) : (
                        <p className="py-12 text-center text-sm text-on-surface-variant">Sin consumo registrado.</p>
                      )}
                    </Card>
                  </section>

                  <section className="grid gap-4 lg:grid-cols-3">
                    <Card>
                      <CardLabel>Sucursal con más merma</CardLabel>
                      <p className="mt-3 text-lg font-bold text-on-surface">{mostWastefulBranch?.name ?? "Sin datos"}</p>
                      <p className="mt-1 text-sm text-on-surface-variant">
                        {mostWastefulBranch ? money(mostWastefulBranch.wasteCost) : "Sin mermas registradas"}
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Sucursal con más diferencias</CardLabel>
                      <p className="mt-3 text-lg font-bold text-on-surface">{mostMismatchedBranch?.name ?? "Sin datos"}</p>
                      <p className="mt-1 text-sm text-on-surface-variant">
                        {mostMismatchedBranch ? `${mostMismatchedBranch.mismatches} renglones con diferencia` : "Sin diferencias registradas"}
                      </p>
                    </Card>
                    <Card>
                      <CardLabel>Inventario valorizado por sucursal</CardLabel>
                      <div className="mt-3 space-y-2 text-sm">
                        {control.branches.slice(0, 5).map((branch) => (
                          <div key={branch.id} className="flex items-center justify-between gap-3">
                            <span className="truncate text-on-surface">{branch.name}</span>
                            <span className="shrink-0 font-semibold text-on-surface-variant">{new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(branch.currentStockValue)}</span>
                          </div>
                        ))}
                      </div>
                    </Card>
                  </section>

                  <section className="grid gap-4 lg:grid-cols-2">
                    <Card>
                      <CardLabel>Consumo por sucursal · semanal y mensual</CardLabel>
                      {control.branches.length === 0 ? (
                        <p className="mt-3 text-sm text-on-surface-variant">No hay sucursales visibles.</p>
                      ) : (
                        <div className="mt-2 overflow-x-auto">
                          <table className="w-full min-w-[860px] text-sm">
                            <thead>
                              <tr className="border-b border-outline-variant text-left text-xs text-outline">
                                <th className="pb-2 font-medium">Sucursal</th>
                                <th className="pb-2 text-right font-medium">7 días</th>
                                <th className="pb-2 text-right font-medium">30 días</th>
                                <th className="pb-2 text-right font-medium">Costo</th>
                                <th className="pb-2 text-right font-medium">Merma</th>
                                <th className="pb-2 text-right font-medium">Diferencias</th>
                                <th className="pb-2 text-right font-medium">Bajo mínimo</th>
                                <th className="pb-2 text-right font-medium">Negativos</th>
                                <th className="pb-2 text-right font-medium">Stock $</th>
                                <th className="pb-2 text-right font-medium">Movimientos</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-outline-variant">
                              {control.branches.map((branch, index) => (
                                <tr key={branch.id}>
                                  <td className="py-3 font-semibold text-on-surface">
                                    <span className="mr-2 text-xs text-outline">#{index + 1}</span>{branch.name}
                                  </td>
                                  <td className="py-3 text-right text-secondary">{money(weeklyBranchById.get(branch.id)?.consumedCost ?? 0)}</td>
                                  <td className="py-3 text-right text-on-surface-variant">{money(branch.consumedCost)}</td>
                                  <td className="py-3 text-right text-on-surface-variant">{new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(branch.consumedCost)}</td>
                                  <td className="py-3 text-right text-error">{money(branch.wasteCost)}</td>
                                  <td className="py-3 text-right text-secondary">{branch.mismatches} renglones</td>
                                  <td className="py-3 text-right text-on-surface-variant">{branch.lowStockCount}</td>
                                  <td className="py-3 text-right text-error">{branch.negativeProductCount}</td>
                                  <td className="py-3 text-right text-on-surface-variant">{new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(branch.currentStockValue)}</td>
                                  <td className="py-3 text-right text-on-surface-variant">{branch.movements}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Card>

                    <Card>
                      <CardLabel>Existencias negativas detectadas</CardLabel>
                      <p className="mt-1 text-xs text-on-surface-variant">
                        Revisa primero estas filas: representan saldos históricos sin una existencia V2 que los respalde.
                      </p>
                      {negativeByBranch[0] && (
                        <p className="mt-3 text-sm font-semibold text-error">
                          Más incidencias: {negativeByBranch[0].branchName} ({negativeByBranch[0].count})
                        </p>
                      )}
                      {negativeRows.length === 0 ? (
                        <p className="mt-4 text-sm text-on-surface-variant">No hay negativos históricos detectados.</p>
                      ) : (
                        <div className="mt-3 space-y-3">
                          {negativeRows.map((row) => (
                            <div key={`${row.branchId}:${row.productId}`} className="flex items-center justify-between gap-4 rounded-xl border border-error/20 bg-error/5 px-3 py-2">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-on-surface">{row.productName}</p>
                                <p className="truncate text-xs text-on-surface-variant">{row.branchName}</p>
                              </div>
                              <span className="shrink-0 font-bold text-error">{row.displayQuantity}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  </section>

                  <section className="grid gap-4 lg:grid-cols-3">
                    <Card>
                      <CardLabel>Alertas de reposición</CardLabel>
                      <p className={`mt-1 text-3xl font-bold ${control.totals.lowStockCount > 0 ? "text-error" : "text-on-surface"}`}>
                        {control.totals.lowStockCount}
                      </p>
                      <p className="mt-1 text-xs text-on-surface-variant">productos bajo mínimo · {control.totals.outOfStockCount} agotados</p>
                    </Card>
                    <Card>
                      <CardLabel>Diferencias de conteo recientes</CardLabel>
                      <p className={`mt-1 text-3xl font-bold ${dashboard.recentDifferences.length > 0 ? "text-secondary" : "text-on-surface"}`}>
                        {dashboard.recentDifferences.length}
                      </p>
                      <p className="mt-1 text-xs text-on-surface-variant">declaraciones con diferencia contra lo esperado</p>
                    </Card>
                    <Card>
                      <CardLabel>Configuración pendiente</CardLabel>
                      <p className={`mt-1 text-3xl font-bold ${dashboard.incompletePresentations.length > 0 ? "text-secondary" : "text-on-surface"}`}>
                        {dashboard.incompletePresentations.length}
                      </p>
                      <p className="mt-1 text-xs text-on-surface-variant">productos sin conversión comercial completa</p>
                    </Card>
                  </section>

                  {dashboard.recentDifferences.length > 0 && (
                    <Card>
                      <CardLabel>Últimas diferencias de conteo</CardLabel>
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[720px] text-sm">
                          <thead>
                            <tr className="border-b border-outline-variant text-left text-xs text-outline">
                              <th className="pb-2 font-medium">Sucursal</th>
                              <th className="pb-2 font-medium">Producto</th>
                              <th className="pb-2 text-right font-medium">Esperado</th>
                              <th className="pb-2 text-right font-medium">Declarado</th>
                              <th className="pb-2 text-right font-medium">Diferencia</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-outline-variant">
                            {dashboard.recentDifferences.slice(0, 12).map((difference) => (
                              <tr key={difference.id}>
                                <td className="py-3 text-on-surface-variant">{difference.branchName}</td>
                                <td className="py-3 font-semibold text-on-surface">{difference.productName}</td>
                                <td className="py-3 text-right text-on-surface-variant">{difference.expected}</td>
                                <td className="py-3 text-right text-on-surface-variant">{difference.declared}</td>
                                <td className={`py-3 text-right font-bold ${difference.difference.startsWith("-") ? "text-error" : "text-secondary"}`}>{difference.difference}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  )}

                  {mismatchProducts.length > 0 && (
                    <Card>
                      <CardLabel>Productos que no coinciden en los conteos del periodo</CardLabel>
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[560px] text-sm">
                          <thead>
                            <tr className="border-b border-outline-variant text-left text-xs text-outline">
                              <th className="pb-2 font-medium">Producto</th>
                              <th className="pb-2 text-right font-medium">Conteos con diferencia</th>
                              <th className="pb-2 text-right font-medium">Diferencia física</th>
                              <th className="pb-2 text-right font-medium">Consumo del mes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-outline-variant">
                            {mismatchProducts.map((product) => (
                              <tr key={product.id}>
                                <td className="py-3 font-semibold text-on-surface">{product.name}</td>
                                <td className="py-3 text-right text-secondary">{product.mismatches}</td>
                                <td className="py-3 text-right text-secondary">{formatHumanInventoryQuantity(product.mismatchUnits, product.baseUnit)}</td>
                                <td className="py-3 text-right text-on-surface-variant">{formatHumanInventoryQuantity(product.consumed, product.baseUnit)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  )}

                  <div className="flex flex-wrap gap-3">
                    <Link href="/administration/inventory/sucursales/stock" className="inline-flex items-center gap-2 rounded-xl border border-outline-variant bg-surface-container px-4 py-2.5 text-sm font-semibold text-on-surface transition hover:border-primary/40">
                      <StoreIcon className="h-4 w-4" /> Ver stock por sucursal
                    </Link>
                    <Link href="/administration/inventory/branch-counts" className="inline-flex items-center gap-2 rounded-xl border border-outline-variant bg-surface-container px-4 py-2.5 text-sm font-semibold text-on-surface transition hover:border-primary/40">
                      <PackageIcon className="h-4 w-4" /> Revisar conteos
                    </Link>
                  </div>
                </div>
              ),
            },
            {
              key: "resumen",
              label: "Resumen",
              icon: <ChartLineIcon className="h-4 w-4" />,
              content: (
                <>
                  <section className="grid gap-5 lg:grid-cols-2">
                    <div className="rounded-2xl border border-outline-variant bg-surface-container p-5">
                      <h2 className="mb-4 text-sm font-semibold text-on-surface-variant">
                        Valor de entradas y salidas · últimos 30 días (MXN)
                      </h2>
                      <InventoryFlowChart data={control.dailyCost} money />
                    </div>

                    <div className="rounded-2xl border border-outline-variant bg-surface-container p-5">
                      <h2 className="mb-4 text-sm font-semibold text-on-surface-variant">
                        Valor de entradas y salidas · últimos 7 días (MXN)
                      </h2>
                      <InventoryFlowChart data={weekly.dailyCost} money />
                    </div>
                  </section>

                  <section className="mt-5 grid gap-5 lg:grid-cols-2">
                    <div className="rounded-2xl border border-outline-variant bg-surface-container p-5">
                      <h2 className="mb-4 text-sm font-semibold text-on-surface-variant">
                        Costo de consumo por sucursal (MXN) · semanal vs mensual
                      </h2>
                      <InventoryPeriodComparisonChart data={branchPeriodComparison} money />
                    </div>

                    <div className="rounded-2xl border border-outline-variant bg-surface-container p-5">
                      <h2 className="mb-4 text-sm font-semibold text-on-surface-variant">
                        Costo de productos consumidos (MXN) · semanal vs mensual
                      </h2>
                      <InventoryPeriodComparisonChart data={productPeriodComparison} money />
                    </div>
                  </section>

                  <section className="mt-5 grid gap-4 grid-cols-2 lg:grid-cols-4">
                    <Card>
                      <CardLabel>Costo de consumo semanal</CardLabel>
                      <CardValue>{money(weekly.totals.consumedCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">MXN en 7 días</p>
                    </Card>
                    <Card>
                      <CardLabel>Costo de consumo mensual</CardLabel>
                      <CardValue>{money(control.totals.consumedCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">MXN en 30 días</p>
                    </Card>
                    <Card>
                      <CardLabel>Costo de merma semanal</CardLabel>
                      <CardValue>{money(weekly.totals.wasteCost)}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">MXN estimados</p>
                    </Card>
                    <Card>
                      <CardLabel>Diferencias mensuales</CardLabel>
                      <CardValue>{control.totals.mismatchCount}</CardValue>
                      <p className="mt-1 text-xs text-on-surface-variant">en declaraciones de conteo</p>
                    </Card>
                  </section>

                  <section className="mt-5">

                    <div className="rounded-2xl border border-outline-variant bg-surface-container p-5">
                      <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold text-on-surface-variant">
                        <AlertIcon className="h-4 w-4 text-error" />
                        Alertas de stock bajo
                      </h2>

                      {lowStockProducts.length === 0 && (
                        <p className="text-sm text-on-surface-variant">
                          Ningún insumo está por debajo de su mínimo.
                        </p>
                      )}

                      <div className="space-y-3">
                        {lowStockProducts.slice(0, 8).map((product) => (
                          <div
                            key={product.id}
                            className="flex items-center justify-between text-sm"
                          >
                            <span className="text-on-surface">
                              {product.name}
                            </span>
                            <span className="text-error">
                              {product.stock.toFixed(1)} / min{" "}
                              {Number(product.minimumStock)} {product.unit}
                            </span>
                          </div>
                        ))}
                      </div>

                      {lowStockProducts.length > 0 && (
                        <Link
                          href="/administration/inventory/sucursales/stock"
                          className="mt-4 inline-block text-sm font-semibold text-on-surface-variant hover:text-on-surface"
                        >
                          Ver stock completo →
                        </Link>
                      )}
                    </div>
                  </section>
                </>
              ),
            },
            {
              key: "movimientos",
              label: "Movimientos",
              icon: <ClipboardIcon className="h-4 w-4" />,
              content: (
                <>
                  <section className="rounded-2xl border border-outline-variant bg-surface-container">
                    <div className="flex items-center justify-between p-5 pb-0">
                      <h2 className="text-sm font-semibold text-on-surface-variant">
                        Movimientos recientes
                      </h2>
                    </div>

                    <div className="overflow-x-auto p-5">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-on-surface-variant">
                            <th className="px-2 py-2">Fecha</th>
                            <th className="px-2 py-2">Tipo</th>
                            <th className="px-2 py-2">Producto</th>
                            <th className="px-2 py-2">Sucursal</th>
                            <th className="px-2 py-2 text-right">Cantidad</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recentEntries.length === 0 && (
                            <tr>
                              <td
                                colSpan={5}
                                className="px-2 py-6 text-center text-on-surface-variant"
                              >
                                Aún no hay movimientos registrados.
                              </td>
                            </tr>
                          )}
                          {recentEntries.map((entry) => {
                            const quantity = Number(entry.quantity);
                            const productName = entry.product?.name ?? "Producto no disponible";
                            const productUnit = entry.product?.unit ?? "";
                            const branchName = entry.branch?.name ?? "Sucursal no disponible";
                            return (
                              <tr
                                key={entry.id}
                                className="border-t border-outline-variant last:border-0 hover:bg-surface-container-high/50"
                              >
                                <td className="px-2 py-3">
                                  {formatDate(new Date(entry.entryDate))}
                                </td>
                                <td className="px-2 py-3">
                                  {entryTypeLabels[entry.type] ?? entry.type}
                                </td>
                                <td className="px-2 py-3">
                                  {productName}
                                </td>
                                <td className="px-2 py-3">
                                  {branchName}
                                </td>
                                <td
                                  className={`px-2 py-3 text-right ${
                                    quantity < 0
                                      ? "text-error"
                                      : "text-on-surface"
                                  }`}
                                >
                                  {quantity > 0 ? "+" : ""}
                                  {quantity} {productUnit}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              ),
            },
          ]}
        />
      </div>
    </main>
  );
}
