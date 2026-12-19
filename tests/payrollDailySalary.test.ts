import assert from "node:assert/strict";
import test from "node:test";
import { resolveDailySalary } from "../lib/payroll/dailySalary";

test("sin tarifa no hay salario diario (no se inventa)", () => {
  assert.equal(resolveDailySalary(null), null);
  assert.equal(resolveDailySalary(undefined), null);
});

test("el salario diario explícito manda sobre cualquier derivación", () => {
  assert.deepEqual(
    resolveDailySalary({ scheme: "HORA", amount: 40, dailySalary: 350 }),
    { amount: 350, source: "EXPLICITO" },
  );
  assert.deepEqual(
    resolveDailySalary({ scheme: "DIA", amount: 300, dailySalary: 320.5 }),
    { amount: 320.5, source: "EXPLICITO" },
  );
});

test("esquema DIA: el monto ya es el sueldo diario", () => {
  assert.deepEqual(
    resolveDailySalary({ scheme: "DIA", amount: 320, dailySalary: null }),
    { amount: 320, source: "ESQUEMA_DIA" },
  );
});

test("esquema HORA sin explícito: tarifa × 8, el cálculo histórico de 2026", () => {
  assert.deepEqual(
    resolveDailySalary({ scheme: "HORA", amount: 40, dailySalary: null }),
    { amount: 320, source: "TARIFA_X8" },
  );
  assert.deepEqual(
    resolveDailySalary({ scheme: "HORA", amount: 44.8 }),
    { amount: 358.4, source: "TARIFA_X8" },
  );
});

test("esquema SEMANA sin explícito: sueldo semanal ÷ 7", () => {
  assert.deepEqual(
    resolveDailySalary({ scheme: "SEMANA", amount: 3500, dailySalary: null }),
    { amount: 500, source: "SEMANA_ENTRE_7" },
  );
});

test("montos inválidos no producen salario diario", () => {
  assert.equal(resolveDailySalary({ scheme: "HORA", amount: 0 }), null);
  assert.equal(resolveDailySalary({ scheme: "HORA", amount: -10 }), null);
  assert.equal(resolveDailySalary({ scheme: "HORA", amount: Number.NaN }), null);
});

test("un explícito inválido (0 o negativo) no bloquea la derivación", () => {
  assert.deepEqual(
    resolveDailySalary({ scheme: "HORA", amount: 40, dailySalary: 0 }),
    { amount: 320, source: "TARIFA_X8" },
  );
});

test("el resultado se redondea a centavos", () => {
  assert.deepEqual(
    resolveDailySalary({ scheme: "HORA", amount: 33.333 }),
    { amount: 266.66, source: "TARIFA_X8" },
  );
});
