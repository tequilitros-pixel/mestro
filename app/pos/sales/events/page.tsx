import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { getAccessibleBranchIds, getCurrentUserWithAnyModuleAccess } from "@/lib/auth";
import {
  addDaysToDateOnly,
  firstDayOfMonth,
  parseDateOnly,
  todayDateOnly,
} from "@/lib/dateOnly";
import { formatBusinessDateTime, formatCivilDate } from "@/lib/dateTime";
import { getEventSalesReport } from "@/lib/pos/eventSalesReport";
import { getSalesReadScope } from "@/lib/pos/salesReadScope";
import type {
  EventSalesCutSummary,
  EventSalesPaymentTotal,
  EventSalesRow,
} from "@/lib/pos/eventSales";
import { withRlsContext } from "@/lib/rls";

const PAYMENT_LABELS: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TARJETA: "Tarjeta",
  TRANSFERENCIA: "Transferencia",
  DIDI: "DiDi",
  UBER: "Uber",
  RAPPI: "Rappi",
  VALES: "Vales",
  OTRO: "Otro",
};

const EVENT_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Borrador",
  PREPARING: "Preparando",
  READY: "Listo",
  IN_PROGRESS: "En curso",
  RETURN_PENDING: "Pendiente de regreso",
  COMPLETED: "Completado",
  CANCELLED: "Cancelado",
};

const CUT_STATUS_LABELS: Record<string, string> = {
  ABIERTO: "Abierto",
  CERRADO: "Cerrado",
  AUDITADO: "Auditado",
};

const money = (value: number) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(value);

function validDate(value: string | string[] | undefined, fallback: string): string {
  if (typeof value !== "string") return fallback;
  try {
    parseDateOnly(value);
    return value;
  } catch {
    return fallback;
  }
}

export default async function EventSalesPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const user = await getCurrentUserWithAnyModuleAccess(["/pos/sales"]);
  if (!user) redirect("/profile");

  const params = await searchParams;
  const today = todayDateOnly();
  let dateFrom = validDate(params.dateFrom, firstDayOfMonth(today));
  let dateTo = validDate(params.dateTo, today);
  if (dateFrom > dateTo) [dateFrom, dateTo] = [dateTo, dateFrom];

  const allowedBranchIds = await getAccessibleBranchIds();
  const scope = await getSalesReadScope(user);
  const report = await withRlsContext(user, (tx) =>
    getEventSalesReport(tx, { allowedBranchIds, dateFrom, dateTo, scope }),
  );

  const quickRanges = [
    { label: "Hoy", from: today, to: today },
    { label: "Este mes", from: firstDayOfMonth(today), to: today },
    { label: "Últimos 30 días", from: addDaysToDateOnly(today, -29), to: today },
  ];

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/pos/sales" className="text-sm font-semibold text-primary hover:underline">
            ← Resumen de ventas
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-on-surface">Ventas por evento</h1>
          <p className="mt-1 max-w-3xl text-sm text-on-surface-variant">
            Total cobrado en POS y POSpress, separado por el evento seleccionado al abrir
            cada corte. Así, por ejemplo, Florencia y Villa Guerrero se comparan sin mezclar
            sus ventas.
          </p>
        </div>
      </div>

      <Card size="panel">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface-variant">
            Desde
            <input
              type="date"
              name="dateFrom"
              defaultValue={dateFrom}
              max={dateTo}
              className="rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-sm font-normal text-on-surface outline-none focus:border-primary"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-on-surface-variant">
            Hasta
            <input
              type="date"
              name="dateTo"
              defaultValue={dateTo}
              min={dateFrom}
              className="rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-sm font-normal text-on-surface outline-none focus:border-primary"
            />
          </label>
          <button
            type="submit"
            className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-on-primary transition hover:opacity-90 active:scale-[0.98]"
          >
            Filtrar
          </button>
          <div className="flex flex-wrap gap-2 pb-0.5">
            {quickRanges.map((range) => (
              <Link
                key={range.label}
                href={`/pos/sales/events?dateFrom=${range.from}&dateTo=${range.to}`}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition hover:bg-surface-container-high ${
                  dateFrom === range.from && dateTo === range.to
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-outline-variant text-on-surface-variant"
                }`}
              >
                {range.label}
              </Link>
            ))}
          </div>
        </form>
        <p className="mt-3 text-xs text-on-surface-variant">
          El rango filtra por la fecha en que se cobró cada venta. Solo se incluyen ventas
          completadas; las canceladas quedan fuera.
        </p>
      </Card>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <CardLabel>Total vendido</CardLabel>
          <CardValue>{money(report.totals.totalSold)}</CardValue>
          <p className="mt-1 text-xs text-on-surface-variant">En el rango seleccionado</p>
        </Card>
        <Card className="p-4">
          <CardLabel>Ventas</CardLabel>
          <CardValue>{report.totals.salesCount}</CardValue>
          <p className="mt-1 text-xs text-on-surface-variant">Cobros completados</p>
        </Card>
        <Card className="p-4">
          <CardLabel>Eventos</CardLabel>
          <CardValue>{report.totals.eventCount}</CardValue>
          <p className="mt-1 text-xs text-on-surface-variant">
            {report.totals.eventsWithSales} con ventas en el rango
          </p>
        </Card>
        <Card className="p-4">
          <CardLabel>Sin evento</CardLabel>
          <CardValue>{money(report.totals.unassignedTotalSold)}</CardValue>
          <p className="mt-1 text-xs text-on-surface-variant">
            {report.totals.unassignedSalesCount} ventas en cortes sin evento
          </p>
        </Card>
      </section>

      {report.rows.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="font-semibold text-on-surface">No hay ventas ni cortes de evento en este rango.</p>
          <p className="mt-1 text-sm text-on-surface-variant">
            Prueba con un rango que incluya la fecha del evento y de sus cobros.
          </p>
        </Card>
      ) : (
        <section className="space-y-4">
          {report.rows.map((row: EventSalesRow) => (
            <Card key={row.key} size="panel">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  {row.event ? (
                    <>
                      <Link
                        href={`/administration/inventory/events/${row.event.id}`}
                        className="text-xl font-bold text-on-surface hover:text-primary hover:underline"
                      >
                        {row.event.location}
                      </Link>
                      <p className="mt-1 text-sm text-on-surface-variant">
                        {row.event.clientName} · {row.event.code} ·{" "}
                        {formatBusinessDateTime(row.event.eventDate)} ·{" "}
                        {EVENT_STATUS_LABELS[row.event.status] ?? row.event.status}
                      </p>
                    </>
                  ) : (
                    <>
                      <h2 className="text-xl font-bold text-on-surface">Sin evento</h2>
                      <p className="mt-1 text-sm text-on-surface-variant">
                        Ventas cobradas en cortes que no seleccionaron un evento.
                      </p>
                    </>
                  )}
                  {row.firstSaleAt && row.lastSaleAt && (
                    <p className="mt-1 text-xs text-on-surface-variant">
                      Ventas del {formatBusinessDateTime(row.firstSaleAt)} al{" "}
                      {formatBusinessDateTime(row.lastSaleAt)}
                      {row.branches.length > 0 && ` · ${row.branches.join(", ")}`}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                    Total vendido
                  </p>
                  <p className="text-2xl font-bold text-on-surface">{money(row.totalSold)}</p>
                  <p className="mt-1 text-xs text-on-surface-variant">
                    {row.salesCount} ventas · ticket promedio {money(row.averageTicket)}
                  </p>
                  {row.event && (
                    <Link
                      href={`/pos/sales/events/${row.event.id}`}
                      className="mt-2 inline-block rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-on-primary transition hover:opacity-90 active:scale-[0.98]"
                    >
                      Ver resumen completo →
                    </Link>
                  )}
                </div>
              </div>

              <div className="mt-4 border-t border-outline-variant pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                  Por método de pago
                </h3>
                {row.payments.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {row.payments.map((payment: EventSalesPaymentTotal) => (
                      <span
                        key={payment.method}
                        className="rounded-full bg-surface-container-high px-3 py-1.5 text-sm text-on-surface"
                      >
                        {PAYMENT_LABELS[payment.method] ?? payment.method}:{" "}
                        <strong>{money(payment.amount)}</strong>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-on-surface-variant">
                    Sin cobros completados en este rango.
                  </p>
                )}
              </div>

              <div className="mt-4 border-t border-outline-variant pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
                  Cortes que abarca
                </h3>
                {row.cuts.length > 0 ? (
                  <div className="mt-2 divide-y divide-outline-variant">
                    {row.cuts.map((cut: EventSalesCutSummary) => (
                      <div
                        key={cut.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                      >
                        <div>
                          <Link
                            href={`/cash-cuts/daily/${cut.id}`}
                            className="font-semibold text-on-surface hover:text-primary hover:underline"
                          >
                            {cut.code}
                          </Link>
                          <p className="text-xs text-on-surface-variant">
                            {cut.branchName} · {formatCivilDate(cut.date)} ·{" "}
                            {CUT_STATUS_LABELS[cut.status] ?? cut.status} · abrió{" "}
                            {formatBusinessDateTime(cut.openedAt)}
                            {cut.closedAt && ` · cerró ${formatBusinessDateTime(cut.closedAt)}`}
                          </p>
                        </div>
                        <p className="text-right text-on-surface-variant">
                          {cut.salesCount} ventas ·{" "}
                          <strong className="text-on-surface">{money(cut.totalSold)}</strong>
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-on-surface-variant">Sin cortes asociados.</p>
                )}
              </div>
            </Card>
          ))}
        </section>
      )}

      <p className="text-xs leading-5 text-on-surface-variant">
        La liga venta → evento se reconstruye desde el corte: la venta guarda su corte y el
        corte guarda el evento. Si un corte antiguo no seleccionó evento, sus ventas quedan en
        “Sin evento” y no se pueden separar automáticamente por evento. Este reporte cubre
        POS/POSpress; POS2 queda fuera porque su flujo de sesión no captura el ServiceEvent.
      </p>
    </main>
  );
}
