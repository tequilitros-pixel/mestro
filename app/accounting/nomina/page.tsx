import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { formatPaymentMoney } from "@/lib/accounting";
import { getBranchAccountingHistory } from "@/lib/accounting/branchHistory";
import { getBranchPayrollOverview } from "@/lib/accounting/payrollOverview";
import {
  accountingPeriodLabel,
  accountingSectionHrefs,
  loadAccountingSectionContext,
  type AccountingSearchParams,
} from "@/lib/accounting/sectionContext";
import {
  AccountingBranchTabs,
  AccountingPayrollPeriodControls,
  AccountingSectionHeader,
} from "@/components/accounting/AccountingSectionChrome";

export const dynamic = "force-dynamic";

const money = formatPaymentMoney;

function PayrollLineChart({
  title,
  description,
  branchName,
  series,
  total,
}: {
  title: string;
  description: string;
  branchName: string;
  series: Array<{ name: string; color: string; points: Array<{ key: string; label: string; value: number }> }>;
  total: number;
}) {
  const keys = [...new Set(series.flatMap((item) => item.points.map((point) => point.key)))].sort();
  const labels = new Map(series.flatMap((item) => item.points.map((point) => [point.key, point.label] as const)));
  const values = series.flatMap((item) => item.points.map((point) => point.value));
  const maximum = Math.max(...values, 0);
  const hasData = values.some((value) => value > 0);
  const width = 760;
  const height = 280;
  const left = 56;
  const right = 18;
  const top = 20;
  const bottom = 44;
  const chartWidth = width - left - right;
  const chartHeight = height - top - bottom;
  const xFor = (index: number) => keys.length <= 1 ? left + chartWidth / 2 : left + (index / (keys.length - 1)) * chartWidth;
  const yFor = (value: number) => top + chartHeight - (maximum > 0 ? (value / maximum) * chartHeight : 0);
  const pointFor = (point: { key: string; value: number }) => `${xFor(keys.indexOf(point.key))},${yFor(point.value)}`;
  return <Card>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-bold">{title}</h2><p className="text-sm text-on-surface-variant">{description}</p></div>
      <span className="text-xs text-on-surface-variant">Total pagado: {money(total)}</span>
    </div>
    <div className="mt-4 overflow-x-auto pb-1">
      <svg viewBox={`0 0 ${width} ${height}`} className="min-w-[42rem]" role="img" aria-label={`${title} de nómina de ${branchName}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = top + chartHeight - ratio * chartHeight;
          return <g key={ratio}><line x1={left} x2={width - right} y1={y} y2={y} stroke="currentColor" className="text-outline-variant" strokeOpacity="0.45" /><text x={left - 8} y={y + 4} textAnchor="end" fontSize="10" fill="currentColor" className="text-on-surface-variant">{money(maximum * ratio)}</text></g>;
        })}
        <line x1={left} x2={left} y1={top} y2={top + chartHeight} stroke="currentColor" className="text-outline-variant" />
        <line x1={left} x2={width - right} y1={top + chartHeight} y2={top + chartHeight} stroke="currentColor" className="text-outline-variant" />
        {keys.map((key, index) => <text key={key} x={xFor(index)} y={height - 16} textAnchor="middle" fontSize="10" fill="currentColor" className="text-on-surface-variant">{labels.get(key)}</text>)}
        {series.map((item) => <g key={item.name}>
          {item.points.length > 1 && <polyline points={item.points.map(pointFor).join(" ")} fill="none" stroke={item.color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
          {item.points.map((point) => <circle key={`${item.name}-${point.key}`} cx={xFor(keys.indexOf(point.key))} cy={yFor(point.value)} r="4" fill={item.color}><title>{`${item.name} · ${point.label}: ${money(point.value)}`}</title></circle>)}
        </g>)}
      </svg>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-on-surface-variant">{series.map((item) => <span key={item.name} className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />{item.name}</span>)}</div>
    </div>
    {!hasData && <p className="mt-3 text-sm text-on-surface-variant">No hay datos pagados ni presupuesto publicado para mostrar en esta gráfica.</p>}
  </Card>;
}

// Sección Nómina (C1): presupuesto vs. pagado por sucursal, antes
// /accounting?view=payroll. Mismos cálculos (payrollOverview/branchHistory).
export default async function AccountingPayrollPage({
  searchParams,
}: {
  searchParams: Promise<AccountingSearchParams>;
}) {
  const query = await searchParams;
  const context = await loadAccountingSectionContext(query);
  const { branches, period, anchor, from, to, branchId, selectedBranch } =
    context;
  const periodLabel = accountingPeriodLabel(period);
  const hrefs = accountingSectionHrefs("/accounting/nomina", context);

  const [branchHistory, payrollOverview] = await Promise.all([
    selectedBranch
      ? getBranchAccountingHistory({ branchId: selectedBranch.id, from, to })
      : Promise.resolve(null),
    selectedBranch
      ? getBranchPayrollOverview({ branchId: selectedBranch.id, anchor, period })
      : Promise.resolve(null),
  ]);

  const workerTotals = new Map<string, { amount: number; shifts: number; byWeek: Map<string, number> }>();
  for (const row of branchHistory?.payroll ?? []) {
    for (const employee of row.employees) {
      const existing = workerTotals.get(employee.name) ?? { amount: 0, shifts: 0, byWeek: new Map<string, number>() };
      existing.amount += employee.amount;
      existing.shifts += employee.days.reduce((sum, day) => sum + day.shiftCount, 0);
      existing.byWeek.set(row.weekStart, (existing.byWeek.get(row.weekStart) ?? 0) + employee.amount);
      workerTotals.set(employee.name, existing);
    }
  }
  const workerRanking = [...workerTotals].sort(([, a], [, b]) => b.shifts - a.shifts || b.amount - a.amount);
  const workerSeries = workerRanking.slice(0, 6).map(([name, worker], index) => ({
    name,
    color: ["#38bdf8", "#a78bfa", "#f59e0b", "#34d399", "#fb7185", "#facc15"][index] ?? "#38bdf8",
    points: [...worker.byWeek].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => ({ key, label: key.slice(5), value })),
  }));
  const weeklySeries = [
    { name: "Presupuestado", color: "#f59e0b", points: payrollOverview?.periodTrend.map((point) => ({ key: point.key, label: point.label, value: point.budget })) ?? [] },
    { name: "Pagado", color: "#38bdf8", points: payrollOverview?.periodTrend.map((point) => ({ key: point.key, label: point.label, value: point.paid })) ?? [] },
  ];
  const monthlySeries = [
    { name: "Presupuestado", color: "#f59e0b", points: payrollOverview?.monthTrend.map((point) => ({ key: point.key, label: point.label, value: point.budget })) ?? [] },
    { name: "Pagado", color: "#38bdf8", points: payrollOverview?.monthTrend.map((point) => ({ key: point.key, label: point.label, value: point.paid })) ?? [] },
  ];

  return (
    <main className="page-frame mx-auto max-w-7xl space-y-6 text-on-surface">
      <AccountingSectionHeader
        title="Nómina"
        subtitle={
          selectedBranch
            ? `Presupuesto contra pago de nómina de ${selectedBranch.name}.`
            : "Presupuesto contra pago de nómina por sucursal."
        }
        showCategoriesLink
      />
      <AccountingBranchTabs
        branches={branches}
        branchId={branchId}
        hrefFor={hrefs.branchHref}
      />
      {selectedBranch && branchHistory && payrollOverview ? (
        <>
          <AccountingPayrollPeriodControls
            period={period}
            anchor={anchor}
            periodLabel={periodLabel}
            branchId={branchId}
            hrefs={hrefs}
          />
          <section aria-label={`Pago en nómina de ${selectedBranch.name}`} className="space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-primary">Pago en nómina</p>
              <h2 className="text-2xl font-bold">Nómina · {selectedBranch.name}</h2>
              <p className="text-sm text-on-surface-variant">Vista de {periodLabel.toLowerCase()} con el presupuesto publicado del calendario y lo que ya se ha pagado.</p>
            </div>
            {payrollOverview.estimatedPaidEntries > 0 && <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-on-surface-variant">{payrollOverview.estimatedPaidEntries} pago(s) histórico(s) no incluyen importe por turno. Su total pagado se distribuye entre las sucursales según las horas registradas en el snapshot; no se modifica la nómina original.</p>}
            <div className="grid gap-3 sm:grid-cols-3">
              <Card highlight><CardLabel>Presupuesto de la semana</CardLabel><CardValue>{money(payrollOverview.budgetWeek)}</CardValue><p className="mt-1 text-xs text-on-surface-variant">Pagado: {money(payrollOverview.week)} · turnos publicados.</p></Card>
              <Card><CardLabel>Presupuesto del mes</CardLabel><CardValue>{money(payrollOverview.budgetMonth)}</CardValue><p className="mt-1 text-xs text-on-surface-variant">Pagado: {money(payrollOverview.month)} · mes de referencia.</p></Card>
              <Card><CardLabel>Presupuesto del año</CardLabel><CardValue>{money(payrollOverview.budgetYear)}</CardValue><p className="mt-1 text-xs text-on-surface-variant">Pagado: {money(payrollOverview.year)} · año de referencia.</p></Card>
            </div>
            <PayrollLineChart title={`Evolución de nómina · ${periodLabel}`} description={`Presupuesto contra pago real agrupado por ${periodLabel.toLowerCase()} en ${selectedBranch.name}.`} branchName={selectedBranch.name} series={weeklySeries} total={payrollOverview.year} />
            <PayrollLineChart title="Comparativo mensual de nómina" description={`Meses disponibles para ${anchor.slice(0, 4)} en ${selectedBranch.name}; el filtro mensual muestra el mes consultado.`} branchName={selectedBranch.name} series={monthlySeries} total={payrollOverview.year} />
            <PayrollLineChart title="Pago por trabajador" description={`Los trabajadores con más turnos aparecen en las líneas con mayor continuidad. Filtro actual: ${periodLabel.toLowerCase()}.`} branchName={selectedBranch.name} series={workerSeries} total={payrollOverview.year} />
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-bold">Quién ha trabajado más</h2><p className="text-sm text-on-surface-variant">Ranking de turnos y monto asignado dentro del periodo seleccionado.</p></div><span className="text-xs text-on-surface-variant">{workerRanking.length} trabajador(es)</span></div>
              {workerRanking.length ? <ol className="mt-4 space-y-3">{workerRanking.map(([name, worker], index) => <li key={name} className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-container-high p-3 text-sm"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-xs font-bold text-on-primary">{index + 1}</span><span className="min-w-36 flex-1 font-semibold">{name}</span><span className="text-on-surface-variant">{worker.shifts} turno(s)</span><strong>{money(worker.amount)}</strong></li>)}</ol> : <p className="mt-4 text-sm text-on-surface-variant">No hay pagos de nómina en el periodo seleccionado. El presupuesto se calcula con los turnos publicados y las tarifas vigentes.</p>}
            </Card>
          </section>
        </>
      ) : (
        <Card>
          <p className="text-sm text-on-surface-variant">
            Elige una sucursal para ver su presupuesto y pago de nómina.
          </p>
        </Card>
      )}
    </main>
  );
}
