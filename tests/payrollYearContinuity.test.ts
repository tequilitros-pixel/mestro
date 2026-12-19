import assert from "node:assert/strict";
import test from "node:test";
import { buildYearContinuity } from "../lib/payroll/yearContinuity";
import { addDaysToDateOnly, mondayOfWeek } from "../lib/dateOnly";

test("el panel cubre todas las semanas del año, de lunes a domingo", () => {
  const { weeks, summary } = buildYearContinuity(2027, [], "2027-01-01");
  assert.equal(weeks[0].weekStart, mondayOfWeek("2027-01-01"));
  assert.equal(weeks[0].weekStart, "2026-12-28");
  assert.equal(weeks.length, 53);
  const total = Object.values(summary).reduce((sum, count) => sum + count, 0);
  assert.equal(total, weeks.length);
  for (const week of weeks) {
    assert.equal(week.weekEnd, addDaysToDateOnly(week.weekStart, 6));
  }
  assert.equal(weeks[weeks.length - 1].weekStart, "2027-12-27");
});

test("semana transcurrida sin periodo es FALTANTE; la actual es EN_CURSO; las demás FUTURA", () => {
  // Miércoles 20 de enero de 2027.
  const { weeks } = buildYearContinuity(2027, [], "2027-01-20");
  const byStart = new Map(weeks.map((week) => [week.weekStart, week.status]));
  assert.equal(byStart.get("2026-12-28"), "FALTANTE"); // terminó el 3 de enero
  assert.equal(byStart.get("2027-01-11"), "FALTANTE"); // terminó el 17 de enero
  assert.equal(byStart.get("2027-01-18"), "EN_CURSO"); // contiene el 20 de enero
  assert.equal(byStart.get("2027-01-25"), "FUTURA");
});

test("una semana con periodo conserva su estado real y no cuenta como faltante", () => {
  const { weeks, summary } = buildYearContinuity(
    2026,
    [
      { weekStart: "2026-09-07", status: "PAGADA" },
      { weekStart: "2026-09-14", status: "BORRADOR" },
    ],
    "2026-09-16",
  );
  const byStart = new Map(weeks.map((week) => [week.weekStart, week.status]));
  assert.equal(byStart.get("2026-09-07"), "PAGADA");
  assert.equal(byStart.get("2026-09-14"), "BORRADOR");
  assert.equal(byStart.get("2026-08-31"), "FALTANTE"); // terminó el 6 de septiembre
  assert.equal(summary.PAGADA, 1);
  assert.equal(summary.BORRADOR, 1);
  assert.ok(summary.FALTANTE > 0);
});

test("el resumen cuadra con la lista de semanas", () => {
  const { weeks, summary } = buildYearContinuity(
    2026,
    [{ weekStart: "2026-01-05", status: "REVISION" }],
    "2026-03-10",
  );
  const counted = weeks.reduce(
    (acc, week) => ({ ...acc, [week.status]: (acc[week.status] ?? 0) + 1 }),
    {} as Record<string, number>,
  );
  assert.equal(summary.REVISION, counted.REVISION);
  assert.equal(summary.FALTANTE, counted.FALTANTE);
  assert.equal(summary.FUTURA, counted.FUTURA);
});
