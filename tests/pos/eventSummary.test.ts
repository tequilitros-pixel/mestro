import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEventSummary,
  detectItemSize,
  type EventSummarySale,
} from "../../lib/pos/eventSummary";
import type { EventSalesCut, EventSalesEvent } from "../../lib/pos/eventSales";

const florencia: EventSalesEvent = {
  id: "evt-florencia",
  code: "EVT-FLO",
  clientName: "Familia Florencia",
  location: "Florencia",
  eventDate: "2026-12-05T18:00:00.000Z",
  status: "COMPLETED",
};

function cut(id: string, code: string, date: string): EventSalesCut {
  return {
    id,
    code,
    status: "CERRADO",
    branchId: "branch-1",
    branchName: "Barra",
    date,
    openedAt: `${date.slice(0, 10)}T19:00:00.000Z`,
    closedAt: `${date.slice(0, 10)}T23:00:00.000Z`,
    event: florencia,
  };
}

const cutA = cut("cut-a", "CC-A", "2026-12-05T00:00:00.000Z");
const cutB = cut("cut-b", "CC-B", "2026-12-06T00:00:00.000Z");
const cutEmpty = cut("cut-c", "CC-C", "2026-12-07T00:00:00.000Z");

function sale(
  id: string,
  total: number,
  createdAt: string,
  cashCut: EventSalesCut,
  items: EventSummarySale["items"],
  method = "EFECTIVO",
): EventSummarySale {
  return {
    id,
    total,
    createdAt,
    payments: [{ method, amount: total }],
    items,
    cashCut,
  };
}

const sales: EventSummarySale[] = [
  sale("s1", 298, "2026-12-05T20:00:00.000Z", cutA, [
    { name: "Cantarito (Grande)", quantity: 2, lineTotal: 198 },
    { name: "4/100", quantity: 1, lineTotal: 100 },
  ]),
  sale("s2", 170, "2026-12-05T21:00:00.000Z", cutA, [
    { name: "Vampiro (Mediano)", quantity: 1, lineTotal: 70 },
    { name: "4/100", quantity: 1, lineTotal: 100 },
  ]),
  sale(
    "s3",
    149,
    "2026-12-06T20:30:00.000Z",
    cutB,
    [
      { name: "Cantarito (Grande)", quantity: 1, lineTotal: 99 },
      { name: "Cantarito (Grande sin tequila)", quantity: 1, lineTotal: 50 },
    ],
    "TARJETA",
  ),
];

test("detectItemSize reads the size from the charged line name", () => {
  assert.equal(detectItemSize("Cantarito (Grande)"), "Grande");
  assert.equal(detectItemSize("Vampiro (Mediano sin tequila)"), "Mediano");
  assert.equal(detectItemSize("Cantarito (Grande) - Doble shot"), "Grande");
  assert.equal(detectItemSize("Vaso mediano (Mediano)"), "Mediano");
  assert.equal(detectItemSize("4/100"), null);
  assert.equal(detectItemSize("Coscorrón"), null);
  assert.equal(detectItemSize("Shot de Tequila (Blanco)"), null);
});

test("buildEventSummary totals, payments and per-cut averages", () => {
  const summary = buildEventSummary(florencia, sales, [cutA, cutB, cutEmpty]);

  assert.equal(summary.totalSold, 617);
  assert.equal(summary.salesCount, 3);
  assert.equal(summary.averageTicket, 205.67);
  assert.equal(summary.totalUnits, 7);
  assert.equal(summary.firstSaleAt, "2026-12-05T20:00:00.000Z");
  assert.equal(summary.lastSaleAt, "2026-12-06T20:30:00.000Z");
  assert.deepEqual(summary.branches, ["Barra"]);

  assert.deepEqual(summary.payments, [
    { method: "EFECTIVO", amount: 468, share: 75.9 },
    { method: "TARJETA", amount: 149, share: 24.1 },
  ]);
  assert.equal(summary.highlights.cashShare, 75.9);

  assert.equal(summary.cuts.length, 3);
  const [first, second, empty] = summary.cuts;
  assert.equal(first.code, "CC-A");
  assert.equal(first.salesCount, 2);
  assert.equal(first.totalSold, 468);
  assert.equal(first.averageTicket, 234);
  assert.equal(first.units, 5);
  assert.equal(second.code, "CC-B");
  assert.equal(second.averageTicket, 149);
  // Un corte sembrado sin ventas aparece en ceros, no se esconde.
  assert.equal(empty.code, "CC-C");
  assert.equal(empty.salesCount, 0);
  assert.equal(empty.totalSold, 0);
  assert.equal(summary.highlights.bestCut?.code, "CC-A");
});

test("buildEventSummary ranks products and compares sizes", () => {
  const summary = buildEventSummary(florencia, sales, [cutA, cutB]);

  assert.deepEqual(
    summary.topByQuantity.map((product) => [product.name, product.quantity]),
    [
      ["Cantarito (Grande)", 3],
      ["4/100", 2],
      ["Vampiro (Mediano)", 1],
      ["Cantarito (Grande sin tequila)", 1],
    ],
  );
  assert.equal(summary.topByAmount[0].name, "Cantarito (Grande)");
  assert.equal(summary.topByAmount[0].amount, 297);
  assert.equal(summary.highlights.topProduct?.name, "Cantarito (Grande)");

  assert.deepEqual(summary.sizes, [
    { size: "Grande", units: 4, amount: 347 },
    { size: "Mediano", units: 1, amount: 70 },
  ]);
  assert.equal(summary.highlights.sizeLeader?.size, "Grande");
  assert.equal(summary.highlights.sizeLeaderShare, 80);
  assert.equal(summary.unsizedUnits, 2);
  assert.equal(summary.unsizedAmount, 200);

  assert.equal(summary.noTequilaUnits, 1);
  assert.equal(summary.noTequilaAmount, 50);
});

test("buildEventSummary with no sales returns zeros", () => {
  const summary = buildEventSummary(florencia, [], [cutEmpty]);
  assert.equal(summary.totalSold, 0);
  assert.equal(summary.salesCount, 0);
  assert.equal(summary.averageTicket, 0);
  assert.equal(summary.totalUnits, 0);
  assert.equal(summary.highlights.topProduct, null);
  assert.equal(summary.highlights.cashShare, 0);
  assert.equal(summary.cuts.length, 1);
});
