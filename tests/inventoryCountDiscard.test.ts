import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import {
  applyInventoryCountDiscard,
  validateInventoryCountDiscard,
  INVENTORY_COUNT_DISCARD_ACTION,
  INVENTORY_COUNT_DISCARD_ENTITY_TYPE,
} from "../lib/inventory/countDiscard";

test("un ADMIN puede descartar un borrador con motivo válido y el motivo se recorta", () => {
  const result = validateInventoryCountDiscard({
    role: "ADMIN",
    status: "BORRADOR",
    reason: "  Se creó dos veces por error  ",
  });
  assert.deepEqual(result, { ok: true, reason: "Se creó dos veces por error" });
});

test("solo el rol ADMIN puede descartar", () => {
  for (const role of ["GERENTE", "ENCARGADO", "CONSULTA", ""]) {
    const result = validateInventoryCountDiscard({
      role,
      status: "BORRADOR",
      reason: "Se creó por error",
    });
    assert.deepEqual(result, { ok: false, code: "PERMISSION_DENIED" });
  }
});

test("solo se descartan conteos en borrador", () => {
  for (const status of ["CERRADO", "ANULADO"]) {
    const result = validateInventoryCountDiscard({
      role: "ADMIN",
      status,
      reason: "Se creó por error",
    });
    assert.deepEqual(result, { ok: false, code: "COUNT_NOT_DRAFT" });
  }
});

test("el motivo es obligatorio y debe ser explicativo", () => {
  assert.deepEqual(
    validateInventoryCountDiscard({ role: "ADMIN", status: "BORRADOR", reason: "" }),
    { ok: false, code: "DISCARD_REASON_REQUIRED" },
  );
  assert.deepEqual(
    validateInventoryCountDiscard({ role: "ADMIN", status: "BORRADOR", reason: "   " }),
    { ok: false, code: "DISCARD_REASON_REQUIRED" },
  );
  assert.deepEqual(
    validateInventoryCountDiscard({ role: "ADMIN", status: "BORRADOR", reason: "no" }),
    { ok: false, code: "DISCARD_REASON_TOO_SHORT" },
  );
  assert.deepEqual(
    validateInventoryCountDiscard({ role: "ADMIN", status: "BORRADOR", reason: "x".repeat(501) }),
    { ok: false, code: "DISCARD_REASON_TOO_LONG" },
  );
});

test("aplicar el descarte solo anula el conteo y registra auditoría, sin tocar inventario", async () => {
  const calls: Array<{ delegate: string; args: unknown }> = [];
  const guard = (delegate: string) =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "update" || prop === "create") {
            return async (args: unknown) => {
              calls.push({ delegate, args });
              return {};
            };
          }
          throw new Error(`Acceso inesperado a ${delegate}.${String(prop)}`);
        },
      },
    );
  // Cualquier otro delegado (inventoryMovement, inventoryBalance, etc.)
  // haría explotar la prueba: el descarte no debe tocar el inventario.
  const tx = new Proxy(
    { inventoryCount: guard("inventoryCount"), auditEvent: guard("auditEvent") },
    {
      get(target, prop, receiver) {
        if (prop in target) return Reflect.get(target, prop, receiver);
        throw new Error(`Delegado inesperado en la transacción: ${String(prop)}`);
      },
    },
  ) as unknown as Prisma.TransactionClient;

  await applyInventoryCountDiscard(tx, {
    countId: "cnt-1",
    actorId: "user-admin",
    branchId: "branch-1",
    countType: "WEEKLY",
    reason: "Se creó dos veces por error",
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    delegate: "inventoryCount",
    args: { where: { id: "cnt-1" }, data: { status: "ANULADO" } },
  });
  assert.equal(calls[1].delegate, "auditEvent");
  const auditArgs = calls[1].args as {
    data: {
      actorId: string;
      branchId: string;
      action: string;
      entityType: string;
      entityId: string;
      metadata: Record<string, unknown>;
    };
  };
  assert.equal(auditArgs.data.actorId, "user-admin");
  assert.equal(auditArgs.data.branchId, "branch-1");
  assert.equal(auditArgs.data.action, INVENTORY_COUNT_DISCARD_ACTION);
  assert.equal(auditArgs.data.entityType, INVENTORY_COUNT_DISCARD_ENTITY_TYPE);
  assert.equal(auditArgs.data.entityId, "cnt-1");
  assert.equal(auditArgs.data.metadata.reason, "Se creó dos veces por error");
  assert.equal(auditArgs.data.metadata.countType, "WEEKLY");
  assert.equal(auditArgs.data.metadata.previousStatus, "BORRADOR");
  assert.equal(auditArgs.data.metadata.newStatus, "ANULADO");
});
