import "server-only";

import type { Prisma } from "@prisma/client";
import { addDaysToDateOnly, businessDayStart, parseDateOnly } from "@/lib/dateOnly";
import {
  aggregateEventSales,
  summarizeEventSales,
  type EventSalesCut,
  type EventSalesRow,
  type EventSalesTotals,
} from "@/lib/pos/eventSales";
import {
  salesReadScopeFilter,
  type SalesReadScope,
} from "@/lib/pos/salesReadScope";

type Tx = Prisma.TransactionClient;

export type EventSalesReport = {
  period: { dateFrom: string; dateTo: string };
  rows: EventSalesRow[];
  totals: EventSalesTotals;
};

const eventSelect = {
  id: true,
  code: true,
  clientName: true,
  location: true,
  eventDate: true,
  status: true,
} as const;

const cutSelect = {
  id: true,
  code: true,
  status: true,
  date: true,
  openedAt: true,
  closedAt: true,
  branch: { select: { id: true, name: true } },
  event: { select: eventSelect },
} as const;

function mapCut(cut: {
  id: string;
  code: string;
  status: string;
  date: Date;
  openedAt: Date;
  closedAt: Date | null;
  branch: { id: string; name: string };
  event: {
    id: string;
    code: string;
    clientName: string;
    location: string;
    eventDate: Date;
    status: string;
  } | null;
}): EventSalesCut {
  return {
    id: cut.id,
    code: cut.code,
    status: cut.status,
    branchId: cut.branch.id,
    branchName: cut.branch.name,
    date: cut.date.toISOString(),
    openedAt: cut.openedAt.toISOString(),
    closedAt: cut.closedAt?.toISOString() ?? null,
    event: cut.event
      ? {
          id: cut.event.id,
          code: cut.event.code,
          clientName: cut.event.clientName,
          location: cut.event.location,
          eventDate: cut.event.eventDate.toISOString(),
          status: cut.event.status,
        }
      : null,
  };
}

/**
 * Reporte de ventas POS/POSpress por evento.
 *
 * El rango filtra por la fecha de cobro de la venta, igual que el
 * analytics de /pos/sales. Solo se leen PosSale.total y sus pagos: no se
 * selecciona cashExpected ni difference del corte, así que el reporte no
 * abre ninguna ventana al corte ciego para roles no ADMIN.
 */
export async function getEventSalesReport(
  tx: Tx,
  input: {
    allowedBranchIds: string[] | null;
    dateFrom: string;
    dateTo: string;
    scope: SalesReadScope;
  },
): Promise<EventSalesReport> {
  const rangeStart = businessDayStart(input.dateFrom);
  const rangeEnd = businessDayStart(addDaysToDateOnly(input.dateTo, 1));
  const branchFilter = input.allowedBranchIds
    ? { in: input.allowedBranchIds }
    : undefined;
  // Sin permiso de reportes, el reporte solo abarca el corte abierto
  // propio del usuario (o ninguno): nunca cortes ni eventos ajenos.
  const scopeFilter = salesReadScopeFilter(input.scope);
  const seedCutFilter =
    input.scope.kind === "ownCut"
      ? { id: input.scope.cashCutId }
      : input.scope.kind === "none"
        ? { id: { in: [] as string[] } }
        : {};

  const [sales, eventCuts] = await Promise.all([
    tx.posSale.findMany({
      where: {
        status: "COMPLETADA",
        createdAt: { gte: rangeStart, lt: rangeEnd },
        ...(branchFilter ? { branchId: branchFilter } : {}),
        ...scopeFilter,
      },
      select: {
        id: true,
        total: true,
        createdAt: true,
        payments: { select: { method: true, amount: true } },
        cashCut: { select: cutSelect },
      },
      orderBy: { createdAt: "asc" },
    }),
    // Semilla de eventos: un corte de evento cuya fecha cae en el rango
    // aparece aunque aún no tenga ventas completadas en ese rango.
    tx.cashCut.findMany({
      where: {
        eventId: { not: null },
        ...(branchFilter ? { branchId: branchFilter } : {}),
        ...seedCutFilter,
        OR: [
          {
            date: {
              gte: parseDateOnly(input.dateFrom),
              lt: parseDateOnly(addDaysToDateOnly(input.dateTo, 1)),
            },
          },
          { openedAt: { gte: rangeStart, lt: rangeEnd } },
        ],
      },
      select: cutSelect,
      orderBy: [{ date: "asc" }, { openedAt: "asc" }],
    }),
  ]);

  const rows = aggregateEventSales(
    sales.map(
      (sale: {
        id: string;
        total: number;
        createdAt: Date;
        payments: Array<{ method: string; amount: number }>;
        cashCut: Parameters<typeof mapCut>[0];
      }) => ({
        id: sale.id,
        total: sale.total,
        createdAt: sale.createdAt.toISOString(),
        payments: sale.payments.map((payment: { method: string; amount: number }) => ({
          method: payment.method,
          amount: payment.amount,
        })),
        cashCut: mapCut(sale.cashCut),
      }),
    ),
    eventCuts.map(mapCut),
  );

  return {
    period: { dateFrom: input.dateFrom, dateTo: input.dateTo },
    rows,
    totals: summarizeEventSales(rows),
  };
}
