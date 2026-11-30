import assert from "node:assert/strict";
import { test } from "node:test";
import { canAccessModule } from "../../lib/permission-modules";

const home = "/cash-cuts";
const daily = "/cash-cuts/daily";

test("cashiers can complete their operational flow with either cash permission", () => {
  for (const granted of [home, daily]) {
    for (const requested of [home, daily]) {
      assert.equal(canAccessModule("ENCARGADO", [granted], requested), true);
    }
  }
});

test("cashier alias grants neither unrelated cash modules nor access without a cash permission", () => {
  for (const requested of [home, daily]) {
    assert.equal(canAccessModule("ENCARGADO", ["/pos"], requested), false);
    assert.equal(canAccessModule("ENCARGADO", [], requested), false);
  }
  for (const requested of ["/cash-cuts/history", "/cash-cuts/audit", "/cash-cuts/safe", "/cash-cuts/branches"]) {
    assert.equal(canAccessModule("ENCARGADO", [home, daily], requested), false);
  }
});

test("other roles retain their explicit module permissions", () => {
  for (const role of ["GERENTE", "CONSULTA", "OPERATOR"]) {
    assert.equal(canAccessModule(role, [home], daily), false);
    assert.equal(canAccessModule(role, [daily], home), false);
  }
  assert.equal(canAccessModule("ADMIN", [], daily), true);
});
