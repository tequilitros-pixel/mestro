"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { discardInventoryCountAction, type ActionResult } from "../actions";
import { useToast } from "@/components/ui/Toast";
import { INVENTORY_COUNT_DISCARD_REASON_MIN_LENGTH } from "@/lib/inventory/countDiscard";

export default function DiscardCountButton({ countId }: { countId: string }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const reasonValid = reason.trim().length >= INVENTORY_COUNT_DISCARD_REASON_MIN_LENGTH;

  async function handleDiscard() {
    if (saving || submitted) return;
    if (!reasonValid) {
      setResult({ success: false, error: "El motivo del descarte es obligatorio." });
      return;
    }
    setSaving(true);
    try {
      const response = await discardInventoryCountAction(countId, reason);
      setResult(response);
      if (response.success) {
        setSubmitted(true);
        showToast("Conteo descartado. No se modificó el inventario.");
        router.refresh();
      }
    } catch {
      setResult({ success: false, error: "No fue posible confirmar el descarte. Revisa tu conexión e inténtalo de nuevo." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      {submitted && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-surface p-6 shadow-2xl">
            <h2 className="text-xl font-bold text-on-surface">Conteo descartado</h2>
            <p className="mt-2 text-sm text-on-surface-variant">
              El conteo quedó anulado y ya puedes crear uno nuevo para esta sucursal. El inventario no se modificó.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                onClick={() => router.push("/administration/inventory/branch-counts")}
                className="rounded-xl bg-primary px-4 py-2 font-semibold text-on-primary"
              >
                Volver a conteos
              </button>
              <button
                onClick={() => router.push("/administration/inventory")}
                className="rounded-xl border border-outline-variant px-4 py-2 font-semibold text-on-surface"
              >
                Volver a inventario
              </button>
            </div>
          </div>
        </div>
      )}

      {result && !result.success && (
        <div className="rounded-xl border border-error/40 bg-error/10 p-3 text-sm text-error">
          {result.error}
        </div>
      )}

      {!confirming ? (
        <button
          onClick={() => {
            setResult(null);
            setConfirming(true);
          }}
          className="rounded-xl border border-error/50 px-5 py-3 font-semibold text-error transition duration-150 ease-out hover:scale-[1.04] hover:bg-error/10 active:scale-[0.97]"
        >
          Descartar conteo
        </button>
      ) : (
        <div className="space-y-3 rounded-2xl border border-error/40 bg-error/5 p-4">
          <p className="text-sm text-on-surface">
            ¿Confirmas descartar este conteo? Se creó por error y quedará registrado como anulado.
            <span className="font-semibold"> No se cerrará ni se modificará el inventario.</span>
          </p>
          <label className="block text-sm font-medium text-on-surface" htmlFor="discard-reason">
            Motivo del descarte (obligatorio)
          </label>
          <textarea
            id="discard-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Ejemplo: se creó dos veces por error"
            className="w-full rounded-xl border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
          />
          <div className="flex items-center gap-3">
            <button
              onClick={handleDiscard}
              disabled={saving || !reasonValid}
              className="rounded-xl bg-error px-4 py-2 text-sm font-semibold text-on-error transition duration-150 ease-out hover:scale-[1.04] hover:opacity-90 active:scale-[0.97] disabled:opacity-60 disabled:hover:scale-100"
            >
              {saving ? "Descartando..." : "Sí, descartar"}
            </button>
            <button
              onClick={() => setConfirming(false)}
              disabled={saving}
              className="text-sm text-on-surface-variant hover:text-on-surface"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
