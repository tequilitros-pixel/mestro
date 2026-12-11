export type LineDiscount = {
  kind: "DESCUENTO_NORMAL" | "CORTESIA";
  type: "PERCENT" | "AMOUNT";
  value: number;
  reason: string;
  reasonNote: string;
};

export const DISCOUNT_REASON_OPTIONS: { value: string; label: string }[] = [
  { value: "CLIENTE_FRECUENTE", label: "Cliente frecuente" },
  { value: "PROMOCION", label: "Promoción" },
  { value: "COMPENSACION", label: "Compensación" },
  { value: "CONVENIO", label: "Convenio" },
  { value: "AUTORIZACION_GERENTE", label: "Autorización gerente" },
  { value: "CUMPLEANOS", label: "Cumpleaños" },
  { value: "EVENTO", label: "Evento" },
  { value: "INVITADO", label: "Invitado" },
  { value: "OTRO", label: "Otro" },
];

export const QUICK_PERCENTS = [5, 10, 15, 20];

export function effectiveUnitPrice(unitPrice: number, discount: LineDiscount | null): number {
  if (!discount) return unitPrice;
  if (discount.kind === "CORTESIA") return 0;
  const raw =
    discount.type === "PERCENT"
      ? unitPrice * (1 - discount.value / 100)
      : unitPrice - discount.value;
  return Math.max(0, Math.round(raw * 100) / 100);
}

export function normalizeLineDiscount(value: unknown): LineDiscount | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.kind !== "DESCUENTO_NORMAL" && candidate.kind !== "CORTESIA") return null;
  if (candidate.type !== "PERCENT" && candidate.type !== "AMOUNT") return null;
  if (typeof candidate.value !== "number" || !Number.isFinite(candidate.value) || candidate.value < 0) return null;
  if (typeof candidate.reason !== "string" || typeof candidate.reasonNote !== "string") return null;
  return {
    kind: candidate.kind,
    type: candidate.type,
    value: candidate.value,
    reason: candidate.reason,
    reasonNote: candidate.reasonNote,
  };
}

type PricedLine = {
  unitPrice: number;
  quantity: number;
  discount?: LineDiscount | null;
};

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export function summarizeLines<T extends PricedLine>(
  lines: T[],
  priceFor?: (line: T) => number,
): { subtotal: number; discountAmount: number; total: number } {
  let subtotal = 0;
  let total = 0;
  for (const line of lines) {
    const base = priceFor ? priceFor(line) : line.unitPrice;
    subtotal += base * line.quantity;
    total += effectiveUnitPrice(base, line.discount ?? null) * line.quantity;
  }
  const roundedSubtotal = roundCents(subtotal);
  const roundedTotal = roundCents(total);
  return {
    subtotal: roundedSubtotal,
    discountAmount: roundCents(roundedSubtotal - roundedTotal),
    total: roundedTotal,
  };
}

export function linesExceedDiscountLimit(lines: PricedLine[], limitPercent: number | null): boolean {
  if (limitPercent === null) return false;
  return lines.some((line) => {
    if (!line.discount) return false;
    if (line.unitPrice <= 0) return false;
    const finalPrice = effectiveUnitPrice(line.unitPrice, line.discount);
    const pct = ((line.unitPrice - finalPrice) / line.unitPrice) * 100;
    return pct > limitPercent;
  });
}

type OpenAccountLine = {
  variantId: string;
  productName: string;
  unitPrice: number;
  quantity: number;
  discount?: LineDiscount | null;
};

export function buildOpenAccountSaleItems(lines: OpenAccountLine[]) {
  return lines.map((line) => {
    if (line.variantId === "custom") {
      return {
        isCustom: true as const,
        description: line.productName || "Cobro personalizado",
        amount: line.unitPrice,
        quantity: line.quantity,
      };
    }
    return {
      variantId: line.variantId,
      quantity: line.quantity,
      ...(line.discount ? { discount: { ...line.discount } } : {}),
    };
  });
}

export function settlePayments(total: number, method: string) {
  if (total <= 0) return [];
  return [{ method, amount: Math.round(total * 100) / 100 }];
}
