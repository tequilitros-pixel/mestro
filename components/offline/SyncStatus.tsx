"use client";

import { useOfflineSync } from "./OfflineProvider";
import { discardDuplicateClockIn, flagInterruptedOperationForReview, listOperations, retryQueuedOperation } from "@/lib/offline/queue";
import { useState } from "react";
import { formatBusinessDateTime } from "@/lib/dateTime";
import { formatSyncStatusLabel } from "@/lib/offline/status";
import { getMyOpenShift } from "@/app/actions/timeclock";
import { conflictingClockIn, describeFailedOperation, isComparableClockIn, localSyncReference } from "@/lib/offline/review";

export default function SyncStatus() {
  const { snapshot, syncNow } = useOfflineSync();
  const [reviewing, setReviewing] = useState(false);

  async function handleClick() {
    if (reviewing) return;
    setReviewing(true);
    try {
      if (snapshot.syncing) {
        const inFlight = (await listOperations()).find((operation) => operation.status === "syncing");
        if (inFlight && window.confirm(
          "Hay una operación que no recibió confirmación. Antes de recuperarla verifica si la venta existe en el historial del POS. ¿Marcarla para revisión manual?",
        )) {
          const changed = await flagInterruptedOperationForReview(inFlight.id);
          if (!changed) window.alert("Todavía se está procesando o no han transcurrido 5 minutos. No se ha reenviado.");
        }
        return;
      }
      if (snapshot.failed > 0) {
        const failed = (await listOperations()).find((operation) => operation.status === "failed");
        if (!failed) return;
        const detail = describeFailedOperation(failed);
        const localClockIn = conflictingClockIn(failed);
        if (localClockIn) {
          const open = await getMyOpenShift();
          if (!open || !isComparableClockIn(localClockIn, open)) {
            window.alert(`Entrada local (${localSyncReference(failed.id)}) del ${formatBusinessDateTime(localClockIn.clockIn)}. No coincide con un turno activo de la misma sucursal. No se cambió nada; revisa Checador.`);
            return;
          }
          if (!window.confirm(
            `Checador · ${localSyncReference(failed.id)}\n\nEntrada local: ${formatBusinessDateTime(localClockIn.clockIn)}.\nTurno abierto en ${open.branch.name}: ${formatBusinessDateTime(open.clockIn)}.\n\nSi son del mismo turno, confirma para conservar el turno abierto y descartar solo la entrada local.`,
          )) return;
          const current = await getMyOpenShift();
          if (!current || current.id !== open.id || current.branchId !== open.branchId
            || new Date(current.clockIn).getTime() !== new Date(open.clockIn).getTime()) {
            window.alert("El turno abierto cambió. No se descartó nada; revisa Checador.");
            return;
          }
          const result = await discardDuplicateClockIn(failed.id, current);
          if (result === "dependent-clock-out") {
            window.alert("Hay una salida pendiente ligada a esa entrada local. No se descartó nada. Solicita revisión en Checador.");
            return;
          }
          if (result !== "discarded") {
            window.alert("La operación local cambió. No se descartó nada.");
            return;
          }
          try {
            const key = "maestro:timeclock-open-shift";
            const stored = JSON.parse(localStorage.getItem(key) ?? "null") as { id?: string } | null;
            if (stored?.id === failed.id) localStorage.setItem(key, JSON.stringify({
              id: current.id, clockIn: current.clockIn, branch: current.branch,
            }));
          } catch { /* La cola ya se guardó; Checador puede actualizar su copia al abrirse. */ }
          await syncNow();
          return;
        }
        if (failed.kind === "pos.sale.create") {
          const created = Number.isFinite(Date.parse(failed.createdAt)) ? ` · ${formatBusinessDateTime(failed.createdAt)}` : "";
          window.alert(`${localSyncReference(failed.id)}${created}\n\nMotivo: ${detail}\n\nNo se reenvió el cobro. Consulta Transacciones para compararlo con las ventas del servidor.`);
          return;
        }
        if (!window.confirm(
          `Operación pendiente (${localSyncReference(failed.id)}).\n\nMotivo: ${detail}\n\n¿Quieres volver a sincronizarla?`,
        )) return;
        if (await retryQueuedOperation(failed.id)) await syncNow();
        return;
      }
      await syncNow();
    } catch {
      window.alert("No se pudo revisar la cola offline. Conserva este dispositivo y vuelve a intentarlo.");
    } finally {
      setReviewing(false);
    }
  }

  const label = formatSyncStatusLabel(snapshot);

  const color = !snapshot.online
    ? "bg-amber-500"
    : snapshot.failed
      ? "bg-error"
      : snapshot.syncing || snapshot.pending
        ? "bg-on-surface-variant"
        : "bg-emerald-500";

  return (
    <button
      type="button"
      disabled={reviewing}
      onClick={() => void handleClick()}
      title={snapshot.lastSyncedAt ? `Última sincronización: ${formatBusinessDateTime(snapshot.lastSyncedAt)}` : "Sin sincronizaciones registradas"}
      className="flex items-center gap-2 rounded-full border border-outline-variant bg-surface-container px-3 py-1.5 text-xs font-bold text-on-surface-variant"
    >
      <span className={`h-2 w-2 rounded-full ${color}`} aria-hidden="true" />
      {label}
    </button>
  );
}
