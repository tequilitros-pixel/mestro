// Núcleo del envío Web Push, sin dependencias de BD ni de la librería
// web-push: recibe las funciones de enviar/borrar por inyección para
// poder probarse sin red ni base de datos. El cableado real vive en
// lib/notifications/sendPush.ts.

export type PushSubscriptionRecord = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushSendSummary = {
  sent: number;
  failed: number;
  removed: number;
};

export type PushSendErrorInfo = {
  subscriptionId: string;
  statusCode?: number;
  message?: string;
  body?: string;
};

export type PushSendDeps = {
  send: (subscription: PushSubscriptionRecord, payload: string) => Promise<void>;
  remove: (subscriptionId: string) => Promise<void>;
  onError?: (info: PushSendErrorInfo) => void;
};

// Un 404 (Not Found) o un 410 (Gone) del servicio push significan que la
// suscripción ya no existe (app desinstalada, permiso revocado, token
// rotado): no tiene sentido reintentar, se borra el registro.
export function isDeadSubscriptionStatus(statusCode: number | undefined): boolean {
  return statusCode === 404 || statusCode === 410;
}

// Etapa 2 — canal nativo APNs. Sin migración: el token del dispositivo
// vive en la misma tabla PushSubscription con el endpoint marcado con
// el prefijo "apns:" y las llaves Web Push vacías (p256dh/auth son
// cadenas obligatorias en el esquema; el canal se distingue por el
// prefijo, nunca por esas llaves).
export const APNS_ENDPOINT_PREFIX = "apns:";

export type PushChannel = "web" | "apns";

export function subscriptionChannel(
  subscription: PushSubscriptionRecord,
): PushChannel {
  return subscription.endpoint.startsWith(APNS_ENDPOINT_PREFIX)
    ? "apns"
    : "web";
}

export function apnsTokenFromEndpoint(endpoint: string): string | null {
  if (!endpoint.startsWith(APNS_ENDPOINT_PREFIX)) return null;
  const token = endpoint.slice(APNS_ENDPOINT_PREFIX.length);
  return token.length > 0 ? token : null;
}

export function splitSubscriptionsByChannel(
  subscriptions: PushSubscriptionRecord[],
): Record<PushChannel, PushSubscriptionRecord[]> {
  const web: PushSubscriptionRecord[] = [];
  const apns: PushSubscriptionRecord[] = [];

  for (const subscription of subscriptions) {
    if (subscriptionChannel(subscription) === "apns") {
      apns.push(subscription);
    } else {
      web.push(subscription);
    }
  }

  return { web, apns };
}

export async function deliverPushNotifications(
  subscriptions: PushSubscriptionRecord[],
  payload: string,
  deps: PushSendDeps,
): Promise<PushSendSummary> {
  let sent = 0;
  let failed = 0;
  let removed = 0;

  for (const subscription of subscriptions) {
    try {
      await deps.send(subscription, payload);
      sent += 1;
    } catch (error: unknown) {
      failed += 1;

      const pushError = error as {
        statusCode?: number;
        message?: string;
        body?: string;
      };

      deps.onError?.({
        subscriptionId: subscription.id,
        statusCode: pushError.statusCode,
        message: pushError.message,
        body: pushError.body,
      });

      if (isDeadSubscriptionStatus(pushError.statusCode)) {
        await deps.remove(subscription.id);
        removed += 1;
      }
    }
  }

  return { sent, failed, removed };
}

export type PushChannelBreakdown = {
  web: PushSendSummary;
  apns: PushSendSummary;
  /** false cuando el servidor no tiene credenciales APNs: el canal
   * nativo no se intentó y sus suscripciones no cuentan como fallos. */
  apnsConfigured: boolean;
};

export type MultiChannelPushSummary = PushSendSummary & {
  byChannel: PushChannelBreakdown;
};

export type MultiChannelPushDeps = {
  web: PushSendDeps;
  /** null = canal nativo no configurado en el servidor. */
  apns: PushSendDeps | null;
};

const EMPTY_SUMMARY: PushSendSummary = { sent: 0, failed: 0, removed: 0 };

// Entrega la misma carga a las suscripciones de AMBOS canales, cada una
// con sus dependencias de envío, y resume por canal además del total
// (el total conserva la forma de la Etapa 1 para los consumidores
// actuales). Las suscripciones nativas sin canal configurado se saltan
// sin contar como fallo: no es un error del dispositivo, es del servidor.
export async function deliverPushToChannels(
  subscriptions: PushSubscriptionRecord[],
  payload: string,
  deps: MultiChannelPushDeps,
): Promise<MultiChannelPushSummary> {
  const { web, apns } = splitSubscriptionsByChannel(subscriptions);

  const webSummary =
    web.length > 0
      ? await deliverPushNotifications(web, payload, deps.web)
      : { ...EMPTY_SUMMARY };

  const apnsSummary =
    apns.length > 0 && deps.apns
      ? await deliverPushNotifications(apns, payload, deps.apns)
      : { ...EMPTY_SUMMARY };

  return {
    sent: webSummary.sent + apnsSummary.sent,
    failed: webSummary.failed + apnsSummary.failed,
    removed: webSummary.removed + apnsSummary.removed,
    byChannel: {
      web: webSummary,
      apns: apnsSummary,
      apnsConfigured: deps.apns !== null,
    },
  };
}
