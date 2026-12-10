import assert from "node:assert/strict";
import test from "node:test";
import {
  CATEGORY_DRAG_THRESHOLD_PX,
  CATEGORY_GLIDE_MIN_VELOCITY_PX_PER_MS,
  clampCategoryGlideVelocity,
  clampCategoryScrollLeft,
  computeCategoryDragScrollLeft,
  computeCategoryVelocityPxPerMs,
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
