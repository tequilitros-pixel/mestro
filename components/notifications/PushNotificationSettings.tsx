"use client";

import { useEffect, useRef, useState } from "react";

import {
  clearStoredNativePushToken,
  getPushNotificationsPlugin,
  getStoredNativePushToken,
  isNativeCapacitorApp,
  storeNativePushToken,
  type NativePushListenerHandle,
} from "@/lib/notifications/nativePushBridge";
import {
  evaluateNativePushSupport,
  evaluatePushSupport,
  urlBase64ToUint8Array,
  type PushUiState,
} from "@/lib/notifications/pushClientCore";

type Props = {
  vapidPublicKey: string | null;
};

type Feedback = { kind: "ok" | "error"; text: string } | null;

const PRIMARY_BUTTON_CLASS =
  "w-full rounded-xl bg-primary text-on-primary font-bold py-3 transition duration-150 ease-out hover:opacity-90 active:scale-[0.97] disabled:opacity-60 disabled:hover:scale-100";
const SECONDARY_BUTTON_CLASS =
  "w-full rounded-xl border border-outline-variant bg-surface-dim px-4 py-3 text-sm font-semibold text-on-surface transition duration-150 ease-out hover:bg-surface-container-high active:scale-[0.97] disabled:opacity-60";

// Lee las capacidades reales del navegador y la suscripción vigente
// para decidir qué estado mostrar (canal Web Push, Etapa 1).
async function detectWebPushState(
  vapidPublicKey: string | null,
): Promise<PushUiState> {
  const hasServiceWorker = "serviceWorker" in navigator;
  const hasPushManager = "PushManager" in window;
  const hasNotificationApi = "Notification" in window;

  let hasSubscription = false;
  if (hasServiceWorker && hasPushManager) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const existing = await registration?.pushManager.getSubscription();
      hasSubscription = Boolean(existing);
    } catch {
      hasSubscription = false;
    }
  }

  const isNativeApp =
    typeof (window as unknown as { Capacitor?: unknown }).Capacitor !==
    "undefined";

  return evaluatePushSupport({
    hasServiceWorker,
    hasPushManager,
    hasNotificationApi,
    permission: hasNotificationApi ? Notification.permission : "default",
    hasSubscription,
    hasPublicKey: Boolean(vapidPublicKey),
    isNativeApp,
  });
}

// Dentro de la app nativa el canal bueno es el de APNs (Etapa 2), no el
// Web Push del WebView: el estado sale del plugin PushNotifications.
// Sin plugin (compilación 1.0) se conserva el mensaje de la Etapa 1.
async function detectNativePushState(): Promise<PushUiState> {
  const plugin = getPushNotificationsPlugin();
  if (!plugin) return "native-unsupported";

  try {
    const permissions = await plugin.checkPermissions();
    return evaluateNativePushSupport({
      hasPlugin: true,
      permission: permissions.receive,
      hasToken: Boolean(getStoredNativePushToken()),
    });
  } catch {
    return "native-unsupported";
  }
}

function detectPushState(
  vapidPublicKey: string | null,
): Promise<PushUiState> {
  return isNativeCapacitorApp()
    ? detectNativePushState()
    : detectWebPushState(vapidPublicKey);
}

// Registro de avisos push reales en este dispositivo. En navegador/PWA
// es Web Push (permiso del sistema + suscripción VAPID guardada en el
// servidor); dentro de la app de la tienda es APNs vía el plugin nativo
// (permiso de iOS + token del aparato guardado en el servidor).
export function PushNotificationSettings({ vapidPublicKey }: Props) {
  const [state, setState] = useState<PushUiState | "loading">("loading");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const nativeListenersRef = useRef<NativePushListenerHandle[]>([]);
  const nativeBusyRef = useRef(false);

  async function refresh() {
    setState(await detectPushState(vapidPublicKey));
  }

  // Envía al servidor el token que el plugin entrega y lo recuerda
  // localmente como "este dispositivo ya está registrado".
  async function submitNativeToken(token: string) {
    const response = await fetch("/api/push/native/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, platform: "ios" }),
    });
    if (!response.ok) throw new Error("native-subscribe-failed");
    storeNativePushToken(token);
  }

  // Los listeners del plugin se ponen una sola vez: si iOS rota el
  // token con la pantalla abierta, el nuevo token se registra solo.
  async function ensureNativeListeners() {
    if (nativeListenersRef.current.length > 0) return;
    const plugin = getPushNotificationsPlugin();
    if (!plugin) return;

    const registrationHandle = await plugin.addListener(
      "registration",
      (token) => {
        void submitNativeToken(token.value)
          .then(() => {
            if (!nativeBusyRef.current) {
              setFeedback({
                kind: "ok",
                text: "Avisos activados en este dispositivo. Envíate un aviso de prueba para comprobar que llega.",
              });
            }
          })
          .catch(() => {
            if (!nativeBusyRef.current) {
              setFeedback({
                kind: "error",
                text: "No fue posible registrar este dispositivo en el servidor. Inténtalo de nuevo.",
              });
            }
          })
          .finally(() => {
            void refresh();
          });
      },
    );
    const errorHandle = await plugin.addListener(
      "registrationError",
      () => {
        if (!nativeBusyRef.current) {
          setFeedback({
            kind: "error",
            text: "El sistema no pudo registrar este dispositivo para avisos. Inténtalo de nuevo.",
          });
        }
      },
    );
    nativeListenersRef.current = [registrationHandle, errorHandle];
  }

  useEffect(() => {
    let cancelled = false;
    void detectPushState(vapidPublicKey).then((next) => {
      if (!cancelled) setState(next);
    });
    if (isNativeCapacitorApp()) {
      void ensureNativeListeners();
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vapidPublicKey]);

  useEffect(() => {
    const handles = nativeListenersRef.current;
    return () => {
      for (const handle of handles) {
        void handle.remove().catch(() => undefined);
      }
    };
  }, []);

  async function activateNative() {
    const plugin = getPushNotificationsPlugin();
    if (!plugin) return;
    nativeBusyRef.current = true;
    try {
      const permissions = await plugin.requestPermissions();
      if (permissions.receive !== "granted") {
        setFeedback({
          kind: "error",
          text: "No se concedió el permiso de avisos en este dispositivo.",
        });
        return;
      }

      await ensureNativeListeners();
      await plugin.register();
      setFeedback({
        kind: "ok",
        text: "Avisos activados en este dispositivo. Envíate un aviso de prueba para comprobar que llega.",
      });
    } catch {
      setFeedback({
        kind: "error",
        text: "No fue posible activar los avisos en este dispositivo. Inténtalo de nuevo.",
      });
    } finally {
      nativeBusyRef.current = false;
      await refresh();
    }
  }

  async function deactivateNative() {
    const plugin = getPushNotificationsPlugin();
    try {
      const token = getStoredNativePushToken();
      if (token) {
        await fetch("/api/push/native/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
      }
      clearStoredNativePushToken();
      if (plugin) {
        await plugin.removeAllListeners().catch(() => undefined);
        nativeListenersRef.current = [];
      }
      setFeedback({
        kind: "ok",
        text: "Avisos desactivados en este dispositivo.",
      });
    } catch {
      setFeedback({
        kind: "error",
        text: "No fue posible desactivar los avisos. Inténtalo de nuevo.",
      });
    } finally {
      await refresh();
    }
  }

  async function activate() {
    setBusy(true);
    setFeedback(null);
    if (isNativeCapacitorApp()) {
      await activateNative();
      setBusy(false);
      return;
    }

    if (!vapidPublicKey) {
      setBusy(false);
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setFeedback({
          kind: "error",
          text: "No se concedió el permiso de avisos en este dispositivo.",
        });
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      const response = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });
      if (!response.ok) throw new Error("subscribe-failed");

      setFeedback({
        kind: "ok",
        text: "Avisos activados en este dispositivo. Envíate un aviso de prueba para comprobar que llega.",
      });
    } catch {
      setFeedback({
        kind: "error",
        text: "No fue posible activar los avisos en este dispositivo. Inténtalo de nuevo.",
      });
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  async function deactivate() {
    setBusy(true);
    setFeedback(null);
    if (isNativeCapacitorApp()) {
      await deactivateNative();
      setBusy(false);
      return;
    }

    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setFeedback({
        kind: "ok",
        text: "Avisos desactivados en este dispositivo.",
      });
    } catch {
      setFeedback({
        kind: "error",
        text: "No fue posible desactivar los avisos. Inténtalo de nuevo.",
      });
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  async function sendTest() {
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/push/test", { method: "POST" });
      const data = (await response.json().catch(() => null)) as {
        sent?: number;
        error?: string;
      } | null;

      if (response.ok && (data?.sent ?? 0) > 0) {
        setFeedback({
          kind: "ok",
          text: `Aviso de prueba enviado a ${data?.sent} dispositivo(s). Revisa tu teléfono: llega como tira del sistema, aunque Maestro esté cerrado.`,
        });
      } else if (response.ok) {
        setFeedback({
          kind: "error",
          text: "El aviso de prueba no llegó a ningún dispositivo. Desactiva los avisos y vuelve a activarlos en este dispositivo.",
        });
      } else {
        setFeedback({
          kind: "error",
          text: data?.error ?? "No fue posible enviar el aviso de prueba.",
        });
      }
    } catch {
      setFeedback({
        kind: "error",
        text: "No fue posible enviar el aviso de prueba. Revisa tu conexión.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-on-surface-variant">
        Recibe en este dispositivo las alertas de las reglas activas (stock
        bajo, cortes con diferencia, procesos atrasados y más) como
        notificaciones del sistema, aunque Maestro esté cerrado.
      </p>

      {feedback && (
        <p
          className={
            feedback.kind === "ok"
              ? "rounded-xl bg-tertiary-fixed-dim/20 px-4 py-3 text-sm text-tertiary-fixed-dim"
              : "rounded-xl bg-error/20 px-4 py-3 text-sm text-error"
          }
        >
          {feedback.text}
        </p>
      )}

      {state === "loading" && (
        <p className="text-sm text-on-surface-variant">
          Revisando este dispositivo…
        </p>
      )}

      {state === "browser-unsupported" && (
        <p className="text-sm leading-relaxed text-on-surface-variant">
          Este navegador no puede recibir notificaciones del sistema. En
          iPhone, abre Maestro en Safari, agrégalo a la pantalla de inicio y
          entra desde ese acceso; en Android, usa Chrome.
        </p>
      )}

      {state === "native-unsupported" && (
        <p className="text-sm leading-relaxed text-on-surface-variant">
          En la app instalada desde la App Store, las notificaciones del
          sistema llegan con la siguiente actualización de la app. Mientras
          tanto, actívalas entrando a Maestro desde el navegador o desde el
          acceso en tu pantalla de inicio.
        </p>
      )}

      {state === "not-configured" && (
        <p className="text-sm leading-relaxed text-on-surface-variant">
          Las notificaciones aún no están configuradas en el servidor.
        </p>
      )}

      {state === "denied" && (
        <p className="text-sm leading-relaxed text-on-surface-variant">
          El permiso de notificaciones está bloqueado para Maestro en este
          dispositivo. Actívalo en los ajustes del navegador o del sistema y
          vuelve a esta pantalla.
        </p>
      )}

      {state === "inactive" && (
        <button
          type="button"
          onClick={() => void activate()}
          disabled={busy}
          className={PRIMARY_BUTTON_CLASS}
        >
          {busy ? "Activando…" : "Activar avisos en este dispositivo"}
        </button>
      )}

      {state === "active" && (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-on-surface">
            Los avisos están activados en este dispositivo.
          </p>
          <button
            type="button"
            onClick={() => void sendTest()}
            disabled={busy}
            className={PRIMARY_BUTTON_CLASS}
          >
            {busy ? "Enviando…" : "Enviar aviso de prueba"}
          </button>
          <button
            type="button"
            onClick={() => void deactivate()}
            disabled={busy}
            className={SECONDARY_BUTTON_CLASS}
          >
            Desactivar avisos
          </button>
        </div>
      )}
    </div>
  );
}
