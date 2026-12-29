/**
 * Clasificación de fallos de sincronización offline.
 *
 * Hay dos mundos muy distintos y no deben tratarse igual:
 *
 * - RED: el `fetch` fue rechazado a nivel red (TypeError de Safari/Chrome/
 *   Firefox: "Load failed", "Failed to fetch", "NetworkError…"). No hubo
 *   respuesta HTTP: no sabemos si la petición llegó, pero reintentar es
 *   seguro porque cada operación viaja con su `clientOperationId` y el
 *   servidor deduplica por ese ID (idempotencia). Un fallo de red NUNCA
 *   debe ser terminal: la operación vuelve a "pending" y el siguiente
 *   ciclo de sincronización la reintenta solo.
 *
 * - SERVIDOR: hubo respuesta HTTP con error (409 sin corte abierto,
 *   INSUFFICIENT_STOCK, validación, 401/403). El servidor rechazó la
 *   operación con un motivo: queda "failed", visible, y bloquea la cola
 *   hasta que una persona la revise, como siempre.
 *
 * - REVISIÓN: el cobro conserva dos identificadores (legado). No debe
 *   reenviarse en ninguna circunstancia sin conciliación manual.
 */

export const NETWORK_FAILURE_MESSAGE =
  "Sin conexión con el servidor. Se reintentará automáticamente cuando vuelva el internet.";

export type SyncFailureKind = "network" | "server" | "review";

const NETWORK_MESSAGE_PATTERNS = [
  "load failed", // Safari: TypeError "Load failed"
  "failed to fetch", // Chrome/Edge
  "networkerror", // Firefox: "NetworkError when attempting to fetch resource."
  "network request failed",
  "the internet connection appears to be offline", // Safari sin conexión
  "a server with the specified hostname could not be found", // Safari, DNS
  "the network connection was lost", // Safari, corte a mitad de petición
  "sin conexión con el servidor", // Nuestro propio mensaje ya traducido
] as const;

export function isNetworkFailureMessage(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return NETWORK_MESSAGE_PATTERNS.some((pattern) => normalized.includes(pattern));
}

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "";
}

export function classifySyncFailure(error: unknown): SyncFailureKind {
  const message = failureMessage(error);
  if (message.includes("POS_IDENTITY_REVIEW_REQUIRED")) return "review";
  // Un TypeError del fetch es, por definición del estándar, un fallo de
  // red: la promesa se rechaza sin que exista respuesta HTTP.
  if (error instanceof TypeError) return "network";
  if (message && isNetworkFailureMessage(message)) return "network";
  return "server";
}

/** Motivo listo para mostrar/guardar: nunca el crudo "Load failed". */
export function syncFailureMessage(error: unknown): string {
  if (classifySyncFailure(error) === "network") return NETWORK_FAILURE_MESSAGE;
  return failureMessage(error) || "Error desconocido";
}

/**
 * ¿La apertura de un corte que falló en línea debe terminar en la cola
 * local, como si se hubiera abierto sin conexión?
 *
 * El dispositivo puede reportar `navigator.onLine === true` con la red
 * muerta (WiFi sin internet, señal que no pasa datos): el POST de
 * apertura se rechaza a nivel red y, sin este respaldo, el trabajador
 * quedaba en un error sin salida aunque la apertura offline ya existe.
 * Reencolar es seguro: la operación viaja con el mismo
 * `clientOperationId` y el servidor deduplica por ese ID, así que si la
 * petición sí llegó, la sincronización adopta el corte creado en vez de
 * duplicarlo. Con evento vinculado NO se respalda: esa apertura valida
 * inventario contra el servidor y debe hacerse en línea.
 */
export function shouldQueueCashCutOpenOnFailure(
  error: unknown,
  options: { hasEvent: boolean },
): boolean {
  if (options.hasEvent) return false;
  return classifySyncFailure(error) === "network";
}
