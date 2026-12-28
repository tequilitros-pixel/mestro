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
