import assert from "node:assert/strict";
import test from "node:test";
import { ROLES_CON_SUCURSAL } from "../lib/personnelRoles";

// Regresión 2026-12-28: Abram (Operador de Barra) no podía recibir
// horas manuales en Nómina porque el selector de sucursal sale de las
// sucursales asignadas (UserBranch) y Personal no permitía asignarle
// ninguna: el campo solo existía para ADMIN/GERENTE/ENCARGADO y al
// guardar a un Operador sus asignaciones se guardaban vacías.
test("los Operadores pueden tener sucursales asignadas en Personal", () => {
  assert.ok(ROLES_CON_SUCURSAL.includes("OPERATOR"));
});

test("los demás roles operativos conservan sucursales asignadas", () => {
  for (const role of ["ADMIN", "GERENTE", "ENCARGADO"] as const) {
    assert.ok(ROLES_CON_SUCURSAL.includes(role), `${role} debe conservar sucursal`);
  }
});

test("el rol de solo consulta sigue sin sucursales asignadas", () => {
  assert.ok(!ROLES_CON_SUCURSAL.includes("CONSULTA"));
});
