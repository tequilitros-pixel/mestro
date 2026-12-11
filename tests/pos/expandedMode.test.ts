import assert from "node:assert/strict";
import test from "node:test";
import {
  POS_EXPANDED_BODY_CLASS,
  POS_EXPANDED_STORAGE_KEY,
  parseExpandedPreference,
  serializeExpandedPreference,
  shouldShowLineDiscountActions,
  shouldShowSaleDiscountAction,
} from "../../lib/pos/expandedMode";

test("la preferencia expandida solo se activa con el valor exacto 'true'", () => {
  assert.equal(parseExpandedPreference("true"), true);
  assert.equal(parseExpandedPreference("false"), false);
  assert.equal(parseExpandedPreference(null), false);
  assert.equal(parseExpandedPreference(""), false);
  assert.equal(parseExpandedPreference("1"), false);
  assert.equal(parseExpandedPreference("TRUE"), false);
});

test("serializar y leer la preferencia es un viaje de ida y vuelta", () => {
  assert.equal(parseExpandedPreference(serializeExpandedPreference(true)), true);
  assert.equal(parseExpandedPreference(serializeExpandedPreference(false)), false);
});

test("las acciones de descuento/cortesía por línea se ven en modo normal y expandido", () => {
  // Regresión del 10 dic 2026: en modo expandido la fila de cada
  // producto se ocultaba y "Marcar como cortesía" no aparecía.
  assert.equal(shouldShowLineDiscountActions({ isCustom: false, expanded: false }), true);
  assert.equal(shouldShowLineDiscountActions({ isCustom: false, expanded: true }), true);
});

test("la línea de cobro personalizado nunca muestra acciones de descuento/cortesía", () => {
  assert.equal(shouldShowLineDiscountActions({ isCustom: true, expanded: false }), false);
  assert.equal(shouldShowLineDiscountActions({ isCustom: true, expanded: true }), false);
});

test("el botón de descuento de la venta se ve en modo normal y expandido", () => {
  assert.equal(shouldShowSaleDiscountAction({ expanded: false }), true);
  assert.equal(shouldShowSaleDiscountAction({ expanded: true }), true);
});

test("la clave de almacenamiento y la clase del body son estables", () => {
  // Cambiarlas rompería la preferencia guardada en las tabletas y las
  // reglas de globals.css que ocultan el chrome del AppShell.
  assert.equal(POS_EXPANDED_STORAGE_KEY, "maestro:pos-expanded");
  assert.equal(POS_EXPANDED_BODY_CLASS, "pos-expanded");
});
