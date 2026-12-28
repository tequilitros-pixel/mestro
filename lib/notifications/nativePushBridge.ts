// Puente defensivo hacia el plugin nativo PushNotifications de
// Capacitor (Etapa 2). La web NO importa el paquete del plugin: se lee
// desde window.Capacitor en tiempo de ejecución, así el navegador y la
// PWA funcionan igual sin él, y la app de la tienda solo lo "ve" cuando
// la compilación lo trae. Si el plugin no está compilado (app 1.0), las
// funciones devuelven null y la pantalla muestra el mensaje honesto de
// la Etapa 1.

export type NativePushListenerHandle = {
  remove: () => Promise<void>;
};

export type PushNotificationsPlugin = {
  checkPermissions: () => Promise<{ receive: string }>;
  requestPermissions: () => Promise<{ receive: string }>;
  register: () => Promise<void>;
  removeAllListeners: () => Promise<void>;
  addListener(
    eventName: "registration",
    listener: (token: { value: string }) => void,
  ): Promise<NativePushListenerHandle>;
  addListener(
    eventName: "registrationError",
    listener: (error: { error: string }) => void,
  ): Promise<NativePushListenerHandle>;
};

type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  Plugins?: Record<string, unknown>;
};

function capacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal })
    .Capacitor;
  return cap ?? null;
}

export function isNativeCapacitorApp(): boolean {
  const cap = capacitorGlobal();
  return Boolean(cap?.isNativePlatform?.());
}

export function getPushNotificationsPlugin(): PushNotificationsPlugin | null {
  const cap = capacitorGlobal();
  if (!cap?.isNativePlatform?.()) return null;

  const plugin = cap.Plugins?.PushNotifications;
  if (!plugin || typeof plugin !== "object") return null;

  const candidate = plugin as Partial<PushNotificationsPlugin>;
  if (
    typeof candidate.checkPermissions !== "function" ||
    typeof candidate.requestPermissions !== "function" ||
    typeof candidate.register !== "function" ||
    typeof candidate.addListener !== "function"
  ) {
    return null;
  }

  return candidate as PushNotificationsPlugin;
}

// El token de ESTE dispositivo se recuerda localmente para saber si la
// app ya quedó registrada (estado "activo") y para poder darlo de baja
// en el servidor al desactivar. Es solo un identificador del aparato.
const TOKEN_STORAGE_KEY = "maestro.nativePushToken";

export function getStoredNativePushToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function storeNativePushToken(token: string): void {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Sin almacenamiento disponible el registro en el servidor ya se
    // hizo; solo se pierde el atajo local de estado.
  }
}

export function clearStoredNativePushToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Nada que limpiar si el almacenamiento no responde.
  }
}
