"use client";

import {
  effectiveUnitPrice,
  normalizeLineDiscount,
  type LineDiscount,
} from "@/lib/pos/lineDiscount";

export type LocalTableLine = {
  key: string;
  variantId: string;
  productName: string;
  variantName: string;
  unitPrice: number;
  quantity: number;
  discount?: LineDiscount | null;
};

export type LocalTableOrder = {
  id: string;
  branchId: string;
  tableId: string;
  tableLabel: string;
  lines: LocalTableLine[];
  createdAt: string;
  updatedAt: string;
  /**
   * H5: si el cobro se encoló offline, la mesa queda
   * "PENDIENTE_CONCILIACION" hasta que el servidor confirme la venta;
   * no se libera como cobrada antes de tiempo.
   */
  syncStatus?: "PENDIENTE_CONCILIACION";
  saleOperationId?: string;
  syncError?: string | null;
};

export function normalizeTableLine(line: unknown): LocalTableLine {
  const candidate = (line ?? {}) as Partial<LocalTableLine>;
  return {
    key: typeof candidate.key === "string" ? candidate.key : "",
    variantId: typeof candidate.variantId === "string" ? candidate.variantId : "",
    productName: typeof candidate.productName === "string" ? candidate.productName : "",
    variantName: typeof candidate.variantName === "string" ? candidate.variantName : "",
    unitPrice: typeof candidate.unitPrice === "number" && Number.isFinite(candidate.unitPrice) ? candidate.unitPrice : 0,
    quantity: typeof candidate.quantity === "number" && Number.isFinite(candidate.quantity) ? candidate.quantity : 0,
    discount: normalizeLineDiscount(candidate.discount),
  };
}

export function calculateTableOrderTotal(lines: LocalTableLine[]): number {
  const total = lines.reduce(
    (sum, line) => sum + effectiveUnitPrice(line.unitPrice, normalizeLineDiscount(line.discount)) * line.quantity,
    0,
  );
  return Math.round(total * 100) / 100;
}

const DATABASE_NAME = "maestro-pospress-tables";
const STORE_NAME = "orders";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function writeOrder(order: LocalTableOrder) {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(order);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
  window.dispatchEvent(new Event("maestro:tables-changed"));
}

export async function listLocalTableOrders() {
  const database = await openDatabase();
  const orders = await new Promise<LocalTableOrder[]>((resolve, reject) => {
    const request = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result as LocalTableOrder[]);
    request.onerror = () => reject(request.error);
  });
  database.close();
  const normalized = orders.map((order) => ({
    ...order,
    lines: Array.isArray(order.lines) ? order.lines.map((line) => normalizeTableLine(line)) : [],
  }));
  return normalized.sort((a, b) => a.tableLabel.localeCompare(b.tableLabel, "es"));
}

export async function saveLocalTableOrder(order: LocalTableOrder) {
  await writeOrder({ ...order, updatedAt: new Date().toISOString() });
}

export async function deleteLocalTableOrder(id: string) {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
  window.dispatchEvent(new Event("maestro:tables-changed"));
}
