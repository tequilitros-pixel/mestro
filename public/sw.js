// Shell sin conexión de Maestro (v13).
//
// Tres cachés:
// - SHELL: assets estáticos (JS/CSS/imágenes) y la página de aviso. Se
//   invalida subiendo la versión cuando cambia la interfaz.
// - PAGES: documentos HTML y payloads RSC SOLO de las rutas que pueden
//   trabajar sin internet (menú principal, punto de venta, cortes de
//   caja y checador). Se llena con la sesión del trabajador en turno, se
//   refresca en cada visita con conexión y se borra al cerrar sesión o
//   cuando el servidor manda a /login: en un iPad compartido nadie debe
//   ver el menú ni los datos de otro trabajador.
// - IMAGES: fotos de productos del POS (miniaturas locales de
//   Tequilitros y fotos subidas a Vercel Blob). Su nombre NO cambia con
//   la versión del shell: las fotos deben sobrevivir a las
//   actualizaciones de la app para que en un evento sin internet las
//   bebidas se sigan viendo. Se llena cuando el POS carga el catálogo
//   con conexión (la pantalla de venta precarga las imágenes).
//
// Nunca se cachean respuestas de /api/ ni páginas fuera de la lista de
// rutas capaces. Sin conexión y sin copia válida, esas rutas muestran
// offline.html ("Página no disponible sin conexión") con botón al menú
// principal. Nada de pantallas en negro, ni siquiera en el arranque en
// frío.
const IS_DEVELOPMENT_HOST = ["localhost", "127.0.0.1"].includes(self.location.hostname);
const SHELL_CACHE = IS_DEVELOPMENT_HOST ? "maestro-shell-dev-v13" : "maestro-shell-v13";
const PAGES_CACHE = IS_DEVELOPMENT_HOST ? "maestro-pages-dev-v13" : "maestro-pages-v13";
const IMAGES_CACHE = IS_DEVELOPMENT_HOST ? "maestro-images-dev-v1" : "maestro-images-v1";
const OFFLINE_NOTICE_URL = "/offline.html";
const LOGIN_PATH = "/login";

const STATIC_ASSETS = [
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/offline.html",
  // Fotos de los cócteles Tequilitros del POS: se precargan al instalar
  // el shell para que las bebidas del evento se vean aunque la tableta
  // nunca haya abierto esa categoría con conexión.
  "/tequilitros/pos-thumbnails/vampiro.webp",
  "/tequilitros/pos-thumbnails/cantarito.webp",
  "/tequilitros/pos-thumbnails/paloma.webp",
  "/tequilitros/pos-thumbnails/tequimiche.webp",
  "/tequilitros/pos-thumbnails/tequimora.webp",
  "/tequilitros/pos-thumbnails/tequimojito.webp",
  "/tequilitros/pos-thumbnails/tequimango.webp",
];

// Rutas que abren en frío sin internet: su documento y su payload RSC se
// guardan en PAGES al visitarlas con conexión (o al calentar el caché).
// Son las áreas con colas locales ya existentes: venta (POS clásico y
// POSpress con sus cuentas/mesas en el dispositivo), cortes de caja y
// checador. Los submodulos de reportes y administración NO van aquí:
// ocupan internet y sin conexión muestran el aviso.
const OFFLINE_CAPABLE_PATHS = new Set([
  "/",
  "/pos",
  "/pospress",
  "/pospress/tables",
  "/pospress/pending-tabs",
  "/pospress/transactions",
  "/cash-cuts",
  "/cash-cuts/daily/new",
  "/timeclock",
]);
// Detalle del corte propio (verlo y cerrarlo): /cash-cuts/daily/<id>
const OFFLINE_CAPABLE_PATTERNS = [/^\/cash-cuts\/daily\/[^/]+$/];

function isOfflineCapablePath(pathname) {
  if (OFFLINE_CAPABLE_PATHS.has(pathname)) return true;
  return OFFLINE_CAPABLE_PATTERNS.some((pattern) => pattern.test(pathname));
}

function isRscRequest(request, url) {
  // Las navegaciones suaves de Next piden el payload RSC con la cabecera
  // "RSC: 1" y el parámetro _rsc en la URL.
  return request.headers.get("rsc") !== null || url.searchParams.has("_rsc");
}

function documentKey(url) {
  return url.origin + url.pathname + url.search;
}

function rscKey(url) {
  // El parámetro _rsc cambia entre navegaciones; la clave estable de una
  // ruta es su URL sin ese marcador. Se agrega __maestro_rsc para que el
  // payload nunca colisione con el documento de la misma ruta en PAGES
  // (sin esto, la portada "/" guardaría uno encima del otro).
  const clean = new URL(url.toString());
  clean.searchParams.delete("_rsc");
  clean.searchParams.set("__maestro_rsc", "1");
  return clean.origin + clean.pathname + clean.search;
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    /\.(?:png|jpe?g|webp|svg|woff2)$/.test(url.pathname)
  );
}

function isImageRequest(request, url) {
  return (
    request.destination === "image" ||
    /\.(?:png|jpe?g|webp|svg)$/.test(url.pathname)
  );
}

// Las fotos de producto subidas viven en Vercel Blob (otro origen): el
// resto de peticiones externas no se tocan, solo las imágenes de ese
// host se guardan en IMAGES para que el POS las muestre sin internet.
function isProductPhotoHost(url) {
  return url.hostname.endsWith(".public.blob.vercel-storage.com");
}

async function cacheFirstImage(request) {
  // La búsqueda es global: las miniaturas precargadas al instalar viven
  // en SHELL y las fotos vistas al navegar se guardan en IMAGES.
  const cached = await caches.match(request, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") {
    try {
      const cache = await caches.open(IMAGES_CACHE);
      await cache.put(request, response.clone());
    } catch {
      // Respuesta opaca no almacenable en este navegador: se entrega
      // igual y se volverá a intentar en la siguiente visita con red.
    }
  }
  return response;
}

async function offlineNotice() {
  const shell = await caches.open(SHELL_CACHE);
  const notice = await shell.match(OFFLINE_NOTICE_URL, { ignoreVary: true });
  return notice || Response.error();
}

async function handleNavigation(request, url) {
  try {
    const response = await fetch(request);
    const finalUrl = new URL(response.url || request.url);

    if (finalUrl.pathname === LOGIN_PATH) {
      // La sesión terminó o nunca existió: la copia local ya no es de
      // nadie y se borra para que no la vea el siguiente trabajador.
      await caches.delete(PAGES_CACHE);
      return response;
    }

    if (
      response.ok &&
      finalUrl.pathname === url.pathname &&
      isOfflineCapablePath(url.pathname)
    ) {
      const cache = await caches.open(PAGES_CACHE);
      await cache.put(documentKey(url), response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(PAGES_CACHE);
    const cached = await cache.match(documentKey(url), { ignoreVary: true });
    if (cached) return cached;
    return offlineNotice();
  }
}

async function handleRscRequest(request, url) {
  const capable = isOfflineCapablePath(url.pathname);
  try {
    const response = await fetch(request);
    const finalUrl = new URL(response.url || request.url);

    if (finalUrl.pathname === LOGIN_PATH) {
      await caches.delete(PAGES_CACHE);
      return response;
    }

    const contentType = response.headers.get("content-type") || "";
    if (
      capable &&
      response.ok &&
      finalUrl.pathname === url.pathname &&
      contentType.includes("text/x-component")
    ) {
      const cache = await caches.open(PAGES_CACHE);
      await cache.put(rscKey(url), response.clone());
    }
    return response;
  } catch {
    if (capable) {
      const cache = await caches.open(PAGES_CACHE);
      const cached = await cache.match(rscKey(url), { ignoreVary: true });
      if (cached) return cached;
    }
    // Sin copia válida se entrega la página de aviso como HTML. Next
    // detecta que no es un payload RSC y cae a navegación completa,
    // donde el manejador de documentos muestra el mismo aviso (o el
    // menú cacheado si la ruta pedida lo tiene).
    return offlineNotice();
  }
}

async function warmOfflinePages(urls) {
  // Calienta PAGES con los documentos de las rutas capaces que el
  // trabajador quizá nunca abrió con conexión (p. ej. abrir un corte).
  // Solo se guarda la respuesta si llega bien y sin redirigir a otra
  // ruta: una redirección a /login o a otro módulo no debe guardarse
  // bajo la clave pedida.
  const cache = await caches.open(PAGES_CACHE);
  await Promise.all(
    urls.map(async (rawUrl) => {
      try {
        const url = new URL(rawUrl, self.location.origin);
        if (url.origin !== self.location.origin) return;
        if (!isOfflineCapablePath(url.pathname)) return;
        const response = await fetch(url.toString(), { credentials: "same-origin" });
        const finalUrl = new URL(response.url || url.toString());
        if (!response.ok || finalUrl.pathname !== url.pathname) return;
        await cache.put(documentKey(url), response);
        await warmRscPayload(cache, url);
      } catch {
        // Sin conexión o ruta no disponible: se reintenta en la
        // siguiente visita con red.
      }
    }),
  );
}

async function warmRscPayload(cache, url) {
  // Además del documento se calienta el payload RSC de la ruta: así la
  // navegación suave (sin recargar la página) desde otra pantalla ya
  // cacheada — el caso típico es tocar «Abrir corte» desde el punto de
  // venta — también resuelve sin internet, sin tener que caer a la
  // navegación completa. Solo se guarda si el servidor responde un
  // payload RSC de la misma ruta; cualquier otra cosa se descarta y la
  // navegación conserva su salida de siempre (documento o aviso).
  try {
    const response = await fetch(url.toString(), {
      credentials: "same-origin",
      headers: { RSC: "1", "Next-Router-State-Tree": "%5B%5D" },
    });
    const finalUrl = new URL(response.url || url.toString());
    const contentType = response.headers.get("content-type") || "";
    if (
      !response.ok ||
      finalUrl.pathname !== url.pathname ||
      !contentType.includes("text/x-component")
    ) {
      return;
    }
    await cache.put(rscKey(url), response);
  } catch {
    // Sin conexión o ruta no disponible: se reintenta en la siguiente
    // visita con red.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== PAGES_CACHE && key !== IMAGES_CACHE)
            .map((key) => caches.delete(key)),
        ),
      ),
    ]),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "MAESTRO_CLEAR_OFFLINE_PAGES") {
    event.waitUntil(caches.delete(PAGES_CACHE));
  }
  if (data.type === "MAESTRO_WARM_OFFLINE_PAGES" && Array.isArray(data.urls)) {
    event.waitUntil(warmOfflinePages(data.urls));
  }
});

self.addEventListener("fetch", (event) => {
  if (IS_DEVELOPMENT_HOST) return;

  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) return;

  if (url.origin !== self.location.origin) {
    // Único tráfico externo que se atiende: las fotos de producto de
    // Vercel Blob, para poder mostrarlas en eventos sin internet.
    if (isProductPhotoHost(url) && isImageRequest(request, url)) {
      event.respondWith(cacheFirstImage(request));
    }
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request, url));
    return;
  }

  if (isRscRequest(request, url)) {
    event.respondWith(handleRscRequest(request, url));
    return;
  }

  if (isImageRequest(request, url)) {
    event.respondWith(cacheFirstImage(request));
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});

self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};

  event.waitUntil(
    self.registration.showNotification(data.title || "Destiladora del Norte", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
    })
  );
});
