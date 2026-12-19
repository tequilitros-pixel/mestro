import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { formatPaymentMoney } from "@/lib/accounting";
import { getBranchInventoryOverview } from "@/lib/accounting/branchInventoryOverview";
import { formatHumanQuantity } from "@/lib/accounting/financialEngine";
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
import { RankingBarChart } from "@/components/pos/SalesCharts";

export const dynamic = "force-dynamic";

const money = formatPaymentMoney;

// Sección Inventario (C1): consumo real vs. teórico por sucursal, antes
// /accounting?view=inventory. Mismo cálculo (branchInventoryOverview).
export default async function AccountingInventoryPage({
  searchParams,
}: {
  searchParams: Promise<AccountingSearchParams>;
}) {
  const query = await searchParams;
  const context = await loadAccountingSectionContext(query);
  const { branches, period, anchor, from, to, branchId, selectedBranch } =
    context;
  const hrefs = accountingSectionHrefs("/accounting/inventario", context);
  const inventoryOverview = selectedBranch
    ? await getBranchInventoryOverview({ branchId: selectedBranch.id, from, to })
    : null;

  return (
    <main className="page-frame mx-auto max-w-7xl space-y-6 text-on-surface">
      <AccountingSectionHeader
        title="Inventario"
        subtitle={
          selectedBranch
            ? `Consumo de inventario registrado contra teórico de ${selectedBranch.name}.`
            : "Consumo de inventario registrado contra teórico por sucursal."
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
      {selectedBranch && inventoryOverview ? <section aria-label={`Inventario de ${selectedBranch.name}`} className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">Inventario</p>
          <h2 className="text-2xl font-bold">Consumo de inventario · {selectedBranch.name}</h2>
          <p className="text-sm text-on-surface-variant">Comparativo entre el consumo registrado y el consumo teórico de las recetas vendidas, de {from} a {to}.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card highlight><CardLabel>Costo de consumo registrado</CardLabel><CardValue>{money(inventoryOverview.actual.cost)}</CardValue><p className="mt-1 text-xs text-on-surface-variant">{inventoryOverview.actual.products} insumo(s) · {inventoryOverview.actual.movements} movimiento(s){inventoryOverview.actual.costKnown ? "" : " · hay costos pendientes"}.</p></Card>
          <Card><CardLabel>Costo teórico por ventas</CardLabel><CardValue>{money(inventoryOverview.theoretical.cost)}</CardValue><p className="mt-1 text-xs text-on-surface-variant">{inventoryOverview.theoretical.sales} venta(s) completada(s){inventoryOverview.theoretical.costKnown ? "" : " · hay costos pendientes"}.</p></Card>
          <Card><CardLabel>Insumos consumidos</CardLabel><CardValue>{inventoryOverview.products.filter((product) => product.actualQuantity > 0).length}</CardValue><p className="mt-1 text-xs text-on-surface-variant">Con consumo registrado por el punto de venta.</p></Card>
          <Card><CardLabel>Insumos en recetas vendidas</CardLabel><CardValue>{inventoryOverview.products.filter((product) => product.theoreticalQuantity > 0).length}</CardValue><p className="mt-1 text-xs text-on-surface-variant">Calculados con las recetas actuales de los productos vendidos.</p></Card>
        </div>
        {inventoryOverview.products.length ? <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card><h3 className="font-bold">Insumos con mayor costo teórico</h3><p className="mt-1 text-sm text-on-surface-variant">Recetas de las ventas completadas del periodo.</p><div className="mt-3"><RankingBarChart data={inventoryOverview.products.filter((product) => product.theoreticalCost > 0).slice(0, 10).map((product) => ({ name: product.name, value: product.theoreticalCost }))} valueLabel="Costo teórico" /></div></Card>
            <Card><h3 className="font-bold">Cómo leer el consumo</h3><div className="mt-3 space-y-3 text-sm text-on-surface-variant"><p><strong className="text-on-surface">Registrado:</strong> salidas y devoluciones que ya están en el libro de inventario.</p><p><strong className="text-on-surface">Teórico:</strong> cantidad que debería consumirse según las recetas actuales y las ventas completadas.</p><p>Los importes convierten el costo de botella, paquete o presentación a ml, g o unidad cuando el consumo usa la unidad base. No modifican existencias.</p></div></Card>
          </div>
          <Card><h3 className="font-bold">Detalle de inventario consumido</h3><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead><tr className="border-b border-outline-variant text-left text-xs text-on-surface-variant"><th className="pb-2 font-medium">Insumo</th><th className="pb-2 text-right font-medium">Registrado</th><th className="pb-2 text-right font-medium">Teórico</th><th className="pb-2 text-right font-medium">Costo registrado</th><th className="pb-2 text-right font-medium">Costo teórico</th></tr></thead><tbody className="divide-y divide-outline-variant">{inventoryOverview.products.map((product) => <tr key={product.id}><td className="py-3"><p className="font-semibold">{product.name}</p><p className="text-xs text-on-surface-variant">{product.category} · {product.code}</p></td><td className="py-3 text-right">{formatHumanQuantity(product.actualQuantity, product.unit)}</td><td className="py-3 text-right">{formatHumanQuantity(product.theoreticalQuantity, product.unit)}</td><td className="py-3 text-right font-semibold">{money(product.actualCost)}{product.actualCostKnown ? "" : "*"}</td><td className="py-3 text-right font-semibold">{money(product.theoreticalCost)}{product.theoreticalCostKnown ? "" : "*"}</td></tr>)}</tbody></table></div>{(!inventoryOverview.actual.costKnown || !inventoryOverview.theoretical.costKnown) && <p className="mt-3 text-xs text-on-surface-variant">* El importe es parcial porque uno o más insumos no tienen costo unitario configurado.</p>}</Card>
        </> : <Card><p className="text-sm text-on-surface-variant">No hay consumo de inventario ni recetas vendidas en {selectedBranch.name} durante este periodo.</p></Card>}
      </section> : (
        <Card>
          <p className="text-sm text-on-surface-variant">
            Elige una sucursal para ver el consumo de su inventario.
          </p>
        </Card>
      )}
    </main>
  );
}
