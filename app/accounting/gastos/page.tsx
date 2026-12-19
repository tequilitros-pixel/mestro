import Link from "next/link";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { prisma } from "@/lib/prisma";
import { formatDateOnly, parseDateOnly, todayDateOnly } from "@/lib/dateOnly";
import { methodLabel, formatPaymentMoney } from "@/lib/accounting";
import {
  accountingPeriodDescription,
  accountingSectionHrefs,
  loadAccountingSectionContext,
  singleParam,
  type AccountingSearchParams,
} from "@/lib/accounting/sectionContext";
import {
  AccountingBranchTabs,
  AccountingPeriodControls,
  AccountingSectionHeader,
} from "@/components/accounting/AccountingSectionChrome";
import { PaymentForm, VoidPaymentForm } from "../PaymentForm";

export const dynamic = "force-dynamic";

const money = formatPaymentMoney;
const control =
  "mt-1 w-full rounded-xl border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface";

// Sección Gastos (C1): el registro de pagos contables que antes era la vista
// principal de /accounting. Mismas consultas y mismos totales; solo cambia
// la ruta y que la sucursal/periodo se eligen dentro de la página.
export default async function AccountingExpensesPage({
  searchParams,
}: {
  searchParams: Promise<AccountingSearchParams>;
}) {
  const query = await searchParams;
  const context = await loadAccountingSectionContext(query);
  const { user, branches, period, anchor, from, to, branchId, selectedBranch } =
    context;
  const status = singleParam(query.status) === "voided" ? "voided" : "active";
  const pageInput = Number(singleParam(query.page));
  const currentPage =
    Number.isInteger(pageInput) && pageInput > 0
      ? Math.min(pageInput, 10000)
      : 1;

  const categories = await prisma.financialMovementCategory.findMany({
    where: { direction: "EXPENSE", scope: { in: ["ACCOUNTING", "BOTH"] } },
    select: {
      id: true,
      name: true,
      isActive: true,
      requiresReason: true,
      requiresReceipt: true,
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  const requestedCategory = singleParam(query.category);
  const category = categories.some((item) => item.id === requestedCategory)
    ? requestedCategory
    : "";
  const scopedBranchIds = branches.map((branch) => branch.id);
  const scope: Prisma.AccountingPaymentWhereInput = {
    branchId: branchId || { in: scopedBranchIds },
    paymentDate: { gte: parseDateOnly(from), lte: parseDateOnly(to) },
    ...(category ? { categoryId: category } : {}),
  };
  const activeWhere: Prisma.AccountingPaymentWhereInput = {
    ...scope,
    voidedAt: null,
  };
  const listWhere: Prisma.AccountingPaymentWhereInput = {
    ...scope,
    voidedAt: status === "active" ? null : { not: null },
  };

  const [summary, byBranch, byCategory, byDate, payments, paymentCount] =
    await Promise.all([
      prisma.accountingPayment.aggregate({
        where: activeWhere,
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.accountingPayment.groupBy({
        by: ["branchId"],
        where: activeWhere,
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.accountingPayment.groupBy({
        by: ["categoryNameSnapshot"],
        where: activeWhere,
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.accountingPayment.groupBy({
        by: ["paymentDate"],
        where: activeWhere,
        _sum: { amount: true },
      }),
      prisma.accountingPayment.findMany({
        where: listWhere,
        select: {
          id: true,
          paymentDate: true,
          branchNameSnapshot: true,
          categoryNameSnapshot: true,
          concept: true,
          payee: true,
          amount: true,
          method: true,
          reference: true,
          receiptUrl: true,
          notes: true,
          createdAt: true,
          createdBy: { select: { name: true } },
          voidedAt: true,
          voidReason: true,
          voidedBy: { select: { name: true } },
        },
        orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
        skip: (currentPage - 1) * 50,
        take: 50,
      }),
      prisma.accountingPayment.count({ where: listWhere }),
    ]);

  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));
  const branchTotals = byBranch
    .map((item) => ({
      id: item.branchId,
      name: branchNames.get(item.branchId) ?? "Sucursal anterior",
      amount: item._sum.amount ?? new Prisma.Decimal(0),
      count: item._count._all,
    }))
    .sort((a, b) => b.amount.comparedTo(a.amount));
  const categoryTotals = byCategory
    .map((item) => ({
      name: item.categoryNameSnapshot,
      amount: item._sum.amount ?? new Prisma.Decimal(0),
      count: item._count._all,
    }))
    .sort((a, b) => b.amount.comparedTo(a.amount));
  const trend = new Map<string, Prisma.Decimal>();
  for (const item of byDate) {
    const day = formatDateOnly(item.paymentDate);
    const key = period === "year" ? day.slice(0, 7) : day;
    trend.set(key, (trend.get(key) ?? new Prisma.Decimal(0)).plus(item._sum.amount ?? 0));
  }

  const hrefs = accountingSectionHrefs("/accounting/gastos", context, {
    ...(category ? { category } : {}),
    ...(status === "voided" ? { status } : {}),
  });
  const statusHref = (nextStatus: "active" | "voided") =>
    `/accounting/gastos?${new URLSearchParams({
      period,
      date: anchor,
      ...(branchId ? { branch: branchId } : {}),
      ...(category ? { category } : {}),
      ...(nextStatus === "voided" ? { status: "voided" } : {}),
    })}`;

  return (
    <main className="page-frame mx-auto max-w-7xl space-y-6 text-on-surface">
      <AccountingSectionHeader
        title="Gastos"
        subtitle={
          selectedBranch
            ? `Pagos registrados de ${selectedBranch.name}: cuánto se pagó, en qué y a quién.`
            : "Pagos registrados por sucursal: cuánto se pagó, en qué y a quién."
        }
        showCategoriesLink
      />
      <AccountingBranchTabs
        branches={branches}
        branchId={branchId}
        hrefFor={hrefs.branchHref}
      />
      <AccountingPeriodControls
        period={period}
        anchor={anchor}
        periodDescription={accountingPeriodDescription(period, anchor, from, to)}
        from={from}
        to={to}
        hrefs={hrefs}
        formHidden={[
          ...(branchId ? [["branch", branchId] as [string, string]] : []),
          ...(category ? [["category", category] as [string, string]] : []),
          ...(status === "voided"
            ? [["status", status] as [string, string]]
            : []),
        ]}
      />

      <form
        method="get"
        className="grid gap-3 rounded-xl border border-outline-variant bg-surface-container/60 p-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        <input type="hidden" name="period" value={period} />
        <input type="hidden" name="date" value={anchor} />
        {selectedBranch ? (
          <input type="hidden" name="branch" value={selectedBranch.id} />
        ) : (
          <label className="text-xs font-semibold text-on-surface-variant">
            Sucursal
            <select name="branch" defaultValue="" className={control}>
              <option value="">Todas las sucursales</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="text-xs font-semibold text-on-surface-variant">
          Tipo de gasto
          <select name="category" defaultValue={category} className={control}>
            <option value="">Todos los tipos</option>
            {categories.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.isActive ? "" : " (inactiva)"}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button
            type="submit"
            className="w-full rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-on-primary"
          >
            Consultar
          </button>
        </div>
      </form>

      <section aria-label="Resumen de pagos" className="grid gap-3 sm:grid-cols-3">
        <Card highlight>
          <CardLabel>Total pagado</CardLabel>
          <CardValue>{money(summary._sum.amount ?? 0)}</CardValue>
        </Card>
        <Card>
          <CardLabel>Pagos</CardLabel>
          <CardValue>{summary._count._all}</CardValue>
        </Card>
        <Card>
          <CardLabel>Promedio por pago</CardLabel>
          <CardValue>
            {money(
              summary._count._all
                ? (summary._sum.amount ?? new Prisma.Decimal(0)).div(
                    summary._count._all,
                  )
                : 0,
            )}
          </CardValue>
        </Card>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-bold">Por sucursal</h2>
          {branchTotals.length ? (
            <ul className="space-y-2">
              {branchTotals.map((row) => (
                <li
                  key={row.id}
                  className="flex justify-between gap-3 border-b border-outline-variant pb-2 text-sm"
                >
                  <span>
                    {row.name}{" "}
                    <span className="text-on-surface-variant">({row.count})</span>
                  </span>
                  <strong>{money(row.amount)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-on-surface-variant">
              Sin pagos en este periodo.
            </p>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 font-bold">En qué se gastó</h2>
          {categoryTotals.length ? (
            <ul className="space-y-2">
              {categoryTotals.map((row) => (
                <li
                  key={row.name}
                  className="flex justify-between gap-3 border-b border-outline-variant pb-2 text-sm"
                >
                  <span>
                    {row.name}{" "}
                    <span className="text-on-surface-variant">({row.count})</span>
                  </span>
                  <strong>{money(row.amount)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-on-surface-variant">
              Sin pagos en este periodo.
            </p>
          )}
        </Card>
      </div>

      {trend.size > 1 && (
        <Card>
          <h2 className="mb-3 font-bold">
            Evolución {period === "year" ? "mensual" : "diaria"}
          </h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[...trend]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, value]) => (
                <div key={key} className="rounded-lg bg-surface-container-high p-3">
                  <p className="text-xs text-on-surface-variant">{key}</p>
                  <p className="font-semibold">{money(value)}</p>
                </div>
              ))}
          </div>
        </Card>
      )}

      <PaymentForm
        branches={branches.filter((branch) => branch.active)}
        categories={categories.filter((item) => item.isActive)}
        today={todayDateOnly()}
        initialRequestId={randomUUID()}
        initialBranchId={selectedBranch?.active ? selectedBranch.id : ""}
        initialBranchName={selectedBranch?.active ? selectedBranch.name : ""}
        collapsible={Boolean(selectedBranch)}
      />

      <section className="space-y-3" aria-label="Historial de pagos">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold">Historial</h2>
            <p className="text-sm text-on-surface-variant">
              {paymentCount}{" "}
              {status === "voided" ? "pagos anulados" : "pagos vigentes"} en el
              periodo.
            </p>
          </div>
          <div className="flex gap-2 text-sm">
            <Link
              href={statusHref("active")}
              className={
                status === "active"
                  ? "font-bold text-primary"
                  : "text-on-surface-variant underline"
              }
            >
              Vigentes
            </Link>
            <Link
              href={statusHref("voided")}
              className={
                status === "voided"
                  ? "font-bold text-primary"
                  : "text-on-surface-variant underline"
              }
            >
              Anulados
            </Link>
          </div>
        </div>
        {payments.length ? (
          payments.map((payment) => (
            <Card key={payment.id} className="space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{payment.concept}</p>
                  <p className="text-sm text-on-surface-variant">
                    {payment.branchNameSnapshot} · {payment.categoryNameSnapshot}{" "}
                    · {payment.payee}
                  </p>
                </div>
                <strong>{money(payment.amount)}</strong>
              </div>
              <p className="text-xs text-on-surface-variant">
                Pago: {formatDateOnly(payment.paymentDate)} ·{" "}
                {methodLabel(payment.method)}
                {payment.reference ? ` · Ref. ${payment.reference}` : ""} ·
                Registró: {payment.createdBy.name}
              </p>
              {payment.notes && (
                <p className="text-xs text-on-surface-variant">{payment.notes}</p>
              )}
              {payment.receiptUrl && (
                <a
                  href={payment.receiptUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-primary underline"
                >
                  Ver comprobante
                </a>
              )}
              {payment.voidedAt ? (
                <p className="text-xs text-error">
                  Anulado por {payment.voidedBy?.name ?? "administrador"}:{" "}
                  {payment.voidReason}
                </p>
              ) : user.role === "ADMIN" ? (
                <VoidPaymentForm id={payment.id} />
              ) : null}
            </Card>
          ))
        ) : (
          <Card>
            <p className="text-sm text-on-surface-variant">
              No hay pagos {status === "voided" ? "anulados" : "vigentes"} con
              estos filtros.
            </p>
          </Card>
        )}
        {(currentPage > 1 || currentPage * 50 < paymentCount) && (
          <nav
            aria-label="Páginas del historial"
            className="flex justify-between text-sm"
          >
            {currentPage > 1 ? (
              <Link href={hrefs.pageHref(currentPage - 1)} className="underline">
                Anterior
              </Link>
            ) : (
              <span />
            )}
            {currentPage * 50 < paymentCount ? (
              <Link href={hrefs.pageHref(currentPage + 1)} className="underline">
                Siguiente
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </section>
    </main>
  );
}
