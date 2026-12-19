import assert from "node:assert/strict";
import test from "node:test";
import {
  detectSupplementWarnings,
  describeSupplementWarning,
} from "../lib/payroll/supplementWarnings";

test("sin horas no hay alerta, aunque el adicional sea $0", () => {
  const warnings = detectSupplementWarnings([
    { userId: "u1", name: "Ana", totalHours: 0, appliedPercents: [0], configuredPercent: 12 },
  ]);
  assert.equal(warnings.length, 0);
});

test("adicional en $0 con % configurado: el caso octubre 2026", () => {
  const warnings = detectSupplementWarnings([
    { userId: "u1", name: "Ana", totalHours: 40, appliedPercents: [0, 0], configuredPercent: 12 },
  ]);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].kind, "SIN_ADICIONAL");
  assert.deepEqual(warnings[0].appliedPercents, [0]);
  assert.match(describeSupplementWarning(warnings[0]), /sin adicional/);
  assert.match(describeSupplementWarning(warnings[0]), /12%/);
});

test("adicional en $0 sin % configurado también se marca", () => {
  const warnings = detectSupplementWarnings([
    { userId: "u1", name: "Ana", totalHours: 20, appliedPercents: [], configuredPercent: 0 },
  ]);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].kind, "SIN_ADICIONAL");
  assert.match(describeSupplementWarning(warnings[0]), /no tiene % configurado/);
});

test("% aplicado igual al configurado: sin alerta", () => {
  const warnings = detectSupplementWarnings([
    { userId: "u1", name: "Ana", totalHours: 40, appliedPercents: [12, 12], configuredPercent: 12 },
  ]);
  assert.equal(warnings.length, 0);
});

test("% aplicado distinto del configurado vigente", () => {
  const warnings = detectSupplementWarnings([
    { userId: "u1", name: "Ana", totalHours: 40, appliedPercents: [10], configuredPercent: 12 },
  ]);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].kind, "PORCENTAJE_DISTINTO");
  assert.match(describeSupplementWarning(warnings[0]), /10%/);
  assert.match(describeSupplementWarning(warnings[0]), /12%/);
});

test("mezcla de turnos con y sin adicional no es 'sin adicional', es % distinto", () => {
  const warnings = detectSupplementWarnings([
    { userId: "u1", name: "Ana", totalHours: 40, appliedPercents: [12, 0], configuredPercent: 12 },
  ]);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].kind, "PORCENTAJE_DISTINTO");
  assert.deepEqual(warnings[0].appliedPercents, [0, 12]);
});

test("las alertas salen ordenadas por nombre y solo para quien trabajó", () => {
  const warnings = detectSupplementWarnings([
    { userId: "u2", name: "Zoe", totalHours: 10, appliedPercents: [0], configuredPercent: 12 },
    { userId: "u1", name: "Ana", totalHours: 10, appliedPercents: [0], configuredPercent: 12 },
    { userId: "u3", name: "Luis", totalHours: 10, appliedPercents: [12], configuredPercent: 12 },
  ]);
  assert.deepEqual(warnings.map((warning) => warning.name), ["Ana", "Zoe"]);
});
