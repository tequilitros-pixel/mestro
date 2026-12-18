"use client";

import { claimQueuedOperation, completeClaimedOperation, failClaimedOperation, listOperations, releaseClaimedOperationForRetry, retryQueuedOperation } from "./queue";
import { updateReceiptSaleCode } from "./receipts";
import { classifySyncFailure, syncFailureMessage } from "./failure";
import { createSyncBlockers, isOperationBlocked, offlineQueueDecision, registerBlockedOperation } from "./syncPolicy";

let activeSync: Promise<void> | null = null;

export function syncOfflineQueue() {
  if (activeSync) return activeSync;

  activeSync = runSync().finally(() => {
    activeSync = null;
    window.dispatchEvent(new Event("maestro:sync-finished"));
  });

  return activeSync;
}

async function runSync() {
  if (!navigator.onLine) return;

  let operations = await listOperations();
  // Versiones anteriores marcaban los fallos de red ("Load failed") como
  // "failed" terminales y congelaban la cola. Un fallo de red nunca es un
  // rechazo del servidor: reactivar esas operaciones para que este mismo
  // ciclo las reintente. Los rechazos reales del servidor no se tocan.
  let requeued = false;
  for (const operation of operations) {
    if (operation.status === "failed" && classifySyncFailure(operation.lastError) === "network") {
      if (await retryQueuedOperation(operation.id)) requeued = true;
    }
  }
  if (requeued) operations = await listOperations();

  // La cola es una sola FIFO para todos los tipos, pero una operación
  // rechazada ya no la congela entera: queda "failed" visible para
  // revisión y solo bloquea a sus dependientes y a su misma familia
  // (ver syncPolicy.ts). Las canceladas quedan como evidencia local y
  // jamás se transmiten. Una "syncing" sí detiene la pasada: otra
  // pestaña puede estar recibiendo su confirmación.
  const blockers = createSyncBlockers();
  const completedIds = new Set<string>();
  for (const queued of operations) {
    if (!navigator.onLine) break;
    const decision = offlineQueueDecision(queued.status);
    if (decision === "stop") break;
    if (decision === "skip") {
      if (queued.status === "failed") registerBlockedOperation(blockers, queued);
      continue;
    }
    if (isOperationBlocked(queued, blockers)) continue;

    // Un recibo depende de la venta que lo originó. Si esa venta sigue
    // en la cola y no se completó en esta pasada, el correo espera a la
    // siguiente; el resto de la cola no se detiene por él.
    if (queued.kind === "pos.sale.email") {
      const saleId = String((queued.payload as Record<string, unknown>).saleId ?? "");
      if (!completedIds.has(saleId) && operations.some((item) =>
        item.kind === "pos.sale.create" &&
        (item.id === saleId || String((item.payload as Record<string, unknown>).saleId ?? "") === saleId) &&
        item.status !== "cancelled",
      )) continue;
    }

    const operation = await claimQueuedOperation(queued.id);
    if (!operation) break; // Otro tab ya lo tomó, canceló o actualizó.

    try {
      // Las colas antiguas podían asignar dos IDs al mismo cobro. No sabemos
      // cuál recibió el servidor: conservar ambos y exigir conciliación.
      const originalId = (operation.payload as Record<string, unknown>).clientOperationId;
      if (operation.kind === "pos.sale.create" && originalId && originalId !== operation.id) {
        throw new Error("POS_IDENTITY_REVIEW_REQUIRED: El cobro conserva dos identificadores. Verifica la venta en servidor antes de reintentar.");
      }
      const endpoint = operation.kind === "pos.sale.create"
        ? "/api/pos/sales"
        : operation.kind === "pos.sale.email"
          ? `/api/pos/sales/${String((operation.payload as Record<string, unknown>).saleId)}/receipt-email`
          : operation.kind.startsWith("timeclock.")
            ? "/api/timeclock/sync"
          : operation.kind === "cash-cut.open"
            ? "/api/cash-cuts"
            : operation.kind === "cash-cut.inflow.create"
              ? `/api/cash-cuts/${String((operation.payload as Record<string, unknown>).cashCutId)}/entradas`
              : operation.kind === "cash-cut.outflow.create"
                ? `/api/cash-cuts/${String((operation.payload as Record<string, unknown>).cashCutId)}/salidas`
                : operation.kind === "cash-cut.close"
                  ? `/api/cash-cuts/${String((operation.payload as Record<string, unknown>).cashCutId)}/cerrar`
                  : operation.kind === "cash-cut.venta.set"
                    ? `/api/cash-cuts/${String((operation.payload as Record<string, unknown>).cashCutId)}/ventas`
          : "/api/sync/operations";
      const directApiOperation = operation.kind === "pos.sale.create" || operation.kind === "pos.sale.email" || operation.kind.startsWith("cash-cut.");
      const body = directApiOperation
        ? { ...operation.payload, clientOperationId: operation.id, clientCreatedAt: operation.createdAt }
        : operation;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (response.status === 401 || response.status === 403) {
        throw new Error("La sesión no está autorizada para sincronizar");
      }

      const result = (await response.json().catch(() => null)) as
        | { success?: boolean; error?: string | { message?: string }; code?: string }
        | null;

      const accepted = directApiOperation
        ? response.ok
        : response.ok && result?.success;
      if (!accepted) {
        const message = typeof result?.error === "string" ? result.error : result?.error?.message;
        throw new Error(message ?? `Error de sincronización (${response.status})`);
      }

      await completeClaimedOperation(operation.id);
      completedIds.add(operation.id);
      // F1: si era una venta, su snapshot de recibo adopta el folio
      // real que asignó el servidor (el snapshot NO se borra con la
      // operación: vive en su propio store para reimpresión offline).
      if (operation.kind === "pos.sale.create" && typeof result?.code === "string" && result.code) {
        await updateReceiptSaleCode(operation.id, result.code);
      }
      const saleKey = (operation.payload as Record<string, unknown>).saleId;
      if (typeof saleKey === "string" && saleKey) completedIds.add(saleKey);
      try {
        localStorage.setItem("maestro:last-synced-at", new Date().toISOString());
      } catch {
        // Un fallo del indicador no debe volver a encolar una venta confirmada.
      }
    } catch (error) {
      if (classifySyncFailure(error) === "network") {
        // Sin respuesta del servidor no hay rechazo: el cobro vuelve a
        // "pending" y el próximo ciclo (30 s, evento "online" o manual)
        // lo reintenta solo. Detener ESTA pasada basta: sin red, quemar
        // el resto de la cola con fetches condenados no ayuda a nadie.
        // El orden FIFO se conserva —ninguna operación se adelanta a la
        // que falló— y la idempotencia por clientOperationId impide
        // duplicar la venta si la petición sí había llegado.
        await releaseClaimedOperationForRetry(operation.id, syncFailureMessage(error));
        break;
      }
      // Rechazo del servidor (o identidad por conciliar): queda
      // "failed" con su motivo, visible para revisión manual, y la
      // pasada CONTINÚA con las operaciones que no dependen de ella.
      // Solo sus dependientes y su misma familia esperan (syncPolicy).
      await failClaimedOperation(operation.id, syncFailureMessage(error));
      registerBlockedOperation(blockers, operation);
    }
  }
}
