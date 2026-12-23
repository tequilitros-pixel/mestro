/*
 * Puente entre la app y el shell sin conexión de public/sw.js (v11).
 *
 * El service worker guarda en su caché PAGES los documentos de las
 * rutas que pueden trabajar sin internet. Desde aquí solo se le pide
 * dos cosas: calentar esa caché con las rutas capaces (para que abran
 * en frío aunque el trabajador nunca las haya visitado con conexión) y
 * borrarla al cerrar sesión (en un iPad compartido, la copia local es
 * de la sesión en turno y de nadie más).
 *
 * Los nombres de caché y la lista de rutas deben coincidir con los de
 * public/sw.js: si cambia la lista allá, se cambia también aquí.
 */

const PRODUCTION_PAGES_CACHE = "maestro-pages-v11";
const DEVELOPMENT_PAGES_CACHE = "maestro-pages-dev-v11";

const WARMED_AT_KEY = "maestro:offline-shell-warmed-at";
const WARM_INTERVAL_MS = 24 * 60 * 60 * 1000;

// Documentos que el service worker precarga en PAGES. Deben ser rutas
// capaces según public/sw.js (las dinámicas, como el detalle de un
// corte, se cachean solas al visitarlas).
export const OFFLINE_CAPABLE_PAGE_URLS = [
  "/",
  "/pos",
  "/pospress",
  "/pospress/tables",
  "/pospress/pending-tabs",
  "/pospress/transactions",
  "/cash-cuts",
  "/cash-cuts/daily/new",
  "/timeclock",
] as const;

function pagesCacheName(): string {
  if (
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1")
  ) {
    return DEVELOPMENT_PAGES_CACHE;
  }
  return PRODUCTION_PAGES_CACHE;
}

async function postToServiceWorker(message: Record<string, unknown>) {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.ready;
  const worker =
    registration.active ?? registration.waiting ?? registration.installing;
  worker?.postMessage(message);
}

/*
 * Borra la caché de páginas del shell. Se llama al cerrar sesión: el
 * borrado directo cubre el caso común y el mensaje al service worker
 * actúa como respaldo; además, el propio worker borra la caché cuando
 * el servidor manda a /login.
 */
export async function clearOfflinePagesCache(): Promise<void> {
  try {
    await caches.delete(pagesCacheName());
  } catch {
    // Sin acceso a Cache Storage: el worker limpia al ver /login.
  }
  try {
    await postToServiceWorker({ type: "MAESTRO_CLEAR_OFFLINE_PAGES" });
  } catch {
    // El worker puede no estar activo todavía; no bloquea el logout.
  }
}

/*
 * Pide al service worker que guarde los documentos de las rutas
 * capaces. Se limita a una vez por día por dispositivo: las visitas
 * normales con conexión ya refrescan la copia de cada ruta.
 */
export async function warmOfflinePagesCache(): Promise<void> {
  try {
    const lastWarmedAt = Number(localStorage.getItem(WARMED_AT_KEY) ?? 0);
    if (
      Number.isFinite(lastWarmedAt) &&
      Date.now() - lastWarmedAt < WARM_INTERVAL_MS
    ) {
      return;
    }
    await postToServiceWorker({
      type: "MAESTRO_WARM_OFFLINE_PAGES",
      urls: [...OFFLINE_CAPABLE_PAGE_URLS],
    });
    localStorage.setItem(WARMED_AT_KEY, String(Date.now()));
  } catch {
    // Sin service worker o sin almacenamiento: el shell se llena solo
    // con las visitas con conexión.
  }
}
