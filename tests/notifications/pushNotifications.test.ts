import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluatePushSupport,
  urlBase64ToUint8Array,
  type PushEnvironment,
} from "../../lib/notifications/pushClientCore";
import {
  deliverPushNotifications,
  isDeadSubscriptionStatus,
  type PushSubscriptionRecord,
} from "../../lib/notifications/pushSendCore";

const FULL_ENV: PushEnvironment = {
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotificationApi: true,
  permission: "default",
  hasSubscription: false,
  hasPublicKey: true,
  isNativeApp: false,
};

test("convierte la llave VAPID base64url a bytes", () => {
  // "Hello" en base64 es "SGVsbG8="; en base64url viaja sin el relleno.
  assert.deepEqual(
    Array.from(urlBase64ToUint8Array("SGVsbG8")),
    [72, 101, 108, 108, 111],
  );
  // 0xfb en base64 es "+w=="; en base64url es "-w" (mapea - y _).
  assert.deepEqual(Array.from(urlBase64ToUint8Array("-w")), [251]);
});

test("sin APIs de push en navegador: no soportado", () => {
  assert.equal(
    evaluatePushSupport({ ...FULL_ENV, hasPushManager: false }),
    "browser-unsupported",
  );
  assert.equal(
    evaluatePushSupport({ ...FULL_ENV, hasServiceWorker: false }),
    "browser-unsupported",
  );
  assert.equal(
    evaluatePushSupport({ ...FULL_ENV, hasNotificationApi: false }),
    "browser-unsupported",
  );
});

test("sin APIs de push dentro de la app nativa: mensaje de app instalada", () => {
  assert.equal(
    evaluatePushSupport({
      ...FULL_ENV,
      hasPushManager: false,
      isNativeApp: true,
    }),
    "native-unsupported",
  );
});

test("sin llave pública configurada: no configurado", () => {
  assert.equal(
    evaluatePushSupport({ ...FULL_ENV, hasPublicKey: false }),
    "not-configured",
  );
});

test("permiso denegado tiene prioridad sobre la suscripción", () => {
  assert.equal(
    evaluatePushSupport({
      ...FULL_ENV,
      permission: "denied",
      hasSubscription: true,
    }),
    "denied",
  );
});

test("con suscripción vigente: activo; sin ella: inactivo", () => {
  assert.equal(
    evaluatePushSupport({ ...FULL_ENV, hasSubscription: true }),
    "active",
  );
  assert.equal(evaluatePushSupport(FULL_ENV), "inactive");
  assert.equal(
    evaluatePushSupport({ ...FULL_ENV, permission: "granted" }),
    "inactive",
  );
});

test("solo 404 y 410 marcan una suscripción como muerta", () => {
  assert.equal(isDeadSubscriptionStatus(404), true);
  assert.equal(isDeadSubscriptionStatus(410), true);
  assert.equal(isDeadSubscriptionStatus(400), false);
  assert.equal(isDeadSubscriptionStatus(500), false);
  assert.equal(isDeadSubscriptionStatus(undefined), false);
});

const SUBS: PushSubscriptionRecord[] = [
  { id: "a", endpoint: "https://push.example/a", p256dh: "ka", auth: "aa" },
  { id: "b", endpoint: "https://push.example/b", p256dh: "kb", auth: "ab" },
  { id: "c", endpoint: "https://push.example/c", p256dh: "kc", auth: "ac" },
];

test("envía a todas y pasa la carga intacta", async () => {
  const seen: string[] = [];
  const summary = await deliverPushNotifications(SUBS, "{\"title\":\"x\"}", {
    send: async (subscription, payload) => {
      seen.push(`${subscription.id}:${payload}`);
    },
    remove: async () => {
      throw new Error("no debe borrar");
    },
  });

  assert.deepEqual(summary, { sent: 3, failed: 0, removed: 0 });
  assert.deepEqual(seen, [
    "a:{\"title\":\"x\"}",
    "b:{\"title\":\"x\"}",
    "c:{\"title\":\"x\"}",
  ]);
});

test("poda las suscripciones muertas (410) y sigue con las demás", async () => {
  const removedIds: string[] = [];
  const errorIds: string[] = [];
  const summary = await deliverPushNotifications(SUBS, "payload", {
    send: async (subscription) => {
      if (subscription.id === "b") {
        const error = new Error("gone") as Error & { statusCode?: number };
        error.statusCode = 410;
        throw error;
      }
    },
    remove: async (id) => {
      removedIds.push(id);
    },
    onError: (info) => {
      errorIds.push(info.subscriptionId);
    },
  });

  assert.deepEqual(summary, { sent: 2, failed: 1, removed: 1 });
  assert.deepEqual(removedIds, ["b"]);
  assert.deepEqual(errorIds, ["b"]);
});

test("un error 500 cuenta como fallo pero NO borra la suscripción", async () => {
  let removeCalls = 0;
  const summary = await deliverPushNotifications(SUBS.slice(0, 1), "payload", {
    send: async () => {
      const error = new Error("boom") as Error & { statusCode?: number };
      error.statusCode = 500;
      throw error;
    },
    remove: async () => {
      removeCalls += 1;
    },
  });

  assert.deepEqual(summary, { sent: 0, failed: 1, removed: 0 });
  assert.equal(removeCalls, 0);
});
