import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getUserModuleKeys } from "@/app/actions/permissions";
import {
  canAccessModule,
  getModuleKeyForPath,
  isAdminOnlyPath,
} from "@/lib/permission-modules";
import { getActiveProcesses } from "@/lib/brain/data/getActiveProcesses";
import { prisma } from "@/lib/prisma";
import {
  type IconProps,
  FactoryIcon,
  FlaskIcon,
  WalletIcon,
  PackageIcon,
  ClockIcon,
  CalendarIcon,
  CashRegisterIcon,
  ChartBarIcon,
  UsersIcon,
  InfoIcon,
  ArrowUpRightIcon,
  FlameIcon,
} from "@/components/ui/icons";

const TIME_ZONE = "America/Mexico_City";

export default async function HomePage() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  const moduleKeys =
    user.role === "ADMIN" ? [] : await getUserModuleKeys(user.id);

  // La portada es la entrada de todos los roles: cada tarjeta se muestra
  // solo si el usuario tiene acceso a ese módulo, con la misma regla que
  // usan los layouts de cada módulo.
  const canSeePath = (href: string): boolean => {
    if (user.role === "ADMIN") return true;
    if (isAdminOnlyPath(href)) return false;
    const moduleKey = getModuleKeyForPath(href);
    return (
      moduleKey !== null &&
      canAccessModule(user.role, moduleKeys, moduleKey)
    );
  };

  const canSeeInventory =
    user.role === "ADMIN" ||
    moduleKeys.some((key) => key.startsWith("/administration/inventory"));

  const scheduleCardHref =
    user.role === "ADMIN" ? "/administration/schedule" : "/timeclock/calendar";
  const scheduleCardTitle = user.role === "ADMIN" ? "Horario" : "Mi horario";
  const scheduleCardDescription =
    user.role === "ADMIN"
      ? "Edita, revisa y publica los turnos por empleado o sucursal."
      : "Consulta tu horario publicado y tus turnos de trabajo.";

  const processes = await getActiveProcesses();
  const lotsCount = await prisma.lot.count();
  const { cookings, millings, fermentations, distillations } = processes;

  const now = new Date();

  const hour = Number(
    new Intl.DateTimeFormat("es-MX", {
      hour: "2-digit",
      hour12: false,
      timeZone: TIME_ZONE,
    }).format(now),
  );

  const greeting =
    hour >= 6 && hour < 12
      ? "Buenos días"
      : hour >= 12 && hour < 19
        ? "Buenas tardes"
        : "Buenas noches";

  const currentDate = new Intl.DateTimeFormat("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: TIME_ZONE,
  }).format(now);

  const currentTime = new Intl.DateTimeFormat("es-MX", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  }).format(now);

  const firstName = user.name.trim().split(/\s+/)[0] || "equipo";

  const activeProcesses =
    cookings.length +
    millings.length +
    fermentations.length +
    distillations.length;

  const canSeePlantSummary = canSeePath("/plant");

  // Acceso rápido: lo que Adan abre todos los días, directo desde Inicio
  // sin pasar por el menú lateral. Cada tarjeta usa la misma regla de
  // visibilidad que el resto de la portada: nadie ve lo que no tiene
  // asignado. El orden es el pedido: ventas, cortes, nómina, inventario.
  const quickCards = [
    canSeePath("/pos/sales") && (
      <ModuleCard
        key="quick-sales"
        icon={ChartBarIcon}
        eyebrow="Ventas"
        title="Resumen de ventas"
        description="Lo vendido por sucursal, corte y evento."
        href="/pos/sales"
        status="Disponible"
        variant="quick"
      />
    ),
    canSeePath("/cash-cuts") && (
      <ModuleCard
        key="quick-cash-cuts"
        icon={WalletIcon}
        eyebrow="Operación Tequilitros"
        title="Cortes de caja"
        description="Sucursales, ventas, salidas, sobres y caja fuerte."
        href="/cash-cuts"
        status="Disponible"
        variant="quick"
      />
    ),
    canSeePath("/timeclock/payroll") && (
      <ModuleCard
        key="quick-payroll"
        icon={UsersIcon}
        eyebrow="Checador y Horarios"
        title="Nómina"
        description="Semanas, recibos y pagos del personal."
        href="/timeclock/payroll"
        status="Disponible"
        variant="quick"
      />
    ),
    canSeeInventory && (
      <ModuleCard
        key="quick-inventory"
        icon={PackageIcon}
        eyebrow="Eventos y sucursales"
        title="Inventario"
        description="Productos, paquetes, equipo, eventos y conteos."
        href="/administration/inventory"
        status="Disponible"
        variant="quick"
      />
    ),
  ].filter(Boolean);

  // Checador y Mi horario están en ALWAYS_AVAILABLE_PATHS: se muestran
  // siempre. El resto depende de los permisos del usuario.
  const cards = [
    canSeePath("/plant") && (
      <ModuleCard
        key="plant"
        icon={FactoryIcon}
        eyebrow="Proceso Maestro"
        title="Producción de tequila"
        description="Lotes, cocción, molienda, fermentación y destilación."
        href="/plant"
        status={activeProcesses > 0 ? "Operando" : "Disponible"}
        image="/images/agave-destileria.jpg"
        featured
      />
    ),
    canSeePath("/liquors") && (
      <ModuleCard
        key="liquors"
        icon={FlaskIcon}
        eyebrow="Especialidades"
        title="Elaboración de licores"
        description="Recetas, lotes, producción, embotellado y caducidad."
        href="/liquors"
        status="Disponible"
        image="/tequilitros/zarzamora.jpg"
        featured
      />
    ),
    canSeePath("/pospress") && (
      <ModuleCard
        key="pos"
        icon={CashRegisterIcon}
        eyebrow="Operación de ventas"
        title="Punto de Venta"
        description="Cobros, mesas, transacciones y resumen de ventas."
        href="/pospress"
        status="Disponible"
        image="/tequilitros/cantarito.jpg"
      />
    ),
    <ModuleCard
      key="timeclock"
      icon={ClockIcon}
      eyebrow="Entradas y salidas"
      title="Checador"
      description="Registra asistencia y consulta horas, pagos e historial."
      href="/timeclock"
      status="Disponible"
    />,
    <ModuleCard
      key="schedule"
      icon={CalendarIcon}
      eyebrow="Personal, horarios y nómina"
      title={scheduleCardTitle}
      description={scheduleCardDescription}
      href={scheduleCardHref}
      status="Disponible"
    />,
    canSeePath("/administration/personnel") && (
      <ModuleCard
        key="personnel"
        icon={UsersIcon}
        eyebrow="Equipo y permisos"
        title="Personal"
        description="Usuarios, sucursales, tarifas y permisos por módulo."
        href="/administration/personnel"
        status="Disponible"
      />
    ),
  ].filter(Boolean);

  return (
    <main className="min-h-screen overflow-x-clip bg-background p-4 text-on-surface sm:p-6 lg:p-8">
      <div className="mx-auto flex max-w-6xl flex-col">
        {/* Portada: la fotografía se presenta en una tarjeta clara con
            marco fino; el velo oscuro sobre la foto solo da contraste
            al texto blanco, como en las tarjetas editoriales de Apple. */}
        <section className="relative mb-6 overflow-hidden rounded-[1.75rem] border border-outline-variant bg-surface shadow-[0_2px_16px_rgb(0_0_0/0.06)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/el-colotlense-hero.jpg"
            alt=""
            className="absolute inset-0 h-full w-full object-cover object-[center_30%] sm:object-center"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/45 to-black/15" />
          {/* Luz tenue en el borde superior del marco */}
          <div className="pointer-events-none absolute inset-0 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)]" />

          {/* La foto del hero es vertical (1200×1800) y se presenta como
              banda compacta: object-cover la recorta a una franja elegante
              en todos los tamaños, sin comerse media pantalla en el móvil.
              Cada línea de texto lleva max-w-full y tracking reducido en
              móvil: en la columna flex centrada, un renglón más ancho que
              la caja desborda hacia ambos lados y el overflow-hidden de
              la sección lo recortaba (se perdía la «D» del título). */}
          <div className="relative flex min-h-[320px] w-full flex-col items-center justify-end px-4 pb-6 pt-10 text-center sm:min-h-[340px] sm:px-6 lg:min-h-[360px]">
            <p className="flex max-w-full items-center gap-2.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/85 sm:gap-3 sm:text-[11px] sm:tracking-[0.35em]">
              <span className="h-px w-6 shrink-0 bg-gradient-to-r from-transparent to-white/50 sm:w-12" />
              <span className="min-w-0">Destiladora del Norte</span>
              <span className="h-px w-6 shrink-0 bg-gradient-to-l from-transparent to-white/50 sm:w-12" />
            </p>

            <h1 className="mt-3 max-w-full text-balance text-3xl font-bold tracking-tight text-white drop-shadow-[0_2px_14px_rgba(0,0,0,0.45)] sm:text-5xl">
              Destiladora del Norte
            </h1>

            <div className="mt-4 flex items-center gap-2" aria-hidden="true">
              <span className="h-px w-14 bg-gradient-to-r from-transparent to-white/50" />
              <span className="block h-1.5 w-1.5 rotate-45 bg-white/70" />
              <span className="h-px w-14 bg-gradient-to-l from-transparent to-white/50" />
            </div>

            <p className="mt-4 text-xl font-semibold text-white">
              {greeting}, {firstName}.
            </p>

            <p className="mt-1 text-sm text-white/75">
              Todo tu negocio, a un toque.
            </p>

            <p className="mt-3 max-w-full text-[10px] font-medium uppercase tracking-[0.18em] text-white/60 sm:text-[11px] sm:tracking-[0.3em]">
              {currentDate} · {currentTime}
            </p>
          </div>
        </section>

        {/* Acceso rápido: los módulos de uso diario, sin menú lateral */}
        {quickCards.length > 0 && (
          <section className="mb-8">
            <h3 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-on-surface-variant">
              Acceso rápido
            </h3>

            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {quickCards}
            </div>
          </section>
        )}

        {/* Resto de módulos: solo los que el usuario tiene asignados */}
        {cards.length > 0 ? (
          // grid-cols-1 explícito: sin plantilla en móvil, la columna
          // implícita se dimensionaba al max-content de la tarjeta más
          // ancha (descripciones sin envolver) y desbordaba la caja.
          <section className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2">{cards}</section>
        ) : quickCards.length > 0 ? null : (
          <section className="mb-8">
            <div className="surface-sheen flex flex-col items-center rounded-[1.25rem] border border-outline-variant bg-surface-container px-4 py-10 text-center shadow-[0_1px_3px_rgb(0_0_0/0.05)]">
              <InfoIcon className="h-6 w-6 text-on-surface-variant" />
              <p className="mt-3 text-sm font-semibold text-on-surface">
                No tienes módulos asignados todavía.
              </p>
              <p className="mt-1 text-sm text-on-surface-variant">
                Pide acceso a tu administrador.
              </p>
            </div>
          </section>
        )}

        {/* Resumen de planta: solo para quien tiene acceso a Producción */}
        {canSeePlantSummary && (
          <section className="mb-6">
            <h3 className="mb-4 text-center text-[13px] font-semibold uppercase tracking-wide text-on-surface-variant">
              Resumen de Planta
            </h3>

            <div className="grid grid-cols-3 gap-2">
              <PlantStat
                icon={FlaskIcon}
                value={fermentations.length}
                label="Fermentaciones"
              />
              <PlantStat
                icon={FlameIcon}
                value={distillations.length}
                label="Destilaciones"
              />
              <PlantStat icon={PackageIcon} value={lotsCount} label="Lotes" />
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

function ModuleCard({
  icon: Icon,
  eyebrow,
  title,
  description,
  href,
  status,
  featured = false,
  variant = "standard",
  image,
  imageNode,
}: {
  icon: ComponentType<IconProps>;
  eyebrow: string;
  title: string;
  description: string;
  href: string;
  status: string;
  featured?: boolean;
  variant?: "standard" | "quick";
  image?: string;
  imageNode?: ReactNode;
}) {
  // Acceso rápido: tarjeta compacta y centrada, con el ícono dentro de un
  // círculo gris claro, en el lenguaje blanco y negro tipo Apple. Mismo
  // contenido, a su tamaño natural y con menor altura que las tarjetas
  // de módulo.
  if (variant === "quick") {
    return (
      <Link
        href={href}
        className="surface-sheen group relative flex min-h-[132px] flex-col items-center overflow-hidden rounded-[1.25rem] border border-outline-variant bg-surface-container px-3 py-4 text-center shadow-[0_1px_3px_rgb(0_0_0/0.05)] transition duration-200 ease-out hover:-translate-y-0.5 hover:border-outline sm:px-4"
      >
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-container-high ring-1 ring-outline-variant">
          <Icon className="h-5 w-5 text-on-surface" />
        </span>

        <span className="mt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-on-surface-variant">
          {eyebrow}
        </span>

        <h2 className="mt-1.5 text-base font-bold leading-snug text-on-surface sm:text-lg">
          {title}
        </h2>

        <p className="mt-1 text-xs leading-relaxed text-on-surface-variant">
          {description}
        </p>

        <span className="mt-2.5 rounded-full border border-outline-variant bg-surface-container-high px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-on-surface-variant">
          {status}
        </span>
      </Link>
    );
  }

  return (
    <Link
      href={href}
      className={`surface-sheen group relative flex flex-col overflow-hidden rounded-[1.25rem] border border-outline-variant bg-surface-container shadow-[0_1px_3px_rgb(0_0_0/0.05)] transition duration-200 ease-out hover:-translate-y-0.5 hover:border-outline ${
        featured ? "min-h-[184px] sm:col-span-1" : "min-h-[148px]"
      }`}
    >
      {(image || imageNode) && (
        <div className="relative h-32 w-full shrink-0 overflow-hidden sm:h-40">
          {image ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={image}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
              />
            </>
          ) : (
            imageNode
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-surface-container via-surface-container/25 to-transparent" />
        </div>
      )}

      <div className="relative flex flex-1 flex-col justify-end p-5">
        <ArrowUpRightIcon className="absolute right-5 top-5 h-6 w-6 text-outline/50 transition-colors group-hover:text-on-surface-variant" />

        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-container-high ring-1 ring-outline-variant">
            <Icon className="h-4 w-4 text-on-surface" />
          </span>
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-on-surface-variant">
            {eyebrow}
          </span>
        </div>

        <h2 className="mt-2.5 text-lg font-bold text-on-surface sm:text-xl">
          {title}
        </h2>

        <p className="mt-1 text-sm text-on-surface-variant">{description}</p>

        <span className="mt-3 w-fit rounded-full border border-outline-variant bg-surface-container-high px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-on-surface-variant">
          {status}
        </span>
      </div>
    </Link>
  );
}

function PlantStat({
  icon: Icon,
  value,
  label,
}: {
  icon: ComponentType<IconProps>;
  value: number;
  label: string;
}) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-outline-variant bg-surface-container px-2 py-4 text-center shadow-[0_1px_3px_rgb(0_0_0/0.05)]">
      <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-full bg-surface-container-high ring-1 ring-outline-variant">
        <Icon className="h-4 w-4 text-on-surface" />
      </span>
      <span className="text-xl font-semibold text-on-surface">{value}</span>
      <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-on-surface-variant">
        {label}
      </span>
    </div>
  );
}
