"use client";

import React from "react";
import { PrinterIcon } from "@/components/ui/icons";
import type { CashCutTicketData } from "@/lib/cash-cuts/closeTicket";
import { formatBusinessDateTime } from "@/lib/dateTime";

const formatCurrency = (val: number) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(val);

const paymentLabels: Record<string, string> = {
  EFECTIVO: "Efectivo",
  TARJETA: "Tarjeta",
  TRANSFERENCIA: "Transferencia",
  DIDI: "DiDi",
  UBER: "Uber",
  RAPPI: "Rappi",
  VALES: "Vales",
  OTRO: "Otro",
};

/**
 * Ticket de cierre de corte en 80mm, mismo patrón de impresión que el
 * recibo de venta (window.print + @media print). Pensado para
 * engraparse al sobre: el efectivo contado y el monto del sobre van
 * destacados. Esperado/diferencia solo aparecen si el dato ya los
 * trae (corte ciego: ver lib/cash-cuts/closeTicket.ts).
 */
export default function CashCutTicket({
  data,
  containerId = "cash-cut-ticket-print-area",
}: {
  data: CashCutTicketData;
  containerId?: string;
}) {
  return (
    <div
      id={containerId}
      className="mx-auto w-full max-w-[320px] bg-white p-4 font-mono text-xs leading-tight text-black"
    >
      <style>{`
        @media print {
          @page {
            margin: 0;
            size: 80mm auto;
          }
          body * {
            visibility: hidden !important;
          }
          #${containerId}, #${containerId} * {
            visibility: visible !important;
          }
          #${containerId} {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 78mm !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 4mm 2mm !important;
            background: #fff !important;
            color: #000 !important;
            box-shadow: none !important;
            border: none !important;
          }
        }
      `}</style>

      <div className="border-b border-dashed border-gray-400 pb-2 text-center">
        <h2 className="text-sm font-black uppercase tracking-wider">
          DESTILADORA DEL NORTE
        </h2>
        <p className="text-[11px] font-semibold text-gray-800">{data.branchName}</p>
        <p className="mt-1 text-[11px] font-bold uppercase">Cierre de corte de caja</p>
      </div>

      <div className="space-y-0.5 border-b border-dashed border-gray-400 py-2 text-[10px]">
        <div className="flex justify-between">
          <span className="text-gray-600">Corte:</span>
          <span className="font-bold">{data.cutCode}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-600">Encargado:</span>
          <span>{data.responsibleName}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-600">Apertura:</span>
          <span>{formatBusinessDateTime(data.openedAt)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-600">Cierre:</span>
          <span>{formatBusinessDateTime(data.closedAt)}</span>
        </div>
      </div>

      <div className="space-y-0.5 border-b border-dashed border-gray-400 py-2 text-[10px]">
        <div className="flex justify-between">
          <span>Ventas del turno:</span>
          <span>
            {data.salesCount} ticket{data.salesCount === 1 ? "" : "s"} ·{" "}
            {formatCurrency(data.totalSales)}
          </span>
        </div>
        {data.payments.map((payment) => (
          <div key={payment.method} className="flex justify-between">
            <span className="text-gray-600">
              {paymentLabels[payment.method] ?? payment.method}:
            </span>
            <span>{formatCurrency(payment.amount)}</span>
          </div>
        ))}
        <div className="flex justify-between">
          <span className="text-gray-600">Fondo inicial:</span>
          <span>{formatCurrency(data.startingFund)}</span>
        </div>
      </div>

      <div className="space-y-0.5 border-b border-dashed border-gray-400 py-2 text-[10px]">
        <div className="flex justify-between text-xs font-bold">
          <span>Efectivo contado:</span>
          <span>{formatCurrency(data.cashCounted)}</span>
        </div>
        {data.countedDenominations.length > 0 && (
          <div className="pt-1">
            <p className="font-bold uppercase text-gray-500">Conteo por denominación</p>
            {data.countedDenominations.map((row) => (
              <div key={row.value} className="flex justify-between">
                <span>
                  {row.quantity} × {formatCurrency(row.value)}
                </span>
                <span>{formatCurrency(row.value * row.quantity)}</span>
              </div>
            ))}
          </div>
        )}
        {typeof data.cashExpected === "number" && (
          <div className="flex justify-between">
            <span className="text-gray-600">Efectivo esperado:</span>
            <span>{formatCurrency(data.cashExpected)}</span>
          </div>
        )}
        {typeof data.difference === "number" && (
          <div className="flex justify-between font-bold">
            <span>Diferencia:</span>
            <span>{formatCurrency(data.difference)}</span>
          </div>
        )}
      </div>

      <div className="space-y-0.5 py-2 text-[10px]">
        <div className="flex justify-between text-xs font-black">
          <span>DINERO AL SOBRE:</span>
          <span>{formatCurrency(data.envelopeAmount)}</span>
        </div>
        {data.envelopeNumber && (
          <div className="flex justify-between">
            <span className="text-gray-600">Número de sobre:</span>
            <span className="font-bold">{data.envelopeNumber}</span>
          </div>
        )}
        <div className="flex justify-between">
          <span className="text-gray-600">Fondo que queda en caja:</span>
          <span>{formatCurrency(data.nextFund)}</span>
        </div>
      </div>

      <div className="pt-3 text-center text-[10px] text-gray-600">
        <p className="font-bold text-black">ENGRAPAR ESTE TICKET AL SOBRE</p>
      </div>
    </div>
  );
}

/** Botón + área de impresión oculta en pantalla, visible solo al imprimir. */
export function PrintCashCutTicketButton({
  data,
  label = "Imprimir ticket de cierre",
  className,
}: {
  data: CashCutTicketData;
  label?: string;
  className?: string;
}) {
  return (
    <>
      <button
        type="button"
        onClick={() => window.print()}
        className={
          className ??
          "inline-flex w-full items-center justify-center gap-2 rounded-full border border-outline-variant px-5 py-3 text-sm font-semibold text-on-surface transition duration-150 hover:bg-surface-container-high active:scale-[0.97] print:hidden"
        }
      >
        <PrinterIcon className="h-4 w-4" />
        {label}
      </button>
      <div className="hidden print:block">
        <CashCutTicket data={data} />
      </div>
    </>
  );
}
