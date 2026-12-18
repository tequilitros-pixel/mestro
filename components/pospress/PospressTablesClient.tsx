"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useState } from "react";
import { AlertIcon, CheckIcon, CashRegisterIcon, ReceiptIcon, TrashIcon, XIcon } from "@/components/ui/icons";
import { getProductVisual } from "@/lib/pos/productVisual";
import { enqueueOperation, listOperations } from "@/lib/offline/queue";
import { saleReconciliation } from "@/lib/offline/saleReconciliation";
import { calculateTableOrderTotal, deleteLocalTableOrder, listLocalTableOrders, saveLocalTableOrder, type LocalTableLine, type LocalTableOrder } from "@/lib/offline/table-orders";
import { ItemDiscountModal } from "@/components/pos/ItemDiscountModal";
import { buildOpenAccountSaleItems, effectiveUnitPrice, linesExceedDiscountLimit, settlePayments, summarizeLines, type LineDiscount } from "@/lib/pos/lineDiscount";
import { reportTabAuditEvent } from "@/lib/offline/tab-audit";
import { saveReceiptSnapshot } from "@/lib/offline/receipts";
import { buildTableReceiptData } from "@/lib/pos/tableReceipt";
import PostSaleModal from "@/components/pos/PostSaleModal";
import type { ReceiptData } from "@/components/pos/ReceiptTicket";
import { catalogPriceMap, findPriceDifferences, type PriceDifference } from "@/lib/pos/priceDifferences";
import ReasonPromptModal from "@/components/pospress/ReasonPromptModal";

type Variant = { id: string; name: string; price: number; active: boolean };
type Product = { id: string; name: string; icon: string | null; active: boolean; variants: Variant[] };
type Category = { id: string; name: string; active: boolean; products: Product[] };
type Branch = { id: string; name: string; address?: string | null; openCashCutId: string | null };

const PAYMENT_METHODS = [{ value: "EFECTIVO", label: "Efectivo" }, { value: "TARJETA", label: "Tarjeta" }, { value: "TRANSFERENCIA", label: "Transferencia" }, { value: "DIDI", label: "DiDi" }, { value: "UBER", label: "Uber" }, { value: "RAPPI", label: "Rappi" }, { value: "VALES", label: "Vales" }, { value: "OTRO", label: "Otro" }];
const currency = (value: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(value);
const TABLES = Array.from({ length: 12 }, (_, index) => ({ id: `mesa-${index + 1}`, label: `Mesa ${index + 1}` }));

export default function PospressTablesClient({ branches, cashierName }: { branches: Branch[]; cashierName?: string | null }) {
  const initialBranchId = branches[0]?.id ?? "";
  const [branchId, setBranchId] = useState(initialBranchId);
  const [categories, setCategories] = useState<Category[]>([]);
  const [orders, setOrders] = useState<LocalTableOrder[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [variantProduct, setVariantProduct] = useState<Product | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [closeReasonOpen, setCloseReasonOpen] = useState(false);
  const [lineRemoval, setLineRemoval] = useState<LocalTableLine | null>(null);
  const [discountLineKey, setDiscountLineKey] = useState<string | null>(null);
  const [discountInitialKind, setDiscountInitialKind] = useState<"DESCUENTO_NORMAL" | "CORTESIA">("DESCUENTO_NORMAL");
  const [discountLimitPercent, setDiscountLimitPercent] = useState<number | null>(null);
  const [managers, setManagers] = useState<{ id: string; name: string }[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [completedReceipt, setCompletedReceipt] = useState<ReceiptData | null>(null);
  const [localOpenCut, setLocalOpenCut] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // H5: una mesa cobrada offline no se libera como cobrada hasta que el
  // servidor confirma la venta. Si el servidor la rechaza (p. ej. el
  // corte ya cerró), la mesa sigue visible por conciliar con el motivo.
  async function reconcileOrders() {
    const current = await listLocalTableOrders();
    const awaiting = current.filter((order) => order.syncStatus === "PENDIENTE_CONCILIACION" && order.saleOperationId);
    if (!awaiting.length) { setOrders(current); return; }
    const operations = await listOperations().catch(() => []);
    let changed = false;
    for (const order of awaiting) {
      const operation = operations.find((op) => op.id === order.saleOperationId);
      const decision = saleReconciliation(operation?.status);
      if (decision === "confirmed") {
        await deleteLocalTableOrder(order.id);
        changed = true;
      } else if (decision === "failed") {
        const syncError = operation?.lastError ?? "El servidor no confirmó el cobro. Revisa el historial de ventas antes de reintentar.";
        if (order.syncError !== syncError) {
          await saveLocalTableOrder({ ...order, syncError });
          changed = true;
        }
      } else if (decision === "released") {
        await saveLocalTableOrder({ ...order, syncStatus: undefined, saleOperationId: undefined, syncError: null });
        changed = true;
      }
    }
    if (changed) setOrders(await listLocalTableOrders()); else setOrders(current);
  }

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setIsOnline(navigator.onLine);
      if (initialBranchId) {
        setLocalOpenCut(Boolean(localStorage.getItem(`maestro:open-cash-cut:${initialBranchId}`)));
      }
    });
    const online = () => setIsOnline(true);
    const offline = () => setIsOnline(false);
    window.addEventListener("online", online); window.addEventListener("offline", offline);
    void listLocalTableOrders().then(setOrders).catch(() => setLoadError("No se pudieron leer las mesas guardadas en este dispositivo."));
    const cachedCatalog = localStorage.getItem("maestro:pos-catalog");
    if (cachedCatalog) {
      try {
        const data = JSON.parse(cachedCatalog) as Category[];
        queueMicrotask(() => {
          if (cancelled) return;
          setCategories(data);
          setCategoryId(data[0]?.id ?? null);
        });
      } catch {
        localStorage.removeItem("maestro:pos-catalog");
      }
    }
    fetch("/api/pos/products").then((response) => { if (!response.ok) throw new Error("No se pudo cargar el catálogo."); return response.json(); }).then((data: Category[]) => { setCategories(data); setCategoryId(data[0]?.id ?? null); localStorage.setItem("maestro:pos-catalog", JSON.stringify(data)); }).catch((error) => { if (!cachedCatalog) setLoadError(error.message); });
    const changed = () => void listLocalTableOrders().then(setOrders);
    window.addEventListener("maestro:tables-changed", changed);
    const reconciled = () => { void reconcileOrders(); };
    window.addEventListener("maestro:sync-finished", reconciled);
    window.addEventListener("maestro:queue-changed", reconciled);
    const initialReconcile = setTimeout(reconciled, 0);
    return () => { cancelled = true; clearTimeout(initialReconcile); window.removeEventListener("online", online); window.removeEventListener("offline", offline); window.removeEventListener("maestro:tables-changed", changed); window.removeEventListener("maestro:sync-finished", reconciled); window.removeEventListener("maestro:queue-changed", reconciled); };
  }, [initialBranchId]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/pos/employees")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { discountLimitPercent: number | null; managers: { id: string; name: string }[] } | null) => {
        if (cancelled || !data) return;
        setDiscountLimitPercent(data.discountLimitPercent);
        setManagers(data.managers);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setLocalOpenCut(Boolean(branchId && localStorage.getItem(`maestro:open-cash-cut:${branchId}`)));
      }
    });
    return () => { cancelled = true; };
  }, [branchId]);

  const branch = branches.find((item) => item.id === branchId) ?? null;
  const selectedTable = TABLES.find((table) => table.id === selectedTableId) ?? null;
  const activeOrder = orders.find((order) => order.branchId === branchId && order.tableId === selectedTableId) ?? null;
  const activeCategory = categories.find((category) => category.id === categoryId) ?? null;
  const total = activeOrder ? calculateTableOrderTotal(activeOrder.lines) : 0;
  const hasOpenCut = Boolean(branch?.openCashCutId) || (!isOnline && localOpenCut);

  async function refreshOrders() { setOrders(await listLocalTableOrders()); }

  async function applyLineDiscount(discount: LineDiscount | null) {
    if (!activeOrder || !discountLineKey) return;
    const lines = activeOrder.lines.map((line) => line.key === discountLineKey ? { ...line, discount } : line);
    await saveLocalTableOrder({ ...activeOrder, lines });
    await refreshOrders();
    setDiscountLineKey(null);
  }

  async function addVariant(product: Product, variant: Variant) {
    if (!branch || !selectedTable) return;
    if (activeOrder?.syncStatus) return; // mesa por conciliar: no se agregan rondas
    const current = activeOrder ?? { id: crypto.randomUUID(), branchId: branch.id, tableId: selectedTable.id, tableLabel: selectedTable.label, lines: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    const key = `variant:${variant.id}`;
    const existing = current.lines.find((line) => line.key === key);
    const lines = existing ? current.lines.map((line) => line.key === key ? { ...line, quantity: line.quantity + 1 } : line) : [...current.lines, { key, variantId: variant.id, productName: product.name, variantName: variant.name, unitPrice: variant.price, quantity: 1 }];
    await saveLocalTableOrder({ ...current, lines });
    await refreshOrders();
  }

  async function chooseProduct(product: Product) {
    const variants = product.variants.filter((variant) => variant.active);
    if (variants.length === 1) return addVariant(product, variants[0]);
    setVariantProduct(product);
  }

  async function changeQuantity(line: LocalTableLine, delta: number) {
    if (!activeOrder) return;
    if (activeOrder.syncStatus) return; // mesa por conciliar: la cuenta ya se envió a cobro
    // Quitar productos de una cuenta abierta exige motivo y deja
    // registro auditable (H6): primero se pide el motivo.
    if (delta < 0) { setLineRemoval(line); return; }
    const lines = activeOrder.lines.map((item) => item.key === line.key ? { ...item, quantity: item.quantity + delta } : item).filter((item) => item.quantity > 0);
    if (!lines.length) await deleteLocalTableOrder(activeOrder.id); else await saveLocalTableOrder({ ...activeOrder, lines });
    await refreshOrders();
  }

  async function applyLineRemoval(reason: string) {
    if (!activeOrder || !lineRemoval) return;
    const removedUnits = Math.min(1, lineRemoval.quantity);
    await reportTabAuditEvent({
      eventId: crypto.randomUUID(),
      kind: "LINE_REMOVED",
      branchId: activeOrder.branchId,
      label: activeOrder.tableLabel,
      reason,
      lines: [{ name: lineRemoval.variantName !== "Único" ? `${lineRemoval.productName} (${lineRemoval.variantName})` : lineRemoval.productName, quantity: removedUnits, unitPrice: lineRemoval.unitPrice }],
      total: lineRemoval.unitPrice * removedUnits,
    });
    const lines = activeOrder.lines.map((item) => item.key === lineRemoval.key ? { ...item, quantity: item.quantity - removedUnits } : item).filter((item) => item.quantity > 0);
    if (!lines.length) await deleteLocalTableOrder(activeOrder.id); else await saveLocalTableOrder({ ...activeOrder, lines });
    await refreshOrders();
    setLineRemoval(null);
  }

  async function applyCloseTable(reason: string) {
    if (!activeOrder) return;
    await reportTabAuditEvent({
      eventId: crypto.randomUUID(),
      kind: "TABLE_CLOSED_UNPAID",
      branchId: activeOrder.branchId,
      label: activeOrder.tableLabel,
      reason,
      lines: activeOrder.lines.map((line) => ({ name: line.variantName !== "Único" ? `${line.productName} (${line.variantName})` : line.productName, quantity: line.quantity, unitPrice: line.unitPrice })),
      total: calculateTableOrderTotal(activeOrder.lines),
    });
    await deleteLocalTableOrder(activeOrder.id); await refreshOrders(); setSelectedTableId(null); setCloseReasonOpen(false);
  }

  return <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-primary">POSpress</p><h1 className="text-3xl font-bold text-on-surface">Mesas</h1><p className="mt-1 text-sm text-on-surface-variant">Agrega rondas a una cuenta y cobra solo al pedir la cuenta.</p></div><div className="flex flex-wrap gap-2"><Link href="/pospress" className="rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant">Nueva venta</Link><Link href="/pospress/pending-tabs" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-600 dark:text-amber-400">Cuentas pendientes</Link><Link href="/pospress/transactions" className="rounded-xl border border-outline-variant px-3 py-2 text-sm font-semibold text-on-surface-variant"><ReceiptIcon className="mr-1 inline h-4 w-4" />Transacciones</Link></div></header>
    <section className="flex flex-wrap items-center gap-3 rounded-xl border border-outline-variant bg-surface-container p-3"><select value={branchId} onChange={(event) => { setBranchId(event.target.value); setSelectedTableId(null); }} className="rounded-lg border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface">{branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><span className={`rounded-full px-3 py-1 text-xs font-bold ${isOnline ? "bg-tertiary-fixed-dim/15 text-tertiary-fixed-dim" : "bg-secondary/15 text-secondary"}`}>{isOnline ? "En línea" : "Sin conexión"}</span><span className="text-sm text-on-surface-variant">{orders.filter((order) => order.branchId === branchId).length} cuentas abiertas</span></section>
    {!hasOpenCut && branch && <div className="flex items-center gap-3 rounded-xl border border-secondary/30 bg-secondary/10 p-4 text-sm"><AlertIcon className="h-5 w-5 shrink-0 text-secondary" /><span className="flex-1 text-on-surface">Abre el corte de caja antes de cobrar una mesa.</span><Link href="/cash-cuts/daily/new" className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-on-primary">Abrir corte</Link></div>}
    {loadError && <p className="rounded-xl border border-error/30 bg-error/10 p-3 text-sm text-error">{loadError}</p>}
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <section><h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-on-surface-variant">Selecciona una mesa</h2><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">{TABLES.map((table) => { const order = orders.find((item) => item.branchId === branchId && item.tableId === table.id); const amount = order ? calculateTableOrderTotal(order.lines) : 0; return <button key={table.id} onClick={() => setSelectedTableId(table.id)} className={`min-h-28 rounded-2xl border p-4 text-left transition ${selectedTableId === table.id ? "border-primary bg-primary/10" : order ? "border-secondary/40 bg-secondary/10" : "border-outline-variant bg-surface-container hover:border-primary/50"}`}><span className="text-lg font-bold text-on-surface">{table.label}</span><span className="mt-2 block text-xs text-on-surface-variant">{order ? order.syncStatus ? `Por conciliar · ${currency(amount)}` : `${order.lines.reduce((sum, line) => sum + line.quantity, 0)} artículos · ${currency(amount)}` : "Libre"}</span></button>; })}</div></section>
      <section className="rounded-2xl border border-outline-variant bg-surface-container p-4"><div className="flex items-center justify-between gap-2"><div><p className="text-xs font-bold uppercase tracking-wide text-primary">Cuenta abierta</p><h2 className="text-xl font-bold text-on-surface">{selectedTable?.label ?? "Elige una mesa"}</h2></div>{activeOrder && !activeOrder.syncStatus && <button onClick={() => setCloseReasonOpen(true)} className="rounded-lg p-2 text-on-surface-variant hover:bg-error/10 hover:text-error" title="Cerrar cuenta sin cobrar (requiere motivo)"><TrashIcon className="h-4 w-4" /></button>}</div>{!activeOrder ? <p className="mt-8 text-center text-sm text-on-surface-variant">Selecciona una mesa libre para comenzar a agregar pedidos.</p> : <><div className="mt-4 space-y-2">{activeOrder.lines.map((line) => <div key={line.key} className="flex items-center justify-between gap-2 rounded-xl bg-surface p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-on-surface">{line.productName}</p>{line.variantName !== "Único" && <p className="text-xs text-on-surface-variant">{line.variantName}</p>}{line.discount ? <p className="text-xs text-on-surface-variant"><span className="line-through">{currency(line.unitPrice)}</span> <span className="font-semibold text-on-surface">{currency(effectiveUnitPrice(line.unitPrice, line.discount))} c/u</span> <span className="rounded-full bg-secondary/15 px-2 py-0.5 font-bold text-secondary">{line.discount.kind === "CORTESIA" ? "CORTESÍA" : line.discount.type === "PERCENT" ? `Desc. −${line.discount.value}%` : `Desc. −${currency(line.discount.value)}`}</span></p> : <p className="text-xs text-on-surface-variant">{currency(line.unitPrice)} c/u</p>}{!activeOrder.syncStatus && line.variantId !== "custom" && <div className="mt-1.5 flex items-center gap-3">{line.discount ? <button onClick={() => { setDiscountInitialKind(line.discount?.kind ?? "DESCUENTO_NORMAL"); setDiscountLineKey(line.key); }} className="text-xs font-semibold text-primary hover:underline">{line.discount.kind === "CORTESIA" ? "Editar cortesía" : "Editar descuento"}</button> : <><button onClick={() => { setDiscountInitialKind("DESCUENTO_NORMAL"); setDiscountLineKey(line.key); }} className="text-xs font-semibold text-primary hover:underline">Aplicar descuento</button><button onClick={() => { setDiscountInitialKind("CORTESIA"); setDiscountLineKey(line.key); }} className="text-xs font-semibold text-secondary hover:underline">Marcar como cortesía</button></>}</div>}</div><div className="flex items-center gap-1"><button onClick={() => void changeQuantity(line, -1)} className="h-7 w-7 rounded-lg border border-outline-variant font-bold">−</button><span className="w-5 text-center text-sm font-bold">{line.quantity}</span><button onClick={() => void changeQuantity(line, 1)} className="h-7 w-7 rounded-lg border border-outline-variant font-bold">+</button></div></div>)}</div><div className="mt-4 border-t border-outline-variant pt-3"><div className="flex justify-between text-lg font-bold text-on-surface"><span>Total</span><span>{currency(total)}</span></div>{activeOrder.syncStatus ? <div className="mt-3 rounded-xl bg-secondary/10 p-3 text-xs font-semibold text-secondary"><p>Cobro enviado: pendiente de confirmación del servidor. La mesa NO está cobrada hasta que el servidor confirme la venta; se libera sola al sincronizar.</p>{activeOrder.syncError && <p className="mt-2 rounded-lg bg-error/10 p-2 text-error">Último intento: {activeOrder.syncError}</p>}</div> : <button disabled={!hasOpenCut || !activeOrder.lines.length} onClick={() => setPaymentOpen(true)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-bold text-on-primary disabled:cursor-not-allowed disabled:opacity-40"><CashRegisterIcon className="h-4 w-4" />Cobrar cuenta</button>}</div></>}</section>
    </div>
    {selectedTable && <section className="rounded-2xl border border-outline-variant bg-surface-container p-4"><div className="mb-3 flex items-center justify-between"><div><h2 className="text-lg font-bold text-on-surface">Agregar a {selectedTable.label}</h2><p className="text-xs text-on-surface-variant">Puedes volver a esta mesa y agregar otra ronda.</p></div><div className="flex gap-2 overflow-x-auto">{categories.map((category) => <button key={category.id} onClick={() => setCategoryId(category.id)} className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${category.id === categoryId ? "bg-primary text-on-primary" : "bg-surface text-on-surface-variant"}`}>{category.name}</button>)}</div></div>{activeCategory && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">{activeCategory.products.map((product) => { const visual = getProductVisual(product.icon); return <button key={product.id} onClick={() => void chooseProduct(product)} className="overflow-hidden rounded-xl border border-outline-variant bg-surface text-left hover:border-primary">{visual.type === "image" ? <Image unoptimized width={240} height={64} src={visual.url} alt={product.name} className="h-16 w-full object-cover" /> : <div className="flex h-16 items-center justify-center text-lg font-bold text-white" style={{ backgroundColor: visual.hex }}>{product.name.slice(0, 1).toUpperCase()}</div>}<div className="p-2"><p className="truncate text-xs font-bold text-on-surface">{product.name}</p><p className="text-[11px] text-on-surface-variant">{product.variants.length > 1 ? "Varias opciones" : currency(product.variants[0]?.price ?? 0)}</p></div></button>; })}</div>}</section>}
    {variantProduct && <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-dim/70 p-4"><div className="w-full max-w-md rounded-2xl border border-outline-variant bg-surface-container-high p-5"><div className="mb-4 flex items-center justify-between"><h3 className="font-bold text-on-surface">{variantProduct.name}</h3><button onClick={() => setVariantProduct(null)}><XIcon className="h-5 w-5" /></button></div><div className="space-y-2">{variantProduct.variants.filter((variant) => variant.active).map((variant) => <button key={variant.id} onClick={() => { void addVariant(variantProduct, variant); setVariantProduct(null); }} className="flex w-full justify-between rounded-xl border border-outline-variant p-3 text-left text-sm font-semibold text-on-surface"><span>{variant.name}</span><span>{currency(variant.price)}</span></button>)}</div></div></div>}
    {discountLineKey && activeOrder && (() => { const line = activeOrder.lines.find((l) => l.key === discountLineKey); if (!line || line.variantId === "custom") return null; return <ItemDiscountModal productLabel={line.variantName !== "Único" ? `${line.productName} (${line.variantName})` : line.productName} unitPrice={line.unitPrice} initialDiscount={line.discount ?? null} initialKind={discountInitialKind} onApply={(discount) => void applyLineDiscount(discount)} onClose={() => setDiscountLineKey(null)} />; })()}
    {paymentOpen && activeOrder && <TablePaymentModal total={total} branchId={branchId} branchName={branch?.name ?? "Tequilitros"} branchAddress={branch?.address ?? null} cashierName={cashierName} order={activeOrder} isOnline={isOnline} discountLimitPercent={discountLimitPercent} managers={managers} onClose={() => setPaymentOpen(false)} onSuccess={async (receipt, offline, operationId) => { if (offline) { await saveLocalTableOrder({ ...activeOrder, syncStatus: "PENDIENTE_CONCILIACION", saleOperationId: operationId, syncError: null }); } else { await deleteLocalTableOrder(activeOrder.id); } void saveReceiptSnapshot(receipt, operationId); await refreshOrders(); setSelectedTableId(null); setPaymentOpen(false); setCompletedReceipt(receipt); }} />}
    {completedReceipt && <PostSaleModal receipt={completedReceipt} onClose={() => setCompletedReceipt(null)} />}
    {closeReasonOpen && activeOrder && <ReasonPromptModal title={`Cerrar ${activeOrder.tableLabel} sin cobrar`} description="La cuenta se eliminará de este dispositivo. El motivo y el detalle de la cuenta quedan registrados para auditoría." confirmLabel="Cerrar sin cobrar" onCancel={() => setCloseReasonOpen(false)} onConfirm={applyCloseTable} />}
    {lineRemoval && activeOrder && <ReasonPromptModal title="Quitar producto de la cuenta" description={`Se quitará 1 × ${lineRemoval.productName} de ${activeOrder.tableLabel}. El retiro queda registrado para auditoría.`} confirmLabel="Quitar producto" onCancel={() => setLineRemoval(null)} onConfirm={applyLineRemoval} />}
  </main>;
}

function TablePaymentModal({ total, branchId, branchName, branchAddress, cashierName, order, isOnline, discountLimitPercent, managers, onClose, onSuccess }: { total: number; branchId: string; branchName: string; branchAddress?: string | null; cashierName?: string | null; order: LocalTableOrder; isOnline: boolean; discountLimitPercent: number | null; managers: { id: string; name: string }[]; onClose: () => void; onSuccess: (receipt: ReceiptData, offline: boolean, operationId: string) => Promise<void> }) {
  const [method, setMethod] = useState("EFECTIVO"); const [amount, setAmount] = useState(total.toFixed(2)); const [submitting, setSubmitting] = useState(false); const [error, setError] = useState<string | null>(null); const [operationId] = useState(() => crypto.randomUUID()); const [createdAt] = useState(() => new Date().toISOString());
  const [priceDiffs, setPriceDiffs] = useState<PriceDifference[] | null>(null);
  const [confirmedTotal, setConfirmedTotal] = useState<number | null>(null);
  const [currentPrices, setCurrentPrices] = useState<Map<string, number> | null>(null);
  const effectiveTotal = confirmedTotal ?? total;
  const isFree = effectiveTotal <= 0;
  const needsAuthorization = linesExceedDiscountLimit(order.lines, discountLimitPercent);
  const [authManagerId, setAuthManagerId] = useState("");
  const [authPin, setAuthPin] = useState("");
  const authReady = !needsAuthorization || (Boolean(authManagerId) && authPin.length === 4);
  // H3: antes de cobrar se comparan los precios guardados en la cuenta
  // contra el catálogo vigente. Si cambiaron, el cajero lo ve y confirma
  // cobrar con el precio vigente en vez de que el cobro truene al cierre.
  async function checkPriceChanges(): Promise<boolean> {
    if (priceDiffs !== null || !navigator.onLine) return true;
    try {
      const response = await fetch("/api/pos/products");
      if (!response.ok) return true;
      const categories = (await response.json()) as Parameters<typeof catalogPriceMap>[0];
      const prices = catalogPriceMap(categories);
      const diffs = findPriceDifferences(order.lines.map((line) => ({ variantId: line.variantId, name: line.variantName !== "Único" ? `${line.productName} (${line.variantName})` : line.productName, unitPrice: line.unitPrice })), prices);
      setPriceDiffs(diffs);
      if (diffs.length > 0) {
        const newTotal = summarizeLines(order.lines, (line) => prices.get(line.variantId) ?? line.unitPrice).total;
        setCurrentPrices(prices);
        setConfirmedTotal(newTotal);
        setAmount(newTotal.toFixed(2));
        return false;
      }
      return true;
    } catch { return true; }
  }
  async function submit() { const buildReceipt = (saleData?: { id?: string; code?: string; soldBy?: { name?: string | null } | null; branch?: { name?: string | null; address?: string | null } | null }, offline = false): ReceiptData => buildTableReceiptData({ lines: order.lines, currentPrices, branchName: saleData?.branch?.name ?? branchName, branchAddress: saleData?.branch?.address ?? branchAddress ?? null, cashierName: saleData?.soldBy?.name ?? cashierName ?? null, saleId: saleData?.id ?? operationId, saleCode: saleData?.code ?? operationId.slice(0, 8).toUpperCase(), date: new Date().toLocaleString("es-MX"), total: effectiveTotal, payments: settlePayments(effectiveTotal, method), isOffline: offline }); const paid = Number(amount); if (!isFree && (!(paid > 0) || Math.abs(paid - effectiveTotal) >= 0.01)) { setError("El pago debe cubrir exactamente la cuenta."); return; } if (!(await checkPriceChanges())) return; if (needsAuthorization && !navigator.onLine) { setError("Las cuentas que requieren autorización de gerente necesitan conexión."); return; } setSubmitting(true); setError(null); const payload = { clientOperationId: operationId, clientCreatedAt: createdAt, displayTotal: effectiveTotal, branchId, inventoryMode: "v2" as const, tableId: order.tableId, tableLabel: order.tableLabel, ...(needsAuthorization ? { authorization: { managerId: authManagerId, pin: authPin } } : {}), items: buildOpenAccountSaleItems(order.lines), payments: settlePayments(effectiveTotal, method) }; try { if (!navigator.onLine) { await enqueueOperation({ id: operationId, kind: "pos.sale.create", payload, createdAt }); await onSuccess(buildReceipt(undefined, true), true, operationId); return; } const response = await fetch("/api/pos/sales", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }); const data = await response.json().catch(() => null); if (!response.ok) { throw new Error(data?.error ?? "No fue posible cobrar la mesa."); } await onSuccess(buildReceipt(data), false, operationId); } catch (caught) { if (!needsAuthorization && (caught instanceof TypeError || !navigator.onLine)) { try { await enqueueOperation({ id: operationId, kind: "pos.sale.create", payload, createdAt }); await onSuccess(buildReceipt(undefined, true), true, operationId); return; } catch { /* cae al mensaje */ } } setError(caught instanceof Error ? caught.message : "No fue posible guardar el cobro."); } finally { setSubmitting(false); } }
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-surface-dim/70 p-0 sm:items-center sm:p-4"><div className="w-full max-w-md rounded-t-2xl border border-outline-variant bg-surface-container-high p-5 sm:rounded-2xl"><div className="mb-4 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-wide text-primary">{order.tableLabel}</p><h2 className="text-xl font-bold text-on-surface">Cobrar cuenta</h2></div><button onClick={onClose}><XIcon className="h-5 w-5" /></button></div><p className="mb-4 text-center text-3xl font-bold text-on-surface">{currency(effectiveTotal)}</p>{needsAuthorization && <div className="mb-3 space-y-3 rounded-xl border border-secondary/40 bg-secondary/10 p-3"><p className="text-xs font-semibold text-secondary">Este descuento/cortesía supera tu límite. Un gerente o administrador debe autorizarlo con su PIN en este dispositivo.</p><select value={authManagerId} onChange={(e) => setAuthManagerId(e.target.value)} className="w-full rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-sm text-on-surface outline-none focus:border-primary"><option value="">Selecciona quién autoriza</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select><input type="password" inputMode="numeric" maxLength={4} placeholder="PIN de 4 dígitos" value={authPin} onChange={(e) => setAuthPin(e.target.value.replace(/\D/g, "").slice(0, 4))} className="w-full rounded-xl border border-outline-variant bg-surface-container px-3 py-2.5 text-center text-sm tracking-[0.5em] text-on-surface outline-none focus:border-primary" /></div>}{isFree ? <p className="mb-3 rounded-xl border border-tertiary-fixed-dim/40 bg-tertiary-fixed-dim/10 p-3 text-center text-sm font-semibold text-tertiary-fixed-dim">Sin cobro — la cortesía/descuento cubre el total de la cuenta</p> : <><label className="mb-3 block text-xs font-semibold text-on-surface-variant">Método de pago<select value={method} onChange={(event) => setMethod(event.target.value)} className="mt-1 w-full rounded-xl border border-outline-variant bg-surface px-3 py-3 text-sm text-on-surface">{PAYMENT_METHODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><label className="mb-3 block text-xs font-semibold text-on-surface-variant">Monto<input type="number" step="0.01" min="0" value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1 w-full rounded-xl border border-outline-variant bg-surface px-3 py-3 text-sm text-on-surface" /></label></>}{priceDiffs && priceDiffs.length > 0 && <div className="mb-3 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400"><p className="font-bold">Algunos precios cambiaron desde que se abrió la cuenta. El servidor cobra el precio vigente:</p><ul className="mt-1 space-y-0.5">{priceDiffs.map((diff) => <li key={diff.variantId}>{diff.name}: {currency(diff.accountPrice)} → {currency(diff.currentPrice)}</li>)}</ul><p className="mt-1 text-xs">El total final puede variar. Confirma para cobrar con los precios vigentes.</p></div>}{!isOnline && <p className="mb-3 rounded-xl bg-secondary/10 p-3 text-xs font-semibold text-secondary">Sin conexión: el cobro quedará pendiente de conciliación y la mesa no se marcará cobrada hasta que el servidor lo confirme.</p>}{error && <p className="mb-3 rounded-xl bg-error/10 p-3 text-sm text-error">{error}</p>}<button disabled={submitting || !authReady} onClick={() => void submit()} className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-bold text-on-primary disabled:opacity-40"><CheckIcon className="h-4 w-4" />{submitting ? "Guardando…" : isFree ? "Cerrar cuenta sin cobro" : priceDiffs && priceDiffs.length > 0 ? "Confirmar y cobrar con precios vigentes" : "Confirmar cobro"}</button></div></div>;
}
