import { APNS_ENDPOINT_PREFIX } from "./pushSendCore";

// Registro de tokens APNs (Etapa 2) sin migración: el token vive en
// PushSubscription como endpoint "apns:<token>" con p256dh/auth vacíos.
// Aquí va la lógica pura (validar el token, armar el endpoint) y las
// operaciones contra un almacén mínimo inyectable, para probar la
// propiedad (ownership) sin base de datos: registrar y borrar SIEMPRE
// quedan amarrados al userId del usuario en sesión.

// Los tokens de dispositivo APNs son hexadecimales (32 bytes = 64
// caracteres hoy; Apple puede alargarlos, se deja margen).
const APNS_TOKEN_PATTERN = /^[0-9a-fA-F]{32,512}$/;

export function normalizeApnsToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim();
  if (!APNS_TOKEN_PATTERN.test(token)) return null;
  return token.toLowerCase();
}

export function buildApnsEndpoint(token: string): string {
  return `${APNS_ENDPOINT_PREFIX}${token}`;
}

// Valida el cuerpo de POST/DELETE /api/push/native/subscribe. Solo se
// acepta la plataforma "ios": es la única app publicada.
export function parseNativeSubscriptionBody(
  body: unknown,
): { token: string; endpoint: string } | null {
  if (!body || typeof body !== "object") return null;

  const { token: rawToken, platform } = body as {
    token?: unknown;
    platform?: unknown;
  };

  if (platform !== undefined && platform !== "ios") return null;

  const token = normalizeApnsToken(rawToken);
  if (!token) return null;

  return { token, endpoint: buildApnsEndpoint(token) };
}

export type NativeSubscriptionStore = {
  upsert: (args: {
    where: { endpoint: string };
    update: { userId: string; p256dh: string; auth: string };
    create: { userId: string; endpoint: string; p256dh: string; auth: string };
  }) => Promise<unknown>;
  deleteMany: (args: {
    where: { endpoint: string; userId: string };
  }) => Promise<unknown>;
};

// Registra (o reasigna) el token como del usuario dado: el upsert por
// endpoint garantiza un solo registro por dispositivo, y el userId
// siempre es el de la sesión, nunca uno que venga en el cuerpo.
export async function registerNativeToken(
  store: NativeSubscriptionStore,
  userId: string,
  rawToken: unknown,
): Promise<boolean> {
  const token = normalizeApnsToken(rawToken);
  if (!token) return false;

  const endpoint = buildApnsEndpoint(token);

  await store.upsert({
    where: { endpoint },
    update: { userId, p256dh: "", auth: "" },
    create: { userId, endpoint, p256dh: "", auth: "" },
  });

  return true;
}

// Baja del token: el deleteMany va acotado por endpoint Y userId, así un
// usuario solo puede borrar SU propio registro, igual que en la baja
// Web Push de la Etapa 1.
export async function unregisterNativeToken(
  store: NativeSubscriptionStore,
  userId: string,
  rawToken: unknown,
): Promise<boolean> {
  const token = normalizeApnsToken(rawToken);
  if (!token) return false;

  await store.deleteMany({
    where: { endpoint: buildApnsEndpoint(token), userId },
  });

  return true;
}
