import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCashCutTicketData,
  denominationsTotal,
} from "@/lib/cash-cuts/closeTicket";

const baseInput = {
  branchName: "Colotlán Centro",
  responsibleName: "Rubí Ramos",
  cutCode: "CC-20261217-001",
  openedAt: "2026-12-17T15:00:00Z",
  closedAt: "2026-12-17T23:30:00Z",
  salesCount: 42,
  totalSales: 8450,
  payments: [
    { method: "EFECTIVO", amount: 8000 },
    { method: "TARJETA", amount: 450 },
    { method: "VALES", amount: 0 },
  ],
  startingFund: 1000,
  cashCounted: 9150,
  countedDenominations: [
    { value: 500, quantity: 10 },
    { value: 200, quantity: 20 },
    { value: 50, quantity: 3 },
    { value: 20, quantity: 0 },
  ],
  envelopeAmount: 8150,
  envelopeNumber: "SOB-20261217-01",
  nextFund: 1000,
};

test("ticket del trabajador: SIN esperado ni diferencia (corte ciego)", () => {
  const ticket = buildCashCutTicketData({
    ...baseInput,
    canSeeExpected: false,
    cashExpected: 9200,
    difference: -50,
  });
  assert.equal("cashExpected" in ticket, false);
  assert.equal("difference" in ticket, false);
  const serialized = JSON.stringify(ticket);
  assert.equal(serialized.includes("9200"), false);
  assert.equal(serialized.includes("-50"), false);
  // Lo suyo sí va completo: contado, sobre y desglose.
  assert.equal(ticket.cashCounted, 9150);
  assert.equal(ticket.envelopeAmount, 8150);
  assert.equal(ticket.envelopeNumber, "SOB-20261217-01");
  assert.equal(ticket.salesCount, 42);
  // Pagos en cero no ensucian el ticket y denominaciones en cero se omiten.
  assert.deepEqual(ticket.payments.map((p) => p.method), ["EFECTIVO", "TARJETA"]);
  assert.equal(ticket.countedDenominations.length, 3);
  assert.equal(denominationsTotal(ticket.countedDenominations), 9150);
});

test("ticket de ADMIN: incluye esperado y diferencia", () => {
  const ticket = buildCashCutTicketData({
    ...baseInput,
    canSeeExpected: true,
    cashExpected: 9200,
    difference: -50,
  });
  assert.equal(ticket.cashExpected, 9200);
  assert.equal(ticket.difference, -50);
});

test("con bandera de ADMIN pero sin datos, no se inventan cifras", () => {
  const ticket = buildCashCutTicketData({
    ...baseInput,
    canSeeExpected: true,
    cashExpected: null,
    difference: null,
  });
  assert.equal("cashExpected" in ticket, false);
  assert.equal("difference" in ticket, false);
});
