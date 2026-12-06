import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canSeeCashExpected,
  redactCutForRole,
  redactDifferenceAuditEntry,
} from "../../lib/cash-cuts/blind";

const NON_ADMIN_ROLES = ["GERENTE", "ENCARGADO", "CONSULTA", "OPERATOR"] as const;

test("solo ADMIN puede ver efectivo esperado y diferencia", () => {
  assert.equal(canSeeCashExpected("ADMIN"), true);
  for (const role of NON_ADMIN_ROLES) {
    assert.equal(canSeeCashExpected(role), false, role);
  }
});

test("redactCutForRole oculta esperado y diferencia a no ADMIN sin tocar lo demas", () => {
  const cut = {
    id: "cut-1",
    status: "CERRADO",
    cashCounted: 950,
    cashExpected: 1000,
    difference: -50,
    envelopeAmount: 400,
  };
  for (const role of NON_ADMIN_ROLES) {
    const redacted = redactCutForRole(cut, role);
    assert.equal(redacted.cashExpected, null, role);
    assert.equal(redacted.difference, null, role);
    // El conteo fisico y el sobre son datos del propio operador: se quedan.
    assert.equal(redacted.cashCounted, 950, role);
    assert.equal(redacted.envelopeAmount, 400, role);
  }
  // El objeto original no se muta.
  assert.equal(cut.cashExpected, 1000);
  assert.equal(cut.difference, -50);
});

test("redactCutForRole deja intacto el corte para ADMIN", () => {
  const cut = { id: "cut-1", cashExpected: 1000, difference: -50 };
  assert.equal(redactCutForRole(cut, "ADMIN"), cut);
});

test("el asiento de cierre con la diferencia incrustada se redacta para no ADMIN", () => {
  const cut = {
    id: "cut-1",
    cashExpected: 1000,
    difference: -50,
    auditEntries: [
      { action: "CERRADO", field: null, oldValue: null, newValue: "diferencia: -50" },
      { action: "CREADO", field: null, oldValue: null, newValue: null },
      { action: "EDITADO", field: "cashCounted", oldValue: "900", newValue: "950" },
    ],
  };
  const redacted = redactCutForRole(cut, "ENCARGADO");
  assert.equal(redacted.auditEntries[0].newValue, null);
  // Los asientos que no revelan la diferencia se conservan tal cual.
  assert.equal(redacted.auditEntries[1], cut.auditEntries[1]);
  assert.equal(redacted.auditEntries[2].newValue, "950");
  // Para ADMIN todo queda visible.
  assert.equal(redactCutForRole(cut, "ADMIN").auditEntries[0].newValue, "diferencia: -50");
});

test("redactDifferenceAuditEntry oculta por campo o por valor, solo a no ADMIN", () => {
  const byField = { field: "difference", oldValue: "0", newValue: "-50" };
  assert.deepEqual(redactDifferenceAuditEntry(byField, "GERENTE"), {
    field: "difference",
    oldValue: null,
    newValue: null,
  });
  assert.equal(redactDifferenceAuditEntry(byField, "ADMIN"), byField);

  const unrelated = { field: "notes", oldValue: "a", newValue: "b" };
  assert.equal(redactDifferenceAuditEntry(unrelated, "GERENTE"), unrelated);
});
