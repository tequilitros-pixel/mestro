import assert from "node:assert/strict";
import test from "node:test";
import {
  deductionsFromAdjustments,
  isPriorWeekInSameYear,
  summarizeYearToDate,
  weekTotalsFromDetail,
  weekTotalsFromSnapshotEntry,
  type PayrollWeekTotals,
} from "../lib/payroll/yearToDate";

const week = (partial: Partial<PayrollWeekTotals>): PayrollWeekTotals => ({
  earnings: 0,
  aguinaldoReference: 0,
  vacationsReference: 0,
  vacationPremiumReference: 0,
  deductions: 0,
  ...partial,
});

test("acumula las semanas previas del año más la semana del recibo", () => {
  const ytd = summarizeYearToDate(
    [
      week({ earnings: 2000, aguinaldoReference: 60, vacationsReference: 48, vacationPremiumReference: 12, deductions: 100 }),
      week({ earnings: 2100, aguinaldoReference: 63, vacationsReference: 50.4, vacationPremiumReference: 12.6, deductions: 0 }),
    ],
    week({ earnings: 1900, aguinaldoReference: 57, vacationsReference: 45.6, vacationPremiumReference: 11.4, deductions: 50 }),
    "2026-03-16",
  );
  assert.equal(ytd.year, 2026);
  assert.equal(ytd.earnings, 6000);
  assert.equal(ytd.aguinaldoReference, 180);
  assert.equal(ytd.vacationsReference, 144);
  assert.equal(ytd.vacationPremiumReference, 36);
  assert.equal(ytd.deductions, 150);
});

test("sin semanas previas, el acumulado es el de la semana actual", () => {
  const current = week({ earnings: 1500, aguinaldoReference: 45, vacationsReference: 36, vacationPremiumReference: 9, deductions: 25 });
  const ytd = summarizeYearToDate([], current, "2026-01-05");
  assert.deepEqual(
    {
      earnings: ytd.earnings,
      aguinaldoReference: ytd.aguinaldoReference,
      vacationsReference: ytd.vacationsReference,
      vacationPremiumReference: ytd.vacationPremiumReference,
      deductions: ytd.deductions,
    },
    current,
  );
});

test("solo cuentan semanas previas del mismo año calendario", () => {
  assert.equal(isPriorWeekInSameYear("2026-01-05", "2026-03-16"), true);
  assert.equal(isPriorWeekInSameYear("2025-12-29", "2026-03-16"), false);
  assert.equal(isPriorWeekInSameYear("2026-03-16", "2026-03-16"), false);
  assert.equal(isPriorWeekInSameYear("2026-03-23", "2026-03-16"), false);
  assert.equal(isPriorWeekInSameYear("2025-12-22", "2026-01-05"), false);
  assert.equal(isPriorWeekInSameYear("2026-12-21", "2026-12-28"), true);
});

test("totales desde el snapshot: referencias del adicional, deducciones y percepciones brutas", () => {
  const totals = weekTotalsFromSnapshotEntry({
    totalPay: 1750,
    adjustmentsSnapshot: [
      { type: "BONO", origin: "CONTRACTUAL_SUPPLEMENT", concept: "Referencia presupuestal: aguinaldo", amount: 60 },
      { type: "BONO", origin: "CONTRACTUAL_SUPPLEMENT", concept: "Referencia presupuestal: vacaciones", amount: 48 },
      { type: "BONO", origin: "CONTRACTUAL_SUPPLEMENT", concept: "Referencia presupuestal: prima vacacional", amount: 12 },
      { type: "DEDUCCION", concept: "Préstamo", amount: 200 },
      { type: "BONO", concept: "Bono extra", amount: 50 },
    ],
  });
  assert.equal(totals.aguinaldoReference, 60);
  assert.equal(totals.vacationsReference, 48);
  assert.equal(totals.vacationPremiumReference, 12);
  assert.equal(totals.deductions, 200);
  // Percepciones brutas = total pagado + deducciones (el bono ya va dentro del total).
  assert.equal(totals.earnings, 1950);
});

test("totales desde el detalle en vivo: las referencias del adicional no cuentan como deducción ni se duplican", () => {
  const totals = weekTotalsFromDetail({
    finalPay: 1600,
    supplement: { aguinaldoReference: 55, vacationsReference: 44, vacationPremiumReference: 11, total: 110 },
    adjustments: [
      { type: "BONO", origin: "CONTRACTUAL_SUPPLEMENT", concept: "Referencia presupuestal: aguinaldo", amount: 55 },
      { type: "DEDUCCION", concept: "Falta de caja", amount: 80 },
    ],
  });
  assert.equal(totals.aguinaldoReference, 55);
  assert.equal(totals.vacationsReference, 44);
  assert.equal(totals.vacationPremiumReference, 11);
  assert.equal(totals.deductions, 80);
  assert.equal(totals.earnings, 1680);
});

test("deducciones: ignora bonos y el desglose informativo del adicional", () => {
  assert.equal(
    deductionsFromAdjustments([
      { type: "BONO", amount: 300 },
      { type: "DEDUCCION", origin: "CONTRACTUAL_SUPPLEMENT", amount: 999 },
      { type: "DEDUCCION", amount: 120 },
      { type: "DEDUCCION", amount: 30 },
    ]),
    150,
  );
});

test("snapshot sin ajustes produce ceros y no truena", () => {
  const totals = weekTotalsFromSnapshotEntry({ totalPay: 900, adjustmentsSnapshot: [] });
  assert.deepEqual(totals, {
    earnings: 900,
    aguinaldoReference: 0,
    vacationsReference: 0,
    vacationPremiumReference: 0,
    deductions: 0,
  });
  const sinSnapshot = weekTotalsFromSnapshotEntry({ totalPay: 900, adjustmentsSnapshot: null });
  assert.equal(sinSnapshot.earnings, 900);
});
