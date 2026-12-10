/**
 * Lógica pura del desplazamiento de la fila de categorías del punto de
 * venta (PosSellClient).
 *
 * La fila de chips (Tequilitos, Licores, Tequilas, Refrescos, HIELO,
 * Botellas, Vasos…) casi nunca cabe completa en la tableta: se recorre
 * arrastrando con el dedo o con el mouse. El arrastre lo maneja la
 * propia fila por dos caminos bien delimitados: eventos táctiles
 * clásicos para el dedo (con preventDefault al reclamar el gesto
 * horizontal, porque Safari de iOS se queda el gesto si se depende
 * solo de Pointer Events/touch-action) y eventos de puntero para el
 * mouse y el lápiz. No se depende del scroll nativo del navegador
 * sobre los botones, que en algunas tabletas no mueve la fila; el
 * gesto vertical queda reservado al scroll normal de la pantalla.
 * Estas funciones deciden cuándo un gesto cuenta como arrastre —para
 * no seleccionar la categoría al soltar—, hacia qué eje va y cuánto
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

/**
 * ---------------------------------------------------------------------------
 * Gesto táctil clásico (touchstart/touchmove/touchend).
 *
 * En el iPad el camino de Pointer Events no basta: Safari de iOS tiene
 * soporte irregular de Pointer Events y de `touch-action`, y cuando
 * decide quedarse con el gesto dispara `pointercancel` y ni la fila ni
 * la pantalla se mueven. Los eventos táctiles clásicos, en cambio,
 * llegan siempre al elemento tocado (o a su contenedor, por burbujeo
 * desde los chips) y con un listener NO pasivo se puede reclamar el
 * gesto horizontal con preventDefault antes de que Safari se lo quede.
 *
 * Esta máquina de estados pura decide, paso a paso, si el gesto es un
 * toque (selecciona la categoría), un arrastre horizontal (mueve la
 * fila y hay que hacer preventDefault) o un gesto vertical (se le deja
 * a la página). El componente solo la conecta con el DOM.
 * ---------------------------------------------------------------------------
 */

export type CategoryTouchGesture = {
  /** Identificador del toque (Touch.identifier) que se está siguiendo. */
  identifier: number;
  startX: number;
  startY: number;
  startScrollLeft: number;
  axis: CategoryDragAxis;
  /** Ya se superó el umbral en horizontal: la fila viene siguiéndolo. */
  dragging: boolean;
  lastSample: { clientX: number; timeMs: number } | null;
  velocityPxPerMs: number;
};

export function beginCategoryTouchGesture(args: {
  identifier: number;
  clientX: number;
  clientY: number;
  startScrollLeft: number;
}): CategoryTouchGesture {
  return {
    identifier: args.identifier,
    startX: args.clientX,
    startY: args.clientY,
    startScrollLeft: args.startScrollLeft,
    axis: "none",
    dragging: false,
    lastSample: null,
    velocityPxPerMs: 0,
  };
}

export type CategoryTouchAdvance = {
  gesture: CategoryTouchGesture;
  /**
   * true cuando el gesto ya es horizontal: el listener de touchmove
   * debe hacer preventDefault para que Safari no se quede el gesto ni
   * desplace la página.
   */
  claimGesture: boolean;
  /** scrollLeft a aplicar en este paso, o null si la fila no se mueve. */
  scrollLeft: number | null;
};

export function advanceCategoryTouchGesture(
  gesture: CategoryTouchGesture,
  args: {
    clientX: number;
    clientY: number;
    timeMs: number;
    maxScrollLeft: number;
  },
): CategoryTouchAdvance {
  // Un gesto que ya se decidió vertical es de la página para siempre:
  // la fila no se mueve ni se reclama en ningún paso posterior.
  if (gesture.axis === "vertical") {
    return { gesture, claimGesture: false, scrollLeft: null };
  }
  let axis: CategoryDragAxis = gesture.axis;
  if (axis === "none") {
    axis = getCategoryDragAxis(
      gesture.startX,
      gesture.startY,
      args.clientX,
      args.clientY,
    );
    if (axis !== "horizontal") {
      return {
        gesture: { ...gesture, axis },
        claimGesture: false,
        scrollLeft: null,
      };
    }
  }
  // Eje horizontal (recién decidido o ya en curso): la fila sigue al
  // dedo 1:1 y el gesto se reclama en cada paso.
  const velocityPxPerMs = gesture.lastSample
    ? computeCategoryVelocityPxPerMs(gesture.lastSample, {
        clientX: args.clientX,
        timeMs: args.timeMs,
      })
    : gesture.velocityPxPerMs;
  return {
    gesture: {
      ...gesture,
      axis,
      dragging: true,
      lastSample: { clientX: args.clientX, timeMs: args.timeMs },
      velocityPxPerMs,
    },
    claimGesture: true,
    scrollLeft: clampCategoryScrollLeft(
      computeCategoryDragScrollLeft(
        gesture.startScrollLeft,
        gesture.startX,
        args.clientX,
      ),
      args.maxScrollLeft,
    ),
  };
}

export type CategoryTouchEnd = {
  /** El gesto fue un arrastre real: el click que sigue no debe seleccionar. */
  suppressClick: boolean;
  /** Velocidad para la inercia al soltar; 0 si el gesto se canceló. */
  glideVelocityPxPerMs: number;
};

export function endCategoryTouchGesture(
  gesture: CategoryTouchGesture,
  args: { cancelled: boolean },
): CategoryTouchEnd {
  return {
    suppressClick: gesture.dragging,
    glideVelocityPxPerMs:
      !args.cancelled && gesture.dragging ? gesture.velocityPxPerMs : 0,
  };
}

export type CategoryTouchPoint = {
  identifier: number;
  clientX: number;
  clientY: number;
};

/**
 * Busca un toque por su identificador dentro de una lista tipo
 * TouchList (changedTouches/touches). Devuelve null si ese dedo ya no
 * está en la lista (p. ej. un touchend de otro dedo).
 */
export function findCategoryTouch<T extends CategoryTouchPoint>(
  touches: ArrayLike<T>,
  identifier: number,
): T | null {
  for (let i = 0; i < touches.length; i++) {
    if (touches[i].identifier === identifier) return touches[i];
  }
  return null;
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
