import type { EventSalesCut, EventSalesEvent } from "@/lib/pos/eventSales";

export type EventSummaryItemLine = {
  name: string;
  quantity: number;
  lineTotal: number;
};

export type EventSummarySale = {
  id: string;
  total: number;
  createdAt: string;
  payments: Array<{ method: string; amount: number }>;
  items: EventSummaryItemLine[];
  cashCut: EventSalesCut;
};

export type EventSummaryPayment = {
  method: string;
  amount: number;
  /** Porcentaje del total vendido (0–100, un decimal). */
  share: number;
};

export type EventSummaryCutRow = EventSalesCut & {
  salesCount: number;
  totalSold: number;
  averageTicket: number;
  units: number;
};

export type EventSummaryProduct = {
  name: string;
  quantity: number;
  amount: number;
  /** Porcentaje del total vendido (0–100, un decimal). */
  share: number;
};

export type EventSummarySize = {
  size: string;
  units: number;
  amount: number;
};

export type EventSummary = {
  event: EventSalesEvent;
  totalSold: number;
  salesCount: number;
  averageTicket: number;
  totalUnits: number;
  firstSaleAt: string | null;
  lastSaleAt: string | null;
  branches: string[];
  payments: EventSummaryPayment[];
  cuts: EventSummaryCutRow[];
  topByQuantity: EventSummaryProduct[];
  topByAmount: EventSummaryProduct[];
  /** Medidas detectadas en el nombre de la línea (Grande, Mediano, …). */
  sizes: EventSummarySize[];
  unsizedUnits: number;
  unsizedAmount: number;
  /** Piezas cuya línea dice "sin tequila". */
  noTequilaUnits: number;
  noTequilaAmount: number;
  highlights: {
    topProduct: EventSummaryProduct | null;
    bestCut: EventSummaryCutRow | null;
    /** Porcentaje del total cobrado en efectivo (0–100, un decimal). */
    cashShare: number;
    sizeLeader: EventSummarySize | null;
    /** Porcentaje de piezas con medida que fueron de la medida líder. */
    sizeLeaderShare: number;
  };
};

function toCents(value: number): number {
  return Math.round(value * 100);
}

function fromCents(value: number): number {
  return value / 100;
}

function share(partCents: number, totalCents: number): number {
  if (totalCents <= 0) return 0;
  return Math.round((partCents / totalCents) * 1000) / 10;
}

/**
 * Detecta la medida en el nombre con el que la línea se cobró, por ejemplo
 * "Cantarito (Grande)" o "Vampiro (Mediano sin tequila)". Las líneas sin
 * medida en el nombre regresan null y se cuentan aparte: no se inventa una
 * medida para productos como "4/100" o "Coscorrón".
 */
export function detectItemSize(name: string): string | null {
  const parenthesized = name.match(/\((Grande|Mediano|Chico)\b/);
  if (parenthesized) return parenthesized[1];
  const loose = name.match(/\b(Grande|Mediano|Chico)\b/);
  return loose ? loose[1] : null;
}

type MutableProduct = { name: string; quantity: number; amountCents: number };
type MutableCut = EventSummaryCutRow & { totalCents: number };
type MutableSize = { size: string; units: number; amountCents: number };

/**
 * Arma el resumen completo de UN evento a partir de sus ventas cobradas
 * (POS/POSpress) con sus líneas de producto.
 *
 * Igual que el reporte por evento, la liga es venta → corte → evento y solo
 * se leen totales, pagos y líneas: nunca el efectivo esperado ni la
 * diferencia del corte, así que el resumen no abre el corte ciego.
 */
export function buildEventSummary(
  event: EventSalesEvent,
  sales: EventSummarySale[],
  eventCuts: EventSalesCut[] = [],
): EventSummary {
  const cutsById = new Map<string, MutableCut>();
  const ensureCut = (cut: EventSalesCut): MutableCut => {
    const current = cutsById.get(cut.id);
    if (current) return current;
    const created: MutableCut = {
      ...cut,
      salesCount: 0,
      totalSold: 0,
      averageTicket: 0,
      units: 0,
      totalCents: 0,
    };
    cutsById.set(cut.id, created);
    return created;
  };
  for (const cut of eventCuts) ensureCut(cut);

  let totalCents = 0;
  let totalUnits = 0;
  let firstSaleAt: string | null = null;
  let lastSaleAt: string | null = null;
  const paymentsByMethod = new Map<string, number>();
  const productsByName = new Map<string, MutableProduct>();
  const sizesByName = new Map<string, MutableSize>();
  let unsizedUnits = 0;
  let unsizedCents = 0;
  let noTequilaUnits = 0;
  let noTequilaCents = 0;

  for (const sale of sales) {
    const saleCents = toCents(sale.total);
    totalCents += saleCents;
    if (firstSaleAt === null || sale.createdAt < firstSaleAt) {
      firstSaleAt = sale.createdAt;
    }
    if (lastSaleAt === null || sale.createdAt > lastSaleAt) {
      lastSaleAt = sale.createdAt;
    }

    for (const payment of sale.payments) {
      paymentsByMethod.set(
        payment.method,
        (paymentsByMethod.get(payment.method) ?? 0) + toCents(payment.amount),
      );
    }

    const cut = ensureCut(sale.cashCut);
    cut.salesCount += 1;
    cut.totalCents += saleCents;

    for (const item of sale.items) {
      const lineCents = toCents(item.lineTotal);
      totalUnits += item.quantity;
      cut.units += item.quantity;

      const product = productsByName.get(item.name) ?? {
        name: item.name,
        quantity: 0,
        amountCents: 0,
      };
      product.quantity += item.quantity;
      product.amountCents += lineCents;
      productsByName.set(item.name, product);

      const size = detectItemSize(item.name);
      if (size) {
        const entry = sizesByName.get(size) ?? { size, units: 0, amountCents: 0 };
        entry.units += item.quantity;
        entry.amountCents += lineCents;
        sizesByName.set(size, entry);
      } else {
        unsizedUnits += item.quantity;
        unsizedCents += lineCents;
      }

      if (/sin tequila/i.test(item.name)) {
        noTequilaUnits += item.quantity;
        noTequilaCents += lineCents;
      }
    }
  }

  const cuts = Array.from(cutsById.values())
    .map(({ totalCents: cents, ...cut }) => ({
      ...cut,
      totalSold: fromCents(cents),
      averageTicket:
        cut.salesCount > 0 ? fromCents(Math.round(cents / cut.salesCount)) : 0,
    }))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.openedAt.localeCompare(b.openedAt) ||
        a.code.localeCompare(b.code, "es"),
    );

  const products = Array.from(productsByName.values()).map(
    (product): EventSummaryProduct => ({
      name: product.name,
      quantity: product.quantity,
      amount: fromCents(product.amountCents),
      share: share(product.amountCents, totalCents),
    }),
  );

  const sizes = Array.from(sizesByName.values())
    .map((entry): EventSummarySize => ({
      size: entry.size,
      units: entry.units,
      amount: fromCents(entry.amountCents),
    }))
    .sort((a, b) => b.units - a.units || b.amount - a.amount);

  const sizedUnits = sizes.reduce((sum, entry) => sum + entry.units, 0);
  const cashCents = paymentsByMethod.get("EFECTIVO") ?? 0;
  const bestCut = cuts.reduce<EventSummaryCutRow | null>(
    (best, cut) => (best === null || cut.totalSold > best.totalSold ? cut : best),
    null,
  );
  const topByAmount = [...products]
    .sort((a, b) => b.amount - a.amount || b.quantity - a.quantity || a.name.localeCompare(b.name, "es"))
    .slice(0, 10);

  return {
    event,
    totalSold: fromCents(totalCents),
    salesCount: sales.length,
    averageTicket:
      sales.length > 0 ? fromCents(Math.round(totalCents / sales.length)) : 0,
    totalUnits,
    firstSaleAt,
    lastSaleAt,
    branches: Array.from(new Set(cuts.map((cut) => cut.branchName))).sort((a, b) =>
      a.localeCompare(b, "es"),
    ),
    payments: Array.from(paymentsByMethod.entries())
      .map(([method, cents]) => ({
        method,
        amount: fromCents(cents),
        share: share(cents, totalCents),
      }))
      .sort((a, b) => b.amount - a.amount || a.method.localeCompare(b.method, "es")),
    cuts,
    topByQuantity: [...products]
      .sort((a, b) => b.quantity - a.quantity || b.amount - a.amount || a.name.localeCompare(b.name, "es"))
      .slice(0, 10),
    topByAmount,
    sizes,
    unsizedUnits,
    unsizedAmount: fromCents(unsizedCents),
    noTequilaUnits,
    noTequilaAmount: fromCents(noTequilaCents),
    highlights: {
      topProduct: topByAmount[0] ?? null,
      bestCut,
      cashShare: share(cashCents, totalCents),
      sizeLeader: sizes[0] ?? null,
      sizeLeaderShare:
        sizes.length > 0 && sizedUnits > 0
          ? Math.round((sizes[0].units / sizedUnits) * 1000) / 10
          : 0,
    },
  };
}
