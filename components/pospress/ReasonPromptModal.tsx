"use client";

import { useState } from "react";
import { XIcon } from "@/components/ui/icons";
import { TAB_AUDIT_REASON_MIN_LENGTH } from "@/lib/pos/tabAudit";

/**
 * Motivo obligatorio para acciones sensibles sobre cuentas abiertas de
 * POSpress (cerrar/borrar sin cobrar, quitar productos). Sin motivo no
 * se puede confirmar: es la huella mínima de auditoría de la acción.
 */
export default function ReasonPromptModal({
  title,
  description,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  description?: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    const trimmed = reason.trim();
    if (trimmed.length < TAB_AUDIT_REASON_MIN_LENGTH) {
      setError("Escribe el motivo: es obligatorio y queda registrado.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(trimmed);
    } catch {
      setError("No fue posible guardar el registro. Inténtalo de nuevo.");
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-surface-dim/70 p-0 sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-2xl border border-outline-variant bg-surface-container-high p-5 sm:rounded-2xl">
        <div className="mb-3 flex items-start justify-between gap-2">
          <h2 className="text-lg font-bold text-on-surface">{title}</h2>
          <button onClick={onCancel} className="rounded-lg p-1.5 hover:bg-surface">
            <XIcon className="h-5 w-5" />
          </button>
        </div>
        {description && <p className="mb-3 text-sm text-on-surface-variant">{description}</p>}
        <label className="block text-xs font-semibold text-on-surface-variant">
          Motivo (obligatorio, queda registrado)
          <textarea
            rows={3}
            autoFocus
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="ej. El cliente se fue sin pagar / Se agregó por error"
            className="mt-1 w-full rounded-xl border border-outline-variant bg-surface px-3 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/50"
          />
        </label>
        {error && <p className="mt-3 rounded-xl bg-error/10 p-3 text-sm text-error">{error}</p>}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-xl border border-outline-variant px-3 py-2.5 text-sm font-bold text-on-surface-variant hover:bg-surface"
          >
            Volver
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submit()}
            className="flex-1 rounded-xl bg-error px-3 py-2.5 text-sm font-bold text-on-error disabled:opacity-40"
          >
            {submitting ? "Guardando…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
