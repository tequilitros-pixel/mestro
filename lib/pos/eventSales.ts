export type EventSalesEvent = {
  id: string;
  code: string;
  clientName: string;
  location: string;
  eventDate: string;
  status: string;
};

export type EventSalesCut = {
  id: string;
  code: string;
  status: string;
  branchId: string;
  branchName: string;
  date: string;
  openedAt: string;
  closedAt: string | null;
  event: EventSalesEvent | null;
};

export type EventSalesSale = {
  id: string;
  total: number;
  createdAt: string;
  payments: Array<{ method: string; amount: number }>;
  cashCut: EventSalesCut;
};

export type EventSalesPaymentTotal = {
  method: string;
  amount: number;
};

export type EventSalesCutSummary = EventSalesCut & {
  salesCount: number;
  totalSold: number;
};

export type EventSalesRow = {
  key: string;
  event: EventSalesEvent | null;
  totalSold: number;
  salesCount: number;
  averageTicket: number;
  payments: EventSalesPaymentTotal[];
  cuts: EventSalesCutSummary[];
  branches: string[];
  firstSaleAt: string | null;
  lastSaleAt: string | null;
};

export type EventSalesTotals = {
  totalSold: number;
  salesCount: number;
  eventCount: number;
  eventsWithSales: number;
  unassignedTotalSold: number;
  unassignedSalesCount: number;
};

const NO_EVENT_KEY = "sin-evento";

function toCents(value: number): number {
  return Math.round(value * 100);
}

function fromCents(value: number): number {
  return value / 100;
}

function eventLabel(row: EventSalesRow): string {
  return row.event
    ? `${row.event.location} ${row.event.clientName} ${row.event.code}`
    : "Sin evento";
}

type MutableCut = EventSalesCutSummary & { totalCents: number };
type MutableRow = Omit<EventSalesRow, "totalSold" | "averageTicket" | "payments" | "cuts"> & {
  totalCents: number;
  paymentsByMethod: Map<string, number>;
  cutsById: Map<string, MutableCut>;
};

function ensureCut(row: MutableRow, cut: EventSalesCut): MutableCut {
  const current = row.cutsById.get(cut.id);
  if (current) return current;

  const created: MutableCut = {
    ...cut,
    salesCount: 0,
    totalSold: 0,
    totalCents: 0,
  };
  row.cutsById.set(cut.id, created);
  return created;
}

function ensureRow(
  rows: Map<string, MutableRow>,
  event: EventSalesEvent | null,
): MutableRow {
  const key = event?.id ?? NO_EVENT_KEY;
  const current = rows.get(key);
  if (current) return current;

  const created: MutableRow = {
    key,
    event,
    salesCount: 0,
    branches: [],
    firstSaleAt: null,
    lastSaleAt: null,
    totalCents: 0,
    paymentsByMethod: new Map(),
    cutsById: new Map(),
  };
  rows.set(key, created);
  return created;
}

/**
 * Agrupa ventas POS/POSpress por el evento del corte que las cobró.
 *
 * PosSale no guarda eventId: su única liga histórica es cashCutId, y el
 * evento vive en CashCut.eventId. Por eso el grupo se deriva del corte.
 * Los cortes de evento recibidos aparte se siembran aunque todavía no
 * tengan ventas completadas en el rango, para que el reporte no esconda
 * un evento abierto o cerrado en $0.
 */
export function aggregateEventSales(
  sales: EventSalesSale[],
  eventCuts: EventSalesCut[] = [],
): EventSalesRow[] {
  const rows = new Map<string, MutableRow>();

  for (const cut of eventCuts) {
    if (!cut.event) continue;
    ensureCut(ensureRow(rows, cut.event), cut);
  }

  for (const sale of sales) {
    const row = ensureRow(rows, sale.cashCut.event);
    const saleCents = toCents(sale.total);
    row.salesCount += 1;
    row.totalCents += saleCents;
    row.firstSaleAt =
      row.firstSaleAt === null || sale.createdAt < row.firstSaleAt
        ? sale.createdAt
        : row.firstSaleAt;
    row.lastSaleAt =
      row.lastSaleAt === null || sale.createdAt > row.lastSaleAt
        ? sale.createdAt
        : row.lastSaleAt;

    for (const payment of sale.payments) {
      row.paymentsByMethod.set(
        payment.method,
        (row.paymentsByMethod.get(payment.method) ?? 0) + toCents(payment.amount),
      );
    }

    const cut = ensureCut(row, sale.cashCut);
    cut.salesCount += 1;
    cut.totalCents += saleCents;
  }

  return Array.from(rows.values())
    .map((row): EventSalesRow => {
      const cuts = Array.from(row.cutsById.values())
        .map(({ totalCents, ...cut }) => ({
          ...cut,
          totalSold: fromCents(totalCents),
        }))
        .sort(
          (a, b) =>
            a.date.localeCompare(b.date) ||
            a.openedAt.localeCompare(b.openedAt) ||
            a.code.localeCompare(b.code, "es"),
        );

      return {
        key: row.key,
        event: row.event,
        totalSold: fromCents(row.totalCents),
        salesCount: row.salesCount,
        averageTicket:
          row.salesCount > 0 ? fromCents(Math.round(row.totalCents / row.salesCount)) : 0,
        payments: Array.from(row.paymentsByMethod.entries())
          .map(([method, cents]) => ({ method, amount: fromCents(cents) }))
          .sort((a, b) => b.amount - a.amount || a.method.localeCompare(b.method, "es")),
        cuts,
        branches: Array.from(new Set(cuts.map((cut) => cut.branchName))).sort((a, b) =>
          a.localeCompare(b, "es"),
        ),
        firstSaleAt: row.firstSaleAt,
        lastSaleAt: row.lastSaleAt,
      };
    })
    .sort((a, b) => {
      if (a.event === null && b.event !== null) return 1;
      if (a.event !== null && b.event === null) return -1;
      return (
        b.totalSold - a.totalSold ||
        b.salesCount - a.salesCount ||
        eventLabel(a).localeCompare(eventLabel(b), "es")
      );
    });
}

export function summarizeEventSales(rows: EventSalesRow[]): EventSalesTotals {
  const totals = rows.reduce(
    (current, row) => ({
      totalCents: current.totalCents + toCents(row.totalSold),
      salesCount: current.salesCount + row.salesCount,
      eventCount: current.eventCount + (row.event ? 1 : 0),
      eventsWithSales:
        current.eventsWithSales + (row.event && row.salesCount > 0 ? 1 : 0),
      unassignedTotalCents:
        current.unassignedTotalCents + (row.event ? 0 : toCents(row.totalSold)),
      unassignedSalesCount:
        current.unassignedSalesCount + (row.event ? 0 : row.salesCount),
    }),
    {
      totalCents: 0,
      salesCount: 0,
      eventCount: 0,
      eventsWithSales: 0,
      unassignedTotalCents: 0,
      unassignedSalesCount: 0,
    },
  );

  return {
    totalSold: fromCents(totals.totalCents),
    salesCount: totals.salesCount,
    eventCount: totals.eventCount,
    eventsWithSales: totals.eventsWithSales,
    unassignedTotalSold: fromCents(totals.unassignedTotalCents),
    unassignedSalesCount: totals.unassignedSalesCount,
  };
}
