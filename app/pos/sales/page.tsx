import { redirect } from "next/navigation";
import { getAccessibleBranchIds, getCurrentUserWithAnyModuleAccess } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import SalesDashboardClient from "@/components/pos/SalesDashboardClient";
import { addDaysToDateOnly, businessDayStart, todayDateOnly } from "@/lib/dateOnly";
import {
  getSalesReadScope,
  salesReadScopeFilter,
} from "@/lib/pos/salesReadScope";
import { withRlsContext } from "@/lib/rls";

export default async function PosSalesPage() {
  const user = await getCurrentUserWithAnyModuleAccess(["/pos/sales"]);
  if (!user) redirect("/profile");
  const allowedBranchIds = await getAccessibleBranchIds();
  // Sin permiso de reportes, la carga inicial solo trae el corte abierto
  // propio (o nada), igual que la analítica que pide el cliente después.
  const scopeFilter = salesReadScopeFilter(await getSalesReadScope(user));

  const branches = await prisma.branch.findMany({
    where: {
      active: true,
      ...(allowedBranchIds ? { id: { in: allowedBranchIds } } : {}),
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  const today = todayDateOnly();
  const startOfToday = businessDayStart(today);
  const startOfTomorrow = businessDayStart(addDaysToDateOnly(today, 1));

  const branchFilter = allowedBranchIds ? { in: allowedBranchIds } : undefined;

  const [sales, analyticsSales] = await withRlsContext(user, (tx) => Promise.all([
    tx.posSale.findMany({
      where: {
        branchId: branchFilter,
        createdAt: { gte: startOfToday, lt: startOfTomorrow },
        ...scopeFilter,
      },
      include: {
        branch: { select: { id: true, name: true } },
        soldBy: { select: { id: true, name: true } },
        items: true,
        payments: true,
        cashCut: { select: { id: true, code: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),

    // Carga inicial del dashboard: coincide con el periodo por defecto
    // ("Día" = hoy) de las pestañas visuales. Al cambiar de periodo el
    // cliente vuelve a pedir datos a /api/pos/sales/analytics.
    tx.posSale.findMany({
      where: {
        branchId: branchFilter,
        createdAt: { gte: startOfToday, lt: startOfTomorrow },
        status: "COMPLETADA",
        ...scopeFilter,
      },
      select: {
        id: true,
        code: true,
        total: true,
        createdAt: true,
        branch: { select: { id: true, name: true } },
        soldBy: { select: { id: true, name: true } },
        payments: { select: { method: true, amount: true } },
        items: {
          select: {
            name: true,
            quantity: true,
            lineTotal: true,
            isCustom: true,
            variant: {
              select: {
                product: {
                  select: {
                    id: true,
                    name: true,
                    category: { select: { name: true } },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]));

  return (
    <SalesDashboardClient
      branches={branches}
      analytics={analyticsSales.map((s) => ({
        id: s.id,
        code: s.code,
        total: s.total,
        createdAt: s.createdAt.toISOString(),
        branch: s.branch,
        soldBy: s.soldBy,
        payments: s.payments.map((p) => ({ method: p.method, amount: p.amount })),
        items: s.items.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          lineTotal: i.lineTotal,
          isCustom: i.isCustom,
          productId: i.variant?.product.id ?? null,
          productName: i.variant?.product.name ?? null,
          categoryName: i.variant?.product.category.name ?? null,
        })),
      }))}
      initialSales={sales.map((s) => ({
        id: s.id,
        code: s.code,
        status: s.status,
        subtotal: s.subtotal,
        discountAmount: s.discountAmount,
        total: s.total,
        createdAt: s.createdAt.toISOString(),
        branch: s.branch,
        soldBy: s.soldBy,
        cashCut: s.cashCut,
        items: s.items.map((i) => ({
          id: i.id,
          name: i.name,
          quantity: i.quantity,
          lineTotal: i.lineTotal,
        })),
        payments: s.payments.map((p) => ({ method: p.method, amount: p.amount })),
      }))}
      canCancel={
        user?.role === "ADMIN" || user?.role === "GERENTE" || user?.role === "ENCARGADO"
      }
    />
  );
}
