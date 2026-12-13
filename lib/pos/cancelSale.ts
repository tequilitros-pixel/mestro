import "server-only";
import { prisma } from "@/lib/prisma";
import { randomUUID } from "node:crypto";
import { setRlsContext } from "@/lib/rls";
import { appendAuditEvent } from "@/lib/pos2/audit";
import { appendOutboxEvent } from "@/lib/pos2/outbox";
import { evaluateCapabilityShadow } from "@/lib/pos2/capabilities";
import { reversePospressInventoryV2 } from "@/lib/pos/pospressInventory";

export async function cancelPosSaleAtomic(input: {
  saleId: string;
  user: { id: string; role: string };
  reason: string | null;
  resolutionType?: "CANCELACION" | "REEMBOLSO";
  operationId?: string;
}) {
  return prisma.$transaction(async (tx) => {
    await setRlsContext(tx, input.user);
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "PosSale" WHERE "id" = ${input.saleId} FOR UPDATE
    `;
    if (!locked[0]) return { kind: "not_found" as const };

    const sale = await tx.posSale.findUnique({
      where: { id: input.saleId },
      include: {
        items: { include: { variant: { include: { ingredients: true } } } },
        payments: true,
        cashCut: { select: { id: true, status: true, responsibleId: true, eventId: true, eventStockIsolated: true } },
      },
    });
    if (!sale) return { kind: "not_found" as const };
    if (input.user.role !== "ADMIN") {
      const access = await tx.userBranch.findFirst({ where: { userId: input.user.id, branchId: sale.branchId }, select: { id: true } });
      if (!access) return { kind: "not_found" as const };
    }
    const lockedCuts = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT "status" FROM "CashCut" WHERE "id" = ${sale.cashCutId} FOR UPDATE
    `;
    if (!lockedCuts[0]) return { kind: "not_found" as const };
    sale.cashCut.status = lockedCuts[0].status as typeof sale.cashCut.status;
    if (sale.status === "CANCELADA") return { kind: "duplicate" as const, sale };
    if (sale.cashCut.status !== "ABIERTO" && input.user.role !== "ADMIN") {
      return { kind: "closed_cut" as const };
    }
    // Un encargado solo cancela ventas de su propio corte (que en este
    // punto sigue abierto; si estuviera cerrado ya salió por closed_cut).
    // GERENTE y ADMIN conservan la cancelación en toda su sucursal.
    if (
      input.user.role === "ENCARGADO" &&
      sale.cashCut.responsibleId !== input.user.id
    ) {
      return { kind: "not_own_cut" as const };
    }

    const resolutionType = input.resolutionType ?? "CANCELACION";
    const storedReason = input.reason
      ? `${resolutionType === "REEMBOLSO" ? "Reembolso" : "Cancelación"}: ${input.reason}`
      : resolutionType === "REEMBOLSO" ? "Reembolso" : "Cancelación";
    const cancelled = await tx.posSale.update({
      where: { id: sale.id },
      data: { status: "CANCELADA", cancelledAt: new Date(), cancelledById: input.user.id, cancelReason: storedReason },
      include: { items: true, payments: true },
    });

    if (sale.cashCut.eventStockIsolated && sale.cashCut.eventId) {
      // Revertir sólo el consumo del evento. Jamás acreditar a Barra lo
      // que no se descontó de ella al cobrar.
      await tx.eventSaleConsumption.updateMany({
        where: { saleId: sale.id, eventId: sale.cashCut.eventId, reversedAt: null },
        data: { reversedAt: new Date() },
      });
    } else {
    const pospressMovements = await tx.inventoryMovement.findMany({
      where: {
        branchId: sale.branchId,
        sourceType: "SALE",
        sourceId: sale.id,
        movementType: "SALE_CONSUMPTION",
      },
      select: {
        id: true,
        inventoryProductId: true,
        quantityDelta: true,
        unit: true,
        sourceLineId: true,
      },
    });

    if (pospressMovements.length) {
      await reversePospressInventoryV2(tx, {
        branchId: sale.branchId,
        actorId: input.user.id,
        operationId: input.operationId ?? randomUUID(),
        cancellationId: sale.id,
        movements: pospressMovements,
      });
    } else {
      const reversals = sale.items.flatMap((item) =>
        item.variant
          ? item.variant.ingredients.map((ingredient) => ({
              branchId: sale.branchId,
              productId: ingredient.inventoryProductId,
              type: "DEVOLUCION_POS" as const,
              quantity: Number(ingredient.quantity) * item.quantity,
              notes: `Cancelación de venta POS ${sale.code}`,
            }))
          : [],
      );
      if (reversals.length) await tx.inventoryEntry.createMany({ data: reversals });
    }
    }

    if (sale.cashCut.status === "ABIERTO") {
      for (const payment of sale.payments) {
        await tx.cashSalePayment.updateMany({
          where: { cashCutId: sale.cashCutId, method: payment.method },
          data: { amount: { decrement: payment.amount } },
        });
      }
    }

    await appendAuditEvent(tx, {
      actorId: input.user.id, branchId: sale.branchId, action: "pos.sale.cancelled",
      entityType: "PosSale", entityId: sale.id, operationId: input.operationId,
      metadata: { code: sale.code, cashCutOpen: sale.cashCut.status === "ABIERTO", reasonProvided: Boolean(input.reason), resolutionType, eventId: sale.cashCut.eventId ?? null, eventStockIsolated: sale.cashCut.eventStockIsolated },
    });
    await evaluateCapabilityShadow(tx, {
      actor: { id: input.user.id, role: input.user.role as "ADMIN" | "GERENTE" | "ENCARGADO" | "OPERATOR" | "CONSULTA", branchIds: input.user.role === "ADMIN" ? null : [sale.branchId] },
      capability: "pos.sale.cancel", branchId: sale.branchId, legacyAllowed: true,
      entityType: "PosSale", entityId: sale.id,
    });
    await appendOutboxEvent(tx, {
      topic: "pos.sale.cancelled", aggregate: "PosSale", aggregateId: sale.id,
      operationId: input.operationId, payload: { saleId: sale.id, branchId: sale.branchId, code: sale.code },
    });
    return { kind: "cancelled" as const, sale: cancelled };
  });
}
