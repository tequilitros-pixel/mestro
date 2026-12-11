"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  PlusIcon,
  XIcon,
  TrashIcon,
  CashRegisterIcon,
  GridIcon,
  AlertIcon,
  CheckIcon,
  GearIcon,
  TagIcon,
  ReceiptIcon,
  ChartLineIcon,
  ClockIcon,
  MaximizeIcon,
  MinimizeIcon,
} from "@/components/ui/icons";
import {
  POS_EXPANDED_BODY_CLASS,
  POS_EXPANDED_STORAGE_KEY,
  parseExpandedPreference,
  serializeExpandedPreference,
  shouldShowLineDiscountActions,
  shouldShowSaleDiscountAction,
} from "@/lib/pos/expandedMode";
import {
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
  stepCategoryGlide,
  type CategoryScrollEdges,
  type CategoryTouchGesture,
} from "@/lib/pos/categoryDragScroll";
import { getCashierProductVisual } from "@/lib/pos/cashierProductVisual";
import { useToast } from "@/components/ui/Toast";
import { enqueueOperation } from "@/lib/offline/queue";
import {
  saveLocalPendingTab,
  type PendingTab,
  type PendingTabLine,
} from "@/lib/offline/pending-tabs";
import PostSaleModal from "./PostSaleModal";
import type { ReceiptData } from "./ReceiptTicket";

type Variant = {
  id: string;
  name: string;
  price: number;
  active: boolean;
  employeePrice: number | null;
};

type Employee = { id: string; name: string };

type Product = {
  id: string;
  name: string;
  icon: string | null;
  active: boolean;
  variants: Variant[];
};

type Category = {
  id: string;
  name: string;
  active: boolean;
  products: Product[];
};

type BranchOption = {
  id: string;
  name: string;
  openCashCutId: string | null;
  openEventName?: string | null;
};

type LineDiscount = {
  kind: "DESCUENTO_NORMAL" | "CORTESIA";
  type: "PERCENT" | "AMOUNT";
  value: number;
  reason: string;
  reasonNote: string;
};

type CartLine =
  | {
      key: string;
      isCustom: false;
      variantId: string;
      productName: string;
      variantName: string;
      unitPrice: number;
      employeePrice: number | null;
      quantity: number;
      discount: LineDiscount | null;
    }
  | {
      key: string;
      isCustom: true;
      description: string;
      amount: number;
    };

const REASON_OPTIONS: { value: string; label: string }[] = [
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

const QUICK_PERCENTS = [5, 10, 15, 20];

function effectiveUnitPrice(unitPrice: number, discount: LineDiscount | null): number {
  if (!discount) return unitPrice;
  if (discount.kind === "CORTESIA") return 0;
  const raw =
    discount.type === "PERCENT"
      ? unitPrice * (1 - discount.value / 100)
      : unitPrice - discount.value;
  return Math.max(0, Math.round(raw * 100) / 100);
}

function employeePriceFor(line: CartLine & { isCustom: false }, employeeDiscountPercent: number) {
  const raw = line.employeePrice ?? line.unitPrice * (1 - employeeDiscountPercent / 100);
  return Math.max(0, Math.round(raw * 100) / 100);
}

// El precio de empleado y un descuento manual nunca se combinan: si
// el cajero ya puso un descuento a esa línea, se respeta ese y no se
// vuelve a aplicar el beneficio de empleado encima.
function lineUnitPrice(
  line: CartLine & { isCustom: false },
  employeeMode: boolean,
  employeeDiscountPercent: number,
): number {
  if (line.discount) return effectiveUnitPrice(line.unitPrice, line.discount);
  if (employeeMode) return employeePriceFor(line, employeeDiscountPercent);
  return line.unitPrice;
}

const PAYMENT_METHODS: { value: string; label: string }[] = [
  { value: "EFECTIVO", label: "Efectivo" },
  { value: "TARJETA", label: "Tarjeta" },
  { value: "TRANSFERENCIA", label: "Transferencia" },
  { value: "DIDI", label: "DiDi" },
  { value: "UBER", label: "Uber" },
  { value: "RAPPI", label: "Rappi" },
  { value: "VALES", label: "Vales" },
  { value: "OTRO", label: "Otro" },
];

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(
    value,
  );

export default function PosSellClient({
  branchOptions,
  canManageCatalog,
  initialBranchId,
  branchLockMessage,
  title = "Punto de Venta",
  inventoryMode = "legacy",
}: {
  branchOptions: BranchOption[];
  canManageCatalog: boolean;
  initialBranchId?: string;
  branchLockMessage?: string | null;
  title?: string;
  inventoryMode?: "legacy" | "v2";
}) {
  const [branchId, setBranchId] = useState(
    initialBranchId && branchOptions.some((branch) => branch.id === initialBranchId)
      ? initialBranchId
      : branchOptions[0]?.id ?? "",
  );
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [variantPicker, setVariantPicker] = useState<Product | null>(null);
  const [showKeypad, setShowKeypad] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [showDiscount, setShowDiscount] = useState(false);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [discountReasonCode, setDiscountReasonCode] = useState("");
  const [discountReasonNote, setDiscountReasonNote] = useState("");
  const [itemDiscountKey, setItemDiscountKey] = useState<string | null>(null);
  const [itemDiscountInitialKind, setItemDiscountInitialKind] = useState<
    "DESCUENTO_NORMAL" | "CORTESIA"
  >("DESCUENTO_NORMAL");
  const [employeeMode, setEmployeeMode] = useState(false);
  const [employeeBuyerId, setEmployeeBuyerId] = useState("");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeDiscountPercent, setEmployeeDiscountPercent] = useState(50);
  const [discountLimitPercent, setDiscountLimitPercent] = useState<number | null>(null);
  const [managers, setManagers] = useState<Employee[]>([]);
  const [configuredDiscounts, setConfiguredDiscounts] = useState<Array<{ id: string; name: string; percent: number }>>([]);
  const [discountBlockedBy, setDiscountBlockedBy] = useState<string | null>(null);
  const [completedReceipt, setCompletedReceipt] = useState<ReceiptData | null>(null);
  const [showPendingTabModal, setShowPendingTabModal] = useState(false);
  const [pendingCustomerName, setPendingCustomerName] = useState("");
  const [pendingCustomerNotes, setPendingCustomerNotes] = useState("");
  const [pendingCustomerPhone, setPendingCustomerPhone] = useState("");
  // Modo expandido de cobro: oculta todo lo que no es cobrar (ver
  // lib/pos/expandedMode.ts). La preferencia vive en el dispositivo
  // para que la tableta de un evento quede expandida entre sesiones.
  const [expanded, setExpanded] = useState(
    () =>
      typeof window !== "undefined" &&
      parseExpandedPreference(localStorage.getItem(POS_EXPANDED_STORAGE_KEY)),
  );
  const { showToast } = useToast();

  useEffect(() => {
    localStorage.setItem(
      POS_EXPANDED_STORAGE_KEY,
      serializeExpandedPreference(expanded),
    );
    // El chrome del sistema (encabezado, barra lateral, botón de
    // módulos) vive en el AppShell, fuera de este componente: se
    // coordina con una clase en <body> que globals.css interpreta.
    // Al desmontar (p. ej. ir a Mesas o Cuentas pendientes) la clase
    // se quita y esas pantallas vuelven a verse como siempre.
    document.body.classList.toggle(POS_EXPANDED_BODY_CLASS, expanded);
    return () => {
      document.body.classList.remove(POS_EXPANDED_BODY_CLASS);
    };
  }, [expanded]);

  // Fila de categorías deslizable: se recorre arrastrando con el dedo
  // o con el mouse, manejado por la propia fila con dos caminos bien
  // delimitados por tipo de entrada:
  //
  // - Dedo: eventos táctiles clásicos (touchstart/touchmove/touchend)
  //   enganchados al contenedor de la fila con listeners nativos, el de
  //   touchmove NO pasivo. El primer refuerzo (Pointer Events +
  //   touch-action: pan-y) no bastó en el iPad: Safari de iOS soporta
  //   touch-action de forma irregular y, al decidir quedarse con el
  //   gesto, dispara pointercancel y no se mueve ni la fila ni la
  //   pantalla. Con touchmove no pasivo, al detectar movimiento
  //   horizontal dominante se hace preventDefault y Safari ya no puede
  //   quedarse el gesto: la fila sigue al dedo 1:1. Si el gesto es
  //   vertical no se interfiere y la pantalla baja normal. Los toques
  //   empiezan sobre los chips (botones hijos) y burbujean hasta la
  //   fila, que es el elemento con el overflow y el que escucha.
  // - Mouse y lápiz: eventos de puntero (pointerdown/move/up), como
  //   antes. El camino de puntero ignora los toques para no manejar el
  //   mismo gesto dos veces.
  //
  // Los degradados de los bordes llevan pointer-events-none y ningún
  // otro elemento cubre la fila: el toque llega siempre a la fila.
  // La lógica pura de ambos caminos vive en
  // lib/pos/categoryDragScroll.ts; aquí solo se conecta con el DOM.
  // Ningún gesto cambia la venta: tocar un chip sigue seleccionando su
  // categoría y un arrastre que supera el umbral cancela el click al
  // soltar.
  const categoryRowRef = useRef<HTMLDivElement | null>(null);
  const categoryDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    axis: "none" | "horizontal" | "vertical";
    dragging: boolean;
    lastSample: { clientX: number; timeMs: number } | null;
    velocityPxPerMs: number;
  } | null>(null);
  const categoryTouchRef = useRef<CategoryTouchGesture | null>(null);
  const categoryGlideRef = useRef<{
    frameId: number;
    velocityPxPerMs: number;
    lastTimeMs: number;
  } | null>(null);
  const suppressCategoryClickRef = useRef(false);
  const suppressCategoryClickTimeoutRef = useRef<number | null>(null);
  const categoryEdgesRef = useRef<CategoryScrollEdges>({
    canScrollLeft: false,
    canScrollRight: false,
  });
  const [categoryEdges, setCategoryEdges] = useState<CategoryScrollEdges>({
    canScrollLeft: false,
    canScrollRight: false,
  });
  const [categoryDragging, setCategoryDragging] = useState(false);

  const updateCategoryEdges = useCallback(() => {
    const row = categoryRowRef.current;
    if (!row) return;
    const next = getCategoryScrollEdges(row);
    if (
      next.canScrollLeft !== categoryEdgesRef.current.canScrollLeft ||
      next.canScrollRight !== categoryEdgesRef.current.canScrollRight
    ) {
      categoryEdgesRef.current = next;
      setCategoryEdges(next);
    }
  }, []);

  useEffect(() => {
    updateCategoryEdges();
    const row = categoryRowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => updateCategoryEdges());
    observer.observe(row);
    return () => observer.disconnect();
  }, [categories, expanded, updateCategoryEdges]);

  useEffect(
    () => () => {
      if (suppressCategoryClickTimeoutRef.current !== null) {
        window.clearTimeout(suppressCategoryClickTimeoutRef.current);
      }
    },
    [],
  );

  function stopCategoryGlide() {
    if (categoryGlideRef.current !== null) {
      window.cancelAnimationFrame(categoryGlideRef.current.frameId);
      categoryGlideRef.current = null;
    }
  }

  function startCategoryGlide(velocityPxPerMs: number) {
    stopCategoryGlide();
    const row = categoryRowRef.current;
    if (!row) return;
    const velocity = clampCategoryGlideVelocity(velocityPxPerMs);
    if (velocity === 0) return;
    const glide = {
      frameId: 0,
      velocityPxPerMs: velocity,
      lastTimeMs: performance.now(),
    };
    categoryGlideRef.current = glide;
    const step = (nowMs: number) => {
      if (categoryGlideRef.current !== glide) return;
      const currentRow = categoryRowRef.current;
      if (!currentRow) {
        categoryGlideRef.current = null;
        return;
      }
      const deltaMs = Math.min(nowMs - glide.lastTimeMs, 50);
      glide.lastTimeMs = nowMs;
      const { scrollDeltaPx, nextVelocityPxPerMs } = stepCategoryGlide(
        glide.velocityPxPerMs,
        deltaMs,
      );
      glide.velocityPxPerMs = nextVelocityPxPerMs;
      const maxScrollLeft = currentRow.scrollWidth - currentRow.clientWidth;
      const nextScrollLeft = clampCategoryScrollLeft(
        currentRow.scrollLeft + scrollDeltaPx,
        maxScrollLeft,
      );
      currentRow.scrollLeft = nextScrollLeft;
      const atEdge =
        nextScrollLeft <= 0 || nextScrollLeft >= Math.max(0, maxScrollLeft);
      if (nextVelocityPxPerMs === 0 || atEdge) {
        categoryGlideRef.current = null;
        return;
      }
      glide.frameId = window.requestAnimationFrame(step);
    };
    glide.frameId = window.requestAnimationFrame(step);
  }

  useEffect(() => stopCategoryGlide, []);

  function handleCategoryPointerMove(event: PointerEvent) {
    const drag = categoryDragRef.current;
    const row = categoryRowRef.current;
    if (!drag || !row || event.pointerId !== drag.pointerId) return;
    if (drag.axis === "vertical") return;
    if (drag.axis === "none") {
      drag.axis = getCategoryDragAxis(
        drag.startX,
        drag.startY,
        event.clientX,
        event.clientY,
      );
      if (drag.axis !== "horizontal") return;
      drag.dragging = true;
      setCategoryDragging(true);
    }
    event.preventDefault();
    const nowMs = performance.now();
    if (drag.lastSample) {
      drag.velocityPxPerMs = computeCategoryVelocityPxPerMs(drag.lastSample, {
        clientX: event.clientX,
        timeMs: nowMs,
      });
    }
    drag.lastSample = { clientX: event.clientX, timeMs: nowMs };
    row.scrollLeft = clampCategoryScrollLeft(
      computeCategoryDragScrollLeft(
        drag.startScrollLeft,
        drag.startX,
        event.clientX,
      ),
      row.scrollWidth - row.clientWidth,
    );
  }

  // Marca que el próximo click sobre la fila no cuenta: es el click
  // que el navegador dispara al soltar tras un arrastre real, y no debe
  // seleccionar la categoría sobre la que cayó el dedo/puntero. El
  // temporizador es un respaldo por si el click nunca llega (p. ej. si
  // el gesto terminó fuera de la fila).
  function suppressNextCategoryClick() {
    suppressCategoryClickRef.current = true;
    if (suppressCategoryClickTimeoutRef.current !== null) {
      window.clearTimeout(suppressCategoryClickTimeoutRef.current);
    }
    suppressCategoryClickTimeoutRef.current = window.setTimeout(() => {
      suppressCategoryClickRef.current = false;
    }, 150);
  }

  // Cierre común de un arrastre (puntero o táctil): si hubo arrastre
  // real se suprime el click siguiente y, salvo cancelación del
  // navegador, arranca la inercia con la velocidad del gesto.
  function finishCategoryDrag(args: {
    dragging: boolean;
    velocityPxPerMs: number;
    cancelled: boolean;
  }) {
    setCategoryDragging(false);
    if (!args.dragging) return;
    suppressNextCategoryClick();
    if (!args.cancelled) {
      startCategoryGlide(args.velocityPxPerMs);
    }
  }

  function removeCategoryPointerListeners() {
    window.removeEventListener("pointermove", handleCategoryPointerMove);
    window.removeEventListener("pointerup", handleCategoryPointerUp);
    window.removeEventListener("pointercancel", handleCategoryPointerUp);
  }

  function handleCategoryPointerUp(event: PointerEvent) {
    const drag = categoryDragRef.current;
    // Primero se verifica el puntero: un pointerup/pointercancel de
    // OTRO puntero no debe consumir los listeners de este arrastre
    // (con el registro anterior, de un solo uso, el cierre real podía
    // perderse y el estado quedaba sucio a mitad del gesto).
    if (!drag || event.pointerId !== drag.pointerId) return;
    removeCategoryPointerListeners();
    categoryDragRef.current = null;
    // Un pointercancel (el navegador se quedó el gesto) deja el estado
    // limpio igual que un pointerup, solo que sin inercia.
    finishCategoryDrag({
      dragging: drag.dragging,
      velocityPxPerMs: drag.velocityPxPerMs,
      cancelled: event.type === "pointercancel",
    });
  }

  function handleCategoryPointerDown(
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    // El dedo va por el camino táctil clásico (ver el efecto de
    // touchstart más abajo): aquí solo mouse y lápiz, para no manejar
    // el mismo gesto dos veces. En el mouse solo cuenta el botón
    // principal.
    if (event.pointerType === "touch") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const row = categoryRowRef.current;
    if (!row) return;
    stopCategoryGlide();
    // Si un gesto anterior nunca recibió su cierre (p. ej. su
    // pointercancel se perdió), se limpia antes de empezar el nuevo.
    if (categoryDragRef.current) {
      removeCategoryPointerListeners();
      categoryDragRef.current = null;
      setCategoryDragging(false);
    }
    categoryDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: row.scrollLeft,
      axis: "none",
      dragging: false,
      lastSample: null,
      velocityPxPerMs: 0,
    };
    window.addEventListener("pointermove", handleCategoryPointerMove);
    window.addEventListener("pointerup", handleCategoryPointerUp);
    window.addEventListener("pointercancel", handleCategoryPointerUp);
  }

  // Camino táctil clásico: listeners nativos sobre el contenedor de la
  // fila (el elemento con el overflow). Se enganchan ahí y no en los
  // chips porque el toque casi siempre empieza sobre un botón hijo y
  // los eventos táctiles burbujean hasta la fila. El de touchmove se
  // registra NO pasivo: es lo que permite hacer preventDefault al
  // reclamar el gesto horizontal antes de que Safari se lo quede.
  // React no sirve para esto (sus listeners táctiles son pasivos), por
  // eso el efecto usa addEventListener directo.
  useEffect(() => {
    const row = categoryRowRef.current;
    if (!row) return;
    // Alias no nulo: el narrowing de `row` no fluye dentro de las
    // declaraciones de función de abajo (son hoisted para TS).
    const rowEl: HTMLDivElement = row;

    function handleCategoryTouchStart(event: TouchEvent) {
      if (event.touches.length !== 1) {
        // Un segundo dedo (pellizco, etc.) cancela el gesto en curso
        // sin inercia y deja el estado limpio.
        const gesture = categoryTouchRef.current;
        if (gesture) {
          categoryTouchRef.current = null;
          finishCategoryDrag({
            dragging: gesture.dragging,
            velocityPxPerMs: 0,
            cancelled: true,
          });
        }
        return;
      }
      stopCategoryGlide();
      const touch = event.touches[0];
      categoryTouchRef.current = beginCategoryTouchGesture({
        identifier: touch.identifier,
        clientX: touch.clientX,
        clientY: touch.clientY,
        startScrollLeft: rowEl.scrollLeft,
      });
    }

    function handleCategoryTouchMove(event: TouchEvent) {
      const gesture = categoryTouchRef.current;
      if (!gesture) return;
      const touch = findCategoryTouch(event.changedTouches, gesture.identifier);
      if (!touch) return;
      const wasDragging = gesture.dragging;
      const result = advanceCategoryTouchGesture(gesture, {
        clientX: touch.clientX,
        clientY: touch.clientY,
        timeMs: event.timeStamp,
        maxScrollLeft: rowEl.scrollWidth - rowEl.clientWidth,
      });
      categoryTouchRef.current = result.gesture;
      if (result.claimGesture) {
        // Gesto horizontal reclamado: Safari ya no se lo queda ni
        // desplaza la página; la fila se mueve a mano, 1:1.
        event.preventDefault();
      }
      if (!wasDragging && result.gesture.dragging) {
        setCategoryDragging(true);
      }
      if (result.scrollLeft !== null) {
        rowEl.scrollLeft = result.scrollLeft;
      }
    }

    function handleCategoryTouchEnd(event: TouchEvent) {
      const gesture = categoryTouchRef.current;
      if (!gesture) return;
      if (!findCategoryTouch(event.changedTouches, gesture.identifier)) {
        return;
      }
      categoryTouchRef.current = null;
      const end = endCategoryTouchGesture(gesture, {
        cancelled: event.type === "touchcancel",
      });
      // Mismo cierre que el camino de puntero: supresión del click
      // tras un arrastre real e inercia al soltar con la velocidad del
      // gesto (end ya la trae en 0 si el navegador canceló el gesto).
      finishCategoryDrag({
        dragging: end.suppressClick,
        velocityPxPerMs: end.glideVelocityPxPerMs,
        cancelled: event.type === "touchcancel",
      });
    }

    row.addEventListener("touchstart", handleCategoryTouchStart, {
      passive: true,
    });
    row.addEventListener("touchmove", handleCategoryTouchMove, {
      passive: false,
    });
    row.addEventListener("touchend", handleCategoryTouchEnd);
    row.addEventListener("touchcancel", handleCategoryTouchEnd);
    return () => {
      row.removeEventListener("touchstart", handleCategoryTouchStart);
      row.removeEventListener("touchmove", handleCategoryTouchMove);
      row.removeEventListener("touchend", handleCategoryTouchEnd);
      row.removeEventListener("touchcancel", handleCategoryTouchEnd);
      categoryTouchRef.current = null;
    };
    // Las funciones usadas solo tocan refs y setState (estables), así
    // que basta re-enganchar cuando la fila se vuelve a montar (al
    // cargar categorías o cambiar el modo expandido). No se incluyen
    // en las dependencias a propósito: cambiarían en cada render, el
    // efecto se re-ejecutaría y su limpieza anularía el gesto en curso
    // justo cuando setCategoryDragging dispara un render a mitad del
    // arrastre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, expanded]);

  function handleCategoryClickCapture(
    event: React.MouseEvent<HTMLDivElement>,
  ) {
    if (!suppressCategoryClickRef.current) return;
    suppressCategoryClickRef.current = false;
    if (suppressCategoryClickTimeoutRef.current !== null) {
      window.clearTimeout(suppressCategoryClickTimeoutRef.current);
      suppressCategoryClickTimeoutRef.current = null;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  useEffect(() => {
    let cancelled = false;
    const cachedCatalog = localStorage.getItem("maestro:pos-catalog");
    if (cachedCatalog) {
      window.setTimeout(() => {
        try {
          const data = JSON.parse(cachedCatalog) as Category[];
          if (!cancelled) {
            setCategories(data);
            setActiveCategoryId(data[0]?.id ?? null);
          }
        } catch {
          localStorage.removeItem("maestro:pos-catalog");
        }
      }, 0);
    }

    fetch("/api/pos/products")
      .then((r) => {
        if (!r.ok) throw new Error("No se pudo cargar el catálogo.");
        return r.json();
      })
      .then((data: Category[]) => {
        if (cancelled) return;
        setCategories(data);
        setActiveCategoryId(data[0]?.id ?? null);
        localStorage.setItem("maestro:pos-catalog", JSON.stringify(data));
      })
      .catch((err) => {
        if (cancelled) return;
        if (!cachedCatalog) setLoadError(err.message ?? "Error al cargar el catálogo.");
      });

    fetch("/api/pos/employees")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            employees: Employee[];
            employeeDiscountPercent: number;
            discountLimitPercent: number | null;
            managers: Employee[];
          } | null,
        ) => {
          if (cancelled || !data) return;
          setEmployees(data.employees);
          setEmployeeDiscountPercent(data.employeeDiscountPercent);
          setDiscountLimitPercent(data.discountLimitPercent);
          setManagers(data.managers);
        },
      )
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [branchOptions]);

  useEffect(() => {
    if (!branchId) return;
    fetch(`/api/pos/discount-rules?branchId=${encodeURIComponent(branchId)}`)
      .then((response) => response.ok ? response.json() : null)
      .then((data: { blockedBy: string | null; discounts: Array<{ id: string; name: string; percent: number }> } | null) => {
        setDiscountBlockedBy(data?.blockedBy ?? null);
        setConfiguredDiscounts(data?.discounts?.filter((rule) => typeof rule.percent === "number") ?? []);
      })
      .catch(() => { setDiscountBlockedBy(null); setConfiguredDiscounts([]); });
  }, [branchId]);

  const branch = branchOptions.find((b) => b.id === branchId) ?? null;
  const hasOpenCut = Boolean(branch?.openCashCutId);

  const activeCategory = categories?.find((c) => c.id === activeCategoryId) ?? null;

  const subtotal = useMemo(
    () =>
      cart.reduce(
        (sum, line) =>
          sum +
          (line.isCustom
            ? line.amount
            : lineUnitPrice(line, employeeMode, employeeDiscountPercent) * line.quantity),
        0,
      ),
    [cart, employeeMode, employeeDiscountPercent],
  );

  const clampedDiscount = Math.min(Math.max(discountAmount, 0), subtotal);
  const total = subtotal - clampedDiscount;

  // Refleja del lado del cliente el mismo cálculo que hace el
  // servidor, solo para decidir si mostrar de una vez el campo de
  // autorización — el servidor sigue siendo quien valida de verdad.
  const needsAuthorization = useMemo(() => {
    if (discountLimitPercent === null) return false;

    const itemOverLimit = cart.some((line) => {
      if (line.isCustom || !line.discount) return false;
      const finalPrice = effectiveUnitPrice(line.unitPrice, line.discount);
      if (line.unitPrice <= 0) return false;
      const pct = ((line.unitPrice - finalPrice) / line.unitPrice) * 100;
      return pct > discountLimitPercent;
    });

    const salePct = subtotal > 0 ? (clampedDiscount / subtotal) * 100 : 0;
    const saleOverLimit = clampedDiscount > 0 && salePct > discountLimitPercent;

    return itemOverLimit || saleOverLimit;
  }, [cart, discountLimitPercent, subtotal, clampedDiscount]);

  function addVariant(product: Product, variant: Variant) {
    setCart((prev) => {
      const key = `variant:${variant.id}`;
      const existing = prev.find((l) => !l.isCustom && l.key === key);
      if (existing && !existing.isCustom) {
        return prev.map((l) =>
          l.key === key && !l.isCustom
            ? { ...l, quantity: l.quantity + 1 }
            : l,
        );
      }
      return [
        ...prev,
        {
          key,
          isCustom: false,
          variantId: variant.id,
          productName: product.name,
          variantName: variant.name,
          unitPrice: variant.price,
          employeePrice: variant.employeePrice,
          quantity: 1,
          discount: null,
        },
      ];
    });
  }

  function setLineDiscount(key: string, discount: LineDiscount | null) {
    setCart((prev) =>
      prev.map((l) => (l.key === key && !l.isCustom ? { ...l, discount } : l)),
    );
  }

  function handleProductClick(product: Product) {
    const activeVariants = product.variants.filter((v) => v.active);
    if (activeVariants.length === 0) return;
    if (activeVariants.length === 1) {
      addVariant(product, activeVariants[0]);
      return;
    }
    setVariantPicker(product);
  }

  function changeQuantity(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) =>
          l.key === key && !l.isCustom
            ? { ...l, quantity: l.quantity + delta }
            : l,
        )
        .filter((l) => l.isCustom || l.quantity > 0),
    );
  }

  function removeLine(key: string) {
    setCart((prev) => prev.filter((l) => l.key !== key));
  }

  function addCustomCharge(description: string, amount: number) {
    setCart((prev) => [
      ...prev,
      { key: `custom:${Date.now()}`, isCustom: true, description, amount },
    ]);
    setShowKeypad(false);
  }

  function resetSale() {
    setCart([]);
    setDiscountAmount(0);
    setDiscountReasonCode("");
    setDiscountReasonNote("");
    setEmployeeMode(false);
    setEmployeeBuyerId("");
  }

  async function handleSavePendingTab() {
    if (!pendingCustomerName.trim() || !branchId || cart.length === 0) return;

    const lines: PendingTabLine[] = cart.map((line) => {
      if (line.isCustom) {
        return {
          key: line.key,
          variantId: "custom",
          productName: line.description,
          variantName: "Personalizado",
          unitPrice: line.amount,
          quantity: 1,
        };
      }
      return {
        key: line.key,
        variantId: line.variantId,
        productName: line.productName,
        variantName: line.variantName,
        unitPrice: line.unitPrice,
        quantity: line.quantity,
      };
    });

    const newTab: PendingTab = {
      id: crypto.randomUUID(),
      branchId,
      customerName: pendingCustomerName.trim(),
      phone: pendingCustomerPhone.trim() || undefined,
      notes: pendingCustomerNotes.trim() || undefined,
      status: "PENDIENTE",
      lines,
      total,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await saveLocalPendingTab(newTab);
    showToast(`Cuenta pendiente guardada para "${pendingCustomerName.trim()}".`, "success");
    setCart([]);
    setDiscountAmount(0);
    setDiscountReasonCode("");
    setDiscountReasonNote("");
    setShowPendingTabModal(false);
    setPendingCustomerName("");
    setPendingCustomerNotes("");
    setPendingCustomerPhone("");
  }

  return (
    <div className={`flex flex-col lg:flex-row ${expanded ? "h-dvh" : "h-[calc(100vh-4rem)]"}`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-b border-outline-variant lg:border-b-0 lg:border-r">
        <div className="flex shrink-0 flex-col gap-2 border-b border-outline-variant px-3 py-2">
          <div className="flex items-center gap-2">
            <CashRegisterIcon className="h-5 w-5 text-primary" />
            <h1 className="text-lg font-bold text-on-surface">{title}</h1>
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              aria-pressed={expanded}
              className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
            >
              {expanded ? (
                <>
                  <MinimizeIcon className="h-4 w-4" />
                  Reducir
                </>
              ) : (
                <>
                  <MaximizeIcon className="h-4 w-4" />
                  Expandir
                </>
              )}
            </button>
          </div>

          {!expanded && (
          <div aria-label="Acciones del punto de venta" className="flex items-center gap-1.5 overflow-x-auto pb-1 [&>a]:shrink-0 [&>a]:whitespace-nowrap [&>a]:px-2 [&>a]:py-1.5 [&>a]:text-xs [&>select]:shrink-0">
            <select
              aria-label="Sucursal de venta"
              value={branchId}
              disabled={branchOptions.length <= 1}
              onChange={(e) => setBranchId(e.target.value)}
              className="rounded-xl border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface outline-none focus:border-primary"
            >
              {branchOptions.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            {canManageCatalog && (
              <>
                <Link
                  href="/pospress/catalog"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
                >
                  <GearIcon className="h-4 w-4" />
                  Editar productos
                </Link>
                <Link
                  href="/pospress/discounts"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
                >
                  <TagIcon className="h-4 w-4" />
                  Editar descuentos
                </Link>
              </>
            )}

            <Link
              href="/pos/sales"
              className="inline-flex items-center gap-1.5 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
            >
              <ChartLineIcon className="h-4 w-4" />
              Ventas resumen
            </Link>

            <Link
              href="/pospress/transactions"
              className="inline-flex items-center gap-1.5 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
            >
              <ReceiptIcon className="h-4 w-4" />
              Transacciones
            </Link>
            <Link
              href="/pospress/tables"
              className="inline-flex items-center gap-1.5 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
            >
              <GridIcon className="h-4 w-4" />
              Mesas
            </Link>
            <Link
              href="/pospress/pending-tabs"
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-600 dark:text-amber-400 transition hover:bg-amber-500/20"
            >
              <ClockIcon className="h-4 w-4" />
              Cuentas pendientes
            </Link>
            <Link
              href="/pospress/recipes"
              className="inline-flex items-center gap-1.5 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
            >
              <TagIcon className="h-4 w-4" />
              Recetas y catálogo
            </Link>
            <Link
              href="/cash-cuts"
              className="inline-flex items-center gap-1.5 rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
            >
              Corte de caja
            </Link>
          </div>
          )}
        </div>

        {branchLockMessage &&
          (expanded ? (
            <p role="status" className="truncate border-b border-outline-variant bg-surface-container px-3 py-1.5 text-xs text-on-surface-variant" title={branchLockMessage}>
              {branchLockMessage}
            </p>
          ) : (
            <p role="status" className="border-b border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface-variant">
              {branchLockMessage}
            </p>
          ))}
        {hasOpenCut && branch?.openEventName &&
          (expanded ? (
            <p role="status" className="truncate px-3 pt-2 text-xs font-semibold text-on-surface">
              Evento: {branch.openEventName} · {branch.name}
            </p>
          ) : (
            <p role="status" className="mx-3 mt-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-semibold text-on-surface">
              Ventas del evento: {branch.openEventName}. Los consumos de recetas se registran en este evento, no en el inventario de {branch.name}.
            </p>
          ))}
        {!hasOpenCut && branch &&
          (expanded ? (
            <div className="mx-3 mt-2 flex items-center gap-2 rounded-lg border border-secondary/30 bg-secondary/10 px-3 py-2">
              <AlertIcon className="h-4 w-4 shrink-0 text-secondary" />
              <p className="flex-1 text-xs font-semibold text-on-surface">
                Sin corte abierto en {branch.name}.
              </p>
              <Link
                href="/cash-cuts/daily/new"
                className="shrink-0 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-on-primary transition hover:scale-[1.04]"
              >
                Abrir corte
              </Link>
            </div>
          ) : (
          <div className="mx-4 mt-4 flex items-center gap-3 rounded-xl border border-secondary/30 bg-secondary/10 p-4">
            <AlertIcon className="h-5 w-5 shrink-0 text-secondary" />
            <div className="flex-1">
              <p className="text-sm font-semibold text-on-surface">
                No tienes un corte de caja propio abierto en {branch.name}.
              </p>
              <p className="text-xs text-on-surface-variant">
                Ábrelo antes de cobrar en esta sucursal.
              </p>
            </div>
            <Link
              href="/cash-cuts/daily/new"
              className="shrink-0 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-on-primary transition hover:scale-[1.04]"
            >
              Abrir corte
            </Link>
          </div>
          ))}

        {loadError && (
          <div className="mx-4 mt-4 rounded-xl border border-error/30 bg-error/10 p-4 text-sm text-error">
            {loadError}
          </div>
        )}

        {categories && categories.length > 0 && (
          <div className="relative shrink-0 border-b border-outline-variant">
            <div
              ref={categoryRowRef}
              aria-label="Categorías del catálogo"
              onPointerDown={handleCategoryPointerDown}
              onClickCapture={handleCategoryClickCapture}
              onScroll={updateCategoryEdges}
              className={`flex gap-1.5 overflow-x-auto px-3 py-2 select-none [scrollbar-width:none] [-webkit-overflow-scrolling:touch] [touch-action:pan-y] [&::-webkit-scrollbar]:hidden ${
                categoryDragging ? "cursor-grabbing" : "cursor-grab"
              }`}
            >
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategoryId(cat.id)}
                  className={`shrink-0 rounded-full font-semibold transition ${
                    expanded ? "px-3.5 py-2 text-sm" : "px-3 py-1.5 text-xs"
                  } ${
                    activeCategoryId === cat.id
                      ? "bg-primary text-on-primary"
                      : "bg-surface-container text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>
            {categoryEdges.canScrollLeft && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-background to-transparent"
              />
            )}
            {categoryEdges.canScrollRight && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-background to-transparent"
              />
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3">
          {categories && categories.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <GridIcon className="h-8 w-8 text-on-surface-variant" />
              <p className="text-sm text-on-surface-variant">
                Aún no hay categorías ni productos en el catálogo.
              </p>
              {canManageCatalog && (
                <Link
                  href="/administration/inventory/products"
                  className="text-sm font-semibold text-primary hover:underline"
                >
                  Crear la primera categoría
                </Link>
              )}
            </div>
          )}

          {activeCategory && (
            <div className={`grid auto-rows-fr gap-2 ${expanded ? "grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))]" : "grid-cols-[repeat(auto-fill,minmax(min(100%,6.25rem),1fr))]"}`}>
              {activeCategory.products.map((product) => (
                <button
                  key={product.id}
                  onClick={() => handleProductClick(product)}
                  className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-outline-variant bg-surface-container/60 text-left transition hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {(() => {
                    const visual = getCashierProductVisual(activeCategory.name, product.name, product.icon);
                    return (
                      <div aria-hidden="true" className={`relative grid w-full place-items-center overflow-hidden bg-surface-container ${expanded ? "h-20" : "h-14"}`}>
                        <span
                          className={`grid place-items-center rounded-md font-bold text-on-surface ${expanded ? "size-9 text-sm" : "size-7 text-xs"}`}
                          style={visual.type === "color" ? { border: `1px solid ${visual.hex}` } : undefined}
                        >
                          {product.name.slice(0, 1).toUpperCase()}
                        </span>
                        {visual.type === "image" && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={visual.url}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={(event) => { event.currentTarget.hidden = true; }}
                            className="absolute inset-0 h-full w-full bg-surface-container object-contain p-1"
                          />
                        )}
                      </div>
                    );
                  })()}
                  <div className="flex flex-1 flex-col items-start justify-between gap-0.5 px-2 py-1.5">
                    <span className={`break-words font-semibold leading-tight text-on-surface ${expanded ? "text-sm" : "text-xs"}`}>
                      {product.name}
                    </span>
                    <span className={`leading-tight text-on-surface-variant ${expanded ? "text-xs" : "text-[11px]"}`}>
                      {product.variants.filter((v) => v.active).length > 1
                        ? "Varias opciones"
                        : formatCurrency(product.variants[0]?.price ?? 0)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className={`border-t border-outline-variant ${expanded ? "p-3" : "p-4"}`}>
          <button
            onClick={() => setShowKeypad(true)}
            className={`flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-outline-variant text-sm font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface ${expanded ? "py-2" : "py-3"}`}
          >
            <PlusIcon className="h-4 w-4" />
            Cobro personalizado
          </button>
        </div>
      </div>

      <div className={`flex min-h-0 w-full flex-col lg:shrink-0 ${expanded ? "lg:w-80 xl:w-96" : "lg:w-72 xl:w-80"}`}>
        <div className="flex items-center justify-between border-b border-outline-variant p-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-on-surface-variant">
            Carrito
          </h2>
          {cart.length > 0 && (
            <button
              onClick={resetSale}
              className="text-xs font-semibold text-on-surface-variant hover:text-error"
            >
              Vaciar
            </button>
          )}
        </div>

        {!expanded && (
        <div className="space-y-2 border-b border-outline-variant p-4">
          <label className="flex items-center gap-2 text-sm font-semibold text-on-surface">
            <input
              type="checkbox"
              checked={employeeMode}
              onChange={(e) => {
                setEmployeeMode(e.target.checked);
                if (!e.target.checked) setEmployeeBuyerId("");
              }}
              className="h-4 w-4"
            />
            Venta a empleado
          </label>

          {employeeMode && (
            <select
              value={employeeBuyerId}
              onChange={(e) => setEmployeeBuyerId(e.target.value)}
              className="w-full rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-sm text-on-surface outline-none focus:border-primary"
            >
              <option value="">Selecciona un empleado</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>
          )}
        </div>
        )}

        <div className="flex-1 overflow-y-auto p-4">
          {cart.length === 0 && (
            <p className="text-center text-sm text-on-surface-variant">
              Toca un producto para agregarlo.
            </p>
          )}

          <div className="space-y-2">
            {cart.map((line) => {
              const finalUnitPrice = !line.isCustom
                ? lineUnitPrice(line, employeeMode, employeeDiscountPercent)
                : null;
              const hasEmployeeBenefit =
                !line.isCustom && !line.discount && employeeMode && finalUnitPrice !== line.unitPrice;

              return (
                <div
                  key={line.key}
                  className="rounded-xl border border-outline-variant bg-surface-container/60 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-on-surface">
                        {line.isCustom ? line.description : line.productName}
                      </p>
                      {!line.isCustom && line.variantName !== "Único" && (
                        <p className="text-xs text-on-surface-variant">
                          {line.variantName}
                        </p>
                      )}
                      {line.isCustom ? (
                        <p className="text-xs text-on-surface-variant">
                          {formatCurrency(line.amount)}
                        </p>
                      ) : line.discount?.kind === "CORTESIA" ? (
                        <p className="text-xs">
                          <span className="text-on-surface-variant line-through">
                            {formatCurrency(line.unitPrice)}
                          </span>{" "}
                          <span className="rounded-full bg-secondary/15 px-2 py-0.5 font-bold text-secondary">
                            CORTESÍA
                          </span>
                        </p>
                      ) : line.discount || hasEmployeeBenefit ? (
                        <p className="text-xs">
                          <span className="text-on-surface-variant line-through">
                            {formatCurrency(line.unitPrice)}
                          </span>{" "}
                          <span className="font-semibold text-tertiary-fixed-dim">
                            {formatCurrency(finalUnitPrice!)} c/u
                          </span>
                          {hasEmployeeBenefit && !line.discount && (
                            <span className="ml-1 text-on-surface-variant">(empleado)</span>
                          )}
                        </p>
                      ) : (
                        <p className="text-xs text-on-surface-variant">
                          {formatCurrency(line.unitPrice)} c/u
                        </p>
                      )}
                    </div>

                    {line.isCustom ? (
                      <button
                        onClick={() => removeLine(line.key)}
                        className="shrink-0 rounded-lg p-2 text-on-surface-variant transition hover:bg-error/10 hover:text-error"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    ) : (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={() => changeQuantity(line.key, -1)}
                          className="h-7 w-7 rounded-lg border border-outline-variant text-sm font-bold text-on-surface transition hover:border-primary"
                        >
                          −
                        </button>
                        <span className="w-5 text-center text-sm font-semibold text-on-surface">
                          {line.quantity}
                        </span>
                        <button
                          onClick={() => changeQuantity(line.key, 1)}
                          className="h-7 w-7 rounded-lg border border-outline-variant text-sm font-bold text-on-surface transition hover:border-primary"
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>

                  {!line.isCustom && shouldShowLineDiscountActions({ isCustom: line.isCustom, expanded }) && (
                    <div className="mt-1.5 flex items-center gap-3">
                      <button
                        onClick={() => {
                          setItemDiscountInitialKind("DESCUENTO_NORMAL");
                          setItemDiscountKey(line.key);
                        }}
                        className="text-xs font-semibold text-primary hover:underline"
                      >
                        {line.discount?.kind === "CORTESIA"
                          ? "Editar cortesía"
                          : line.discount
                            ? "Editar descuento"
                            : "Aplicar descuento"}
                      </button>
                      {!line.discount && (
                        <button
                          onClick={() => {
                            setItemDiscountInitialKind("CORTESIA");
                            setItemDiscountKey(line.key);
                          }}
                          className="text-xs font-semibold text-secondary hover:underline"
                        >
                          Marcar como cortesía
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-3 border-t border-outline-variant p-4">
          {shouldShowSaleDiscountAction({ expanded }) && (
          <button
            onClick={() => setShowDiscount(true)}
            className="w-full text-left text-xs font-semibold text-primary hover:underline"
          >
            {clampedDiscount > 0
              ? `Descuento aplicado: −${formatCurrency(clampedDiscount)}`
              : "Aplicar descuento"}
          </button>
          )}

          <div className="space-y-1 text-sm">
            <div className="flex justify-between text-on-surface-variant">
              <span>Subtotal</span>
              <span>{formatCurrency(subtotal)}</span>
            </div>
            {clampedDiscount > 0 && (
              <div className="flex justify-between text-on-surface-variant">
                <span>Descuento</span>
                <span>−{formatCurrency(clampedDiscount)}</span>
              </div>
            )}
            <div className={`flex justify-between font-bold text-on-surface ${expanded ? "text-2xl" : "text-lg"}`}>
              <span>Total</span>
              <span>{formatCurrency(total)}</span>
            </div>
          </div>

          <button
            disabled={cart.length === 0 || !hasOpenCut || (employeeMode && !employeeBuyerId)}
            onClick={() => setShowPayment(true)}
            className={`w-full rounded-xl bg-primary font-bold text-on-primary transition duration-150 ease-out hover:scale-[1.02] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${expanded ? "py-4 text-base" : "py-3 text-sm"}`}
          >
            Cobrar {cart.length > 0 ? formatCurrency(total) : ""}
          </button>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPendingTabModal(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 py-2.5 text-xs font-bold text-amber-600 dark:text-amber-400 transition hover:bg-amber-500/20"
            >
              <ClockIcon className="h-4 w-4" />
              Guardar como cuenta pendiente
            </button>
          )}
          {employeeMode && !employeeBuyerId && (
            <p className="text-center text-xs text-secondary">
              Selecciona qué empleado está comprando.
            </p>
          )}
        </div>
      </div>

      {variantPicker && (
        <VariantPickerModal
          product={variantPicker}
          onSelect={(variant) => {
            addVariant(variantPicker, variant);
            setVariantPicker(null);
          }}
          onClose={() => setVariantPicker(null)}
        />
      )}

      {showKeypad && (
        <CustomChargeModal
          onAdd={addCustomCharge}
          onClose={() => setShowKeypad(false)}
        />
      )}

      {showDiscount && (
        <DiscountModal
          subtotal={subtotal}
          initialAmount={discountAmount}
          initialReasonCode={discountReasonCode}
          initialReasonNote={discountReasonNote}
          configuredDiscounts={configuredDiscounts}
          blockedBy={discountBlockedBy}
          onApply={(amount, reasonCode, reasonNote) => {
            setDiscountAmount(amount);
            setDiscountReasonCode(reasonCode);
            setDiscountReasonNote(reasonNote);
            setShowDiscount(false);
          }}
          onClose={() => setShowDiscount(false)}
        />
      )}

      {itemDiscountKey &&
        (() => {
          const line = cart.find((l) => l.key === itemDiscountKey);
          if (!line || line.isCustom) return null;
          return (
            <ItemDiscountModal
              productLabel={
                line.variantName !== "Único"
                  ? `${line.productName} (${line.variantName})`
                  : line.productName
              }
              unitPrice={line.unitPrice}
              initialDiscount={line.discount}
              initialKind={itemDiscountInitialKind}
              onApply={(discount) => {
                setLineDiscount(itemDiscountKey, discount);
                setItemDiscountKey(null);
              }}
              onClose={() => setItemDiscountKey(null)}
            />
          );
        })()}

      {showPayment && branch && (
        <PaymentModal
          total={total}
          subtotal={subtotal}
          branch={branch}
          cart={cart}
          discountAmount={clampedDiscount}
          discountReasonCode={discountReasonCode}
          discountReasonNote={discountReasonNote}
          employeeBuyerId={employeeMode ? employeeBuyerId : ""}
          needsAuthorization={needsAuthorization}
          managers={managers}
          inventoryMode={inventoryMode}
          onClose={() => setShowPayment(false)}
          onSuccess={(receipt) => {
            setShowPayment(false);
            setCompletedReceipt(receipt);
          }}
        />
      )}

      {completedReceipt && (
        <PostSaleModal
          receipt={completedReceipt}
          onClose={() => {
            setCompletedReceipt(null);
            resetSale();
            showToast("Venta completada.");
          }}
        />
      )}

      {showPendingTabModal && (
        <ModalShell title="Guardar cuenta pendiente" onClose={() => setShowPendingTabModal(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSavePendingTab();
            }}
            className="space-y-4"
          >
            <p className="text-xs text-on-surface-variant">
              Guarda los productos actuales a nombre de la persona para que puedan regresar a pagar más tarde o mañana.
            </p>

            <div>
              <label className="text-xs font-semibold text-on-surface-variant">
                Nombre de la persona <span className="text-error">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="ej. Don Beto, Juan Pérez, Amigo de la mesa 3..."
                value={pendingCustomerName}
                onChange={(e) => setPendingCustomerName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-outline-variant bg-surface px-3 py-2.5 text-sm text-on-surface"
                autoFocus
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-on-surface-variant">
                Teléfono de contacto (opcional)
              </label>
              <input
                type="tel"
                placeholder="ej. 33 1234 5678"
                value={pendingCustomerPhone}
                onChange={(e) => setPendingCustomerPhone(e.target.value)}
                className="mt-1 w-full rounded-xl border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-on-surface-variant">
                Notas / Compromiso (opcional)
              </label>
              <textarea
                rows={2}
                placeholder="ej. Regresa en un rato con efectivo / Viene mañana temprano"
                value={pendingCustomerNotes}
                onChange={(e) => setPendingCustomerNotes(e.target.value)}
                className="mt-1 w-full rounded-xl border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
              />
            </div>

            <div className="rounded-xl bg-surface-container p-3 text-xs">
              <div className="flex justify-between font-semibold text-on-surface">
                <span>{cart.length} {cart.length === 1 ? "artículo" : "artículos"} a guardar</span>
                <span>Total a deber: {formatCurrency(total)}</span>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPendingTabModal(false)}
                className="flex-1 rounded-xl border border-outline-variant px-3 py-2.5 text-xs font-bold text-on-surface-variant hover:bg-surface"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={!pendingCustomerName.trim()}
                className="flex-1 rounded-xl bg-primary px-3 py-2.5 text-xs font-bold text-on-primary transition hover:scale-[1.02] disabled:opacity-40"
              >
                Guardar cuenta pendiente
              </button>
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
}

function VariantPickerModal({
  product,
  onSelect,
  onClose,
}: {
  product: Product;
  onSelect: (variant: Variant) => void;
  onClose: () => void;
}) {
  return (
    <ModalShell title={product.name} onClose={onClose}>
      <div className="space-y-2">
        {product.variants
          .filter((v) => v.active)
          .map((variant) => (
            <button
              key={variant.id}
              onClick={() => onSelect(variant)}
              className="flex w-full items-center justify-between rounded-xl border border-outline-variant p-3 text-left transition hover:border-primary"
            >
              <span className="text-sm font-semibold text-on-surface">
                {variant.name}
              </span>
              <span className="text-sm text-on-surface-variant">
                {formatCurrency(variant.price)}
              </span>
            </button>
          ))}
      </div>
    </ModalShell>
  );
}

function CustomChargeModal({
  onAdd,
  onClose,
}: {
  onAdd: (description: string, amount: number) => void;
  onClose: () => void;
}) {
  const [amountStr, setAmountStr] = useState("0");
  const [description, setDescription] = useState("");

  function pressKey(key: string) {
    setAmountStr((prev) => {
      if (key === "back") return prev.length > 1 ? prev.slice(0, -1) : "0";
      if (key === ".") return prev.includes(".") ? prev : `${prev}.`;
      if (prev === "0") return key;
      return prev + key;
    });
  }

  const amount = Number(amountStr) || 0;
  const canAdd = amount > 0 && description.trim().length > 0;

  return (
    <ModalShell title="Cobro personalizado" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-center text-3xl font-bold text-on-surface">
          {formatCurrency(amount)}
        </p>

        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Descripción (obligatoria)"
          className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
        />

        <div className="grid grid-cols-3 gap-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"].map(
            (key) => (
              <button
                key={key}
                onClick={() => pressKey(key)}
                className="rounded-xl border border-outline-variant py-3 text-lg font-semibold text-on-surface transition hover:border-primary"
              >
                {key === "back" ? "⌫" : key}
              </button>
            ),
          )}
        </div>

        <button
          disabled={!canAdd}
          onClick={() => onAdd(description.trim(), amount)}
          className="w-full rounded-xl bg-primary py-3 text-sm font-bold text-on-primary transition disabled:cursor-not-allowed disabled:opacity-40"
        >
          Agregar al carrito
        </button>
      </div>
    </ModalShell>
  );
}

function ReasonFields({
  reasonCode,
  setReasonCode,
  reasonNote,
  setReasonNote,
}: {
  reasonCode: string;
  setReasonCode: (v: string) => void;
  reasonNote: string;
  setReasonNote: (v: string) => void;
}) {
  return (
    <>
      <div>
        <label className="mb-1 block text-xs font-semibold text-on-surface-variant">
          Motivo
        </label>
        <select
          value={reasonCode}
          onChange={(e) => setReasonCode(e.target.value)}
          className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
        >
          <option value="">Selecciona un motivo</option>
          {REASON_OPTIONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="mb-1 block text-xs font-semibold text-on-surface-variant">
          {reasonCode === "OTRO" ? "Escribe el motivo" : "Descripción (opcional)"}
        </label>
        <input
          value={reasonNote}
          onChange={(e) => setReasonNote(e.target.value)}
          className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
        />
      </div>
    </>
  );
}

function DiscountModal({
  subtotal,
  initialAmount,
  initialReasonCode,
  initialReasonNote,
  configuredDiscounts,
  blockedBy,
  onApply,
  onClose,
}: {
  subtotal: number;
  initialAmount: number;
  initialReasonCode: string;
  initialReasonNote: string;
  configuredDiscounts: Array<{ id: string; name: string; percent: number }>;
  blockedBy: string | null;
  onApply: (amount: number, reasonCode: string, reasonNote: string) => void;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(initialAmount || 0);
  const [reasonCode, setReasonCode] = useState(initialReasonCode);
  const [reasonNote, setReasonNote] = useState(initialReasonNote);

  const canApply =
    amount > 0 ? Boolean(reasonCode) && (reasonCode !== "OTRO" || reasonNote.trim().length > 0) : true;

  return (
    <ModalShell title="Descuento" onClose={onClose}>
      <div className="space-y-4">
        {blockedBy && <p className="rounded-xl bg-error/10 p-3 text-sm font-semibold text-error">Descuentos desactivados: {blockedBy}</p>}
        <div>
          <label className="mb-1 block text-xs font-semibold text-on-surface-variant">
            Monto de descuento
          </label>
          <input
            type="number"
            min={0}
            max={subtotal}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
            className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
          />
          <p className="mt-1 text-xs text-on-surface-variant">
            Máximo {formatCurrency(subtotal)}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {(configuredDiscounts.length ? configuredDiscounts.map((rule) => ({ key: rule.id, label: rule.name, percent: rule.percent })) : QUICK_PERCENTS.map((percent) => ({ key: String(percent), label: `${percent}%`, percent }))).map((rule) => (
            <button
              key={rule.key}
              disabled={Boolean(blockedBy)}
              onClick={() => setAmount(Math.round(subtotal * (rule.percent / 100) * 100) / 100)}
              className="rounded-lg border border-outline-variant px-3 py-1.5 text-xs font-semibold text-on-surface transition hover:border-primary"
            >
              {rule.label}
            </button>
          ))}
        </div>

        {amount > 0 && (
          <ReasonFields
            reasonCode={reasonCode}
            setReasonCode={setReasonCode}
            reasonNote={reasonNote}
            setReasonNote={setReasonNote}
          />
        )}

        <div className="flex gap-2">
          <button
            onClick={() => onApply(0, "", "")}
            className="flex-1 rounded-xl border border-outline-variant py-3 text-sm font-semibold text-on-surface-variant transition hover:border-error hover:text-error"
          >
            Quitar
          </button>
          <button
            disabled={!canApply || Boolean(blockedBy)}
            onClick={() =>
              onApply(Math.min(Math.max(amount, 0), subtotal), reasonCode, reasonNote)
            }
            className="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-on-primary transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            Aplicar
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

function ItemDiscountModal({
  productLabel,
  unitPrice,
  initialDiscount,
  initialKind,
  onApply,
  onClose,
}: {
  productLabel: string;
  unitPrice: number;
  initialDiscount: LineDiscount | null;
  initialKind: "DESCUENTO_NORMAL" | "CORTESIA";
  onApply: (discount: LineDiscount | null) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"DESCUENTO_NORMAL" | "CORTESIA">(
    initialDiscount?.kind ?? initialKind,
  );
  const [type, setType] = useState<"PERCENT" | "AMOUNT">(initialDiscount?.type ?? "PERCENT");
  const [value, setValue] = useState(initialDiscount?.value ?? 0);
  const [reasonCode, setReasonCode] = useState(initialDiscount?.reason ?? "");
  const [reasonNote, setReasonNote] = useState(initialDiscount?.reasonNote ?? "");

  const isCortesia = kind === "CORTESIA";
  const finalPrice = isCortesia
    ? 0
    : effectiveUnitPrice(
        unitPrice,
        value > 0 ? { kind, type, value, reason: reasonCode, reasonNote } : null,
      );

  const canApply = isCortesia
    ? Boolean(reasonCode) && (reasonCode !== "OTRO" || reasonNote.trim().length > 0)
    : value > 0
      ? Boolean(reasonCode) && (reasonCode !== "OTRO" || reasonNote.trim().length > 0)
      : true;

  return (
    <ModalShell title={`${isCortesia ? "Cortesía" : "Descuento"} — ${productLabel}`} onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-xl bg-surface-container-high p-3 text-center">
          <p className="text-xs text-on-surface-variant">Precio original</p>
          <p className="text-lg font-bold text-on-surface">{formatCurrency(unitPrice)}</p>
          {(isCortesia || value > 0) && (
            <p className="mt-1 text-sm font-semibold text-tertiary-fixed-dim">
              Precio final: {formatCurrency(finalPrice)}
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <button
            onClick={() => setKind("DESCUENTO_NORMAL")}
            className={`flex-1 rounded-xl border py-2 text-sm font-semibold transition ${
              kind === "DESCUENTO_NORMAL"
                ? "border-primary bg-primary/10 text-primary"
                : "border-outline-variant text-on-surface-variant"
            }`}
          >
            Descuento
          </button>
          <button
            onClick={() => setKind("CORTESIA")}
            className={`flex-1 rounded-xl border py-2 text-sm font-semibold transition ${
              kind === "CORTESIA"
                ? "border-secondary bg-secondary/10 text-secondary"
                : "border-outline-variant text-on-surface-variant"
            }`}
          >
            Cortesía
          </button>
        </div>

        {isCortesia ? (
          <p className="rounded-xl border border-secondary/30 bg-secondary/10 p-3 text-xs text-on-surface-variant">
            El producto se entrega sin costo. El inventario se descuenta igual que cualquier
            venta — solo cambia que no se cobra.
          </p>
        ) : (
          <>
            <div className="flex gap-2">
              <button
                onClick={() => setType("PERCENT")}
                className={`flex-1 rounded-xl border py-2 text-sm font-semibold transition ${
                  type === "PERCENT"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-outline-variant text-on-surface-variant"
                }`}
              >
                Porcentaje
              </button>
              <button
                onClick={() => setType("AMOUNT")}
                className={`flex-1 rounded-xl border py-2 text-sm font-semibold transition ${
                  type === "AMOUNT"
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-outline-variant text-on-surface-variant"
                }`}
              >
                Cantidad fija
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-on-surface-variant">
                {type === "PERCENT" ? "Porcentaje de descuento" : "Monto de descuento"}
              </label>
              <input
                type="number"
                min={0}
                max={type === "PERCENT" ? 100 : unitPrice}
                step="0.01"
                value={value}
                onChange={(e) => setValue(Number(e.target.value))}
                className="w-full rounded-xl border border-outline-variant bg-surface-container px-4 py-3 text-sm text-on-surface outline-none transition focus:border-primary"
              />
            </div>

            {type === "PERCENT" && (
              <div className="flex flex-wrap gap-2">
                {QUICK_PERCENTS.map((pct) => (
                  <button
                    key={pct}
                    onClick={() => setValue(pct)}
                    className="rounded-lg border border-outline-variant px-3 py-1.5 text-xs font-semibold text-on-surface transition hover:border-primary"
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {(isCortesia || value > 0) && (
          <ReasonFields
            reasonCode={reasonCode}
            setReasonCode={setReasonCode}
            reasonNote={reasonNote}
            setReasonNote={setReasonNote}
          />
        )}

        <div className="flex gap-2">
          <button
            onClick={() => onApply(null)}
            className="flex-1 rounded-xl border border-outline-variant py-3 text-sm font-semibold text-on-surface-variant transition hover:border-error hover:text-error"
          >
            Quitar
          </button>
          <button
            disabled={!canApply}
            onClick={() =>
              onApply(
                isCortesia
                  ? { kind: "CORTESIA", type: "PERCENT", value: 100, reason: reasonCode, reasonNote }
                  : value > 0
                    ? { kind: "DESCUENTO_NORMAL", type, value, reason: reasonCode, reasonNote }
                    : null,
              )
            }
            className="flex-1 rounded-xl bg-primary py-3 text-sm font-bold text-on-primary transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            Aplicar
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

function PaymentModal({
  total,
  subtotal,
  branch,
  cart,
  discountAmount,
  discountReasonCode,
  discountReasonNote,
  employeeBuyerId,
  needsAuthorization,
  managers,
  inventoryMode,
  onClose,
  onSuccess,
}: {
  total: number;
  subtotal: number;
  branch: BranchOption;
  cart: CartLine[];
  discountAmount: number;
  discountReasonCode: string;
  discountReasonNote: string;
  employeeBuyerId: string;
  needsAuthorization: boolean;
  managers: Employee[];
  inventoryMode: "legacy" | "v2";
  onClose: () => void;
  onSuccess: (receipt: ReceiptData) => void;
}) {
  const isFree = total <= 0;
  const [rows, setRows] = useState<{ method: string; amount: number }[]>(
    isFree ? [] : [{ method: "EFECTIVO", amount: total }],
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authManagerId, setAuthManagerId] = useState("");
  const [authPin, setAuthPin] = useState("");
  const [clientOperationId] = useState(() => crypto.randomUUID());
  const [clientCreatedAt] = useState(() => new Date().toISOString());
  const [cashTendered, setCashTendered] = useState<number | "">("");
  const authReady = !needsAuthorization || (Boolean(authManagerId) && authPin.length === 4);

  const paid = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const remaining = Math.round((total - paid) * 100) / 100;

  const hasCash = rows.some((r) => r.method === "EFECTIVO");
  const cashAmount = rows
    .filter((r) => r.method === "EFECTIVO")
    .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const tenderedVal = typeof cashTendered === "number" ? cashTendered : cashAmount;
  const change = hasCash && tenderedVal > cashAmount ? Math.round((tenderedVal - cashAmount) * 100) / 100 : 0;

  function updateRow(index: number, patch: Partial<{ method: string; amount: number }>) {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function addRow() {
    setRows((prev) => [
      ...prev,
      { method: "TARJETA", amount: Math.max(remaining, 0) },
    ]);
  }

  function removeRow(index: number) {
    setRows((prev) => prev.filter((_, i) => i !== index));
  }

  function buildReceipt(serverData?: { id?: string; code?: string }): ReceiptData {
    return {
      saleId: serverData?.id ?? clientOperationId,
      saleCode: serverData?.code ?? `LOCAL-${clientOperationId.slice(0, 8).toUpperCase()}`,
      branchName: branch.name,
      branchAddress: null,
      date: new Date().toLocaleTimeString("es-MX", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
      cashierName: null,
      items: cart.map((line) => {
        if (line.isCustom) {
          return {
            name: line.description || "Cobro personalizado",
            quantity: 1,
            unitPrice: line.amount,
            lineTotal: line.amount,
          };
        }
        const name =
          line.variantName && line.variantName !== "Único"
            ? `${line.productName} (${line.variantName})`
            : line.productName;
        return {
          name,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          lineTotal: line.quantity * line.unitPrice,
        };
      }),
      subtotal,
      discountAmount,
      total,
      payments: isFree ? [] : rows.map((r) => ({ method: r.method, amount: Number(r.amount) })),
      cashReceived: hasCash && typeof cashTendered === "number" && cashTendered > 0 ? cashTendered : undefined,
      change: change > 0 ? change : undefined,
      isOffline: !navigator.onLine,
    };
  }

  async function submit() {
    if (
      hasCash &&
      typeof cashTendered === "number" &&
      (!Number.isFinite(cashTendered) || cashTendered < cashAmount)
    ) {
      setError("El efectivo recibido no puede ser menor al importe cobrado en efectivo.");
      return;
    }

    setSubmitting(true);
    setError(null);

    const salePayload = {
      clientOperationId,
      clientCreatedAt,
      displayTotal: total,
      branchId: branch.id,
      discountAmount,
      discountReasonCode,
      discountReason: discountReasonNote,
      employeeBuyerId: employeeBuyerId || undefined,
      inventoryMode,
      ...(needsAuthorization ? { authorization: { managerId: authManagerId, pin: authPin } } : {}),
      items: cart.map((line) =>
        line.isCustom
          ? { isCustom: true, description: line.description, amount: line.amount }
          : {
              variantId: line.variantId,
              quantity: line.quantity,
              ...(line.discount ? { discount: { ...line.discount } } : {}),
            },
      ),
      payments: isFree ? [] : rows.map((r) => ({ method: r.method, amount: Number(r.amount) })),
    };

    if (!navigator.onLine) {
      if (needsAuthorization) {
        setError("Las ventas que requieren autorización de gerente necesitan conexión.");
        setSubmitting(false);
        return;
      }
      try {
        await enqueueOperation({
          id: clientOperationId,
          kind: "pos.sale.create",
          payload: salePayload,
          createdAt: clientCreatedAt,
        });
        onSuccess(buildReceipt());
      } catch {
        setError("No fue posible guardar la venta en este dispositivo. Conserva esta pantalla y reintenta.");
      }
      setSubmitting(false);
      return;
    }

    try {
      const res = await fetch("/api/pos/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(salePayload),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : data.error?.message ?? "No fue posible completar el cobro.");
        setSubmitting(false);
        return;
      }

      onSuccess(buildReceipt(data));
    } catch {
      if (needsAuthorization) {
        setError("No fue posible verificar la autorización. Revisa tu conexión.");
      } else {
        try {
          await enqueueOperation({ id: clientOperationId, kind: "pos.sale.create", payload: salePayload, createdAt: clientCreatedAt });
          onSuccess(buildReceipt());
        } catch {
          setError("No fue posible guardar el cobro por confirmar. Conserva esta pantalla y reintenta la misma operación.");
        }
      }
      setSubmitting(false);
    }
  }

  return (
    <ModalShell title="Cobrar" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-center text-3xl font-bold text-on-surface">
          {formatCurrency(total)}
        </p>

        {needsAuthorization && (
          <div className="space-y-3 rounded-xl border border-secondary/40 bg-secondary/10 p-3">
            <p className="text-xs font-semibold text-secondary">
              Este descuento/cortesía supera tu límite. Un gerente o administrador debe
              autorizarlo con su PIN en este dispositivo.
            </p>
            <select
              value={authManagerId}
              onChange={(e) => setAuthManagerId(e.target.value)}
              className="w-full rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-sm text-on-surface outline-none focus:border-primary"
            >
              <option value="">Selecciona quién autoriza</option>
              {managers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              placeholder="PIN de 4 dígitos"
              value={authPin}
              onChange={(e) => setAuthPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              className="w-full rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-center text-sm tracking-[0.5em] text-on-surface outline-none focus:border-primary"
            />
          </div>
        )}

        {isFree ? (
          <p className="rounded-xl border border-tertiary-fixed-dim/40 bg-tertiary-fixed-dim/10 p-3 text-center text-sm font-semibold text-tertiary-fixed-dim">
            Sin cobro — el descuento cubre el total de la venta.
          </p>
        ) : (
          <>
            <div className="space-y-2">
              {rows.map((row, index) => (
                <div key={index} className="flex items-center gap-2">
                  <select
                    value={row.method}
                    onChange={(e) => updateRow(index, { method: e.target.value })}
                    className="flex-1 rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-sm text-on-surface outline-none focus:border-primary"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={row.amount}
                    onChange={(e) => updateRow(index, { amount: Number(e.target.value) })}
                    className="w-28 rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-sm text-on-surface outline-none focus:border-primary"
                  />
                  {rows.length > 1 && (
                    <button
                      onClick={() => removeRow(index)}
                      className="rounded-lg p-2 text-on-surface-variant transition hover:bg-error/10 hover:text-error"
                    >
                      <XIcon className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <button
              onClick={addRow}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-outline-variant py-2 text-xs font-semibold text-on-surface-variant transition hover:border-primary hover:text-on-surface"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              Dividir pago
            </button>

            {hasCash && (
              <div className="space-y-1.5 rounded-xl border border-outline-variant bg-surface-container p-3">
                <div className="flex items-center justify-between text-xs font-bold text-on-surface-variant">
                  <span>Efectivo recibido</span>
                  {change > 0 && (
                    <span className="text-emerald-500 font-extrabold text-xs">
                      Cambio: {formatCurrency(change)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={cashAmount}
                    step="1"
                    value={cashTendered === "" ? "" : cashTendered}
                    placeholder={`$${cashAmount}`}
                    onChange={(e) => setCashTendered(e.target.value === "" ? "" : Number(e.target.value))}
                    className="flex-1 rounded-xl border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface font-mono outline-none focus:border-primary"
                  />
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setCashTendered(cashAmount)}
                      className="rounded-lg border border-outline-variant px-2 py-1 text-xs font-semibold text-on-surface hover:bg-surface-container-high transition"
                    >
                      Exacto
                    </button>
                    {[50, 100, 200, 500].filter((val) => val >= cashAmount).slice(0, 3).map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setCashTendered(val)}
                        className="rounded-lg border border-outline-variant px-2 py-1 text-xs font-semibold text-on-surface hover:bg-surface-container-high transition"
                      >
                        ${val}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div
              className={`flex items-center justify-between rounded-xl p-3 text-sm font-semibold ${
                Math.abs(remaining) < 0.01
                  ? "bg-tertiary-fixed-dim/15 text-tertiary-fixed-dim"
                  : "bg-secondary/10 text-secondary"
              }`}
            >
              <span>{Math.abs(remaining) < 0.01 ? "Pago completo" : "Falta por cubrir"}</span>
              <span>{formatCurrency(Math.max(remaining, 0))}</span>
            </div>
          </>
        )}

        {error && (
          <p className="rounded-xl border border-error/30 bg-error/10 p-3 text-sm text-error">
            {error}
          </p>
        )}

        <button
          disabled={(!isFree && Math.abs(remaining) >= 0.01) || submitting || !authReady}
          onClick={submit}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-bold text-on-primary transition disabled:cursor-not-allowed disabled:opacity-40"
        >
          <CheckIcon className="h-4 w-4" />
          {submitting ? "Cobrando..." : "Confirmar cobro"}
        </button>
      </div>
    </ModalShell>
  );
}

function ModalShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-surface-dim/70 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="max-h-[90vh] w-full overflow-y-auto rounded-t-2xl border border-outline-variant bg-surface-container-high p-5 sm:max-w-md sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-bold text-on-surface">{title}</h3>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-on-surface-variant transition hover:bg-surface-container hover:text-on-surface"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
