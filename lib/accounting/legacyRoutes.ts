// Rutas por sección de Contabilidad (rediseño C1) y compatibilidad con las
// URLs anteriores a la reestructura, cuando las vistas vivían comprimidas en
// /accounting y se elegían con el parámetro `view`. Este módulo es puro (sin
// imports de servidor) para poder probarlo sin base de datos ni sesión.

export const ACCOUNTING_SECTIONS = {
  resumen: "/accounting",
  gastos: "/accounting/gastos",
  nomina: "/accounting/nomina",
  ventas: "/accounting/ventas",
  inventario: "/accounting/inventario",
  categorias: "/accounting/categorias",
} as const;

export type AccountingSectionKey = keyof typeof ACCOUNTING_SECTIONS;

const VIEW_TO_SECTION: Record<string, AccountingSectionKey> = {
  summary: "resumen",
  payroll: "nomina",
  sales: "ventas",
  inventory: "inventario",
};

/** Ruta de sección equivalente a un valor histórico de `view`, o null. */
export function accountingSectionPathForView(view: string): string | null {
  const section = VIEW_TO_SECTION[view];
  return section ? ACCOUNTING_SECTIONS[section] : null;
}

export type AccountingQueryParams = Record<string, string | string[] | undefined>;

const single = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : "";

function buildUrl(path: string, entries: Array<[string, string]>): string {
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * Dada la query con la que se pidió `/accounting`, devuelve la URL nueva
 * equivalente a la que debe redirigirse, o `null` cuando la URL ya es la
 * portada Resumen sin parámetros heredados (se renderiza tal cual).
 *
 * Reglas:
 * - `view=payroll|sales|inventory` → su sección, conservando sucursal y periodo.
 * - Sin `view` de sección pero con filtros propios del registro de gastos
 *   (`category`, `status` o `page`) → `/accounting/gastos`, conservando todo.
 * - `view=summary` o un valor desconocido (antes caía en Resumen) → se limpia
 *   el parámetro y se conserva sucursal y periodo en `/accounting`.
 */
export function legacyAccountingRedirectTarget(
  query: AccountingQueryParams,
): string | null {
  const period = single(query.period);
  const date = single(query.date);
  const branch = single(query.branch);
  const view = single(query.view);

  if (view) {
    const sectionPath = accountingSectionPathForView(view);
    if (sectionPath && sectionPath !== ACCOUNTING_SECTIONS.resumen) {
      return buildUrl(sectionPath, [
        ["period", period],
        ["date", date],
        ["branch", branch],
      ]);
    }
  }

  const category = single(query.category);
  const status = single(query.status);
  const page = single(query.page);
  if (category || status || page) {
    return buildUrl(ACCOUNTING_SECTIONS.gastos, [
      ["period", period],
      ["date", date],
      ["branch", branch],
      ["category", category],
      ["status", status],
      ["page", page],
    ]);
  }

  if (view) {
    return buildUrl(ACCOUNTING_SECTIONS.resumen, [
      ["period", period],
      ["date", date],
      ["branch", branch],
    ]);
  }

  return null;
}
