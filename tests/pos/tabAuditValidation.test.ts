import assert from "node:assert/strict";
import test from "node:test";
import { TAB_AUDIT_ACTIONS, validateTabAuditEventInput } from "../../lib/pos/tabAudit";

const valid = {
  eventId: "evt-1",
  kind: "TABLE_CLOSED_UNPAID",
  branchId: "branch-1",
  label: "Mesa 3",
  reason: "El cliente se fue sin pagar",
  lines: [{ name: "Cantarito", quantity: 2, unitPrice: 90 }],
  total: 180,
};

test("evento de cierre sin cobrar válido se acepta y normaliza el motivo", () => {
  const result = validateTabAuditEventInput({ ...valid, reason: "  Se fue sin pagar  " });
  assert.ok("event" in result);
  assert.equal(result.event.reason, "Se fue sin pagar");
  assert.equal(TAB_AUDIT_ACTIONS[result.event.kind], "pospress.table.closed-unpaid");
});

test("sin motivo o con motivo vacío se rechaza (H6)", () => {
  for (const reason of ["", "  ", "ab", undefined]) {
    const result = validateTabAuditEventInput({ ...valid, reason });
    assert.ok("error" in result, `motivo ${JSON.stringify(reason)} debe rechazarse`);
  }
});

test("tipo de evento desconocido se rechaza", () => {
  const result = validateTabAuditEventInput({ ...valid, kind: "SALE_DELETED" });
  assert.ok("error" in result);
});

test("líneas con cantidad o precio inválidos se rechazan", () => {
  for (const lines of [
    [{ name: "X", quantity: 0, unitPrice: 10 }],
    [{ name: "X", quantity: 1.5, unitPrice: 10 }],
    [{ name: "X", quantity: 1, unitPrice: -5 }],
    [{ name: "", quantity: 1, unitPrice: 10 }],
  ]) {
    const result = validateTabAuditEventInput({ ...valid, lines });
    assert.ok("error" in result);
  }
});

test("retiro de línea y borrado de cuenta son tipos válidos", () => {
  for (const kind of ["LINE_REMOVED", "TAB_DELETED_UNPAID"]) {
    const result = validateTabAuditEventInput({ ...valid, kind });
    assert.ok("event" in result, kind);
  }
});
