/**
 * Lógica pura del desplazamiento de la fila de categorías del punto de
 * venta (PosSellClient).
 *
 * La fila de chips (Tequilitos, Licores, Tequilas, Refrescos, HIELO,
 * Botellas, Vasos…) casi nunca cabe completa en la tableta: se recorre
 * con el dedo en táctil (scroll nativo con inercia) y arrastrando con el
 * mouse en computadora. Estas funciones deciden cuándo un gesto cuenta
 * como arrastre —para no seleccionar la categoría al soltar— y cuánto
 * se mueve la fila, sin tocar nada de la lógica de venta.
 */

/**
 * Distancia mínima (px) que el puntero debe moverse para que el gesto
 * cuente como arrastre y no como un toque/click sobre un chip. Por
 * debajo del umbral el click selecciona la categoría como siempre.
 */
export const CATEGORY_DRAG_THRESHOLD_PX = 6;

/** Margen (px) para considerar que la fila ya llegó a un extremo. */
export const CATEGORY_SCROLL_EDGE_EPSILON_PX = 1;

export function isCategoryDragPastThreshold(
  startClientX: number,
  currentClientX: number,
  thresholdPx: number = CATEGORY_DRAG_THRESHOLD_PX,
): boolean {
  return Math.abs(currentClientX - startClientX) > thresholdPx;
}

/**
 * Posición de scroll que corresponde a un arrastre: la fila se mueve en
 * el mismo sentido que el dedo/mouse (arrastrar a la izquierda revela
 * las categorías de la derecha).
 */
export function computeCategoryDragScrollLeft(
  startScrollLeft: number,
  startClientX: number,
  currentClientX: number,
): number {
  return startScrollLeft - (currentClientX - startClientX);
}

/** Limita un scrollLeft al rango válido [0, maxScrollLeft]. */
export function clampCategoryScrollLeft(
  value: number,
  maxScrollLeft: number,
): number {
  if (!Number.isFinite(value)) return 0;
  const max = Math.max(0, maxScrollLeft);
  return Math.min(Math.max(0, value), max);
}

export type CategoryScrollEdges = {
  /** Hay categorías ocultas a la izquierda: cabe mostrar el degradado. */
  canScrollLeft: boolean;
  /** Hay categorías ocultas a la derecha: cabe mostrar el degradado. */
  canScrollRight: boolean;
};

/**
 * A partir de las métricas del contenedor, dice si la fila puede seguir
 * deslizándose hacia cada lado. Sin desbordamiento no hay degradados.
 */
export function getCategoryScrollEdges(metrics: {
  scrollLeft: number;
  clientWidth: number;
  scrollWidth: number;
}): CategoryScrollEdges {
  const maxScrollLeft = metrics.scrollWidth - metrics.clientWidth;
  if (maxScrollLeft <= CATEGORY_SCROLL_EDGE_EPSILON_PX) {
    return { canScrollLeft: false, canScrollRight: false };
  }
  return {
    canScrollLeft: metrics.scrollLeft > CATEGORY_SCROLL_EDGE_EPSILON_PX,
    canScrollRight:
      metrics.scrollLeft < maxScrollLeft - CATEGORY_SCROLL_EDGE_EPSILON_PX,
  };
}
