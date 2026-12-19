import { redirect } from "next/navigation";
import {
  getBranchFinancialOverview,
  getMultiBranchFinancialOverview,
} from "@/lib/accounting/financialEngine";
import { legacyAccountingRedirectTarget } from "@/lib/accounting/legacyRoutes";
import {
  accountingPeriodDescription,
  accountingPeriodLabel,
  accountingSectionHrefs,
  loadAccountingSectionContext,
  type AccountingSearchParams,
} from "@/lib/accounting/sectionContext";
import { ExecutiveMultiBranchDashboard } from "@/components/accounting/ExecutiveMultiBranchDashboard";
import { BranchFinancialDashboard } from "@/components/accounting/BranchFinancialDashboard";
import {
  AccountingBranchTabs,
  AccountingPeriodControls,
  AccountingSectionHeader,
} from "@/components/accounting/AccountingSectionChrome";

export const dynamic = "force-dynamic";

// Portada de Contabilidad = sección Resumen (C1). Las demás vistas que antes
// vivían aquí por parámetro `view` ahora tienen ruta propia; las URLs viejas
// se redirigen a su sección conservando sucursal y periodo.
export default async function AccountingPage({
  searchParams,
}: {
  searchParams: Promise<AccountingSearchParams>;
}) {
  const query = await searchParams;
  const legacyTarget = legacyAccountingRedirectTarget(query);
  if (legacyTarget) redirect(legacyTarget);

  const context = await loadAccountingSectionContext(query);
  const { branches, period, anchor, from, to, branchId, selectedBranch } =
    context;
  const scopedBranchIds = branches.map((branch) => branch.id);
  const [multiBranchOverview, branchFinancialOverview] = await Promise.all([
    !selectedBranch
      ? getMultiBranchFinancialOverview({ branchIds: scopedBranchIds, from, to })
      : Promise.resolve(null),
    selectedBranch
      ? getBranchFinancialOverview({ branchId: selectedBranch.id, from, to })
      : Promise.resolve(null),
  ]);
  const hrefs = accountingSectionHrefs("/accounting", context);

  return (
    <main className="page-frame mx-auto max-w-7xl space-y-6 text-on-surface">
      <AccountingSectionHeader
        title="Resumen"
        subtitle={
          selectedBranch
            ? `P&L y desempeño operativo de ${selectedBranch.name}.`
            : "P&L consolidado y desempeño de todas las sucursales."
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
      {!selectedBranch && multiBranchOverview && (
        <ExecutiveMultiBranchDashboard
          overview={multiBranchOverview}
          period={period}
          date={anchor}
        />
      )}
      {selectedBranch && branchFinancialOverview && (
        <BranchFinancialDashboard
          metrics={branchFinancialOverview}
          periodLabel={accountingPeriodLabel(period)}
          from={from}
          to={to}
        />
      )}
    </main>
  );
}
