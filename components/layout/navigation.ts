import type { ComponentType } from "react";
import type { AppIconVariant } from "@/components/ui/AppIcon";
import {
  getModuleKeyForPath,
  isConfigurablePermissionKey,
  isInventoryManagerReadPath,
  isAdminOnlyPath,
  isAlwaysAvailablePath,
  INVENTORY_COUNT_PERMISSION,
  canAccessModule,
} from "@/lib/permission-modules";
import {
  type IconProps,
  HomeIcon,
  FactoryIcon,
  MartiniIcon,
  WalletIcon,
  PackageIcon,
  ClockIcon,
  BellIcon,
  UsersIcon,
  FlameIcon,
  GearIcon,
  FlaskIcon,
  GlassWaterIcon,
  CoinsIcon,
  BrainIcon,
  BookIcon,
  TagIcon,
  BottleIcon,
  QrIcon,
  CalendarIcon,
  ChartLineIcon,
  ChartBarIcon,
  ReceiptIcon,
  StoreIcon,
  UploadIcon,
  MailIcon,
  LockIcon,
  SearchIcon,
  MapPinIcon,
  PartyIcon,
  DollarIcon,
  ToolboxIcon,
  ClipboardIcon,
  InboxIcon,
  ListChecksIcon,
  ArrowsRangeIcon,
  CashRegisterIcon,
  PrinterIcon,
} from "@/components/ui/icons";

export type AppModule =
  | "home"
  | "production"
  | "liquors"
  | "cash-cuts"
  | "accounting"
  | "pos"
  | "administration"
  | "timeclock"
  | "personnel"
  | "tequilitros-quote";

export type MainModule = {
  href: string;
  label: string;
  shortLabel: string;
  icon: ComponentType<IconProps>;
  iconVariant: AppIconVariant;
  module: AppModule;
};

export type SubMenuItem = {
  href: string;
  label: string;
  icon: ComponentType<IconProps>;
  iconVariant?: AppIconVariant;
  operatorAllowed?: boolean;
  /** Permiso que controla este enlace cuando su ruta comparte acceso con otra sección. */
  permissionKey?: string;
  /** Cualquiera de estos permisos permite mostrar el enlace. */
  permissionKeys?: string[];
  /**
   * Agrupa visualmente los tabs de un submenú bajo un encabezado
   * corto (ej. "Inventario de eventos"). Los items sin `group`
   * se renderizan planos, como antes.
   */
  group?: string;
  /**
   * Tercer nivel de navegación: sub-secciones que solo aparecen,
   * en una fila propia, cuando este item (o alguno de sus hijos)
   * está activo. El item padre sigue siendo un link normal — por
   * convención apunta al primer hijo.
   */
  children?: SubMenuItem[];
  /**
   * Historical permission-route compatibility. These entries keep existing
   * grants resolvable while the visible destination is POSpress.
   */
  legacyAlias?: boolean;
};

export const MAIN_MODULES: MainModule[] = [
  {
    href: "/",
    label: "Inicio",
    shortLabel: "Inicio",
    icon: HomeIcon,
    iconVariant: "blue",
    module: "home",
  },
  {
    href: "/plant",
    label: "Producción",
    shortLabel: "Producción",
    icon: FactoryIcon,
    iconVariant: "blueDeep",
    module: "production",
  },
  {
    href: "/liquors",
    label: "Licores",
    shortLabel: "Licores",
    icon: MartiniIcon,
    iconVariant: "purple",
    module: "liquors",
  },
  {
    href: "/cash-cuts",
    label: "Cortes de Caja",
    shortLabel: "Cortes",
    icon: WalletIcon,
    iconVariant: "green",
    module: "cash-cuts",
  },
  {
    href: "/accounting",
    label: "Contabilidad",
    shortLabel: "Contabilidad",
    icon: ReceiptIcon,
    iconVariant: "amber",
    module: "accounting",
  },
  {
    href: "/administration/inventory",
    label: "Inventario",
    shortLabel: "Inventario",
    icon: PackageIcon,
    iconVariant: "orange",
    module: "administration",
  },
  {
    href: "/pospress",
    label: "Ventas",
    shortLabel: "Ventas",
    icon: CashRegisterIcon,
    iconVariant: "cyan",
    module: "pos",
  },
  {
    href: "/timeclock",
    label: "Checador y Horarios",
    shortLabel: "Checador",
    icon: ClockIcon,
    iconVariant: "blue",
    module: "timeclock",
  },
  {
    href: "/cotizador-tequilitros",
    label: "Cotizador Tequilitros",
    shortLabel: "Cotizador",
    icon: PartyIcon,
    iconVariant: "orange",
    module: "tequilitros-quote",
  },
  {
    href: "/administration/personnel",
    label: "Personal",
    shortLabel: "Personal",
    icon: UsersIcon,
    iconVariant: "purple",
    module: "personnel",
  },
];

export const SUBMENUS: Record<Exclude<AppModule, "home">, SubMenuItem[]> = {
  accounting: [
    { href: "/accounting", label: "Resumen", icon: ReceiptIcon, iconVariant: "amber" },
    { href: "/accounting/gastos", label: "Gastos", icon: DollarIcon, iconVariant: "green" },
    { href: "/accounting/nomina", label: "Nómina", icon: UsersIcon, iconVariant: "blue" },
    { href: "/accounting/ventas", label: "Ventas", icon: ChartBarIcon, iconVariant: "cyan" },
    { href: "/accounting/inventario", label: "Inventario", icon: PackageIcon, iconVariant: "orange" },
    { href: "/accounting/categorias", label: "Categorías", icon: TagIcon, iconVariant: "purple" },
  ],
  production: [
    {
      href: "/plant",
      label: "Planta",
      icon: FactoryIcon,
      iconVariant: "slate",
    },
    {
      href: "/lots",
      label: "Lotes de producción",
      icon: PackageIcon,
      iconVariant: "purple",
    },
    {
      href: "/cooking",
      label: "Cocción",
      icon: FlameIcon,
      iconVariant: "orange",
      operatorAllowed: true,
    },
    {
      href: "/boiler",
      label: "Caldera",
      icon: FlameIcon,
      iconVariant: "orange",
      operatorAllowed: true,
    },
    {
      href: "/milling",
      label: "Molienda",
      icon: GearIcon,
      iconVariant: "blue",
      operatorAllowed: true,
    },
    {
      href: "/fermentation",
      label: "Fermentación",
      icon: FlaskIcon,
      iconVariant: "green",
      operatorAllowed: true,
    },
    {
      href: "/distillation",
      label: "Destilación",
      icon: GlassWaterIcon,
      iconVariant: "purple",
      operatorAllowed: true,
    },
    {
      href: "/costs",
      label: "Centro de Costos",
      icon: CoinsIcon,
      iconVariant: "green",
    },
    {
      href: "/control-room",
      label: "Sala de Control",
      icon: BrainIcon,
      iconVariant: "cyan",
    },
  ],

  liquors: [
    {
      href: "/liquors",
      label: "Catálogo de productos",
      icon: HomeIcon,
      iconVariant: "blue",
    },
    {
      href: "/liquors/recipes",
      label: "Recetas",
      icon: BookIcon,
      iconVariant: "purple",
    },
    {
      href: "/liquors/raw-materials",
      label: "Materia prima",
      icon: FlaskIcon,
      iconVariant: "green",
    },
    {
      href: "/liquors/batches",
      label: "Lotes de licores",
      icon: TagIcon,
      iconVariant: "purple",
    },
    {
      href: "/liquors/production",
      label: "Producción de licores",
      icon: MartiniIcon,
      iconVariant: "purple",
    },
    {
      href: "/liquors/production/labels",
      label: "Crear etiquetas",
      icon: PrinterIcon,
      iconVariant: "purple",
      permissionKey: "/liquors/qr",
    },
    {
      href: "/liquors/bottling",
      label: "Embotellado",
      icon: BottleIcon,
      iconVariant: "cyan",
    },
    {
      href: "/liquors/inventory",
      label: "Inventario de licores",
      icon: PackageIcon,
      iconVariant: "orange",
    },
    {
      href: "/liquors/expiration",
      label: "Caducidad",
      icon: CalendarIcon,
      iconVariant: "amber",
    },
    {
      href: "/liquors/qr",
      label: "Consultar botella (QR)",
      icon: QrIcon,
      iconVariant: "slate",
    },
  ],

  "cash-cuts": [
    {
      href: "/cash-cuts",
      label: "Inicio",
      icon: HomeIcon,
      iconVariant: "blue",
      // La antigua entrada "Cortes" (/cash-cuts/daily) solo redirigía a esta
      // portada; su permiso sigue cubierto aquí para no quitar visibilidad
      // a quien solo tenía otorgado /cash-cuts/daily.
      permissionKey: "/cash-cuts/daily",
      permissionKeys: ["/cash-cuts", "/cash-cuts/daily"],
    },
    {
      href: "/cash-cuts/dashboard",
      label: "Panel de caja",
      icon: ChartLineIcon,
      iconVariant: "green",
    },
    {
      href: "/cash-cuts/expenses",
      label: "Caja",
      icon: WalletIcon,
      iconVariant: "green",
      children: [
        {
          href: "/cash-cuts/expenses",
          label: "Salidas de caja",
          icon: UploadIcon,
        },
        {
          href: "/cash-cuts/envelopes",
          label: "Sobres",
          icon: MailIcon,
        },
        {
          href: "/cash-cuts/safe",
          label: "Caja fuerte",
          icon: LockIcon,
        },
      ],
    },
    {
      href: "/cash-cuts/audit",
      label: "Auditoría de caja",
      icon: SearchIcon,
      iconVariant: "cyan",
    },
    {
      href: "/cash-cuts/history",
      label: "Historial de cortes",
      icon: ChartBarIcon,
      iconVariant: "blue",
    },
    {
      href: "/cash-cuts/branches",
      label: "Sucursales de caja",
      icon: StoreIcon,
      iconVariant: "orange",
    },
  ],

  pos: [
    {
      href: "/pospress",
      label: "Punto de Venta",
      icon: CashRegisterIcon,
      iconVariant: "cyan",
      permissionKey: "/pos",
    },
    {
      href: "/pos/sales",
      label: "Resumen de ventas",
      icon: ChartLineIcon,
      iconVariant: "green",
      permissionKeys: ["/pos", "/pos/sales"],
    },
    {
      href: "/pos/sales/events",
      label: "Ventas por evento",
      icon: CalendarIcon,
      iconVariant: "purple",
      permissionKeys: ["/pos", "/pos/sales"],
    },
    {
      href: "/pospress/transactions",
      label: "Transacciones",
      icon: ReceiptIcon,
      iconVariant: "green",
      permissionKey: "/pos/sales",
    },
    {
      href: "/pospress/tables",
      label: "Mesas y cuentas abiertas",
      icon: StoreIcon,
      iconVariant: "purple",
      permissionKey: "/pos",
    },
    {
      href: "/pospress/pending-tabs",
      label: "Cuentas pendientes",
      icon: ClockIcon,
      iconVariant: "amber",
      permissionKey: "/pos",
    },
    {
      href: "/pospress/catalog",
      label: "Configuración",
      icon: GearIcon,
      iconVariant: "slate",
      children: [
        {
          href: "/pospress/catalog",
          label: "Productos (catálogo)",
          icon: PackageIcon,
          permissionKey: "/pos",
        },
        {
          href: "/pospress/recipes",
          label: "Recetas POS",
          icon: BookIcon,
          permissionKey: "/pos",
        },
        {
          href: "/pospress/discounts",
          label: "Descuentos",
          icon: TagIcon,
          permissionKey: "/pos",
        },
      ],
    },
  ],

  administration: [
    {
      href: "/administration/inventory",
      label: "Resumen de inventario",
      icon: HomeIcon,
      iconVariant: "blue",
      permissionKey: "/administration/inventory/products",
    },
    {
      href: "/administration/inventory/products",
      label: "Productos",
      icon: PackageIcon,
      iconVariant: "orange",
    },
    {
      href: "/administration/inventory/eventos",
      label: "Eventos",
      icon: PartyIcon,
      iconVariant: "purple",
      children: [
        {
          href: "/administration/inventory/eventos",
          label: "Inventario de eventos",
          icon: PartyIcon,
        },
        {
          href: "/administration/inventory/events",
          label: "Eventos (gestión)",
          icon: ClipboardIcon,
        },
        {
          href: "/administration/inventory/event-packages",
          label: "Paquetes de eventos",
          icon: MartiniIcon,
        },
        {
          href: "/administration/inventory/equipment-kits",
          label: "Modalidades de equipo",
          icon: ToolboxIcon,
        },
      ],
    },
    {
      href: "/administration/inventory/sucursales",
      label: "Sucursales",
      icon: StoreIcon,
      iconVariant: "orange",
      children: [
        {
          href: "/administration/inventory/sucursales",
          label: "Inventario de sucursales",
          icon: StoreIcon,
        },
        {
          href: "/administration/inventory/sucursales/stock",
          label: "Stock actual",
          icon: ChartBarIcon,
        },
        {
          href: "/administration/inventory/branch-entries",
          label: "Entradas y ajustes",
          icon: InboxIcon,
        },
        {
          href: "/administration/inventory/sucursales/traspasos",
          label: "Traspasos",
          icon: ArrowsRangeIcon,
        },
        {
          href: "/administration/inventory/branch-counts",
          label: "Conteos semanales",
          icon: ListChecksIcon,
        },
        {
          href: "/administration/inventory/branch-counts/statistics",
          label: "Resumen de conteos",
          icon: ChartLineIcon,
        },
      ],
    },
  ],

  timeclock: [
    {
      href: "/timeclock",
      label: "Checar",
      icon: CalendarIcon,
      iconVariant: "green",
      operatorAllowed: true,
    },
    {
      href: "/timeclock/calendar",
      label: "Mi horario",
      icon: ClockIcon,
      iconVariant: "blue",
      operatorAllowed: true,
    },
    {
      href: "/timeclock/availability",
      label: "Mi disponibilidad",
      icon: CalendarIcon,
      iconVariant: "amber",
      operatorAllowed: true,
    },
    {
      href: "/timeclock/hours",
      label: "Mis horas y pagos",
      icon: CalendarIcon,
      iconVariant: "green",
      operatorAllowed: true,
    },
    {
      href: "/administration/schedule",
      label: "Horarios",
      icon: CalendarIcon,
      iconVariant: "purple",
    },
    {
      href: "/administration/personnel/timeclock",
      label: "Asistencia y correcciones",
      icon: ListChecksIcon,
      iconVariant: "amber",
    },
    {
      href: "/timeclock/payroll",
      label: "Nómina",
      icon: DollarIcon,
      iconVariant: "green",
      operatorAllowed: true,
    },
    {
      href: "/timeclock/history",
      label: "Historial de checadas",
      icon: ChartBarIcon,
      iconVariant: "blue",
      operatorAllowed: true,
    },
    {
      href: "/timeclock/requests",
      label: "Solicitudes",
      icon: ClipboardIcon,
      iconVariant: "amber",
      operatorAllowed: true,
    },
    {
      href: "/timeclock/geofences",
      label: "Geozonas",
      icon: MapPinIcon,
      iconVariant: "cyan",
    },
  ],

  personnel: [
    {
      href: "/administration/personnel",
      label: "Personal",
      icon: UsersIcon,
      iconVariant: "purple",
    },
    {
      href: "/administration/personnel/notifications",
      label: "Notificaciones",
      icon: BellIcon,
      iconVariant: "amber",
    },
  ],
  "tequilitros-quote": [
    {
      href: "/cotizador-tequilitros",
      label: "Cotizador",
      icon: PartyIcon,
      iconVariant: "orange",
      operatorAllowed: true,
    },
    {
      href: "/cotizador-tequilitros/calendario",
      label: "Calendario de disponibilidad",
      icon: CalendarIcon,
      iconVariant: "amber",
      operatorAllowed: true,
    },
    {
      href: "/cotizador-tequilitros/historial",
      label: "Cotizaciones",
      icon: ListChecksIcon,
      iconVariant: "blue",
      operatorAllowed: true,
    },
    {
      href: "/cotizador-tequilitros/contratos",
      label: "Recibos y contratos",
      icon: ClipboardIcon,
      iconVariant: "purple",
      operatorAllowed: true,
    },
  ],
};

export function matchesRoute(pathname: string, href: string) {
  if (href === "/") {
    return pathname === "/";
  }

  return pathname === href || pathname.startsWith(`${href}/`);
}

export function getCurrentModule(pathname: string): AppModule {
  if (matchesRoute(pathname, "/accounting")) {
    return "accounting";
  }
  if (matchesRoute(pathname, "/liquors")) {
    return "liquors";
  }

  if (matchesRoute(pathname, "/cash-cuts")) {
    return "cash-cuts";
  }

  if (
    matchesRoute(pathname, "/pospress") ||
    matchesRoute(pathname, "/pos2") ||
    matchesRoute(pathname, "/pos")
  ) {
    return "pos";
  }

  if (
    matchesRoute(pathname, "/workforce") ||
    matchesRoute(pathname, "/administration/workforce")
  ) {
    return "timeclock";
  }

  if (matchesRoute(pathname, "/administration/personnel")) {
    return "personnel";
  }

  if (matchesRoute(pathname, "/administration/schedule")) {
    return "timeclock";
  }

  if (matchesRoute(pathname, "/administration")) {
    return "administration";
  }

  if (matchesRoute(pathname, "/timeclock")) {
    return "timeclock";
  }

  if (matchesRoute(pathname, "/cotizador-tequilitros")) {
    return "tequilitros-quote";
  }

  const productionPaths = [
    "/plant",
    "/lots",
    "/cooking",
    "/boiler",
    "/milling",
    "/fermentation",
    "/distillation",
    "/costs",
    "/control-room",
  ];

  const isProduction = productionPaths.some((path) =>
    matchesRoute(pathname, path),
  );

  return isProduction ? "production" : "home";
}

export function formatRole(role: string) {
  if (role === "ADMIN") {
    return "Administrador";
  }

  if (role === "OPERATOR") {
    return "Operador";
  }

  return role;
}

/*
 * ==========================================================
 * Visibilidad de navegación según permisos reales
 * ----------------------------------------------------------
 * ADMIN ve todo. OPERATOR conserva su acceso fijo a
 * producción (sin cambios). Cualquier otro rol (GERENTE,
 * ENCARGADO, CONSULTA) solo ve lo que tiene otorgado en la
 * tabla ModulePermission — así la navegación coincide con lo
 * que el servidor realmente le permite abrir
 * (ver lib/auth.ts → requireModuleAccess).
 * ==========================================================
 */

export function isSubmenuItemVisible(
  role: string,
  moduleKeys: string[],
  item: SubMenuItem,
): boolean {
  if (role === "ADMIN") return true;

  if (item.href === INVENTORY_COUNT_PERMISSION) {
    return canAccessModule(role, moduleKeys, INVENTORY_COUNT_PERMISSION);
  }

  // Compatibilidad con operadores antiguos: si todavía no tienen permisos
  // configurados conservan su acceso fijo de producción. En cuanto el admin
  // les asigna permisos, se respeta exactamente esa configuración.
  const hasConfiguredPermissions = moduleKeys.some(isConfigurablePermissionKey);
  if (role === "OPERATOR" && !hasConfiguredPermissions) {
    return item.href === "/" || item.operatorAllowed === true;
  }

  /*
   * Un item "padre" (con hijos de tercer nivel) es visible en
   * cuanto alguno de sus hijos lo sea — el propio href del padre
   * (por convención, el primer hijo) no necesita su propio permiso.
   */
  if (item.children) {
    return item.children.some((child) =>
      isSubmenuItemVisible(role, moduleKeys, child),
    );
  }

  if (isAlwaysAvailablePath(item.href)) return true;
  if (isAdminOnlyPath(item.href)) return false;
  if (role === "GERENTE" && (item.href === "/administration/inventory/sucursales" || item.href === "/administration/inventory/sucursales/stock")) return false;
  if (role === "GERENTE" && isInventoryManagerReadPath(item.href)) return true;

  const permissionHref = item.permissionKey ?? item.href;
  const requiredKeys = item.permissionKeys ?? [
    item.permissionKey
      ? item.permissionKey
      : (getModuleKeyForPath(permissionHref) ?? permissionHref),
  ];

  // Se compara el permiso resuelto de forma exacta para que cada módulo
  // herede únicamente el permiso que le corresponde.
  return requiredKeys.some((requiredKey) => moduleKeys.includes(requiredKey));
}

export function isMainModuleVisible(
  role: string,
  moduleKeys: string[],
  module: MainModule,
): boolean {
  if (role === "ADMIN") return true;

  const hasConfiguredPermissions = moduleKeys.some(isConfigurablePermissionKey);
  if (role === "OPERATOR" && !hasConfiguredPermissions) {
    // El operador conserva su acceso fijo de siempre y el cotizador universal.
    return module.module === "production" || module.module === "tequilitros-quote";
  }

  if (module.module === "home") return true;
  if (module.module === "timeclock") return true;
  if (module.module === "tequilitros-quote") return true;

  const items = SUBMENUS[module.module as Exclude<AppModule, "home">] ?? [];

  return items.some((item) => isSubmenuItemVisible(role, moduleKeys, item));
}

/** Ruta segura de un tab padre: abre el primer hijo realmente autorizado. */
export function getSubmenuItemDestination(
  role: string,
  moduleKeys: string[],
  item: SubMenuItem,
): string {
  if (!item.children) return item.href;

  return (
    item.children.find((child) => isSubmenuItemVisible(role, moduleKeys, child))
      ?.href ?? item.href
  );
}

/** Abre el primer destino visible del módulo sin conceder rutas hermanas. */
export function getMainModuleDestination(
  role: string,
  moduleKeys: string[],
  module: MainModule,
): string {
  if (module.module === "home" || role === "ADMIN") return module.href;
  const items = SUBMENUS[module.module as Exclude<AppModule, "home">] ?? [];
  const visible = items.find((item) => isSubmenuItemVisible(role, moduleKeys, item));
  return visible ? getSubmenuItemDestination(role, moduleKeys, visible) : module.href;
}
