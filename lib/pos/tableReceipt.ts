import type { ReceiptData } from "@/components/pos/ReceiptTicket";
import { effectiveUnitPrice, summarizeLines, type LineDiscount } from "./lineDiscount";

/**
 * Arma el ReceiptData del cobro de una MESA con los mismos datos que
 * los demás flujos (venta directa y cuentas pendientes): líneas con
 * precio vigente si hubo confirmación de cambio de precios, resumen
 * de la cuenta y el cajero/sucursal reales. Antes de F1 las mesas no
 * generaban recibo alguno al cobrar.
 */

export type TableReceiptLine = {
  variantId?: string;
  productName: string;
  variantName: string;
  unitPrice: number;
  quantity: number;
  discount?: LineDiscount | null;
};

export function buildTableReceiptData(input: {
  lines: TableReceiptLine[];
  /** Precio vigente confirmado por línea (si el catálogo cambió). */
  currentPrices?: Map<string, number> | null;
  branchName: string;
  branchAddress?: string | null;
  cashierName?: string | null;
  saleId: string;
  saleCode: string;
  date: string;
  total: number;
  payments: Array<{ method: string; amount: number }>;
  isOffline: boolean;
}): ReceiptData {
  const priceOf = (line: TableReceiptLine) =>
    (line.variantId ? input.currentPrices?.get(line.variantId) : undefined) ??
    line.unitPrice;
  const summary = summarizeLines(input.lines, priceOf);
  return {
    saleId: input.saleId,
    saleCode: input.saleCode,
    branchName: input.branchName,
    branchAddress: input.branchAddress ?? null,
    date: input.date,
    cashierName: input.cashierName ?? null,
    items: input.lines.map((line) => {
      const unitPrice = effectiveUnitPrice(priceOf(line), line.discount ?? null);
      return {
        name:
          line.variantName && line.variantName !== "Único"
            ? `${line.productName} (${line.variantName})`
            : line.productName,
        quantity: line.quantity,
        unitPrice,
        lineTotal: unitPrice * line.quantity,
      };
    }),
    subtotal: summary.subtotal,
    discountAmount: summary.discountAmount,
    total: input.total,
    payments: input.payments,
    cashReceived: null,
    change: null,
    isOffline: input.isOffline,
  };
}
