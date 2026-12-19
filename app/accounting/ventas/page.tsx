import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { formatPaymentMoney } from "@/lib/accounting";
import { getBranchSalesOverview } from "@/lib/accounting/branchSalesOverview";
import {
  accountingPeriodDescription,
  accountingSectionHrefs,
  loadAccountingSectionContext,
  type AccountingSearchParams,
} from "@/lib/accounting/sectionContext";
import {
  AccountingBranchTabs,
  AccountingPeriodControls,
  AccountingSectionHeader,
} from "@/components/accounting/AccountingSectionChrome";
import { DailyBranchChart, DistributionPieChart, RankingBarChart } from "@/components/pos/SalesCharts";

export const dynamic = "force-dynamic";

const money = formatPaymentMoney;

// Sección Ventas (C1): ventas por sucursal, antes /accounting?view=sales.
// Mismo cálculo compartido con el tablero de Ventas (branchSalesOverview).
export default async function AccountingSalesPage({
  searchParams,
}: {
  searchParams: Promise<AccountingSearchParams>;
}) {
  const query = await searchParams;
  const context = await loadAccountingSectionContext(query);
  const { branches, period, anchor, from, to, branchId, selectedBranch } =
    context;
  const hrefs = accountingSectionHrefs("/accounting/ventas", context);
  const salesOverview = selectedBranch
    ? await getBranchSalesOverview({ branchId: selectedBranch.id, from, to })
    : null;

  return (
    <main className="page-frame mx-auto max-w-7xl space-y-6 text-on-surface">
      <AccountingSectionHeader
        title="Ventas"
        subtitle={
          selectedBranch
            ? `Ventas completadas de ${selectedBranch.name} en el periodo.`
            : "Ventas completadas por sucursal en el periodo."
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
        formHidden={branchId ? [["branch", branchId]] : []}
      />
      {selectedBranch && salesOverview ? <section aria-label={`Ventas de ${selectedBranch.name}`} className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">Ventas</p>
          <h2 className="text-2xl font-bold">Resumen de ventas · {selectedBranch.name}</h2>
          <p className="text-sm text-on-surface-variant">Ventas completadas entre {from} y {to}, con el mismo criterio del resumen del punto de venta.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card highlight><CardLabel>Total vendido</CardLabel><CardValue>{money(salesOverview.total)}</CardValue><p className="mt-1 text-xs text-on-surface-variant">{salesOverview.saleCount} venta(s) completada(s).</p></Card>
          <Card><CardLabel>Ticket promedio</CardLabel><CardValue>{money(salesOverview.averageTicket)}</CardValue><p className="mt-1 text-xs text-on-surface-variant">Promedio por venta del periodo.</p></Card>
          <Card><CardLabel>Unidades vendidas</CardLabel><CardValue>{salesOverview.units}</CardValue><p className="mt-1 text-xs text-on-surface-variant">Productos de catálogo; no incluye cobros personalizados.</p></Card>
          <Card><CardLabel>Productos diferentes</CardLabel><CardValue>{salesOverview.productCount}</CardValue><p className="mt-1 text-xs text-on-surface-variant">Productos con al menos una unidad vendida.</p></Card>
        </div>
        {salesOverview.saleCount ? <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card><h3 className="font-bold">Ventas por día</h3><p className="mt-1 text-sm text-on-surface-variant">Evolución de ventas completadas en {selectedBranch.name}.</p><div className="mt-3"><DailyBranchChart data={salesOverview.daily.map((point) => ({ label: point.label, [selectedBranch.name]: point.total }))} branchNames={[selectedBranch.name]} /></div></Card>
            <Card><h3 className="font-bold">Tipos de pago</h3><p className="mt-1 text-sm text-on-surface-variant">Importe cobrado por método de pago.</p><div className="mt-3"><DistributionPieChart data={salesOverview.payments.map((payment) => ({ name: payment.label, value: payment.amount }))} /></div></Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card><h3 className="font-bold">Productos más vendidos</h3><p className="mt-1 text-sm text-on-surface-variant">Los primeros diez productos por unidades vendidas.</p><div className="mt-3"><RankingBarChart data={salesOverview.products.slice(0, 10).map((product) => ({ name: product.name, value: product.units }))} valueLabel="Unidades" valueFormat="units" /></div></Card>
            <Card><h3 className="font-bold">Desglose por tipo de pago</h3><div className="mt-3 divide-y divide-outline-variant">{salesOverview.payments.map((payment) => <div key={payment.method} className="flex items-center justify-between gap-3 py-3 text-sm"><span>{payment.label}</span><strong>{money(payment.amount)}</strong></div>)}</div></Card>
          </div>
          <Card><h3 className="font-bold">Productos vendidos</h3><div className="mt-3 divide-y divide-outline-variant">{salesOverview.products.map((product) => <div key={product.key} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"><div><p className="font-semibold">{product.name}</p><p className="text-xs text-on-surface-variant">{product.units} unidad(es)</p></div><strong>{money(product.total)}</strong></div>)}</div></Card>
        </> : <Card><p className="text-sm text-on-surface-variant">No hay ventas completadas en {selectedBranch.name} durante este periodo.</p></Card>}
      </section> : (
        <Card>
          <p className="text-sm text-on-surface-variant">
            Elige una sucursal para ver el resumen de sus ventas.
          </p>
        </Card>
      )}
    </main>
  );
}
