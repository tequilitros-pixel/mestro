export const INVENTORY_COUNT_PERMISSION = "/administration/inventory/branch-counts";

export type PermissionModule = {
  key: string;
  label: string;
};

export type PermissionGroup = {
  group: string;
  modules: PermissionModule[];
};

/** Pantallas personales disponibles para cualquier usuario con sesión. */
export const ALWAYS_AVAILABLE_PATHS = [
  "/timeclock",
  "/timeclock/calendar",
  "/timeclock/availability",
  "/timeclock/hours",
  "/timeclock/payroll",
  "/timeclock/history",
  "/timeclock/requests",
  "/cotizador-tequilitros",
  "/cotizador-tequilitros/calendario",
  "/cotizador-tequilitros/historial",
  "/cotizador-tequilitros/contratos",
] as const;

/** Acceso histórico para operadores que aún no tienen permisos configurados. */
export const LEGACY_OPERATOR_PERMISSION_KEYS = [
  "/cooking",
  "/boiler",
  "/milling",
  "/fermentation",
  "/distillation",
] as const;

/** Secciones protegidas por rol ADMIN y que no deben ofrecerse como permisos. */
export const ADMIN_ONLY_PATH_PREFIXES = [
  "/accounting",
  "/administration/personnel",
  "/administration/schedule",
  "/administration/workforce/employees",
  "/administration/workforce/branches",
  "/timeclock/geofences",
  "/pos/categories",
  "/pos/products",
  "/pos/settings",
  "/cash-cuts/history",
  "/administration/inventory/branch-counts/statistics",
] as const;

/** Pantallas administrativas exactas de Workforce; horario se delega aparte. */
const ADMIN_ONLY_PATHS = [
  "/administration/workforce",
  "/administration/workforce/availability",
  "/administration/workforce/attendance",
  "/administration/workforce/clock-corrections",
  "/administration/workforce/timesheets",
  "/administration/workforce/overtime",
  "/administration/workforce/payroll",
  "/administration/workforce/settings",
] as const;

export function isAlwaysAvailablePath(pathname: string): boolean {
  if (pathname === "/cotizador-tequilitros" || pathname.startsWith("/cotizador-tequilitros/")) return true;
  return ALWAYS_AVAILABLE_PATHS.some((path) => pathname === path);
}

export function isAdminOnlyPath(pathname: string): boolean {
  return (
    ADMIN_ONLY_PATHS.some((path) => pathname === path) ||
    ADMIN_ONLY_PATH_PREFIXES.some(
      (path) => pathname === path || pathname.startsWith(`${path}/`),
    )
  );
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    group: "Proceso de Producción",
    modules: [
      { key: "/plant", label: "Planta" },
      { key: "/lots", label: "Lotes" },
      { key: "/cooking", label: "Cocción" },
      { key: "/boiler", label: "Caldera" },
      { key: "/milling", label: "Molienda" },
      { key: "/fermentation", label: "Fermentación" },
      { key: "/distillation", label: "Destilación" },
      { key: "/costs", label: "Costos" },
      { key: "/control-room", label: "Sala de control" },
    ],
  },
  {
    group: "Elaboración de Licores",
    modules: [
      { key: "/liquors", label: "Inicio" },
      { key: "/liquors/recipes", label: "Recetas" },
      { key: "/liquors/raw-materials", label: "Materia prima" },
      { key: "/liquors/batches", label: "Lotes" },
      { key: "/liquors/production", label: "Producción" },
      { key: "/liquors/bottling", label: "Embotellado" },
      { key: "/liquors/inventory", label: "Inventario" },
      { key: "/liquors/qr", label: "QR" },
      { key: "/liquors/expiration", label: "Caducidad" },
    ],
  },
  {
    group: "Cortes de Caja",
    modules: [
      { key: "/cash-cuts", label: "Inicio" },
      { key: "/cash-cuts/dashboard", label: "Dashboard" },
      { key: "/cash-cuts/branches", label: "Sucursales" },
      { key: "/cash-cuts/daily", label: "Cortes" },
      { key: "/cash-cuts/expenses", label: "Salidas" },
      { key: "/cash-cuts/envelopes", label: "Sobres" },
      { key: "/cash-cuts/safe", label: "Caja fuerte" },
      { key: "/cash-cuts/audit", label: "Auditoría" },
    ],
  },
  {
    group: "Punto de Venta",
    modules: [
      { key: "/pos", label: "Vender" },
      { key: "/pos/sales", label: "Transacciones y ventas resumen" },
      {
        key: "/pos/sales/reports",
        label: "Reportes de ventas (toda la sucursal)",
      },
    ],
  },
  {
    group: "Administración",
    modules: [
      { key: "/administration/inventory/products", label: "Productos" },
      {
        key: "/administration/inventory/eventos",
        label: "Inventario de eventos (resumen)",
      },
      {
        key: "/administration/inventory/event-packages",
        label: "Paquetes de eventos",
      },
      {
        key: "/administration/inventory/equipment-kits",
        label: "Modalidades de equipo",
      },
      { key: "/administration/inventory/events", label: "Eventos" },
      {
        key: "/administration/inventory/sucursales",
        label: "Inventario de sucursales · Resumen",
      },
      {
        key: "/administration/inventory/sucursales/stock",
        label: "Inventario de sucursales · Stock actual",
      },
      {
        key: "/administration/inventory/branch-entries",
        label: "Inventario de sucursales · Entradas y ajustes",
      },
      {
        key: "/administration/inventory/sucursales/traspasos",
        label: "Inventario de sucursales · Traspasos",
      },
      {
        key: INVENTORY_COUNT_PERMISSION,
        label: "Conteo semanal",
      },
    ],
  },
];

const CONFIGURABLE_PERMISSION_KEYS = new Set(
  PERMISSION_GROUPS.flatMap((group) =>
    group.modules.map((module) => module.key),
  ),
);

export function isConfigurablePermissionKey(key: string): boolean {
  return CONFIGURABLE_PERMISSION_KEYS.has(key);
}

/** Regla unica de acceso por modulo para UI, Server Actions y APIs. */
export function canAccessModule(
  role: string,
  moduleKeys: readonly string[],
  moduleKey: string,
): boolean {
  if (role === "ADMIN") return true;

  // La caja operativa del encargado es un solo flujo: abrir, capturar y cerrar.
  // Los permisos Inicio/Cortes son equivalentes solo para ese rol; el alcance
  // de caja sigue limitando sus escrituras a su propio corte abierto y sucursales.
  if (
    role === "ENCARGADO" &&
    (moduleKey === "/cash-cuts" || moduleKey === "/cash-cuts/daily")
  ) {
    return moduleKeys.includes("/cash-cuts") || moduleKeys.includes("/cash-cuts/daily");
  }

  if (role === "GERENTE" && (moduleKey === "/administration/inventory/sucursales" || moduleKey === "/administration/inventory/sucursales/stock")) return false;

  if (moduleKey === INVENTORY_COUNT_PERMISSION) {
    return isInventoryCountCaptureRole(role) || (role === "ENCARGADO" && moduleKeys.includes(moduleKey));
  }

  const hasConfiguredPermissions = moduleKeys.some(isConfigurablePermissionKey);
  if (
    role === "OPERATOR" &&
    !hasConfiguredPermissions &&
    LEGACY_OPERATOR_PERMISSION_KEYS.some((key) => key === moduleKey)
  ) {
    return true;
  }

  return moduleKeys.includes(moduleKey);
}

export function getModuleKeyForPath(pathname: string): string | null {
  if (pathname === "/accounting" || pathname.startsWith("/accounting/")) {
    return "/accounting";
  }

  // Resource-oriented URLs still belong to their operational workflow.
  if (/^\/liquors\/products\/[^/]+\/new\/?$/.test(pathname)) {
    return "/liquors/production";
  }
  if (
    /^\/liquors\/batches\/[^/]+\/(bottling|labels)(\/|$)/.test(pathname) ||
    pathname.startsWith("/liquors/print/bottling/")
  ) {
    return "/liquors/bottling";
  }
  if (/^\/liquors\/bottles\/[^/]+\/(label|qr)(\/|$)/.test(pathname)) {
    return "/liquors/qr";
  }
  if (/^\/liquors\/bottles\/[^/]+\/?$/.test(pathname)) {
    return "/liquors/inventory";
  }

  if (
    pathname === "/pospress/transactions" ||
    pathname.startsWith("/pospress/transactions/")
  ) {
    return "/pos/sales";
  }

  // POSpress remains the canonical sales workspace while the stored keys
  // keep backward compatibility with existing grants.
  if (pathname === "/pospress" || pathname.startsWith("/pospress/")) {
    return "/pos";
  }

  const allKeys = PERMISSION_GROUPS.flatMap((g) => g.modules.map((m) => m.key));

  const matches = allKeys.filter(
    (key) => pathname === key || pathname.startsWith(`${key}/`),
  );

  if (matches.length === 0) return null;

  return matches.sort((a, b) => b.length - a.length)[0];
}

/** Read-only inventory surfaces available to a manager with branch scope. */
export function isInventoryManagerReadPath(pathname: string): boolean {
  return (
    pathname === "/administration/inventory" ||
    pathname === "/administration/inventory/products" ||
    pathname.startsWith("/administration/inventory/products/") ||
    pathname === "/administration/inventory/sucursales/legacy-report"
  );
}

/** Roles allowed to capture quantities for an assigned branch. */
export function isInventoryCountCaptureRole(role: string): boolean {
  return role === "ADMIN" || role === "GERENTE" || role === "OPERATOR";
}

/** Primera pantalla útil después de iniciar sesión, según los permisos asignados. */
export function getDefaultPathForModuleKeys(moduleKeys: string[]): string {
  const orderedKeys = PERMISSION_GROUPS.flatMap((group) =>
    group.modules.map((module) => module.key),
  );

  const defaultKey = orderedKeys.find((key) => moduleKeys.includes(key));

  // /pos remains the stored permission key for existing users, while
  // POSpress is the only canonical UI entry point.
  if (defaultKey === "/pos") return "/pospress";
  if (defaultKey === "/pos/sales") return "/pospress/transactions";
  return defaultKey ?? "/profile";
}
