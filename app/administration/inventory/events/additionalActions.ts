"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { DomainError } from "@/lib/domain/errors";
import { requireModuleActionAccess } from "@/lib/auth";
import { basePerUnit } from "@/lib/inventory/eventAnalytics";
import { normalizeManualInventoryQuantity } from "@/lib/inventory/manualMovements";
import { getNormalizedContentPerUnit, getPiecePresentationSize } from "@/lib/inventory/units";
import { recordEventAdditionalMovement } from "@/lib/inventory/eventAdditionalMovements";
import { executeIdempotent } from "@/lib/pos2/idempotency";
import { generateOperationId } from "@/lib/pos2/operationId";

class EventInputError extends Error {}

function normalizedFactor(product: Parameters<typeof normalizeManualInventoryQuantity>[0]) {
  const packageSize = getPiecePresentationSize(product);
  if (packageSize) return new Prisma.Decimal(packageSize);
  if (product.inventoryBaseUnit) {
    try {
      return normalizeManualInventoryQuantity(product, 1);
    } catch {
      const presentationFactor = getNormalizedContentPerUnit(product);
      if (presentationFactor !== null && product.handlingUnit) {
        return new Prisma.Decimal(presentationFactor);
      }
      throw new EventInputError("Configura la unidad y presentación del producto antes de cargarlo al evento.");
    }
  }
  return new Prisma.Decimal(basePerUnit({
    unit: product.unit,
    contentPerUnit: product.contentPerUnit === null ? null : Number(product.contentPerUnit),
    contentUnit: product.contentUnit,
  }));
}

function readQuantity(value: string, allowZero = false) {
  const raw = value.trim();
  if (!/^\d+(?:\.\d{1,3})?$/.test(raw)) {
    throw new EventInputError("Captura una cantidad válida con hasta tres decimales.");
  }
  const quantity = new Prisma.Decimal(raw);
  if ((!allowZero && quantity.isZero()) || quantity.gt("999999999.999")) {
    throw new EventInputError("La cantidad debe ser mayor a cero y estar dentro del límite permitido.");
  }
  return quantity;
}

async function requireBranchAccess(tx: Prisma.TransactionClient, user: { id: string; role: string }, branchId: string) {
  const branch = await tx.branch.findUnique({ where: { id: branchId }, select: { active: true } });
  if (!branch?.active) throw new EventInputError("Selecciona una sucursal activa.");
  if (user.role !== "ADMIN" && !await tx.userBranch.findFirst({ where: { userId: user.id, branchId } })) {
    throw new EventInputError("No tienes acceso a esa sucursal.");
  }
}

function actionError(error: unknown, fallback: string) {
  if (error instanceof EventInputError || error instanceof DomainError) return error.message;
  console.error(fallback, error);
  return fallback;
}

export type AdditionalActionResult =
  | { success: true; message: string; id?: string; nextOperationId: string }
  | { success: false; error: string };

export async function registerEventEntryAction(input: {
  eventId: string;
  sourceBranchId: string | null;
  items: Array<{ productId: string; quantity: string }>;
  notes: string;
  operationId: string;
}): Promise<AdditionalActionResult> {
  try {
    const user = await requireModuleActionAccess("/administration/inventory/events");
    const notes = input.notes.trim().slice(0, 500);
    const items = input.items.map(({ productId, quantity }) => ({
      productId, quantity: readQuantity(quantity).toString(),
    })).sort((a, b) => a.productId.localeCompare(b.productId));
    const ids = items.map((item) => item.productId);
    if (!ids.length || new Set(ids).size !== ids.length) {
      throw new EventInputError("Captura al menos un producto y una sola cantidad por producto.");
    }
    const branchId = input.sourceBranchId;
    await executeIdempotent({
      operationId: input.operationId,
      command: "RegisterEventEntry",
      payload: { eventId: input.eventId, actorId: user.id, branchId, items, notes },
      receiptContext: { actorId: user.id, branchId: branchId ?? undefined },
      transactionOptions: { timeout: 60000 },
      execute: async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "ServiceEvent" WHERE "id"=${input.eventId} FOR UPDATE`;
        const event = await tx.serviceEvent.findUnique({ where: { id: input.eventId } });
        if (!event || event.returnConfirmedAt || event.status === "CANCELLED" || event.status === "COMPLETED") {
          throw new EventInputError("El evento ya no admite entradas de inventario.");
        }
        if (branchId !== null) {
          if (!event.checkoutConfirmedAt) throw new EventInputError("Confirma la salida antes de registrar envíos desde una sucursal.");
          await requireBranchAccess(tx, user, branchId);
        }

        await tx.$queryRaw`SELECT "id" FROM "InventoryProduct" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
        const products = await tx.inventoryProduct.findMany({
          where: { id: { in: ids }, isActive: true, archivedAt: null, trackStock: true },
        });
        if (products.length !== ids.length) throw new EventInputError("Uno de los productos ya no está disponible para inventario.");
        const byId = new Map(products.map((product) => [product.id, product]));
        const entries = items.map((item): Prisma.EventAddedProductCreateManyInput => {
          const product = byId.get(item.productId)!;
          const quantity = new Prisma.Decimal(item.quantity);
          const normalizedQuantity = quantity.times(normalizedFactor(product));
          if (normalizedQuantity.gt("99999999999.999") || normalizedQuantity.toDecimalPlaces(3).isZero()) {
            throw new EventInputError(`Revisa la cantidad de ${product.name} para esta presentación.`);
          }
          return {
            eventId: event.id,
            productId: product.id,
            sourceType: branchId === null ? "OTRO" : "ENVIO_SUCURSAL",
            sourceBranchId: branchId,
            quantityOriginal: quantity,
            handlingUnit: product.handlingUnit,
            contentPerUnit: product.contentPerUnit,
            contentUnit: product.contentUnit,
            normalizedQuantity,
            unitCost: product.unitCost,
            totalCost: product.unitCost?.times(quantity).toDecimalPlaces(2) ?? null,
            notes: notes || null,
            addedById: user.id,
          };
        });
        const additions = await tx.eventAddedProduct.createManyAndReturn({ data: entries });
        if (branchId !== null) {
          for (const addition of additions.sort((a, b) => a.productId!.localeCompare(b.productId!))) {
            const product = byId.get(addition.productId!)!;
            try {
              const movementId = await recordEventAdditionalMovement(tx, {
                addition, product, branchId, actorId: user.id, operationId: input.operationId, returning: false,
              });
              await tx.eventAddedProduct.update({ where: { id: addition.id }, data: { movementId } });
            } catch (error) {
              if (error instanceof Error && error.message.startsWith("Existencia insuficiente")) {
                throw new EventInputError(`${product.name}. ${error.message}`);
              }
              throw error;
            }
          }
        }
        return { type: "EventEntry", id: input.operationId, additionIds: additions.map(({ id }) => id) };
      },
    });
    revalidatePath(`/administration/inventory/events/${input.eventId}`);
    return { success: true, message: "Entrada guardada.", nextOperationId: generateOperationId() };
  } catch (error) {
    return { success: false, error: actionError(error, "No fue posible guardar la entrada de inventario.") };
  }
}

export async function captureEventSupplyReturnAction(input: {
  eventId: string;
  additionId: string;
  returnedQuantity: string;
  returnedOpenQuantity: string;
  operationId: string;
}): Promise<AdditionalActionResult> {
  try {
    const user = await requireModuleActionAccess("/administration/inventory/events");
    const returned = readQuantity(input.returnedQuantity, true);
    const open = readQuantity(input.returnedOpenQuantity || "0", true);
    const { result } = await executeIdempotent({
      operationId: input.operationId,
      command: "CaptureEventSupplyReturn",
      payload: { eventId: input.eventId, additionId: input.additionId, returned: returned.toString(), open: open.toString() },
      receiptContext: { actorId: user.id },
      execute: async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "ServiceEvent" WHERE "id"=${input.eventId} FOR UPDATE`;
        const event = await tx.serviceEvent.findUnique({ where: { id: input.eventId } });
        if (!event?.checkoutConfirmedAt || event.returnConfirmedAt || event.status === "CANCELLED") {
          throw new EventInputError("El regreso de este evento ya no está abierto.");
        }
        const addition = await tx.eventAddedProduct.findFirst({
          where: { id: input.additionId, eventId: input.eventId, status: "ACTIVO", sourceType: "ENVIO_SUCURSAL" },
        });
        if (!addition?.sourceBranchId) throw new EventInputError("La carga adicional no pertenece a este evento.");
        await requireBranchAccess(tx, user, addition.sourceBranchId);
        const factor = new Prisma.Decimal(addition.normalizedQuantity).div(addition.quantityOriginal);
        if (open.gt(0) && (!addition.contentPerUnit || open.gte(factor))) {
          throw new EventInputError("El remanente abierto debe ser menor a una presentación.");
        }
        if (returned.plus(open.div(factor)).gt(addition.quantityOriginal)) {
          throw new EventInputError("Lo regresado no puede superar la carga adicional.");
        }
        const changed = addition.returnBranchId === null
          || !new Prisma.Decimal(addition.returnedQuantity).eq(returned)
          || !new Prisma.Decimal(addition.returnedOpenQuantity ?? 0).eq(open);
        if (changed) {
          await tx.eventAddedProduct.update({
            where: { id: addition.id },
            data: {
              returnedQuantity: returned,
              returnedOpenQuantity: open,
              returnBranchId: addition.sourceBranchId,
            },
          });
          await tx.eventAddedProductLog.create({
            data: {
              addedProductId: addition.id,
              field: "returnCapture",
              oldValue: addition.returnBranchId === null ? null : `${addition.returnedQuantity}/${addition.returnedOpenQuantity ?? 0}`,
              newValue: `${returned}/${open}`,
              changedById: user.id,
            },
          });
        }
        return { type: "EventAddedProductReturn", id: addition.id };
      },
    });
    revalidatePath(`/administration/inventory/events/${input.eventId}`);
    return { success: true, message: "Regreso adicional capturado.", id: String(result.id), nextOperationId: generateOperationId() };
  } catch (error) {
    return { success: false, error: actionError(error, "No fue posible capturar el regreso adicional.") };
  }
}
