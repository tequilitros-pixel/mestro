import "server-only";

import type { Prisma } from "@prisma/client";
import {
  buildEventSummary,
  type EventSummary,
} from "@/lib/pos/eventSummary";
import type { EventSalesCut, EventSalesEvent } from "@/lib/pos/eventSales";
import type { SalesReadScope } from "@/lib/pos/salesReadScope";

type Tx = Prisma.TransactionClient;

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

type EventRecord = {
  id: string;
  code: string;
  clientName: string;
  location: string;
  eventDate: Date;
  status: string;
};

type CutRecord = {
  id: string;
  code: string;
  status: string;
  date: Date;
  openedAt: Date;
  closedAt: Date | null;
  branch: { id: string; name: string };
  event: EventRecord | null;
};

function mapEvent(event: EventRecord): EventSalesEvent {
  return {
    id: event.id,
    code: event.code,
    clientName: event.clientName,
    location: event.location,
    eventDate: event.eventDate.toISOString(),
    status: event.status,
  };
}

function mapCut(cut: CutRecord): EventSalesCut {
  return {
    id: cut.id,
    code: cut.code,
    status: cut.status,
    branchId: cut.branch.id,
    branchName: cut.branch.name,
    date: cut.date.toISOString(),
    openedAt: cut.openedAt.toISOString(),
    closedAt: cut.closedAt?.toISOString() ?? null,
    event: cut.event ? mapEvent(cut.event) : null,
  };
}

/**
 * Resumen completo de un evento: todas sus ventas completadas de
 * POS/POSpress (sin filtro de fechas; el evento es la unidad), con
 * productos, medidas, métodos de pago y detalle por corte.
 *
 * Solo se leen totales, pagos y líneas de producto: no se selecciona
 * cashExpected ni difference del corte, así que el resumen respeta el
 * corte ciego igual que el reporte por evento.
 *
 * Regresa null si el evento no existe o si ninguno de sus cortes está en
 * una sucursal accesible para el usuario. Sin permiso de reportes, el
 * alcance limita los cortes a su corte abierto propio: si ese corte no
 * pertenece al evento, también regresa null.
 */
export async function getEventSummary(
  tx: Tx,
  input: {
    allowedBranchIds: string[] | null;
    eventId: string;
    scope: SalesReadScope;
  },
): Promise<EventSummary | null> {
  const branchFilter = input.allowedBranchIds
    ? { in: input.allowedBranchIds }
    : undefined;

  const event = await tx.serviceEvent.findUnique({
    where: { id: input.eventId },
    select: eventSelect,
  });
  if (!event) return null;

  const cuts = await tx.cashCut.findMany({
    where: {
      eventId: input.eventId,
      ...(branchFilter ? { branchId: branchFilter } : {}),
      ...(input.scope.kind === "ownCut"
        ? { id: input.scope.cashCutId }
        : input.scope.kind === "none"
          ? { id: { in: [] as string[] } }
          : {}),
    },
    select: cutSelect,
    orderBy: [{ date: "asc" }, { openedAt: "asc" }],
  });
  if (cuts.length === 0 && (input.allowedBranchIds || input.scope.kind !== "branch")) {
    return null;
  }

  const sales =
    cuts.length === 0
      ? []
      : await tx.posSale.findMany({
          where: {
            status: "COMPLETADA",
            cashCutId: { in: cuts.map((cut: CutRecord) => cut.id) },
          },
          select: {
            id: true,
            total: true,
            createdAt: true,
            payments: { select: { method: true, amount: true } },
            items: {
              select: { name: true, quantity: true, lineTotal: true },
              orderBy: { name: "asc" },
            },
            cashCut: { select: cutSelect },
          },
          orderBy: { createdAt: "asc" },
        });

  return buildEventSummary(
    mapEvent(event),
    sales.map(
      (sale: {
        id: string;
        total: number;
        createdAt: Date;
        payments: Array<{ method: string; amount: number }>;
        items: Array<{ name: string; quantity: number; lineTotal: number }>;
        cashCut: CutRecord;
      }) => ({
        id: sale.id,
        total: sale.total,
        createdAt: sale.createdAt.toISOString(),
        payments: sale.payments.map((payment: { method: string; amount: number }) => ({
          method: payment.method,
          amount: payment.amount,
        })),
        items: sale.items.map(
          (item: { name: string; quantity: number; lineTotal: number }) => ({
            name: item.name,
            quantity: item.quantity,
            lineTotal: item.lineTotal,
          }),
        ),
        cashCut: mapCut(sale.cashCut),
      }),
    ),
    cuts.map((cut: CutRecord) => mapCut(cut)),
  );
}
