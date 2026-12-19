import Link from "next/link";
import type { AccountingPeriod } from "@/lib/accounting";
import type {
  AccountingBranchOption,
  AccountingSectionHrefs,
} from "@/lib/accounting/sectionContext";

// Piezas de presentación compartidas por las secciones de Contabilidad (C1):
// encabezado con nombre de sección = nombre de menú, pestañas de sucursal
// dentro de la página y controles de periodo. Reproducen el marcado y las
// clases que tenía la página única anterior.

export function AccountingSectionHeader({
  title,
  subtitle,
  showCategoriesLink = false,
}: {
  title: string;
  subtitle: string;
  showCategoriesLink?: boolean;
}) {
  return (
    <header className="space-y-1">
      <p className="text-xs font-semibold uppercase tracking-widest text-primary">
        Contabilidad
      </p>
      <h1 className="text-3xl font-bold">{title}</h1>
      <p className="text-sm text-on-surface-variant">{subtitle}</p>
      {showCategoriesLink && (
        <Link
          href="/accounting/categorias"
          className="inline-block text-sm font-semibold text-primary underline"
        >
          Administrar tipos de gasto
        </Link>
      )}
    </header>
  );
}

export function AccountingBranchTabs({
  branches,
  branchId,
  hrefFor,
}: {
  branches: AccountingBranchOption[];
  branchId: string;
  hrefFor: (branchId: string) => string;
}) {
  return (
    <nav
      aria-label="Contabilidad por sucursal"
      className="overflow-x-auto rounded-xl border border-outline-variant bg-surface-container/60 p-2"
    >
      <div className="flex min-w-max gap-2">
        <Link
          href={hrefFor("")}
          aria-current={!branchId ? "page" : undefined}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${!branchId ? "bg-primary text-on-primary" : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"}`}
        >
          Todas
        </Link>
        {branches.map((branch) => {
          const active = branch.id === branchId;
          return (
            <Link
              key={branch.id}
              href={hrefFor(branch.id)}
              aria-current={active ? "page" : undefined}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${active ? "bg-primary text-on-primary" : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"}`}
            >
              {branch.name}
              {!branch.active && (
                <span className="ml-1 text-xs opacity-70">(inactiva)</span>
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

const PERIOD_OPTIONS = [
  ["day", "Día"],
  ["week", "Semana"],
  ["month", "Mes"],
  ["year", "Año"],
] as const;

export function AccountingPeriodTypeNav({
  period,
  hrefs,
  ariaLabel,
}: {
  period: AccountingPeriod;
  hrefs: AccountingSectionHrefs;
  ariaLabel: string;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="flex flex-wrap items-center gap-2 rounded-xl border border-outline-variant bg-surface-container/60 p-2 text-sm"
    >
      <span className="px-2 font-semibold text-on-surface-variant">
        Ver por:
      </span>
      {PERIOD_OPTIONS.map(([key, label]) => (
        <Link
          key={key}
          href={hrefs.periodTypeHref(key)}
          aria-current={period === key ? "page" : undefined}
          className={`rounded-lg px-4 py-2 font-semibold ${period === key ? "bg-primary text-on-primary" : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

/** Controles de periodo estándar (tipo + anterior/fecha/hoy/siguiente). */
export function AccountingPeriodControls({
  period,
  anchor,
  periodDescription,
  from,
  to,
  hrefs,
  formHidden = [],
}: {
  period: AccountingPeriod;
  anchor: string;
  periodDescription: string;
  from: string;
  to: string;
  hrefs: AccountingSectionHrefs;
  formHidden?: Array<[string, string]>;
}) {
  return (
    <div className="space-y-2">
      <AccountingPeriodTypeNav
        period={period}
        hrefs={hrefs}
        ariaLabel="Periodo a consultar"
      />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-outline-variant bg-surface-container/40 p-2 text-sm">
        <div>
          <p className="font-semibold text-on-surface">{periodDescription}</p>
          <p className="text-xs text-on-surface-variant">
            Del {from} al {to}. Los totales excluyen pagos anulados.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={hrefs.previousPeriodHref}
            className="rounded-lg px-3 py-2 font-semibold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
          >
            ← Anterior
          </Link>
          <form method="get" className="flex items-center gap-2">
            <input type="hidden" name="period" value={period} />
            {formHidden.map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <label className="sr-only" htmlFor="accounting-date">
              Ir a fecha
            </label>
            <input
              id="accounting-date"
              name="date"
              type="date"
              defaultValue={anchor}
              className="rounded-lg border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface"
            />
            <button
              type="submit"
              className="rounded-lg bg-primary px-3 py-2 font-semibold text-on-primary"
            >
              Ir
            </button>
          </form>
          <Link
            href={hrefs.todayHref}
            className="rounded-lg px-3 py-2 font-semibold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
          >
            Hoy
          </Link>
          <Link
            href={hrefs.nextPeriodHref}
            className="rounded-lg px-3 py-2 font-semibold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
          >
            Siguiente →
          </Link>
        </div>
      </div>
    </div>
  );
}

/** Controles de periodo de la sección Nómina (variante que tenía la vista anterior). */
export function AccountingPayrollPeriodControls({
  period,
  anchor,
  periodLabel,
  branchId,
  hrefs,
}: {
  period: AccountingPeriod;
  anchor: string;
  periodLabel: string;
  branchId: string;
  hrefs: AccountingSectionHrefs;
}) {
  return (
    <div className="space-y-2">
      <AccountingPeriodTypeNav
        period={period}
        hrefs={hrefs}
        ariaLabel="Periodo de nómina"
      />
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-outline-variant bg-surface-container/40 p-2 text-sm">
        <Link
          href={hrefs.previousPeriodHref}
          aria-label={`${periodLabel} anterior`}
          className="rounded-lg px-3 py-2 font-semibold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
        >
          ← Anterior
        </Link>
        <form method="get" className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="branch" value={branchId} />
          <input type="hidden" name="period" value={period} />
          <label
            className="font-semibold text-on-surface-variant"
            htmlFor="payroll-date"
          >
            Ir a fecha
          </label>
          <input
            id="payroll-date"
            name="date"
            type="date"
            defaultValue={anchor}
            className="rounded-lg border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface"
          />
          <button
            type="submit"
            className="rounded-lg bg-primary px-3 py-2 font-semibold text-on-primary"
          >
            Ir
          </button>
        </form>
        <Link
          href={hrefs.todayHref}
          className="rounded-lg px-3 py-2 font-semibold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
        >
          Hoy
        </Link>
        <Link
          href={hrefs.nextPeriodHref}
          aria-label={`${periodLabel} siguiente`}
          className="rounded-lg px-3 py-2 font-semibold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
        >
          Siguiente →
        </Link>
      </div>
    </div>
  );
}
