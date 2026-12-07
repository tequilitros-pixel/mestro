/**
 * Detección de cambios de precio en cuentas abiertas de POSpress (H3).
 *
 * La cuenta guarda el precio del catálogo al momento de agregar cada
 * ronda, pero el servidor cobra el precio vigente. Si un precio cambió
 * entre la apertura y el cobro, antes el cobro simplemente fallaba en
 * pleno cierre. Ahora el cliente detecta las diferencias ANTES de cobrar
 * y las muestra para que el cajero confirme cobrar con el precio
 * vigente; la política no cambia: el servidor sigue recalculando.
 */

export type PricedLine = {
  variantId: string;
  name: string;
  unitPrice: number;
};

export type PriceDifference = {
  variantId: string;
  name: string;
  accountPrice: number;
  currentPrice: number;
};

type CatalogCategory = {
  products: Array<{
    name: string;
    variants: Array<{ id: string; price: number; active: boolean }>;
  }>;
};

/** Mapa variantId → precio vigente a partir de la respuesta de /api/pos/products. */
export function catalogPriceMap(categories: CatalogCategory[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const category of categories) {
    for (const product of category.products) {
      for (const variant of product.variants) {
        if (variant.active) map.set(variant.id, variant.price);
      }
    }
  }
  return map;
}

const CENT_TOLERANCE = 0.005;

export function findPriceDifferences(
  lines: PricedLine[],
  currentPrices: ReadonlyMap<string, number>,
): PriceDifference[] {
  const differences: PriceDifference[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line.variantId)) continue;
    seen.add(line.variantId);
    const current = currentPrices.get(line.variantId);
    if (current === undefined) continue; // línea personalizada o producto retirado: lo resuelve el servidor
    if (Math.abs(current - line.unitPrice) > CENT_TOLERANCE) {
      differences.push({
        variantId: line.variantId,
        name: line.name,
        accountPrice: line.unitPrice,
        currentPrice: current,
      });
    }
  }
  return differences;
}
