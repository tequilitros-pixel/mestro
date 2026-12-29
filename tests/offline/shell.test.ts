import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { OFFLINE_CAPABLE_PAGE_URLS } from "../../lib/offline/shellCache";

/*
 * Pruebas del shell sin conexión (public/sw.js v13). El worker se carga
 * en una VM con caches/fetch falsos, siguiendo el patrón de
 * offlineProviderRecovery.test.ts: se despachan eventos install /
 * activate / fetch / message y se observa qué responde y qué cachea.
 */

const ORIGIN = "https://www.destiladoradelnorte.com";
const PAGES_CACHE = "maestro-pages-v13";
const SHELL_CACHE = "maestro-shell-v13";

const swSource = readFileSync(
  new URL("../../public/sw.js", import.meta.url),
  "utf8",
);

class FakeResponse {
  body: string;
  status: number;
  url: string;
  private headersMap: Map<string, string>;

  constructor(
    body = "",
    init: {
      status?: number;
      url?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    this.body = body;
    this.status = init.status ?? 200;
    this.url = init.url ?? "";
    this.headersMap = new Map(
      Object.entries(init.headers ?? {}).map(([key, value]) => [
        key.toLowerCase(),
        value,
      ]),
    );
  }

  get ok() {
    return this.status >= 200 && this.status < 300;
  }

  get headers() {
    return {
      get: (name: string) => this.headersMap.get(name.toLowerCase()) ?? null,
    };
  }

  clone() {
    return new FakeResponse(this.body, {
      status: this.status,
      url: this.url,
      headers: Object.fromEntries(this.headersMap),
    });
  }

  async text() {
    return this.body;
  }

  static error() {
    return new FakeResponse("", { status: 0 });
  }
}

function keyOf(request: unknown): string {
  if (typeof request === "string") return new URL(request, ORIGIN).toString();
  return (request as { url: string }).url;
}

class FakeCache {
  store = new Map<string, FakeResponse>();

  async put(request: unknown, response: FakeResponse) {
    this.store.set(keyOf(request), response);
  }

  async match(request: unknown) {
    return this.store.get(keyOf(request));
  }

  async addAll(urls: string[]) {
    for (const url of urls) {
      this.store.set(
        new URL(url, ORIGIN).toString(),
        new FakeResponse(`asset:${url}`),
      );
    }
  }

  async delete(request: unknown) {
    return this.store.delete(keyOf(request));
  }

  async keys() {
    return [...this.store.keys()].map((url) => ({ url }));
  }
}

class FakeCacheStorage {
  caches = new Map<string, FakeCache>();

  async open(name: string) {
    if (!this.caches.has(name)) this.caches.set(name, new FakeCache());
    return this.caches.get(name)!;
  }

  async delete(name: string) {
    return this.caches.delete(name);
  }

  async keys() {
    return [...this.caches.keys()];
  }

  async match(request: unknown) {
    for (const cache of this.caches.values()) {
      const found = await cache.match(request);
      if (found) return found;
    }
    return undefined;
  }
}

type FetchInput =
  | string
  | { url: string; method?: string; mode?: string; headers?: unknown };
type FetchInit = { headers?: Record<string, string> } | undefined;
type FetchImpl = (input: FetchInput, init?: FetchInit) => Promise<FakeResponse>;

function headerBag(entries: Record<string, string> = {}) {
  const map = new Map(
    Object.entries(entries).map(([key, value]) => [key.toLowerCase(), value]),
  );
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
}

function navRequest(path: string) {
  return {
    method: "GET",
    url: `${ORIGIN}${path}`,
    mode: "navigate",
    headers: headerBag(),
  };
}

function rscRequest(path: string) {
  return {
    method: "GET",
    url: `${ORIGIN}${path}`,
    mode: "cors",
    headers: headerBag({ rsc: "1", "next-router-state-tree": "%5B%5D" }),
  };
}

function onlineFetch(finalUrlOverride?: (url: string) => string): FetchImpl {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    const parsed = new URL(url);
    const isRsc =
      (typeof input !== "string" &&
        (input.headers as { get(name: string): string | null } | undefined)?.get(
          "rsc",
        ) !== null) ||
      init?.headers?.RSC !== undefined ||
      parsed.searchParams.has("_rsc");
    return new FakeResponse(`page:${parsed.pathname}`, {
      status: 200,
      url: finalUrlOverride ? finalUrlOverride(url) : url,
      headers: {
        "content-type": isRsc ? "text/x-component" : "text/html",
      },
    });
  };
}

async function offlineFetch(): Promise<FakeResponse> {
  throw new Error("sin conexión");
}

function createWorker(fetchImpl: FetchImpl) {
  const listeners = new Map<string, (event: unknown) => void>();
  const cacheStorage = new FakeCacheStorage();

  const worker: Record<string, unknown> = {
    location: { hostname: "www.destiladoradelnorte.com", origin: ORIGIN },
    skipWaiting() {},
    clients: { claim: async () => {} },
    registration: { showNotification: async () => {} },
    addEventListener(type: string, fn: (event: unknown) => void) {
      listeners.set(type, fn);
    },
  };
  worker.self = worker;

  runInNewContext(swSource, {
    self: worker,
    location: worker.location,
    caches: cacheStorage,
    fetch: (input: FetchInput, init?: FetchInit) => fetchImpl(input, init),
    URL,
    Response: FakeResponse,
    console: { error() {}, log() {} },
  });

  const api = {
    cacheStorage,
    async install() {
      let waited: Promise<unknown> | undefined;
      listeners.get("install")?.({
        waitUntil(promise: Promise<unknown>) {
          waited = promise;
        },
      });
      await waited;
    },
    async activate() {
      let waited: Promise<unknown> | undefined;
      listeners.get("activate")?.({
        waitUntil(promise: Promise<unknown>) {
          waited = promise;
        },
      });
      await waited;
    },
    async fetch(request: unknown) {
      let responded: Promise<FakeResponse> | undefined;
      listeners.get("fetch")?.({
        request,
        respondWith(promise: Promise<FakeResponse>) {
          responded = promise;
        },
      });
      return responded ? await responded : undefined;
    },
    async message(data: unknown) {
      let waited: Promise<unknown> | undefined;
      listeners.get("message")?.({
        data,
        waitUntil(promise: Promise<unknown>) {
          waited = promise;
        },
      });
      await waited;
    },
    async pagesKeys() {
      const cache = await cacheStorage.open(PAGES_CACHE);
      return [...cache.store.keys()];
    },
  };
  return api;
}

test("install precarga el aviso y activate borra cachés de versiones viejas", async () => {
  const worker = createWorker(onlineFetch());
  await worker.cacheStorage.open("maestro-shell-v10");
  await worker.cacheStorage.open("maestro-pages-v10");
  await worker.install();
  await worker.activate();

  const names = await worker.cacheStorage.keys();
  assert.ok(names.includes(SHELL_CACHE));
  assert.ok(!names.includes("maestro-shell-v10"));
  assert.ok(!names.includes("maestro-pages-v10"));

  const shell = await worker.cacheStorage.open(SHELL_CACHE);
  const notice = await shell.match(`${ORIGIN}/offline.html`);
  assert.equal(notice?.body, "asset:/offline.html");
});

const CAPABLE_PATHS = [
  "/",
  "/pos",
  "/pospress",
  "/pospress/tables",
  "/pospress/pending-tabs",
  "/pospress/transactions",
  "/cash-cuts",
  "/cash-cuts/daily/new",
  "/cash-cuts/daily/cmkcorte123",
  "/timeclock",
];

const NOT_CAPABLE_PATHS = [
  "/accounting",
  "/administration/personnel",
  "/pos/sales",
  "/pos/products",
  "/cash-cuts/dashboard",
  "/cash-cuts/history",
  "/cash-cuts/daily",
  "/cash-cuts/daily/a/b",
  "/timeclock/payroll",
  "/timeclock/hours",
  "/plant",
  "/cotizador-tequilitros",
];

test("solo las rutas capaces cachean su documento al visitarlas con conexión", async () => {
  for (const path of CAPABLE_PATHS) {
    const worker = createWorker(onlineFetch());
    await worker.install();
    const response = await worker.fetch(navRequest(path));
    assert.equal(response?.body, `page:${path}`);
    const keys = await worker.pagesKeys();
    assert.deepEqual(keys, [`${ORIGIN}${path}`], `debió cachear ${path}`);
  }

  for (const path of NOT_CAPABLE_PATHS) {
    const worker = createWorker(onlineFetch());
    await worker.install();
    const response = await worker.fetch(navRequest(path));
    assert.equal(response?.body, `page:${path}`);
    const keys = await worker.pagesKeys();
    assert.deepEqual(keys, [], `no debió cachear ${path}`);
  }
});

test("arranque en frío sin internet: el menú cacheado abre y lo demás muestra el aviso", async () => {
  let impl: FetchImpl = onlineFetch();
  const worker = createWorker((input) => impl(input));
  await worker.install();
  await worker.fetch(navRequest("/"));
  await worker.fetch(navRequest("/pospress"));

  impl = offlineFetch;

  const home = await worker.fetch(navRequest("/"));
  assert.equal(home?.body, "page:/");

  const pos = await worker.fetch(navRequest("/pospress"));
  assert.equal(pos?.body, "page:/pospress");

  const accounting = await worker.fetch(navRequest("/accounting"));
  assert.equal(accounting?.body, "asset:/offline.html");

  // Ruta capaz pero nunca visitada ni calentada: aviso, nunca negro.
  const timeclock = await worker.fetch(navRequest("/timeclock"));
  assert.equal(timeclock?.body, "asset:/offline.html");
});

test("el payload RSC se cachea sin el parámetro _rsc y no pisa el documento", async () => {
  let impl: FetchImpl = onlineFetch();
  const worker = createWorker((input) => impl(input));
  await worker.install();

  await worker.fetch(navRequest("/"));
  await worker.fetch(rscRequest("/?_rsc=abc123"));

  const keys = await worker.pagesKeys();
  assert.ok(keys.includes(`${ORIGIN}/`));
  assert.ok(
    keys.some((key) => key.includes("__maestro_rsc=1")),
    "el payload RSC debe tener su propia clave",
  );
  assert.ok(!keys.some((key) => key.includes("_rsc=abc123")));

  impl = offlineFetch;
  const payload = await worker.fetch(rscRequest("/?_rsc=otrovalor"));
  assert.equal(payload?.body, "page:/");

  // El documento de la portada sigue intacto tras servir el payload.
  const homeDocument = await worker.fetch(navRequest("/"));
  assert.equal(homeDocument?.body, "page:/");
});

test("sin conexión, una navegación suave a una ruta no capaz recibe el aviso en HTML", async () => {
  const worker = createWorker(offlineFetch);
  await worker.install();
  const response = await worker.fetch(rscRequest("/accounting"));
  assert.equal(response?.body, "asset:/offline.html");
});

test("las peticiones a /api y los POST nunca se interceptan", async () => {
  const worker = createWorker(onlineFetch());
  await worker.install();

  const api = await worker.fetch({
    method: "GET",
    url: `${ORIGIN}/api/pos/products`,
    mode: "cors",
    headers: headerBag(),
  });
  assert.equal(api, undefined);

  const post = await worker.fetch({
    method: "POST",
    url: `${ORIGIN}/pospress`,
    mode: "navigate",
    headers: headerBag(),
  });
  assert.equal(post, undefined);

  const crossOrigin = await worker.fetch({
    method: "GET",
    url: "https://otro.example.com/",
    mode: "navigate",
    headers: headerBag(),
  });
  assert.equal(crossOrigin, undefined);
});

test("cuando el servidor manda a /login se borra la caché de páginas", async () => {
  let impl: FetchImpl = onlineFetch();
  const worker = createWorker((input) => impl(input));
  await worker.install();
  await worker.fetch(navRequest("/"));
  assert.equal((await worker.pagesKeys()).length, 1);

  // La sesión venció: pedir una ruta capaz redirige a /login.
  impl = onlineFetch(() => `${ORIGIN}/login`);
  const response = await worker.fetch(navRequest("/pos"));
  assert.equal(response?.url, `${ORIGIN}/login`);
  const names = await worker.cacheStorage.keys();
  assert.ok(!names.includes(PAGES_CACHE), "la caché de páginas debió borrarse");
  assert.deepEqual(await worker.pagesKeys(), []);
});

test("el mensaje de logout borra PAGES y el de calentar solo guarda rutas capaces", async () => {
  const worker = createWorker(onlineFetch());
  await worker.install();

  await worker.message({
    type: "MAESTRO_WARM_OFFLINE_PAGES",
    urls: [...OFFLINE_CAPABLE_PAGE_URLS, "/accounting"],
  });
  const keys = await worker.pagesKeys();
  for (const path of OFFLINE_CAPABLE_PAGE_URLS) {
    assert.ok(keys.includes(`${ORIGIN}${path}`), `debió calentar ${path}`);
  }
  assert.ok(!keys.some((key) => key.includes("/accounting")));

  await worker.message({ type: "MAESTRO_CLEAR_OFFLINE_PAGES" });
  assert.deepEqual(await worker.pagesKeys(), []);
});

test("calentar no guarda respuestas que redirigen a otra ruta", async () => {
  const worker = createWorker(
    onlineFetch((url) =>
      url.endsWith("/pos") ? `${ORIGIN}/login` : url,
    ),
  );
  await worker.install();
  await worker.message({
    type: "MAESTRO_WARM_OFFLINE_PAGES",
    urls: ["/pos", "/timeclock"],
  });
  const keys = await worker.pagesKeys();
  assert.ok(!keys.some((key) => key.endsWith("/pos")));
  assert.ok(keys.some((key) => key.endsWith("/timeclock")));
});

test("calentar también guarda el payload RSC: la navegación suave sin internet no cae al aviso", async () => {
  let impl: FetchImpl = onlineFetch();
  const worker = createWorker((input, init) => impl(input, init));
  await worker.install();

  await worker.message({
    type: "MAESTRO_WARM_OFFLINE_PAGES",
    urls: ["/cash-cuts/daily/new"],
  });
  const keys = await worker.pagesKeys();
  assert.ok(keys.includes(`${ORIGIN}/cash-cuts/daily/new`));
  assert.ok(
    keys.some((key) => key.includes("/cash-cuts/daily/new") && key.includes("__maestro_rsc=1")),
    "el calentado debió guardar también el payload RSC de la ruta",
  );

  // Sin internet, tocar «Abrir corte» desde otra pantalla es una
  // navegación suave: debe resolver con el payload calentado, no con
  // el aviso ni con una pantalla muerta.
  impl = offlineFetch;
  const payload = await worker.fetch(rscRequest("/cash-cuts/daily/new?_rsc=xyz"));
  assert.equal(payload?.body, "page:/cash-cuts/daily/new");
});

test("si el payload RSC calentado no es un payload válido, no se guarda", async () => {
  const htmlOnlyFetch: FetchImpl = async (input) => {
    const url = typeof input === "string" ? input : input.url;
    const parsed = new URL(url);
    return new FakeResponse(`page:${parsed.pathname}`, {
      status: 200,
      url,
      headers: { "content-type": "text/html" },
    });
  };
  const worker = createWorker(htmlOnlyFetch);
  await worker.install();
  await worker.message({
    type: "MAESTRO_WARM_OFFLINE_PAGES",
    urls: ["/pos"],
  });
  const keys = await worker.pagesKeys();
  assert.ok(keys.includes(`${ORIGIN}/pos`), "el documento sí se calienta");
  assert.ok(
    !keys.some((key) => key.includes("__maestro_rsc=1")),
    "una respuesta HTML no debe guardarse como payload RSC",
  );
});

test("las imágenes .jpg del menú se sirven desde el caché de assets sin conexión", async () => {
  let impl: FetchImpl = onlineFetch();
  const worker = createWorker((input) => impl(input));
  await worker.install();

  const imageRequest = {
    method: "GET",
    url: `${ORIGIN}/images/el-colotlense-hero.jpg`,
    mode: "no-cors",
    headers: headerBag(),
  };
  const online = await worker.fetch(imageRequest);
  assert.equal(online?.body, "page:/images/el-colotlense-hero.jpg");

  impl = offlineFetch;
  const offline = await worker.fetch(imageRequest);
  assert.equal(offline?.body, "page:/images/el-colotlense-hero.jpg");
});

test("la lista de rutas a calentar del cliente coincide con las capaces del worker", () => {
  for (const path of OFFLINE_CAPABLE_PAGE_URLS) {
    assert.ok(
      CAPABLE_PATHS.includes(path),
      `${path} debe ser capaz según el worker`,
    );
  }
  assert.ok(OFFLINE_CAPABLE_PAGE_URLS.includes("/"));
  assert.ok(OFFLINE_CAPABLE_PAGE_URLS.includes("/pospress"));
  assert.ok(OFFLINE_CAPABLE_PAGE_URLS.includes("/cash-cuts"));
  assert.ok(OFFLINE_CAPABLE_PAGE_URLS.includes("/timeclock"));
});

test("la página de aviso dice lo que Adan pidió y manda al menú principal", () => {
  const html = readFileSync(
    new URL("../../public/offline.html", import.meta.url),
    "utf8",
  );
  assert.ok(html.includes("Página no disponible sin conexión"));
  assert.ok(html.includes("Ir al menú principal"));
  assert.ok(html.includes("Reintentar"));
  // La misma página es la pantalla de error de la app instalada, donde
  // no hay barra de navegación: al volver el internet debe entrar sola
  // al menú, y ofrece el dominio alterno como segunda salida.
  assert.ok(html.includes('addEventListener("online"'));
  assert.ok(html.includes("https://maestro-destiladora.space/"));
});
