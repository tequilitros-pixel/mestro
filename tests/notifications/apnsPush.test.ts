import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import test from "node:test";

import {
  buildApnsPayload,
  createApnsProviderToken,
  getApnsConfig,
  isDeadApnsResult,
  normalizeApnsStatusCode,
  parseApnsResult,
  type ApnsConfig,
} from "../../lib/notifications/apnsCore";
import {
  buildApnsEndpoint,
  normalizeApnsToken,
  parseNativeSubscriptionBody,
  registerNativeToken,
  unregisterNativeToken,
  type NativeSubscriptionStore,
} from "../../lib/notifications/nativeSubscriptionCore";
import {
  evaluateNativePushSupport,
} from "../../lib/notifications/pushClientCore";
import {
  apnsTokenFromEndpoint,
  deliverPushToChannels,
  splitSubscriptionsByChannel,
  subscriptionChannel,
  type PushSubscriptionRecord,
} from "../../lib/notifications/pushSendCore";

// Llave EC desechable, generada en la prueba: jamás la .p8 real.
const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "P-256",
});
const TEST_PRIVATE_PEM = privateKey.export({
  type: "pkcs8",
  format: "pem",
}) as string;
const TEST_PUBLIC_PEM = publicKey.export({
  type: "spki",
  format: "pem",
}) as string;

const TEST_CONFIG: ApnsConfig = {
  privateKeyPem: TEST_PRIVATE_PEM,
  keyId: "TESTKEY123",
  teamId: "TESTTEAM12",
  bundleId: "com.destiladoradelnorte",
};

function decodeSegment(segment: string): Record<string, unknown> {
  return JSON.parse(
    Buffer.from(segment, "base64url").toString("utf8"),
  ) as Record<string, unknown>;
}

test("el JWT de proveedor APNs trae kid/iss/iat y firma ES256 válida", () => {
  const token = createApnsProviderToken(TEST_CONFIG, 1_700_000_000);
  const [header, claims, signature] = token.split(".");

  assert.deepEqual(decodeSegment(header), {
    alg: "ES256",
    kid: "TESTKEY123",
  });
  assert.deepEqual(decodeSegment(claims), {
    iss: "TESTTEAM12",
    iat: 1_700_000_000,
  });

  const verifier = createVerify("SHA256");
  verifier.update(`${header}.${claims}`);
  verifier.end();
  assert.equal(
    verifier.verify(
      { key: TEST_PUBLIC_PEM, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ),
    true,
  );
});

test("sin variables APNs completas el canal nativo no está configurado", () => {
  assert.equal(getApnsConfig({}), null);
  assert.equal(
    getApnsConfig({ APNS_KEY_ID: "K", APNS_TEAM_ID: "T" }),
    null,
  );
  assert.equal(
    getApnsConfig({ APNS_KEY_P8: TEST_PRIVATE_PEM, APNS_KEY_ID: "K" }),
    null,
  );

  const config = getApnsConfig({
    APNS_KEY_P8: TEST_PRIVATE_PEM,
    APNS_KEY_ID: "KID",
    APNS_TEAM_ID: "TEAM",
  });
  assert.equal(config?.keyId, "KID");
  assert.equal(config?.teamId, "TEAM");
  // Sin APNS_BUNDLE_ID explícito se usa el de la app publicada.
  assert.equal(config?.bundleId, "com.destiladoradelnorte");

  const custom = getApnsConfig({
    APNS_KEY_P8: TEST_PRIVATE_PEM,
    APNS_KEY_ID: "KID",
    APNS_TEAM_ID: "TEAM",
    APNS_BUNDLE_ID: "com.ejemplo.otra",
  });
  assert.equal(custom?.bundleId, "com.ejemplo.otra");
});

test("la llave .p8 con saltos escapados se normaliza a PEM utilizable", () => {
  const escaped = TEST_PRIVATE_PEM.replace(/\n/g, "\\n");
  const config = getApnsConfig({
    APNS_KEY_P8: escaped,
    APNS_KEY_ID: "KID",
    APNS_TEAM_ID: "TEAM",
  });
  assert.ok(config);
  // Firmar con la llave normalizada no debe tronar.
  assert.equal(createApnsProviderToken(config, 1).split(".").length, 3);
});

test("la carga APNs lleva la alerta dentro de aps y la url fuera", () => {
  const withUrl = JSON.parse(
    buildApnsPayload({ title: "Título", body: "Cuerpo", url: "/profile" }),
  ) as Record<string, unknown>;
  assert.deepEqual(withUrl, {
    aps: { alert: { title: "Título", body: "Cuerpo" }, sound: "default" },
    url: "/profile",
  });

  const withoutUrl = JSON.parse(
    buildApnsPayload({ title: "Título", body: "Cuerpo" }),
  ) as Record<string, unknown>;
  assert.deepEqual(withoutUrl, {
    aps: { alert: { title: "Título", body: "Cuerpo" }, sound: "default" },
  });
});

test("410 y BadDeviceToken podan; 500 y otros errores conservan", () => {
  const unregistered = parseApnsResult(410, '{"reason":"Unregistered"}');
  assert.equal(unregistered.ok, false);
  assert.equal(isDeadApnsResult(unregistered), true);
  assert.equal(normalizeApnsStatusCode(unregistered), 410);

  const badToken = parseApnsResult(400, '{"reason":"BadDeviceToken"}');
  assert.equal(isDeadApnsResult(badToken), true);
  assert.equal(normalizeApnsStatusCode(badToken), 410);

  const serverError = parseApnsResult(500, '{"reason":"InternalServerError"}');
  assert.equal(isDeadApnsResult(serverError), false);
  assert.equal(normalizeApnsStatusCode(serverError), 500);

  const badTopic = parseApnsResult(400, '{"reason":"BadTopic"}');
  assert.equal(isDeadApnsResult(badTopic), false);
  assert.equal(normalizeApnsStatusCode(badTopic), 400);

  const ok = parseApnsResult(200, "");
  assert.equal(ok.ok, true);
  assert.equal(ok.reason, null);
});

const TOKEN_A = "a".repeat(64);
const TOKEN_B = "b".repeat(64);

const MIXED_SUBS: PushSubscriptionRecord[] = [
  { id: "w1", endpoint: "https://push.example/1", p256dh: "k1", auth: "a1" },
  { id: "n1", endpoint: `apns:${TOKEN_A}`, p256dh: "", auth: "" },
  { id: "n2", endpoint: `apns:${TOKEN_B}`, p256dh: "", auth: "" },
  { id: "w2", endpoint: "https://push.example/2", p256dh: "k2", auth: "a2" },
];

test("el canal se distingue por el prefijo apns: del endpoint", () => {
  assert.equal(subscriptionChannel(MIXED_SUBS[0]), "web");
  assert.equal(subscriptionChannel(MIXED_SUBS[1]), "apns");
  assert.equal(apnsTokenFromEndpoint(`apns:${TOKEN_A}`), TOKEN_A);
  assert.equal(apnsTokenFromEndpoint("https://push.example/1"), null);

  const { web, apns } = splitSubscriptionsByChannel(MIXED_SUBS);
  assert.deepEqual(
    web.map((s) => s.id),
    ["w1", "w2"],
  );
  assert.deepEqual(
    apns.map((s) => s.id),
    ["n1", "n2"],
  );
});

test("la entrega multicanal reparte, poda el token muerto y conserva el 500", async () => {
  const sentTo: string[] = [];
  const removedIds: string[] = [];

  const summary = await deliverPushToChannels(MIXED_SUBS, "{}", {
    web: {
      send: async (sub) => {
        sentTo.push(`web:${sub.id}`);
      },
      remove: async (id) => {
        removedIds.push(id);
      },
    },
    apns: {
      send: async (sub) => {
        sentTo.push(`apns:${sub.id}`);
        if (sub.id === "n1") {
          // Lo que buildApnsDeps lanza tras normalizar un token muerto.
          const error = new Error("APNs 410") as Error & {
            statusCode?: number;
          };
          error.statusCode = 410;
          throw error;
        }
        if (sub.id === "n2") {
          const error = new Error("APNs 500") as Error & {
            statusCode?: number;
          };
          error.statusCode = 500;
          throw error;
        }
      },
      remove: async (id) => {
        removedIds.push(id);
      },
    },
  });

  assert.deepEqual(sentTo, ["web:w1", "web:w2", "apns:n1", "apns:n2"]);
  assert.deepEqual(removedIds, ["n1"]);
  assert.deepEqual(summary.byChannel.web, { sent: 2, failed: 0, removed: 0 });
  assert.deepEqual(summary.byChannel.apns, { sent: 0, failed: 2, removed: 1 });
  assert.equal(summary.byChannel.apnsConfigured, true);
  assert.equal(summary.sent, 2);
  assert.equal(summary.failed, 2);
  assert.equal(summary.removed, 1);
});

test("sin canal APNs configurado, los tokens nativos se saltan sin contar fallo", async () => {
  const summary = await deliverPushToChannels(MIXED_SUBS, "{}", {
    web: {
      send: async () => undefined,
      remove: async () => undefined,
    },
    apns: null,
  });

  assert.equal(summary.byChannel.apnsConfigured, false);
  assert.deepEqual(summary.byChannel.apns, { sent: 0, failed: 0, removed: 0 });
  assert.equal(summary.sent, 2);
  assert.equal(summary.failed, 0);
});

test("el cuerpo nativo exige token hexadecimal y plataforma ios", () => {
  const parsed = parseNativeSubscriptionBody({
    token: TOKEN_A.toUpperCase(),
    platform: "ios",
  });
  assert.equal(parsed?.token, TOKEN_A);
  assert.equal(parsed?.endpoint, buildApnsEndpoint(TOKEN_A));

  assert.equal(
    parseNativeSubscriptionBody({ token: TOKEN_A, platform: "android" }),
    null,
  );
  assert.equal(parseNativeSubscriptionBody({ token: "no-es-hex" }), null);
  assert.equal(parseNativeSubscriptionBody({ token: "abcd" }), null);
  assert.equal(parseNativeSubscriptionBody({}), null);
  assert.equal(parseNativeSubscriptionBody(null), null);
  assert.equal(normalizeApnsToken(123), null);
});

function fakeStore() {
  const calls: { upserts: unknown[]; deletes: unknown[] } = {
    upserts: [],
    deletes: [],
  };
  const store: NativeSubscriptionStore = {
    upsert: async (args) => {
      calls.upserts.push(args);
    },
    deleteMany: async (args) => {
      calls.deletes.push(args);
    },
  };
  return { store, calls };
}

test("registrar un token lo amarra al usuario de la sesión", async () => {
  const { store, calls } = fakeStore();

  assert.equal(await registerNativeToken(store, "user-1", TOKEN_A), true);
  assert.deepEqual(calls.upserts, [
    {
      where: { endpoint: `apns:${TOKEN_A}` },
      update: { userId: "user-1", p256dh: "", auth: "" },
      create: {
        userId: "user-1",
        endpoint: `apns:${TOKEN_A}`,
        p256dh: "",
        auth: "",
      },
    },
  ]);

  // Un token inválido no toca el almacén.
  assert.equal(await registerNativeToken(store, "user-1", "basura"), false);
  assert.equal(calls.upserts.length, 1);
});

test("dar de baja un token solo borra el registro del propio usuario", async () => {
  const { store, calls } = fakeStore();

  assert.equal(await unregisterNativeToken(store, "user-1", TOKEN_A), true);
  assert.deepEqual(calls.deletes, [
    { where: { endpoint: `apns:${TOKEN_A}`, userId: "user-1" } },
  ]);

  assert.equal(await unregisterNativeToken(store, "user-1", "basura"), false);
  assert.equal(calls.deletes.length, 1);
});

test("estado nativo: sin plugin, mensaje de actualización; con plugin, permiso y token mandan", () => {
  assert.equal(
    evaluateNativePushSupport({
      hasPlugin: false,
      permission: "granted",
      hasToken: true,
    }),
    "native-unsupported",
  );
  assert.equal(
    evaluateNativePushSupport({
      hasPlugin: true,
      permission: "denied",
      hasToken: true,
    }),
    "denied",
  );
  assert.equal(
    evaluateNativePushSupport({
      hasPlugin: true,
      permission: "granted",
      hasToken: true,
    }),
    "active",
  );
  assert.equal(
    evaluateNativePushSupport({
      hasPlugin: true,
      permission: "granted",
      hasToken: false,
    }),
    "inactive",
  );
  assert.equal(
    evaluateNativePushSupport({
      hasPlugin: true,
      permission: "prompt",
      hasToken: false,
    }),
    "inactive",
  );
});
