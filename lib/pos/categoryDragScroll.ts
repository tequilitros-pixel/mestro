/**
 * Lógica pura del desplazamiento de la fila de categorías del punto de
 * venta (PosSellClient).
 *
 * La fila de chips (Tequilitos, Licores, Tequilas, Refrescos, HIELO,
 * Botellas, Vasos…) casi nunca cabe completa en la tableta: se recorre
 * arrastrando con el dedo o con el mouse. El arrastre lo maneja la
 * propia fila con eventos de puntero (no se depende del scroll nativo
 * del navegador sobre los botones, que en algunas tabletas no mueve la
 * fila); el gesto vertical queda reservado al scroll normal de la
 * pantalla. Estas funciones deciden cuándo un gesto cuenta como
 * arrastre —para no seleccionar la categoría al soltar—, hacia qué eje
 * va y cuánto se mueve la fila, sin tocar nada de la lógica de venta.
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

export type CategoryDragAxis = "none" | "horizontal" | "vertical";

/**
 * Decide el eje de un gesto que ya superó el umbral: la fila solo
 * responde al eje horizontal; un gesto vertical se le deja al
 * navegador (scroll normal de la pantalla) y la fila no se mueve.
 * Hasta no superar el umbral el eje es "none" (puede ser un toque).
 */
export function getCategoryDragAxis(
  startClientX: number,
  startClientY: number,
  currentClientX: number,
  currentClientY: number,
  thresholdPx: number = CATEGORY_DRAG_THRESHOLD_PX,
): CategoryDragAxis {
  const dx = Math.abs(currentClientX - startClientX);
  const dy = Math.abs(currentClientY - startClientY);
  if (dx <= thresholdPx && dy <= thresholdPx) return "none";
  return dx >= dy ? "horizontal" : "vertical";
}

/**
 * Velocidad del puntero en px/ms entre dos muestras del gesto. Sin
 * avance de tiempo válido no hay velocidad (evita divisiones raras al
 * soltar tras una pausa).
 */
export function computeCategoryVelocityPxPerMs(
  from: { clientX: number; timeMs: number },
  to: { clientX: number; timeMs: number },
): number {
  const dt = to.timeMs - from.timeMs;
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  const velocity = (to.clientX - from.clientX) / dt;
  return Number.isFinite(velocity) ? velocity : 0;
}

/** Constante de tiempo (ms) del deslizamiento con inercia al soltar. */
export const CATEGORY_GLIDE_TIME_CONSTANT_MS = 160;

/** Velocidad (px/ms) por debajo de la cual la inercia se detiene. */
export const CATEGORY_GLIDE_MIN_VELOCITY_PX_PER_MS = 0.02;

/** Tope de velocidad de salida (px/ms) para que un gesto brusco no dispare la fila. */
export const CATEGORY_GLIDE_MAX_VELOCITY_PX_PER_MS = 2.5;

/** Limita la velocidad de salida de la inercia a un rango seguro. */
export function clampCategoryGlideVelocity(velocityPxPerMs: number): number {
  if (!Number.isFinite(velocityPxPerMs)) return 0;
  const max = CATEGORY_GLIDE_MAX_VELOCITY_PX_PER_MS;
  return Math.min(Math.max(velocityPxPerMs, -max), max);
}

/**
 * Avanza un paso de la inercia: devuelve cuánto se mueve el scroll en
 * este cuadro y la velocidad ya decaída para el siguiente. La velocidad
 * decae de forma exponencial con la constante de tiempo; el scroll se
 * mueve en sentido contrario al puntero (misma convención que
 * computeCategoryDragScrollLeft).
 */
export function stepCategoryGlide(
  velocityPxPerMs: number,
  deltaMs: number,
): { scrollDeltaPx: number; nextVelocityPxPerMs: number } {
  if (
    !Number.isFinite(velocityPxPerMs) ||
    !Number.isFinite(deltaMs) ||
    deltaMs <= 0 ||
    Math.abs(velocityPxPerMs) < CATEGORY_GLIDE_MIN_VELOCITY_PX_PER_MS
  ) {
    return { scrollDeltaPx: 0, nextVelocityPxPerMs: 0 };
  }
  const decay = Math.exp(-deltaMs / CATEGORY_GLIDE_TIME_CONSTANT_MS);
  const nextVelocityPxPerMs = velocityPxPerMs * decay;
  return {
    scrollDeltaPx: -velocityPxPerMs * deltaMs,
    nextVelocityPxPerMs:
      Math.abs(nextVelocityPxPerMs) < CATEGORY_GLIDE_MIN_VELOCITY_PX_PER_MS
        ? 0
        : nextVelocityPxPerMs,
  };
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
