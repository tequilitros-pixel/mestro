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

export type NativePushEnvironment = {
  /** true cuando el plugin PushNotifications está compilado en la app. */
  hasPlugin: boolean;
  /** Valor de `receive` que reporta el plugin: granted/denied/prompt. */
  permission: string;
  /** true si este dispositivo ya registró su token en el servidor. */
  hasToken: boolean;
};

// Estado de la sección de avisos DENTRO de la app nativa (Etapa 2). Sin
// plugin (la compilación 1.0 de la tienda) se mantiene el mensaje
// honesto de la Etapa 1; con plugin, el estado sale del permiso del
// sistema y de si este aparato ya tiene token registrado.
export function evaluateNativePushSupport(
  env: NativePushEnvironment,
): PushUiState {
  if (!env.hasPlugin) return "native-unsupported";
  if (env.permission === "denied") return "denied";
  if (env.hasToken) return "active";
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
