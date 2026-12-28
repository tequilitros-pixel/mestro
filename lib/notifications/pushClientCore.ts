// Lógica pura del lado cliente para el registro de avisos push: decide
// qué estado mostrar según las capacidades reales del dispositivo y
// convierte la llave pública VAPID al formato que pide pushManager.
// Sin acceso a window/navigator para poder probarse sin navegador.

export type PushUiState =
  | "browser-unsupported"
  | "native-unsupported"
  | "not-configured"
  | "denied"
  | "active"
  | "inactive";

export type PushEnvironment = {
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotificationApi: boolean;
  /** Solo se consulta cuando hasNotificationApi es true. */
  permission: "default" | "granted" | "denied";
  hasSubscription: boolean;
  hasPublicKey: boolean;
  /** true cuando corre dentro de la app nativa (Capacitor). */
  isNativeApp: boolean;
};

export function evaluatePushSupport(env: PushEnvironment): PushUiState {
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotificationApi) {
    // En la app de la App Store el WebView no expone Web Push: los avisos
    // nativos llegan con la siguiente compilación (etapa 2, APNs).
    return env.isNativeApp ? "native-unsupported" : "browser-unsupported";
  }

  if (!env.hasPublicKey) return "not-configured";
  if (env.permission === "denied") return "denied";
  if (env.hasSubscription) return "active";
  return "inactive";
}

// pushManager.subscribe pide la llave pública VAPID como bytes, no como
// el texto base64url en el que se distribuye.
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));

  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  return outputArray;
}
