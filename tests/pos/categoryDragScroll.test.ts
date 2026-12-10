import assert from "node:assert/strict";
import test from "node:test";
import {
  CATEGORY_DRAG_THRESHOLD_PX,
  CATEGORY_GLIDE_MIN_VELOCITY_PX_PER_MS,
  advanceCategoryTouchGesture,
  beginCategoryTouchGesture,
  clampCategoryGlideVelocity,
  clampCategoryScrollLeft,
  computeCategoryDragScrollLeft,
  computeCategoryVelocityPxPerMs,
  endCategoryTouchGesture,
  findCategoryTouch,
  getCategoryDragAxis,
  getCategoryScrollEdges,
  isCategoryDragPastThreshold,
  stepCategoryGlide,
} from "../../lib/pos/categoryDragScroll";

test("un toque sin movimiento no cuenta como arrastre", () => {
  assert.equal(isCategoryDragPastThreshold(100, 100), false);
  assert.equal(isCategoryDragPastThreshold(100, 100 + CATEGORY_DRAG_THRESHOLD_PX), false);
  assert.equal(isCategoryDragPastThreshold(100, 100 - CATEGORY_DRAG_THRESHOLD_PX), false);
});

test("mover el puntero más allá del umbral sí cuenta como arrastre", () => {
  assert.equal(isCategoryDragPastThreshold(100, 100 + CATEGORY_DRAG_THRESHOLD_PX + 1), true);
  assert.equal(isCategoryDragPastThreshold(100, 100 - CATEGORY_DRAG_THRESHOLD_PX - 1), true);
});

test("arrastrar a la izquierda aumenta el scroll y revela las categorías de la derecha", () => {
  // Dedos/mouse se mueven a la izquierda (clientX baja): la fila avanza.
  assert.equal(computeCategoryDragScrollLeft(0, 200, 150), 50);
  assert.equal(computeCategoryDragScrollLeft(80, 200, 150), 130);
});

test("arrastrar a la derecha regresa el scroll hacia el inicio", () => {
  assert.equal(computeCategoryDragScrollLeft(130, 200, 260), 70);
  assert.equal(computeCategoryDragScrollLeft(40, 200, 200), 40);
});

test("el scroll calculado se limita a los extremos de la fila", () => {
  assert.equal(clampCategoryScrollLeft(-20, 300), 0);
  assert.equal(clampCategoryScrollLeft(450, 300), 300);
  assert.equal(clampCategoryScrollLeft(120, 300), 120);
  assert.equal(clampCategoryScrollLeft(120, -10), 0);
  assert.equal(clampCategoryScrollLeft(Number.NaN, 300), 0);
});

test("sin desbordamiento no hay degradado en ningún borde", () => {
  assert.deepEqual(
    getCategoryScrollEdges({ scrollLeft: 0, clientWidth: 500, scrollWidth: 480 }),
    { canScrollLeft: false, canScrollRight: false },
  );
  assert.deepEqual(
    getCategoryScrollEdges({ scrollLeft: 0, clientWidth: 500, scrollWidth: 500 }),
    { canScrollLeft: false, canScrollRight: false },
  );
});

test("al inicio solo se puede deslizar hacia la derecha", () => {
  assert.deepEqual(
    getCategoryScrollEdges({ scrollLeft: 0, clientWidth: 500, scrollWidth: 900 }),
    { canScrollLeft: false, canScrollRight: true },
  );
});

test("a la mitad se puede deslizar hacia ambos lados", () => {
  assert.deepEqual(
    getCategoryScrollEdges({ scrollLeft: 200, clientWidth: 500, scrollWidth: 900 }),
    { canScrollLeft: true, canScrollRight: true },
  );
});

test("al final solo se puede deslizar hacia la izquierda", () => {
  assert.deepEqual(
    getCategoryScrollEdges({ scrollLeft: 400, clientWidth: 500, scrollWidth: 900 }),
    { canScrollLeft: true, canScrollRight: false },
  );
});

test("el eje del gesto: sin movimiento suficiente no hay eje", () => {
  assert.equal(getCategoryDragAxis(100, 100, 103, 102), "none");
  assert.equal(getCategoryDragAxis(100, 100, 100, 100), "none");
});

test("el eje del gesto: domina el horizontal cuando el dedo va de lado", () => {
  assert.equal(getCategoryDragAxis(100, 100, 60, 105), "horizontal");
  assert.equal(getCategoryDragAxis(100, 100, 150, 90), "horizontal");
});

test("el eje del gesto: un gesto vertical se le deja al navegador", () => {
  assert.equal(getCategoryDragAxis(100, 100, 104, 160), "vertical");
  assert.equal(getCategoryDragAxis(100, 100, 95, 40), "vertical");
});

test("la velocidad del puntero sale de las muestras del gesto", () => {
  assert.equal(
    computeCategoryVelocityPxPerMs(
      { clientX: 200, timeMs: 1000 },
      { clientX: 150, timeMs: 1050 },
    ),
    -1,
  );
  // Sin avance de tiempo no se inventa velocidad.
  assert.equal(
    computeCategoryVelocityPxPerMs(
      { clientX: 200, timeMs: 1000 },
      { clientX: 150, timeMs: 1000 },
    ),
    0,
  );
});

test("la inercia mueve el scroll en sentido contrario al puntero y decae", () => {
  // Dedo yéndose a la izquierda (velocidad negativa): el scroll avanza.
  const step = stepCategoryGlide(-1, 16);
  assert.ok(step.scrollDeltaPx > 0);
  assert.ok(Math.abs(step.nextVelocityPxPerMs) < 1);
  assert.ok(step.nextVelocityPxPerMs < 0);
});

test("la inercia se detiene con velocidad mínima o sin tiempo válido", () => {
  assert.deepEqual(
    stepCategoryGlide(CATEGORY_GLIDE_MIN_VELOCITY_PX_PER_MS / 2, 16),
    { scrollDeltaPx: 0, nextVelocityPxPerMs: 0 },
  );
  assert.deepEqual(stepCategoryGlide(-1, 0), {
    scrollDeltaPx: 0,
    nextVelocityPxPerMs: 0,
  });
});

test("la velocidad de inercia tiene tope", () => {
  assert.equal(clampCategoryGlideVelocity(99), 2.5);
  assert.equal(clampCategoryGlideVelocity(-99), -2.5);
  assert.equal(clampCategoryGlideVelocity(0.5), 0.5);
  assert.equal(clampCategoryGlideVelocity(Number.NaN), 0);
});

// --- Camino táctil clásico (iPad): máquina de estados del gesto ---

test("táctil: un toque sin arrastrar no reclama el gesto ni suprime el click", () => {
  const start = beginCategoryTouchGesture({
    identifier: 7,
    clientX: 200,
    clientY: 100,
    startScrollLeft: 40,
  });
  const step = advanceCategoryTouchGesture(start, {
    clientX: 202,
    clientY: 101,
    timeMs: 16,
    maxScrollLeft: 300,
  });
  assert.equal(step.claimGesture, false);
  assert.equal(step.scrollLeft, null);
  assert.equal(step.gesture.dragging, false);
  const end = endCategoryTouchGesture(step.gesture, { cancelled: false });
  assert.equal(end.suppressClick, false);
  assert.equal(end.glideVelocityPxPerMs, 0);
});

test("táctil: el movimiento horizontal dominante reclama el gesto y mueve la fila 1:1", () => {
  const start = beginCategoryTouchGesture({
    identifier: 7,
    clientX: 200,
    clientY: 100,
    startScrollLeft: 80,
  });
  const step = advanceCategoryTouchGesture(start, {
    clientX: 150,
    clientY: 104,
    timeMs: 50,
    maxScrollLeft: 300,
  });
  assert.equal(step.claimGesture, true);
  assert.equal(step.gesture.axis, "horizontal");
  assert.equal(step.gesture.dragging, true);
  // Dedo 50 px a la izquierda desde scrollLeft 80: la fila va a 130.
  assert.equal(step.scrollLeft, 130);
});

test("táctil: el desplazamiento se limita al final de la fila", () => {
  const start = beginCategoryTouchGesture({
    identifier: 7,
    clientX: 200,
    clientY: 100,
    startScrollLeft: 280,
  });
  const step = advanceCategoryTouchGesture(start, {
    clientX: 100,
    clientY: 100,
    timeMs: 50,
    maxScrollLeft: 300,
  });
  assert.equal(step.scrollLeft, 300);
});

test("táctil: un gesto vertical nunca se reclama ni mueve la fila", () => {
  const start = beginCategoryTouchGesture({
    identifier: 7,
    clientX: 200,
    clientY: 100,
    startScrollLeft: 80,
  });
  const first = advanceCategoryTouchGesture(start, {
    clientX: 203,
    clientY: 160,
    timeMs: 50,
    maxScrollLeft: 300,
  });
  assert.equal(first.gesture.axis, "vertical");
  assert.equal(first.claimGesture, false);
  assert.equal(first.scrollLeft, null);
  // Aunque después el dedo se vaya de lado, el gesto ya es de la página.
  const second = advanceCategoryTouchGesture(first.gesture, {
    clientX: 100,
    clientY: 170,
    timeMs: 100,
    maxScrollLeft: 300,
  });
  assert.equal(second.claimGesture, false);
  assert.equal(second.scrollLeft, null);
  const end = endCategoryTouchGesture(second.gesture, { cancelled: false });
  assert.equal(end.suppressClick, false);
});

test("táctil: decidido el eje horizontal, se mantiene aunque el dedo se desvíe", () => {
  const start = beginCategoryTouchGesture({
    identifier: 7,
    clientX: 200,
    clientY: 100,
    startScrollLeft: 0,
  });
  const first = advanceCategoryTouchGesture(start, {
    clientX: 160,
    clientY: 102,
    timeMs: 40,
    maxScrollLeft: 300,
  });
  const second = advanceCategoryTouchGesture(first.gesture, {
    clientX: 150,
    clientY: 150,
    timeMs: 80,
    maxScrollLeft: 300,
  });
  assert.equal(second.claimGesture, true);
  assert.equal(second.scrollLeft, 50);
});

test("táctil: tras un arrastre real se suprime el click y hay velocidad de inercia", () => {
  const start = beginCategoryTouchGesture({
    identifier: 7,
    clientX: 200,
    clientY: 100,
    startScrollLeft: 0,
  });
  const first = advanceCategoryTouchGesture(start, {
    clientX: 150,
    clientY: 100,
    timeMs: 50,
    maxScrollLeft: 300,
  });
  const second = advanceCategoryTouchGesture(first.gesture, {
    clientX: 100,
    clientY: 100,
    timeMs: 100,
    maxScrollLeft: 300,
  });
  const end = endCategoryTouchGesture(second.gesture, { cancelled: false });
  assert.equal(end.suppressClick, true);
  // El dedo venía a -1 px/ms (hacia la izquierda): la inercia conserva
  // esa velocidad para que la fila siga avanzando al soltar.
  assert.equal(end.glideVelocityPxPerMs, -1);
});

test("táctil: si el navegador cancela el gesto no hay inercia, pero el estado cierra limpio", () => {
  const start = beginCategoryTouchGesture({
    identifier: 7,
    clientX: 200,
    clientY: 100,
    startScrollLeft: 0,
  });
  const step = advanceCategoryTouchGesture(start, {
    clientX: 140,
    clientY: 100,
    timeMs: 50,
    maxScrollLeft: 300,
  });
  assert.equal(step.gesture.dragging, true);
  const end = endCategoryTouchGesture(step.gesture, { cancelled: true });
  assert.equal(end.glideVelocityPxPerMs, 0);
  // El arrastre sí ocurrió: un click sintético posterior no debe
  // seleccionar la categoría.
  assert.equal(end.suppressClick, true);
});

test("táctil: findCategoryTouch localiza el dedo seguido entre varios", () => {
  const touches = [
    { identifier: 3, clientX: 10, clientY: 10 },
    { identifier: 7, clientX: 200, clientY: 100 },
  ];
  assert.equal(findCategoryTouch(touches, 7)?.clientX, 200);
  assert.equal(findCategoryTouch(touches, 99), null);
  assert.equal(findCategoryTouch([], 7), null);
});
