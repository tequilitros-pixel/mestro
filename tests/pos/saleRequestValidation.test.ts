import assert from "node:assert/strict";
import test from "node:test";
import { resolveCustomLineQuantity, validateClientCreatedAt } from "../../lib/pos/saleRequestValidation";

test("línea personalizada sin cantidad explícita cobra 1", () => {
  assert.deepEqual(resolveCustomLineQuantity(undefined), { quantity: 1 });
});

test("línea personalizada con cantidad 3 cobra 3 (regresión H8b)", () => {
  assert.deepEqual(resolveCustomLineQuantity(3), { quantity: 3 });
});

test("línea personalizada rechaza cantidad cero, negativa o fraccionaria", () => {
  for (const value of [0, -2, 1.5, Number.NaN]) {
    const result = resolveCustomLineQuantity(value);
    assert.ok("error" in result, `cantidad ${value} debe rechazarse`);
  }
});

const NOW = new Date("2026-12-06T18:00:00.000Z");

test("clientCreatedAt ausente usa el momento del servidor", () => {
  assert.deepEqual(validateClientCreatedAt(undefined, NOW), { date: NOW });
});

test("clientCreatedAt dentro de la ventana se acepta tal cual", () => {
  const value = "2026-12-04T18:00:00.000Z"; // 2 días atrás (evento offline)
  const result = validateClientCreatedAt(value, NOW);
  assert.ok("date" in result);
  assert.equal(result.date.toISOString(), value);
});

test("clientCreatedAt de más de 7 días se rechaza", () => {
  const result = validateClientCreatedAt("2026-11-20T18:00:00.000Z", NOW);
  assert.ok("error" in result);
});

test("clientCreatedAt futuro más allá de 5 minutos se rechaza", () => {
  const result = validateClientCreatedAt("2026-12-06T19:00:00.000Z", NOW);
  assert.ok("error" in result);
});

test("clientCreatedAt con pocos minutos de desfase de reloj se acepta", () => {
  const result = validateClientCreatedAt("2026-12-06T18:03:00.000Z", NOW);
  assert.ok("date" in result);
});

test("clientCreatedAt inválido se rechaza", () => {
  const result = validateClientCreatedAt("no-es-fecha", NOW);
  assert.ok("error" in result);
});
