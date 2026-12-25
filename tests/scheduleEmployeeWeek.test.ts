import assert from "node:assert/strict";
import test from "node:test";
import {
  planClearEmployeeWeek,
  planCopyPreviousWeekForEmployee,
  summarizeEmployeeWeek,
  type EmployeeWeekShift,
} from "../lib/schedule/employeeWeek";

const RUBI = "user-rubi";
const EDGAR = "user-edgar";
const NORBERTO = "user-norberto";

const shift = (partial: Partial<EmployeeWeekShift>): EmployeeWeekShift => ({
  id: "shift-1",
  userId: RUBI,
  date: "2026-12-21",
  type: "TURNO",
  branchId: "branch-canoas",
  startTime: "10:00",
  endTime: "17:00",
  position: null,
  notes: null,
  publicationStatus: "PUBLISHED",
  ...partial,
});

test("copiar semana anterior: solo copia los turnos del empleado elegido", () => {
  const plan = planCopyPreviousWeekForEmployee({
    previousWeekShifts: [
      shift({ id: "r-lun", userId: RUBI, date: "2026-12-21" }),
      shift({ id: "r-mie", userId: RUBI, date: "2026-12-23", startTime: "12:00", endTime: "19:00" }),
      shift({ id: "e-lun", userId: EDGAR, date: "2026-12-21", branchId: "branch-veliz" }),
      shift({ id: "n-lun", userId: NORBERTO, date: "2026-12-21", branchId: "branch-barra" }),
    ],
    targetWeekShifts: [],
    userId: RUBI,
  });

  assert.equal(plan.sourceCount, 2);
  assert.equal(plan.skippedIdentical, 0);
  assert.equal(plan.toCreate.length, 2);
  assert.ok(plan.toCreate.every((s) => s.userId === RUBI));
  // Las fechas se mueven exactamente 7 días.
  assert.deepEqual(
    plan.toCreate.map((s) => s.date).sort(),
    ["2026-12-28", "2026-12-30"],
  );
});

test("copiar semana anterior: no duplica los turnos que ya existen en la semana destino", () => {
  const plan = planCopyPreviousWeekForEmployee({
    previousWeekShifts: [
      shift({ id: "r-lun", userId: RUBI, date: "2026-12-21" }),
      shift({ id: "r-mie", userId: RUBI, date: "2026-12-23", startTime: "12:00", endTime: "19:00" }),
    ],
    targetWeekShifts: [
      // Ya existe el del lunes (aunque esté en borrador, es el mismo turno).
      shift({ id: "t-lun", userId: RUBI, date: "2026-12-28", publicationStatus: "DRAFT" }),
      // Un turno idéntico pero de OTRO empleado no cuenta como duplicado.
      shift({ id: "t-lun-edgar", userId: EDGAR, date: "2026-12-28" }),
    ],
    userId: RUBI,
  });

  assert.equal(plan.sourceCount, 2);
  assert.equal(plan.skippedIdentical, 1);
  assert.equal(plan.toCreate.length, 1);
  assert.equal(plan.toCreate[0].date, "2026-12-30");
});

test("copiar semana anterior: un turno distinto el mismo día no se salta", () => {
  const plan = planCopyPreviousWeekForEmployee({
    previousWeekShifts: [shift({ id: "r-lun", userId: RUBI, date: "2026-12-21" })],
    targetWeekShifts: [
      // Mismo día destino pero otro horario: no es idéntico, se copia.
      shift({ id: "t-lun", userId: RUBI, date: "2026-12-28", startTime: "08:00", endTime: "14:00" }),
    ],
    userId: RUBI,
  });

  assert.equal(plan.skippedIdentical, 0);
  assert.equal(plan.toCreate.length, 1);
});

test("copiar semana anterior: empleado sin turnos previos no crea nada", () => {
  const plan = planCopyPreviousWeekForEmployee({
    previousWeekShifts: [shift({ id: "e-lun", userId: EDGAR, date: "2026-12-21" })],
    targetWeekShifts: [],
    userId: RUBI,
  });

  assert.equal(plan.sourceCount, 0);
  assert.equal(plan.toCreate.length, 0);
});

test("resumen de semana por empleado: cuenta borradores y publicados solo de él", () => {
  const summary = summarizeEmployeeWeek(
    [
      shift({ id: "1", userId: NORBERTO, publicationStatus: "DRAFT" }),
      shift({ id: "2", userId: NORBERTO, publicationStatus: "DRAFT" }),
      shift({ id: "3", userId: NORBERTO, publicationStatus: "PUBLISHED" }),
      shift({ id: "4", userId: RUBI, publicationStatus: "PUBLISHED" }),
    ],
    NORBERTO,
  );

  assert.deepEqual(summary, { total: 3, draft: 2, published: 1 });
});

test("limpiar semana: solo borra los turnos del empleado elegido en esa semana", () => {
  const plan = planClearEmployeeWeek(
    [
      shift({ id: "n-1", userId: NORBERTO, date: "2026-12-28", publicationStatus: "DRAFT" }),
      shift({ id: "n-2", userId: NORBERTO, date: "2026-12-29", publicationStatus: "PUBLISHED" }),
      shift({ id: "n-3", userId: NORBERTO, date: "2026-12-30", publicationStatus: "PUBLISHED" }),
      // De otro empleado: no se toca.
      shift({ id: "r-1", userId: RUBI, date: "2026-12-28" }),
      shift({ id: "e-1", userId: EDGAR, date: "2026-12-29" }),
    ],
    NORBERTO,
  );

  assert.equal(plan.total, 3);
  assert.equal(plan.draft, 1);
  assert.equal(plan.published, 2);
  assert.deepEqual(plan.deletableIds.sort(), ["n-1", "n-2", "n-3"]);
  assert.equal(plan.protectedIds.length, 0);
});

test("limpiar semana: protege los turnos que ya tienen checada registrada", () => {
  const plan = planClearEmployeeWeek(
    [
      shift({ id: "n-1", userId: NORBERTO, date: "2026-12-28" }),
      shift({ id: "n-2", userId: NORBERTO, date: "2026-12-29", hasTimeClockEntry: true }),
    ],
    NORBERTO,
  );

  assert.deepEqual(plan.deletableIds, ["n-1"]);
  assert.deepEqual(plan.protectedIds, ["n-2"]);
});
