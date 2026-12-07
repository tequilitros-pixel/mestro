import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateEventSales,
  summarizeEventSales,
  type EventSalesCut,
  type EventSalesEvent,
  type EventSalesSale,
} from "../../lib/pos/eventSales";

const florencia: EventSalesEvent = {
  id: "evt-florencia",
  code: "EVT-FLO",
  clientName: "Familia Florencia",
  location: "Florencia",
  eventDate: "2026-12-05T18:00:00.000Z",
  status: "COMPLETED",
};

const villaGuerrero: EventSalesEvent = {
  id: "evt-villa-guerrero",
  code: "EVT-VG",
  clientName: "Familia Villa Guerrero",
  location: "Villa Guerrero",
  eventDate: "2026-12-06T18:00:00.000Z",
  status: "COMPLETED",
};

function cut(
  id: string,
  code: string,
  event: EventSalesEvent | null,
): EventSalesCut {
  return {
    id,
    code,
    status: "CERRADO",
    branchId: "branch-1",
    branchName: "Colotlán Centro",
    date: "2026-12-05T00:00:00.000Z",
    openedAt: "2026-12-05T17:00:00.000Z",
    closedAt: "2026-12-06T01:00:00.000Z",
    event,
  };
}

function sale(
  id: string,
  total: number,
  saleCut: EventSalesCut,
  payments: EventSalesSale["payments"],
  createdAt = "2026-12-05T20:00:00.000Z",
): EventSalesSale {
  return { id, total, createdAt, payments, cashCut: saleCut };
}

test("Ventas por evento separa Florencia de Villa Guerrero y desglosa pagos y cortes", () => {
  const florenciaCutA = cut("cut-flo-1", "CC-FLO-01", florencia);
  const florenciaCutB = cut("cut-flo-2", "CC-FLO-02", florencia);
  const villaCut = cut("cut-vg-1", "CC-VG-01", villaGuerrero);

  const rows = aggregateEventSales([
    sale("sale-1", 1000.1, florenciaCutA, [
      { method: "EFECTIVO", amount: 600.1 },
      { method: "TARJETA", amount: 400 },
    ]),
    sale("sale-2", 500.2, florenciaCutB, [
      { method: "EFECTIVO", amount: 500.2 },
    ], "2026-12-05T22:00:00.000Z"),
    sale("sale-3", 750, villaCut, [
      { method: "TRANSFERENCIA", amount: 750 },
    ], "2026-12-06T20:00:00.000Z"),
  ]);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].event?.location, "Florencia");
  assert.equal(rows[0].totalSold, 1500.3);
  assert.equal(rows[0].salesCount, 2);
  assert.equal(rows[0].averageTicket, 750.15);
  assert.deepEqual(rows[0].payments, [
    { method: "EFECTIVO", amount: 1100.3 },
    { method: "TARJETA", amount: 400 },
  ]);
  assert.deepEqual(
    rows[0].cuts.map((rowCut) => [rowCut.code, rowCut.salesCount, rowCut.totalSold]),
    [
      ["CC-FLO-01", 1, 1000.1],
      ["CC-FLO-02", 1, 500.2],
    ],
  );

  assert.equal(rows[1].event?.location, "Villa Guerrero");
  assert.equal(rows[1].totalSold, 750);
  assert.equal(rows[1].salesCount, 1);
  assert.deepEqual(rows[1].payments, [
    { method: "TRANSFERENCIA", amount: 750 },
  ]);

  assert.deepEqual(summarizeEventSales(rows), {
    totalSold: 2250.3,
    salesCount: 3,
    eventCount: 2,
    eventsWithSales: 2,
    unassignedTotalSold: 0,
    unassignedSalesCount: 0,
  });
});

test("Ventas sin evento quedan en su propio grupo, al final", () => {
  const rows = aggregateEventSales([
    sale("sale-event", 200, cut("cut-event", "CC-EVT-01", florencia), [
      { method: "EFECTIVO", amount: 200 },
    ]),
    sale("sale-libre", 900, cut("cut-libre", "CC-LIB-01", null), [
      { method: "TARJETA", amount: 900 },
    ]),
  ]);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].event?.id, florencia.id);
  assert.equal(rows[1].event, null);
  assert.equal(rows[1].key, "sin-evento");
  assert.equal(rows[1].totalSold, 900);
  assert.equal(summarizeEventSales(rows).unassignedSalesCount, 1);
});

test("Un corte de evento sin ventas aparece en cero y conserva el corte", () => {
  const emptyCut = cut("cut-empty", "CC-VG-02", villaGuerrero);
  const rows = aggregateEventSales([], [emptyCut]);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].event?.location, "Villa Guerrero");
  assert.equal(rows[0].totalSold, 0);
  assert.equal(rows[0].salesCount, 0);
  assert.equal(rows[0].averageTicket, 0);
  assert.deepEqual(rows[0].payments, []);
  assert.equal(rows[0].cuts[0].code, "CC-VG-02");
});

test("La suma por evento conserva centavos sin errores de flotante", () => {
  const eventCut = cut("cut-centavos", "CC-CEN-01", florencia);
  const rows = aggregateEventSales([
    sale("sale-a", 0.1, eventCut, [{ method: "EFECTIVO", amount: 0.1 }]),
    sale("sale-b", 0.2, eventCut, [{ method: "EFECTIVO", amount: 0.2 }]),
  ]);

  assert.equal(rows[0].totalSold, 0.3);
  assert.deepEqual(rows[0].payments, [{ method: "EFECTIVO", amount: 0.3 }]);
});
