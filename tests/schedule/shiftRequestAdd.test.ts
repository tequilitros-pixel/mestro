import assert from "node:assert/strict";
import test from "node:test";
import {
  buildShiftDataFromApprovedAdd,
  publicationStatusForApprovedAdd,
  validateAddShiftProposal,
  type AddShiftProposal,
} from "../../lib/schedule/shiftRequestRules";

const CANOAS = "branch-canoas";
const VELIZ = "branch-veliz";

const proposal = (partial: Partial<AddShiftProposal> = {}): AddShiftProposal => ({
  date: "2026-12-30",
  branchId: CANOAS,
  startTime: "10:00",
  endTime: "17:00",
  reason: "Me faltó ese turno en el horario",
  ...partial,
});

const context = (partial: { branchIds?: readonly string[]; hasPendingDuplicate?: boolean } = {}) => ({
  branchIds: partial.branchIds ?? [CANOAS, VELIZ],
  hasPendingDuplicate: partial.hasPendingDuplicate ?? false,
});

test("solicitud de turno nuevo válida: sin error", () => {
  assert.equal(validateAddShiftProposal(proposal(), context()), null);
});

test("motivo obligatorio: vacío o puro espacio se rechaza", () => {
  assert.equal(
    validateAddShiftProposal(proposal({ reason: "" }), context()),
    "Explica el motivo de la solicitud.",
  );
  assert.equal(
    validateAddShiftProposal(proposal({ reason: "   " }), context()),
    "Explica el motivo de la solicitud.",
  );
});

test("fecha, sucursal y horas son obligatorias y con formato", () => {
  const expected = "Indica la fecha, la sucursal y el horario solicitado.";
  assert.equal(validateAddShiftProposal(proposal({ date: "" }), context()), expected);
  assert.equal(validateAddShiftProposal(proposal({ date: "30/12/2026" }), context()), expected);
  assert.equal(validateAddShiftProposal(proposal({ branchId: "" }), context()), expected);
  assert.equal(validateAddShiftProposal(proposal({ startTime: "" }), context()), expected);
  assert.equal(validateAddShiftProposal(proposal({ endTime: "5pm" }), context()), expected);
});

test("la sucursal debe ser una de las del trabajador", () => {
  assert.equal(
    validateAddShiftProposal(proposal({ branchId: "branch-ajena" }), context()),
    "Esa sucursal no está entre las tuyas.",
  );
  assert.equal(
    validateAddShiftProposal(proposal({ branchId: VELIZ }), context()),
    null,
  );
});

test("no se duplica una solicitud pendiente del mismo día y sucursal", () => {
  assert.equal(
    validateAddShiftProposal(proposal(), context({ hasPendingDuplicate: true })),
    "Ya tienes una solicitud pendiente para ese día y sucursal.",
  );
});

test("turno aprobado: nace publicado si la semana ya está publicada", () => {
  assert.equal(
    publicationStatusForApprovedAdd({ weekStatus: "PUBLISHED", employeeHasPublishedShiftInWeek: false }),
    "PUBLISHED",
  );
});

test("turno aprobado: nace publicado si el trabajador ya tiene turnos publicados esa semana", () => {
  assert.equal(
    publicationStatusForApprovedAdd({ weekStatus: "DRAFT", employeeHasPublishedShiftInWeek: true }),
    "PUBLISHED",
  );
  assert.equal(
    publicationStatusForApprovedAdd({ weekStatus: null, employeeHasPublishedShiftInWeek: true }),
    "PUBLISHED",
  );
});

test("turno aprobado: nace en borrador si la semana sigue en borrador", () => {
  assert.equal(
    publicationStatusForApprovedAdd({ weekStatus: "DRAFT", employeeHasPublishedShiftInWeek: false }),
    "DRAFT",
  );
  assert.equal(
    publicationStatusForApprovedAdd({ weekStatus: null, employeeHasPublishedShiftInWeek: false }),
    "DRAFT",
  );
});

test("al aprobarse se crea el turno con los datos propuestos, sin recaptura", () => {
  const date = new Date("2026-12-30T00:00:00.000Z");
  const data = buildShiftDataFromApprovedAdd(
    {
      requestedById: "user-rubi",
      proposedDate: date,
      proposedBranchId: CANOAS,
      proposedStartTime: "10:00",
      proposedEndTime: "17:00",
    },
    "PUBLISHED",
  );
  assert.equal(data.userId, "user-rubi");
  assert.equal(data.branchId, CANOAS);
  assert.equal(data.date, date);
  assert.equal(data.type, "TURNO");
  assert.equal(data.startTime, "10:00");
  assert.equal(data.endTime, "17:00");
  assert.equal(data.publicationStatus, "PUBLISHED");
  assert.equal(data.eventId, null);
});
