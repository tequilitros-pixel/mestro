import * as webpush from "web-push";

import { prisma } from "@/lib/prisma";
import {
  buildApnsPayload,
  getApnsConfig,
  normalizeApnsStatusCode,
  type ApnsConfig,
} from "@/lib/notifications/apnsCore";
import { sendApnsRequest } from "@/lib/notifications/apnsSend";
import {
  apnsTokenFromEndpoint,
  deliverPushNotifications,
  deliverPushToChannels,
  type MultiChannelPushSummary,
  type PushSendDeps,
  type PushSendSummary,
  type PushSubscriptionRecord,
} from "@/lib/notifications/pushSendCore";

export type {
  MultiChannelPushSummary,
  PushSendSummary,
  PushSubscriptionRecord,
};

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

// Dependencias del canal nativo: traduce el resultado de APNs al error
// con código que el núcleo compartido entiende (los tokens muertos se
// normalizan a 410 para que se poden igual que en Web Push).
function buildApnsDeps(
  config: ApnsConfig,
  onError?: PushSendDeps["onError"],
): PushSendDeps {
  return {
    send: async (subscription, payloadJson) => {
      const deviceToken = apnsTokenFromEndpoint(subscription.endpoint);
      if (!deviceToken) {
        throw new Error("Suscripción APNs sin token en el endpoint");
      }

      const parsed = JSON.parse(payloadJson) as PushPayload;
      const result = await sendApnsRequest({
        config,
        deviceToken,
        payloadJson: buildApnsPayload(parsed),
      });

      if (!result.ok) {
        const error = new Error(
          `APNs respondió ${result.statusCode}${result.reason ? ` (${result.reason})` : ""}`,
        ) as Error & { statusCode?: number; body?: string };
        error.statusCode = normalizeApnsStatusCode(result);
        error.body = result.reason ?? undefined;
        throw error;
      }
    },
    remove: defaultDeps.remove,
    onError: onError ?? defaultDeps.onError,
  };
}

// Etapa 2: entrega a AMBOS canales (Web Push y APNs) eligiendo por
// dispositivo. El canal web requiere configureWebPush() previo, como
// siempre. El canal nativo se activa solo si el servidor tiene las
// credenciales APNs (APNS_KEY_P8/APNS_KEY_ID/APNS_TEAM_ID); sin ellas,
// las suscripciones de la app se saltan y el resumen lo dice en
// byChannel.apnsConfigured en vez de contarlas como fallos.
export async function sendPushToAllChannels(
  subscriptions: PushSubscriptionRecord[],
  payload: PushPayload,
  overrides: { onError?: PushSendDeps["onError"] } = {},
): Promise<MultiChannelPushSummary> {
  const apnsConfig = getApnsConfig(process.env);

  return deliverPushToChannels(subscriptions, JSON.stringify(payload), {
    web: {
      ...defaultDeps,
      ...(overrides.onError ? { onError: overrides.onError } : {}),
    },
    apns: apnsConfig
      ? buildApnsDeps(apnsConfig, overrides.onError)
      : null,
  });
}
