"use client";

import React, { useState } from "react";
import { XIcon } from "@/components/ui/icons";
import {
  DISCOUNT_REASON_OPTIONS,
  QUICK_PERCENTS,
  effectiveUnitPrice,
  type LineDiscount,
} from "@/lib/pos/lineDiscount";

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(
    value,
  );

// REASON_OPTIONS es el nombre con el que el JSX movido desde
// PosSellClient se refiere a las opciones de motivo.
const REASON_OPTIONS = DISCOUNT_REASON_OPTIONS;

export function ReasonFields({
  reasonCode,
  setReasonCode,
  reasonNote,
  setReasonNote,
}: {
  reasonCode: string;
  setReasonCode: (v: string) => void;
  reasonNote: string;
  setReasonNote: (v: string) => void;
}) {
  return (
    <>
      <div>
        <label className="mb-1 block text-xs font-semibold text-on-surface-variant">
          Motivo
        </label>
        <select
          value={reasonCode}
          onChange={(e) => setReasonCode(e.target.value)}
          className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
        >
          <option value="">Selecciona un motivo</option>
          {REASON_OPTIONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-on-surface-variant">
          {reasonCode === "OTRO" ? "Escribe el motivo" : "Descripción (opcional)"}
        </label>
        <input
          value={reasonNote}
          onChange={(e) => setReasonNote(e.target.value)}
          className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
        />
      </div>
    </>
  );
}

export function ItemDiscountModal({
  productLabel,
  unitPrice,
  initialDiscount,
  initialKind,
  onApply,
  onClose,
}: {
  productLabel: string;
  unitPrice: number;
  initialDiscount: LineDiscount | null;
  initialKind: "DESCUENTO_NORMAL" | "CORTESIA";
  onApply: (discount: LineDiscount | null) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"DESCUENTO_NORMAL" | "CORTESIA">(
    initialDiscount?.kind ?? initialKind,
  );
  const [type, setType] = useState<"PERCENT" | "AMOUNT">(initialDiscount?.type ?? "PERCENT");
  const [value, setValue] = useState(initialDiscount?.value ?? 0);
  const [reasonCode, setReasonCode] = useState(initialDiscount?.reason ?? "");
  const [reasonNote, setReasonNote] = useState(initialDiscount?.reasonNote ?? "");

  const isCortesia = kind === "CORTESIA";
  const finalPrice = isCortesia
    ? 0
    : effectiveUnitPrice(
        unitPrice,
        value > 0 ? { kind, type, value, reason: reasonCode, reasonNote } : null,
      );

  const canApply = isCortesia
    ? Boolean(reasonCode) && (reasonCode !== "OTRO" || reasonNote.trim().length > 0)
    : value > 0
      ? Boolean(reasonCode) && (reasonCode !== "OTRO" || reasonNote.trim().length > 0)
      : true;

  return (
    <ModalShell title={`${isCortesia ? "Cortesía" : "Descuento"} — ${productLabel}`} onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-xl bg-surface-container-high p-3 text-center">
          <p className="text-xs text-on-surface-variant">Precio original</p>
          <p className="text-lg font-bold text-on-surface">{formatCurrency(unitPrice)}</p>
          {(isCortesia || value > 0) && (
            <p className="mt-1 text-sm font-semibold text-tertiary-fixed-dim">
              Precio final: {formatCurrency(finalPrice)}
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => setKind("DESCUENTO_NORMAL")}
            className={`flex-1 rounded-xl border py-2 text-sm font-semibold transition ${
              kind === "DESCUENTO_NORMAL"
                ? "border-primary bg-primary/10 text-primary"
                : "border-outline-variant text-on-surface-variant"
            }`}
          >
            Descuento
          </button>
          <button
            onClick={() => setKind("CORTESIA")}
            className={`flex-1 rounded-xl border py-2 text-sm font-semibold transition ${
              kind === "CORTESIA"
                ? "border-secondary bg-secondary/10 text-secondary"
                : "border-outline-variant text-on-surface-variant"
            }`}
          >
            Cortesía
          </button>
        </div>

        {isCortesia ? (
          <p className="rounded-xl border border-secondary/30 bg-secondary/10 p-3 text-xs text-on-surface-variant">
            El producto se entrega sin costo. El inventario se descuenta igual que cualquier
            venta — solo cambia que no se cobra.
          </p>
        ) : (
          <>
            <div className="flex gap-2">
              <button
                onClick={() => setType("PERCENT")}
                className={`flex-1 rounded-xl border py-2 text-sm font-semibold transition ${
                  type === "PERCENT"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-outline-variant text-on-surface-variant"
                }`}
              >
                Porcentaje
              </button>
              <button
                onClick={() => setType("AMOUNT")}
                className={`flex-1 rounded-xl border py-2 text-sm font-semibold transition ${
                  type === "AMOUNT"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-outline-variant text-on-surface-variant"
                }`}
              >
                Cantidad fija
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-on-surface-variant">
                {type === "PERCENT" ? "Porcentaje de descuento" : "Monto de descuento"}
              </label>
              <input
                type="number"
                min={0}
                max={type === "PERCENT" ? 100 : unitPrice}
                step="0.01"
                value={value}
                onChange={(e) => setValue(Number(e.target.value))}
                className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
              />
            </div>

            {type === "PERCENT" && (
              <div className="flex flex-wrap gap-2">
                {QUICK_PERCENTS.map((pct) => (
                  <button
                    key={pct}
                    onClick={() => setValue(pct)}
                    className="rounded-lg border border-outline-variant px-3 py-1.5 text-xs font-semibold text-on-surface transition hover:border-primary"
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {(isCortesia || value > 0) && (
          <ReasonFields
            reasonCode={reasonCode}
            setReasonCode={setReasonCode}
            reasonNote={reasonNote}
            setReasonNote={setReasonNote}
          />
        )}

        <div className="flex gap-2">
          <button
            onClick={() => onApply(null)}
            className="flex-1 rounded-xl border border-outline-variant py-3 text-sm font-semibold text-on-surface-variant transition hover:border-error hover:text-error"
          >
            Quitar
          </button>
          <button
            disabled={!canApply}
            onClick={() =>
              onApply(
                isCortesia
                  ? { kind: "CORTESIA", type: "PERCENT", value: 100, reason: reasonCode, reasonNote }
                  : value > 0
                    ? { kind: "DESCUENTO_NORMAL", type, value, reason: reasonCode, reasonNote }
                    : null,
              )
            }
            className="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-on-primary transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            Aplicar
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-surface-dim/70 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="max-h-[90vh] w-full overflow-y-auto rounded-t-2xl border border-outline-variant bg-surface-container-high p-5 sm:max-w-md sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-bold text-on-surface">{title}</h3>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-on-surface-variant transition hover:bg-surface-container hover:text-on-surface"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
