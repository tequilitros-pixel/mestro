import type { ReceiptData } from "@/components/pos/ReceiptTicket";

/**
 * Archivo local de recibos (F1 de impresión): cada cobro guarda una
 * copia fiel del ticket tal como se mostró en el modal post-cobro, en
 * un store propio de IndexedDB que NO se toca cuando la venta
 * sincroniza. Así el ticket se puede reimprimir sin internet desde
 * Transacciones, con los datos reales (nombres, precios, cajero),
 * aunque la operación ya haya salido de la cola offline.
 *
 * Este módulo es la lógica pura (claves, retención, actualización de
 * folio); el acceso a IndexedDB vive en lib/offline/receipts.ts.
 */

export const RECEIPT_RETENTION_DAYS = 30;
export const RECEIPT_RETENTION_MS = RECEIPT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type StoredReceipt = {
  /** Clave del store: el id de la venta (o el id de operación local). */
  key: string;
  saleId: string;
  /** clientOperationId cuando la venta nació offline en este dispositivo. */
  operationId?: string;
  savedAt: string;
  receipt: ReceiptData;
};

/** La clave es el saleId: la venta del servidor y la operación local comparten id (clientOperationId). */
export function receiptArchiveKey(receipt: ReceiptData): string {
  return receipt.saleId;
}

export function buildStoredReceipt(
  receipt: ReceiptData,
  operationId: string | undefined,
  now: Date = new Date(),
): StoredReceipt {
  return {
    key: receiptArchiveKey(receipt),
    saleId: receipt.saleId,
    ...(operationId ? { operationId } : {}),
    savedAt: now.toISOString(),
    receipt,
  };
}

export function isReceiptExpired(savedAt: string, now: Date = new Date()): boolean {
  const saved = new Date(savedAt).getTime();
  if (!Number.isFinite(saved)) return true;
  return now.getTime() - saved > RECEIPT_RETENTION_MS;
}

/** Devuelve solo los recibos dentro de la ventana de retención. */
export function pruneExpiredReceipts<T extends { savedAt: string }>(
  records: T[],
  now: Date = new Date(),
): T[] {
  return records.filter((record) => !isReceiptExpired(record.savedAt, now));
}

/**
 * Cuando una venta offline por fin sincroniza, el servidor le asigna
 * su folio real. El snapshot conserva todo lo demás (items, cajero,
 * montos) y solo adopta el folio final; la leyenda de "sin conexión"
 * se retira porque la venta ya quedó confirmada.
 */
export function mergeSyncedSaleCode(receipt: ReceiptData, saleCode: string): ReceiptData {
  if (!saleCode || saleCode === receipt.saleCode) return receipt;
  return { ...receipt, saleCode, isOffline: false };
}
