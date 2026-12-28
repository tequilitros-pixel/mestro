import * as webpush from "web-push";

import { prisma } from "@/lib/prisma";
import {
  deliverPushNotifications,
  type PushSendDeps,
  type PushSendSummary,
  type PushSubscriptionRecord,
} from "@/lib/notifications/pushSendCore";

export type { PushSendSummary, PushSubscriptionRecord };

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
};

// Configura web-push con las llaves VAPID del servidor. La llave pública
// es la misma NEXT_PUBLIC_VAPID_PUBLIC_KEY que el cliente usa para
// suscribirse; la privada jamás sale de aquí.
export function configureWebPush(): void {
  const subject = process.env.VAPID_SUBJECT;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;

  if (!subject) {
    throw new Error("Falta la variable VAPID_SUBJECT");
  }

  if (!subject.startsWith("mailto:") && !subject.startsWith("https://")) {
    throw new Error("VAPID_SUBJECT debe comenzar con mailto: o https://");
  }

  if (!publicKey) {
    throw new Error("Falta la variable NEXT_PUBLIC_VAPID_PUBLIC_KEY");
  }

  if (!privateKey) {
    throw new Error("Falta la variable VAPID_PRIVATE_KEY");
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
}

const defaultDeps: PushSendDeps = {
  send: async (subscription, payload) => {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      payload,
    );
  },
  remove: async (subscriptionId) => {
    await prisma.pushSubscription.delete({
      where: { id: subscriptionId },
    });
  },
  onError: (info) => {
    console.error("[PUSH SEND ERROR]", info);
  },
};

// Envía la misma carga a todas las suscripciones dadas y poda las que el
// servicio push reporte como muertas (404/410) en vez de reintentarlas
// en cada corrida. Requiere configureWebPush() previo.
export async function sendPushToSubscriptions(
  subscriptions: PushSubscriptionRecord[],
  payload: PushPayload,
  overrides: Partial<PushSendDeps> = {},
): Promise<PushSendSummary> {
  return deliverPushNotifications(subscriptions, JSON.stringify(payload), {
    ...defaultDeps,
    ...overrides,
  });
}
