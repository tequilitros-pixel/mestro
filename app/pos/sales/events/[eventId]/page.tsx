import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { getAccessibleBranchIds, getCurrentUserWithAnyModuleAccess } from "@/lib/auth";
import { formatBusinessDateTime, formatCivilDate } from "@/lib/dateTime";
import type {
  EventSummaryCutRow,
  EventSummaryPayment,
  EventSummaryProduct,
  EventSummarySize,
} from "@/lib/pos/eventSummary";
import { getEventSummary } from "@/lib/pos/eventSummaryReport";
import { getSalesReadScope } from "@/lib/pos/salesReadScope";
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

const percent = (value: number) =>
  `${new Intl.NumberFormat("es-MX", { maximumFractionDigits: 1 }).format(value)}%`;

function ProductList({ products }: { products: EventSummaryProduct[] }) {
  if (products.length === 0) {
    return <p className="mt-2 text-sm text-on-surface-variant">Sin productos cobrados.</p>;
  }
  return (
    <ol className="mt-2 divide-y divide-outline-variant">
      {products.map((product, index) => (
        <li
          key={product.name}
          className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm"
        >
          <span className="min-w-0 text-on-surface">
            <span className="mr-1.5 font-semibold text-on-surface-variant">{index + 1}.</span>
            {product.name}
          </span>
          <span className="text-on-surface-variant">
            {product.quantity} piezas ·{" "}
            <strong className="text-on-surface">{money(product.amount)}</strong> ·{" "}
            {percent(product.share)}
          </span>
        </li>
      ))}
    </ol>
  );
}

export default async function EventSummaryPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const user = await getCurrentUserWithAnyModuleAccess(["/pos/sales"]);
  if (!user) redirect("/profile");

  const { eventId } = await params;
  const allowedBranchIds = await getAccessibleBranchIds();
  const scope = await getSalesReadScope(user);
  const summary = await withRlsContext(user, (tx) =>
    getEventSummary(tx, { allowedBranchIds, eventId, scope }),
  );
  if (!summary) notFound();

  const { event, highlights } = summary;
  const maxSizeUnits = summary.sizes.length > 0 ? summary.sizes[0].units : 0;

  const insights: string[] = [];
  if (highlights.topProduct) {
    insights.push(
      `El producto estrella fue ${highlights.topProduct.name}: ${money(highlights.topProduct.amount)}, el ${percent(highlights.topProduct.share)} de todo lo vendido.`,
    );
  }
  if (highlights.bestCut && summary.cuts.length > 1) {
    insights.push(
      `El corte más fuerte fue ${highlights.bestCut.code} (${formatCivilDate(highlights.bestCut.date)}): ${money(highlights.bestCut.totalSold)} en ${highlights.bestCut.salesCount} ventas.`,
    );
  }
  if (summary.payments.length > 0) {
    insights.push(
      `El ${percent(highlights.cashShare)} se cobró en efectivo; conviene llegar con cambio y fondo suficiente.`,
    );
  }
  if (highlights.sizeLeader) {
    insights.push(
      `La medida que más se vendió fue ${highlights.sizeLeader.size}: ${highlights.sizeLeader.units} de ${summary.sizes.reduce((sum: number, size: EventSummarySize) => sum + size.units, 0)} piezas con medida (${percent(highlights.sizeLeaderShare)}). Carga más inventario de esa medida.`,
    );
  }
  if (summary.noTequilaUnits > 0) {
    insights.push(
      `Se vendieron ${summary.noTequilaUnits} piezas sin tequila (${money(summary.noTequilaAmount)}): hay público que las pide, tenlas a la mano.`,
    );
  }

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-5">
      <div>
        <Link
          href="/pos/sales/events"
          className="text-sm font-semibold text-primary hover:underline"
        >
          ← Ventas por evento
        </Link>
        <h1 className="mt-1 text-2xl font-bold text-on-surface">
          Resumen del evento: {event.location}
        </h1>
        <p className="mt-1 text-sm text-on-surface-variant">
          {event.clientName} · {event.code} · {formatBusinessDateTime(event.eventDate)} ·{" "}
          {EVENT_STATUS_LABELS[event.status] ?? event.status}
          {summary.branches.length > 0 && ` · ${summary.branches.join(", ")}`}
        </p>
        {summary.firstSaleAt && summary.lastSaleAt && (
          <p className="mt-1 text-xs text-on-surface-variant">
            Ventas cobradas del {formatBusinessDateTime(summary.firstSaleAt)} al{" "}
            {formatBusinessDateTime(summary.lastSaleAt)}
          </p>
        )}
      </div>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <CardLabel>Total vendido</CardLabel>
          <CardValue>{money(summary.totalSold)}</CardValue>
          <p className="mt-1 text-xs text-on-surface-variant">Ventas completadas del evento</p>
        </Card>
        <Card className="p-4">
          <CardLabel>Ventas</CardLabel>
          <CardValue>{summary.salesCount}</CardValue>
          <p className="mt-1 text-xs text-on-surface-variant">Tickets cobrados</p>
        </Card>
        <Card className="p-4">
          <CardLabel>Ticket promedio</CardLabel>
          <CardValue>{money(summary.averageTicket)}</CardValue>
          <p className="mt-1 text-xs text-on-surface-variant">Por venta cobrada</p>
        </Card>
        <Card className="p-4">
          <CardLabel>Piezas vendidas</CardLabel>
          <CardValue>{summary.totalUnits}</CardValue>
          <p className="mt-1 text-xs text-on-surface-variant">Productos en los tickets</p>
        </Card>
      </section>

      {insights.length > 0 && (
        <Card size="panel">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
            Lo que tienes que saber
          </h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-6 text-on-surface">
            {insights.map((insight) => (
              <li key={insight}>{insight}</li>
            ))}
          </ul>
        </Card>
      )}

      <section className="grid gap-4 lg:grid-cols-2">
        <Card size="panel">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
            Productos más vendidos por cantidad
          </h2>
          <ProductList products={summary.topByQuantity} />
        </Card>
        <Card size="panel">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
            Productos que más dinero dejaron
          </h2>
          <ProductList products={summary.topByAmount} />
        </Card>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <Card size="panel">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
            Medidas: ¿qué tamaño se vendió más?
          </h2>
          {summary.sizes.length > 0 ? (
            <div className="mt-3 space-y-3">
              {summary.sizes.map((size: EventSummarySize) => (
                <div key={size.size}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="font-semibold text-on-surface">{size.size}</span>
                    <span className="text-on-surface-variant">
                      {size.units} piezas · <strong className="text-on-surface">{money(size.amount)}</strong>
                    </span>
                  </div>
                  <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-surface-container-high">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: `${maxSizeUnits > 0 ? Math.max(4, (size.units / maxSizeUnits) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
              {summary.unsizedUnits > 0 && (
                <p className="text-xs leading-5 text-on-surface-variant">
                  Otras {summary.unsizedUnits} piezas ({money(summary.unsizedAmount)}) son de
                  productos sin medida en el nombre, como promociones o shots; no se cuentan en
                  esta comparación.
                </p>
              )}
            </div>
          ) : (
            <p className="mt-2 text-sm text-on-surface-variant">
              Ningún producto cobrado trae medida en el nombre.
            </p>
          )}
        </Card>

        <Card size="panel">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
            Cómo se pagó
          </h2>
          {summary.payments.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {summary.payments.map((payment: EventSummaryPayment) => (
                <span
                  key={payment.method}
                  className="rounded-full bg-surface-container-high px-3 py-1.5 text-sm text-on-surface"
                >
                  {PAYMENT_LABELS[payment.method] ?? payment.method}:{" "}
                  <strong>{money(payment.amount)}</strong> · {percent(payment.share)}
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-sm text-on-surface-variant">Sin cobros completados.</p>
          )}

          <h2 className="mt-5 text-xs font-semibold uppercase tracking-wide text-on-surface-variant">
            Por corte
          </h2>
          {summary.cuts.length > 0 ? (
            <div className="mt-2 divide-y divide-outline-variant">
              {summary.cuts.map((cut: EventSummaryCutRow) => (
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
                    {cut.salesCount} ventas · {cut.units} piezas · ticket{" "}
                    {money(cut.averageTicket)} ·{" "}
                    <strong className="text-on-surface">{money(cut.totalSold)}</strong>
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-sm text-on-surface-variant">Sin cortes asociados.</p>
          )}
        </Card>
      </section>

      <p className="text-xs leading-5 text-on-surface-variant">
        Este resumen se arma con las ventas cobradas en POS/POSpress ligadas a los cortes que
        seleccionaron este evento. No muestra efectivo esperado ni diferencias de caja: eso
        sigue siendo solo del corte y de quien lo audita. Las ventas canceladas quedan fuera.
      </p>
    </main>
  );
}
