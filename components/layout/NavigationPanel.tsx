"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRightIcon, GridIcon, XIcon } from "@/components/ui/icons";
import AppIcon from "@/components/ui/AppIcon";
import {
  MAIN_MODULES,
  SUBMENUS,
  getCurrentModule,
  getMainModuleDestination,
  getSubmenuItemDestination,
  isMainModuleVisible,
  isSubmenuItemVisible,
  matchesRoute,
  type AppModule,
  type MainModule,
  type SubMenuItem,
} from "./navigation";

const STORAGE_KEY = "maestro:module-nav-collapsed";

type AccountingBranch = { id: string; name: string };

type NavigationPanelProps = {
  role: string;
  moduleKeys: string[];
  accountingBranches: AccountingBranch[];
};

type VisibleItem = SubMenuItem & { children?: SubMenuItem[] };

function visibleItemsFor(
  role: string,
  moduleKeys: string[],
  module: Exclude<AppModule, "home">,
): VisibleItem[] {
  return (SUBMENUS[module] ?? [])
    .filter((item) => isSubmenuItemVisible(role, moduleKeys, item))
    .map((item) =>
      item.children
        ? {
            ...item,
            children: item.children.filter((child) =>
              isSubmenuItemVisible(role, moduleKeys, child),
            ),
          }
        : item,
    )
    .filter((item) => !item.children || item.children.length > 0);
}

/**
 * Panel único de navegación (F2): fusiona el antiguo cajón de módulos y
 * la barra/drawer de secciones. En escritorio queda fijo y visible con
 * acordeón por módulo; en móvil es un solo drawer. Tocar un módulo lleva
 * a su destino real (getMainModuleDestination) y la flecha despliega sus
 * secciones en el mismo panel, sin navegar.
 */
export default function NavigationPanel({
  role,
  moduleKeys,
  accountingBranches,
}: NavigationPanelProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [collapsed, setCollapsed] = useState(
    () => typeof window !== "undefined" && localStorage.getItem(STORAGE_KEY) === "true",
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [flyoutModule, setFlyoutModule] = useState<AppModule | null>(null);
  const [moduleOverrides, setModuleOverrides] = useState<Record<string, boolean>>({});
  const [sectionOverrides, setSectionOverrides] = useState<Record<string, boolean>>({});

  const currentModule = getCurrentModule(pathname);
  const modules = MAIN_MODULES.filter((module) =>
    isMainModuleVisible(role, moduleKeys, module),
  );

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
        setFlyoutModule(null);
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      localStorage.setItem(STORAGE_KEY, String(!value));
      return !value;
    });
    setFlyoutModule(null);
  };

  const onToggleButton = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setMobileOpen((value) => !value);
    } else {
      toggleCollapsed();
    }
  };

  const isModuleExpanded = (module: MainModule) =>
    moduleOverrides[module.module] ?? module.module === currentModule;

  const toggleModule = (module: MainModule) =>
    setModuleOverrides((prev) => ({
      ...prev,
      [module.module]: !(prev[module.module] ?? module.module === currentModule),
    }));

  const isSectionExpanded = (item: VisibleItem) =>
    sectionOverrides[item.href] ??
    (matchesRoute(pathname, item.href) ||
      Boolean(item.children?.some((child) => matchesRoute(pathname, child.href))));

  const toggleSection = (item: VisibleItem) =>
    setSectionOverrides((prev) => ({
      ...prev,
      [item.href]: !(prev[item.href] ?? isSectionExpanded(item)),
    }));

  const closeOverlays = () => {
    setMobileOpen(false);
    setFlyoutModule(null);
  };

  const panelContent = (mode: "desktop" | "mobile") => (
    <PanelContent
      modules={modules}
      role={role}
      moduleKeys={moduleKeys}
      pathname={pathname}
      currentModule={currentModule}
      collapsed={mode === "desktop" && collapsed}
      isModuleExpanded={isModuleExpanded}
      toggleModule={toggleModule}
      isSectionExpanded={isSectionExpanded}
      toggleSection={toggleSection}
      flyoutModule={flyoutModule}
      setFlyoutModule={setFlyoutModule}
      accountingBranches={accountingBranches}
      searchParams={searchParams}
      onNavigate={mode === "mobile" ? closeOverlays : () => setFlyoutModule(null)}
    />
  );

  return (
    <>
      <button
        type="button"
        aria-label={mobileOpen ? "Cerrar menú" : "Abrir menú"}
        aria-expanded={mobileOpen}
        title={mobileOpen ? "Cerrar menú" : "Menú"}
        onClick={onToggleButton}
        className="main-nav-toggle shell-icon-button fixed left-3 top-2.5 z-[70] cursor-pointer touch-manipulation"
      >
        {mobileOpen ? <XIcon className="h-[18px] w-[18px]" /> : <GridIcon className="h-[18px] w-[18px]" />}
      </button>

      {/* Escritorio/tableta: panel fijo siempre visible */}
      <aside
        aria-label="Navegación principal"
        className={`module-sidebar relative hidden shrink-0 border-r border-outline-variant bg-surface-container-low md:flex md:flex-col ${
          collapsed ? "w-16" : "w-64"
        }`}
      >
        <div className="flex h-11 items-center justify-end border-b border-outline-variant px-2">
          <button
            type="button"
            onClick={toggleCollapsed}
            className="shell-icon-button"
            aria-label={collapsed ? "Expandir navegación" : "Contraer navegación"}
          >
            <ChevronRightIcon
              className={`h-4 w-4 transition-transform duration-150 ${collapsed ? "" : "rotate-180"}`}
            />
          </button>
        </div>
        {panelContent("desktop")}
      </aside>

      {/* Móvil: un solo drawer con todo el árbol */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[65] md:hidden" role="presentation">
          <button
            type="button"
            aria-label="Cerrar menú"
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Menú de navegación"
            className="module-drawer relative z-10 flex h-full w-[min(19rem,calc(100vw-2.5rem))] flex-col border-r border-outline-variant bg-surface-container-low p-3 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between px-1">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-on-surface-variant">
                Menú
              </p>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Cerrar menú"
                className="shell-icon-button"
              >
                <XIcon className="h-[18px] w-[18px]" />
              </button>
            </div>
            {panelContent("mobile")}
          </aside>
        </div>
      )}
    </>
  );
}

function PanelContent({
  modules,
  role,
  moduleKeys,
  pathname,
  currentModule,
  collapsed,
  isModuleExpanded,
  toggleModule,
  isSectionExpanded,
  toggleSection,
  flyoutModule,
  setFlyoutModule,
  accountingBranches,
  searchParams,
  onNavigate,
}: {
  modules: MainModule[];
  role: string;
  moduleKeys: string[];
  pathname: string;
  currentModule: AppModule;
  collapsed: boolean;
  isModuleExpanded: (module: MainModule) => boolean;
  toggleModule: (module: MainModule) => void;
  isSectionExpanded: (item: VisibleItem) => boolean;
  toggleSection: (item: VisibleItem) => void;
  flyoutModule: AppModule | null;
  setFlyoutModule: (module: AppModule | null) => void;
  accountingBranches: AccountingBranch[];
  searchParams: Readonly<URLSearchParams>;
  onNavigate: () => void;
}) {
  return (
    <nav aria-label="Módulos y secciones" className="flex-1 overflow-y-auto overflow-x-visible p-2">
      {modules.map((module) => (
        <ModuleBlock
          key={module.module}
          module={module}
          role={role}
          moduleKeys={moduleKeys}
          pathname={pathname}
          active={currentModule === module.module}
          collapsed={collapsed}
          expanded={isModuleExpanded(module)}
          onToggleExpand={() => toggleModule(module)}
          isSectionExpanded={isSectionExpanded}
          toggleSection={toggleSection}
          flyoutOpen={flyoutModule === module.module}
          onToggleFlyout={() =>
            setFlyoutModule(flyoutModule === module.module ? null : module.module)
          }
          accountingBranches={accountingBranches}
          searchParams={searchParams}
          onNavigate={onNavigate}
        />
      ))}
    </nav>
  );
}

function ModuleBlock({
  module,
  role,
  moduleKeys,
  pathname,
  active,
  collapsed,
  expanded,
  onToggleExpand,
  isSectionExpanded,
  toggleSection,
  flyoutOpen,
  onToggleFlyout,
  accountingBranches,
  searchParams,
  onNavigate,
}: {
  module: MainModule;
  role: string;
  moduleKeys: string[];
  pathname: string;
  active: boolean;
  collapsed: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  isSectionExpanded: (item: VisibleItem) => boolean;
  toggleSection: (item: VisibleItem) => void;
  flyoutOpen: boolean;
  onToggleFlyout: () => void;
  accountingBranches: AccountingBranch[];
  searchParams: Readonly<URLSearchParams>;
  onNavigate: () => void;
}) {
  const isHome = module.module === "home";
  const items = isHome
    ? []
    : visibleItemsFor(role, moduleKeys, module.module as Exclude<AppModule, "home">);
  const destination = getMainModuleDestination(role, moduleKeys, module);
  const Icon = module.icon;

  const sections = (
    <SectionList
      items={items}
      role={role}
      moduleKeys={moduleKeys}
      pathname={pathname}
      isSectionExpanded={isSectionExpanded}
      toggleSection={toggleSection}
      onNavigate={onNavigate}
    />
  );

  if (collapsed) {
    return (
      <div className="relative mb-1">
        <div
          className={`flex min-h-11 items-center justify-center rounded-lg transition-colors duration-150 ${
            active
              ? "bg-surface-container-highest text-on-surface"
              : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
          }`}
        >
          {isHome || items.length === 0 ? (
            <Link
              href={destination}
              onClick={onNavigate}
              title={module.label}
              aria-current={active ? "page" : undefined}
              className="flex items-center justify-center px-2 py-2"
            >
              <AppIcon icon={Icon} variant={module.iconVariant} size="sm" />
            </Link>
          ) : (
            <button
              type="button"
              onClick={onToggleFlyout}
              title={module.label}
              aria-expanded={flyoutOpen}
              aria-current={active ? "page" : undefined}
              className="flex cursor-pointer items-center justify-center px-2 py-2"
            >
              <AppIcon icon={Icon} variant={module.iconVariant} size="sm" />
            </button>
          )}
        </div>
        {flyoutOpen && items.length > 0 && (
          <>
            <button
              type="button"
              aria-label="Cerrar subpanel"
              className="fixed inset-0 z-30 cursor-default"
              onClick={onToggleFlyout}
            />
            <div className="absolute left-full top-0 z-40 ml-2 w-60 rounded-xl border border-outline-variant bg-surface-container-low p-2 shadow-2xl">
              <Link
                href={destination}
                onClick={onNavigate}
                className="mb-1 flex min-h-10 items-center rounded-lg px-2.5 py-2 text-sm font-semibold text-on-surface hover:bg-surface-container"
              >
                {module.label}
              </Link>
              {sections}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="mb-1">
      <div
        className={`flex min-h-11 items-center rounded-lg transition-colors duration-150 ${
          active
            ? "bg-surface-container-highest text-on-surface"
            : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
        }`}
      >
        <Link
          href={destination}
          onClick={onNavigate}
          aria-current={active ? "page" : undefined}
          className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-sm font-semibold"
        >
          <AppIcon
            icon={Icon}
            variant={module.iconVariant}
            size="sm"
            className={active ? "bg-on-surface text-inverse-on-surface ring-transparent" : ""}
          />
          <span className="truncate">{module.label}</span>
        </Link>
        {!isHome && items.length > 0 && (
          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={`${expanded ? "Contraer" : "Expandir"} ${module.label}`}
            aria-expanded={expanded}
            className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container-high"
          >
            <ChevronRightIcon
              className={`h-4 w-4 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
            />
          </button>
        )}
      </div>
      {!isHome && expanded && items.length > 0 && (
        <div className="ml-4 mt-1 space-y-1 border-l border-outline-variant pl-2">
          {sections}
          {module.module === "accounting" && (
            <AccountingBranchLinks
              branches={accountingBranches}
              searchParams={searchParams}
              onNavigate={onNavigate}
            />
          )}
        </div>
      )}
    </div>
  );
}

function SectionList({
  items,
  role,
  moduleKeys,
  pathname,
  isSectionExpanded,
  toggleSection,
  onNavigate,
}: {
  items: VisibleItem[];
  role: string;
  moduleKeys: string[];
  pathname: string;
  isSectionExpanded: (item: VisibleItem) => boolean;
  toggleSection: (item: VisibleItem) => void;
  onNavigate: () => void;
}) {
  return (
    <>
      {items.map((item) => (
        <SectionItem
          key={item.href + item.label}
          item={item}
          role={role}
          moduleKeys={moduleKeys}
          pathname={pathname}
          expanded={isSectionExpanded(item)}
          onToggleExpand={() => toggleSection(item)}
          onNavigate={onNavigate}
        />
      ))}
    </>
  );
}

function SectionItem({
  item,
  role,
  moduleKeys,
  pathname,
  expanded,
  onToggleExpand,
  onNavigate,
}: {
  item: VisibleItem;
  role: string;
  moduleKeys: string[];
  pathname: string;
  expanded: boolean;
  onToggleExpand: () => void;
  onNavigate: () => void;
}) {
  const active =
    matchesRoute(pathname, item.href) ||
    Boolean(item.children?.some((child) => matchesRoute(pathname, child.href)));
  const hasChildren = Boolean(item.children?.length);
  const Icon = item.icon;

  return (
    <div>
      <div
        className={`flex min-h-10 items-center rounded-lg transition-colors duration-150 ${
          active
            ? "bg-surface-container-high text-on-surface"
            : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
        }`}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={expanded}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2.5 py-2 text-left text-sm font-medium"
          >
            <AppIcon icon={Icon} variant={item.iconVariant ?? "slate"} size="sm" />
            <span className="truncate">{item.label}</span>
          </button>
        ) : (
          <Link
            href={getSubmenuItemDestination(role, moduleKeys, item)}
            onClick={onNavigate}
            aria-current={matchesRoute(pathname, item.href) ? "page" : undefined}
            className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-sm font-medium"
          >
            <AppIcon icon={Icon} variant={item.iconVariant ?? "slate"} size="sm" />
            <span className="truncate">{item.label}</span>
          </Link>
        )}
        {hasChildren && (
          <button
            type="button"
            onClick={onToggleExpand}
            aria-label={`${expanded ? "Contraer" : "Expandir"} ${item.label}`}
            aria-expanded={expanded}
            className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-on-surface-variant hover:bg-surface-container-high"
          >
            <ChevronRightIcon
              className={`h-4 w-4 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
            />
          </button>
        )}
      </div>
      {hasChildren && expanded && (
        <div className="ml-4 mt-1 space-y-1 border-l border-outline-variant pl-2">
          {item.children?.map((child) => {
            const ChildIcon = child.icon;
            const childActive = matchesRoute(pathname, child.href);
            return (
              <Link
                key={child.href}
                href={getSubmenuItemDestination(role, moduleKeys, child)}
                onClick={onNavigate}
                aria-current={childActive ? "page" : undefined}
                className={`flex min-h-9 items-center gap-2 rounded-md px-2 text-[13px] font-medium transition-colors duration-150 ${
                  childActive
                    ? "bg-surface-container-high text-on-surface"
                    : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
                }`}
              >
                <ChildIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{child.label}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AccountingBranchLinks({
  branches,
  searchParams,
  onNavigate,
}: {
  branches: AccountingBranch[];
  searchParams: Readonly<URLSearchParams>;
  onNavigate?: () => void;
}) {
  const selectedBranch = searchParams.get("branch") ?? "";

  const branchHref = (branchId: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("page");
    if (branchId) params.set("branch", branchId);
    else params.delete("branch");
    const query = params.toString();
    return query ? `/accounting?${query}` : "/accounting";
  };

  return (
    <nav aria-label="Contabilidad por sucursal" className="border-l border-outline-variant pl-2">
      <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-on-surface-variant">
        Sucursales
      </p>
      <Link
        href={branchHref("")}
        onClick={onNavigate}
        aria-current={!selectedBranch ? "page" : undefined}
        className={`flex min-h-9 items-center rounded-md px-2 text-[13px] font-medium transition-colors duration-150 ${
          !selectedBranch
            ? "bg-surface-container-high text-on-surface"
            : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
        }`}
      >
        Todas
      </Link>
      {branches.map((branch) => {
        const active = branch.id === selectedBranch;
        return (
          <Link
            key={branch.id}
            href={branchHref(branch.id)}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-9 items-center rounded-md px-2 text-[13px] font-medium transition-colors duration-150 ${
              active
                ? "bg-surface-container-high text-on-surface"
                : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
            }`}
          >
            <span className="truncate">{branch.name}</span>
          </Link>
        );
      })}
    </nav>
  );
}
