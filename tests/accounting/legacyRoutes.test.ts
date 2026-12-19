import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCOUNTING_SECTIONS,
  accountingSectionPathForView,
  legacyAccountingRedirectTarget,
} from "../../lib/accounting/legacyRoutes";

test("las vistas históricas se resuelven a su ruta de sección", () => {
  assert.equal(accountingSectionPathForView("summary"), "/accounting");
  assert.equal(accountingSectionPathForView("payroll"), "/accounting/nomina");
  assert.equal(accountingSectionPathForView("sales"), "/accounting/ventas");
  assert.equal(
    accountingSectionPathForView("inventory"),
    "/accounting/inventario",
  );
  assert.equal(accountingSectionPathForView("otra"), null);
  assert.equal(ACCOUNTING_SECTIONS.gastos, "/accounting/gastos");
  assert.equal(ACCOUNTING_SECTIONS.categorias, "/accounting/categorias");
});

test("view=payroll/sales/inventory redirige a su sección conservando sucursal y periodo", () => {
  assert.equal(
    legacyAccountingRedirectTarget({
      view: "payroll",
      branch: "veliz",
      period: "week",
      date: "2026-12-19",
    }),
    "/accounting/nomina?period=week&date=2026-12-19&branch=veliz",
  );
  assert.equal(
    legacyAccountingRedirectTarget({ view: "sales", branch: "canoas" }),
    "/accounting/ventas?branch=canoas",
  );
  assert.equal(
    legacyAccountingRedirectTarget({ view: "inventory", period: "year" }),
    "/accounting/inventario?period=year",
  );
});

test("los filtros del registro de gastos llevan a /accounting/gastos", () => {
  assert.equal(
    legacyAccountingRedirectTarget({
      period: "month",
      date: "2026-12-01",
      category: "renta",
    }),
    "/accounting/gastos?period=month&date=2026-12-01&category=renta",
  );
  assert.equal(
    legacyAccountingRedirectTarget({ status: "voided", branch: "veliz" }),
    "/accounting/gastos?branch=veliz&status=voided",
  );
  assert.equal(
    legacyAccountingRedirectTarget({ page: "3" }),
    "/accounting/gastos?page=3",
  );
  // Con view de sección, la sección manda aunque vengan filtros de gastos.
  assert.equal(
    legacyAccountingRedirectTarget({ view: "payroll", category: "renta" }),
    "/accounting/nomina",
  );
});

test("view=summary o desconocido se limpia y queda en Resumen", () => {
  assert.equal(
    legacyAccountingRedirectTarget({
      view: "summary",
      branch: "veliz",
      period: "day",
      date: "2026-12-19",
    }),
    "/accounting?period=day&date=2026-12-19&branch=veliz",
  );
  assert.equal(legacyAccountingRedirectTarget({ view: "xyz" }), "/accounting");
});

test("la portada sin parámetros heredados no redirige", () => {
  assert.equal(legacyAccountingRedirectTarget({}), null);
  assert.equal(legacyAccountingRedirectTarget({ branch: "veliz" }), null);
  assert.equal(
    legacyAccountingRedirectTarget({ period: "year", date: "2026-01-15" }),
    null,
  );
  // Valores repetidos o no textuales se ignoran como hacía la página anterior.
  assert.equal(
    legacyAccountingRedirectTarget({ view: ["payroll", "sales"] }),
    null,
  );
});
