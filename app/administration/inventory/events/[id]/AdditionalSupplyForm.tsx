"use client";

import { useRef, useState } from "react";
import { generateClientOperationId } from "@/lib/pos2/offline/canonical";
import { registerEventEntryAction } from "../additionalActions";

export default function AdditionalSupplyForm({
  eventId, eventName, products, branches,
}: {
  eventId: string;
  eventName: string;
  products: Array<{ id: string; name: string; unit: string }>;
  branches: Array<{ id: string; name: string }>;
}) {
  const operationId = useRef<string | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [branchId, setBranchId] = useState("");
  const [search, setSearch] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const items = Object.entries(quantities)
    .filter(([, value]) => value.trim() && Number(value) !== 0)
    .map(([productId, quantity]) => ({ productId, quantity }));
  const visible = products.filter(({ name }) => name.toLocaleLowerCase("es").includes(search.trim().toLocaleLowerCase("es")));

  async function submit() {
    if (saving || !items.length) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      operationId.current ??= generateClientOperationId();
      const result = await registerEventEntryAction({
        eventId, sourceBranchId: branchId || null, items, notes, operationId: operationId.current,
      });
      if (!result.success) {
        setError(result.error);
        return;
      }
      operationId.current = result.nextOperationId;
      setUncertain(false);
      setQuantities({});
      setNotes("");
      setSearch("");
      setMessage(`Entrada guardada en ${eventName} (${items.length} ${items.length === 1 ? "producto" : "productos"}).`);
    } catch {
      setUncertain(true);
      setError("No se pudo confirmar el guardado. Reintenta la misma entrada.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form action={submit} className="space-y-4 rounded-2xl border border-outline-variant bg-surface-container p-5">
      <h2 className="text-xl font-bold text-on-surface">Entrada de inventario · {eventName}</h2>
      <p className="text-sm text-on-surface-variant">Captura las cantidades recibidas. Al guardar se sumarán al inventario de este evento.</p>
      <fieldset disabled={saving || uncertain} className="space-y-4">
        {branches.length > 0 && (
          <label className="block text-sm">Origen de la entrada
            <select value={branchId} onChange={(event) => setBranchId(event.target.value)} className="mt-1 w-full rounded-xl border border-outline-variant bg-background px-3 py-2">
              <option value="">Entrada directa al evento</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>Envío desde {branch.name}</option>)}
            </select>
          </label>
        )}
        {branchId && <p className="text-sm text-on-surface-variant">Estas cantidades se descontarán de la sucursal de origen.</p>}
        <label className="block text-sm">Buscar producto
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} className="mt-1 w-full rounded-xl border border-outline-variant bg-background px-3 py-2" />
        </label>
        <div className="max-h-96 overflow-y-auto divide-y divide-outline-variant">
          {visible.map((product) => (
            <label key={product.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>{product.name}<span className="block text-on-surface-variant">{product.unit}</span></span>
              <input type="number" inputMode="decimal" min="0" max="999999999.999" step="0.001" placeholder="0"
                value={quantities[product.id] ?? ""} onChange={(event) => setQuantities({ ...quantities, [product.id]: event.target.value })}
                className="w-28 rounded-xl border border-outline-variant bg-background px-3 py-2 text-right" />
            </label>
          ))}
          {!visible.length && <p className="py-3 text-sm text-on-surface-variant">Sin productos para mostrar.</p>}
        </div>
        <label className="block text-sm">Referencia (opcional)
          <input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} className="mt-1 w-full rounded-xl border border-outline-variant bg-background px-3 py-2" />
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={saving || !items.length} className="rounded-xl bg-primary px-4 py-2 font-semibold text-on-primary disabled:opacity-50">
          {saving ? "Guardando…" : uncertain ? "Reintentar guardado" : "Guardar entrada"}
        </button>
        {items.length > 0 && <span className="text-sm">{items.length} {items.length === 1 ? "producto capturado" : "productos capturados"}</span>}
      </div>
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
      {message && <p role="status" className="text-sm text-tertiary-fixed-dim">{message}</p>}
    </form>
  );
}
