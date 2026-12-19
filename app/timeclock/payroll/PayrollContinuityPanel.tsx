"use client";

import { useEffect, useState } from "react";
import { Card, CardLabel } from "@/components/ui/Card";
import { AlertIcon, CalendarIcon } from "@/components/ui/icons";
import {
  getPayrollYearContinuity,
  type YearContinuity,
} from "@/app/actions/payroll";
import {
  YEAR_WEEK_STATUS_LABELS,
  type YearWeekStatus,
} from "@/lib/payroll/yearContinuity";
import { parseDateOnly, todayDateOnly } from "@/lib/dateOnly";

const STATUS_TONE: Record<YearWeekStatus, string> = {
  PAGADA: "bg-tertiary-fixed-dim/15 text-tertiary-fixed-dim",
  APROBADA: "bg-primary/15 text-primary",
  REVISION: "bg-secondary/15 text-secondary",
  BORRADOR: "bg-surface-container-high text-on-surface-variant",
  FALTANTE: "bg-error/15 text-error",
  EN_CURSO: "bg-surface-container-high text-on-surface",
  FUTURA: "bg-surface-container text-outline",
};

function formatWeekRange(weekStart: string, weekEnd: string) {
  const start = parseDateOnly(weekStart);
  const end = parseDateOnly(weekEnd);
  const dayMonth = new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return `${dayMonth.format(start)} – ${dayMonth.format(end)}`;
}

/**
 * Continuidad del año (F2, nómina 2027): todas las semanas del año
 * con su estado. Las ya transcurridas sin periodo se marcan FALTANTE
 * para detectar el hueco antes de diciembre, no en la conciliación.
 */
export default function PayrollContinuityPanel() {
  const currentYear = Number(todayDateOnly().slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [data, setData] = useState<YearContinuity | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    getPayrollYearContinuity(year)
      .then((result) => {
        if (cancelled) return;
        if ("error" in result) {
          setError(result.error);
          setData(null);
        } else {
          setError(null);
          setData(result.data);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setError("No fue posible cargar la continuidad del año. Intenta de nuevo.");
        setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [year]);

  const missingWeeks = data?.weeks.filter((week) => week.status === "FALTANTE") ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-2xl border border-outline-variant bg-surface-container p-1.5">
          <button
            type="button"
            onClick={() => setYear((value) => value - 1)}
            className="rounded-xl px-3 py-2 text-sm font-bold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
          >
            ← {year - 1}
          </button>
          <span className="inline-flex items-center gap-2 px-2 text-sm font-bold text-on-surface">
            <CalendarIcon className="h-4 w-4" />
            {year}
          </span>
          <button
            type="button"
            onClick={() => setYear((value) => value + 1)}
            disabled={year >= currentYear + 1}
            className="rounded-xl px-3 py-2 text-sm font-bold text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface disabled:opacity-40"
          >
            {year + 1} →
          </button>
        </div>
        {loading && <span className="text-xs text-on-surface-variant">Cargando...</span>}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-error/40 bg-error/10 p-4 text-sm text-error">
          {error}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Card>
              <CardLabel>Semanas del año</CardLabel>
              <p className="mt-1 text-2xl font-bold text-on-surface">{data.weeks.length}</p>
            </Card>
            <Card>
              <CardLabel>Pagadas</CardLabel>
              <p className="mt-1 text-2xl font-bold text-tertiary-fixed-dim">{data.summary.PAGADA}</p>
            </Card>
            <Card>
              <CardLabel>Con periodo creado</CardLabel>
              <p className="mt-1 text-2xl font-bold text-on-surface">
                {data.summary.PAGADA + data.summary.APROBADA + data.summary.REVISION + data.summary.BORRADOR}
              </p>
              <p className="mt-1 text-xs text-on-surface-variant">
                aprobadas, en revisión o en borrador
              </p>
            </Card>
            <Card>
              <CardLabel>Faltantes</CardLabel>
              <p className={`mt-1 text-2xl font-bold ${data.summary.FALTANTE > 0 ? "text-error" : "text-on-surface"}`}>
                {data.summary.FALTANTE}
              </p>
              <p className="mt-1 text-xs text-on-surface-variant">
                ya transcurrieron y no tienen periodo
              </p>
            </Card>
          </div>

          {missingWeeks.length > 0 && (
            <div role="alert" className="rounded-2xl border border-error/40 bg-error/10 p-4">
              <p className="flex items-center gap-2 text-sm font-bold text-error">
                <AlertIcon className="h-4 w-4 shrink-0" />
                {missingWeeks.length} semana(s) sin periodo de nómina
              </p>
              <p className="mt-1 text-xs text-on-surface-variant">
                Si hubo trabajo en estas semanas, crea su periodo desde Nómina semanal
                antes de que el hueco llegue a la conciliación de fin de año:
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-on-surface">
                {missingWeeks.map((week) => (
                  <li key={week.weekStart}>{formatWeekRange(week.weekStart, week.weekEnd)}</li>
                ))}
              </ul>
            </div>
          )}

          <Card>
            <CardLabel>Semana por semana</CardLabel>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {data.weeks.map((week) => (
                <div
                  key={week.weekStart}
                  className="flex items-center justify-between gap-2 rounded-xl border border-outline-variant/60 px-3 py-2"
                >
                  <span className="text-sm text-on-surface">
                    {formatWeekRange(week.weekStart, week.weekEnd)}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${STATUS_TONE[week.status]}`}
                  >
                    {YEAR_WEEK_STATUS_LABELS[week.status]}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
