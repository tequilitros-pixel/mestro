import { createSign } from "node:crypto";

// Núcleo puro del canal nativo APNs (Etapa 2): configuración desde el
// entorno, token de proveedor (JWT ES256 firmado con la llave .p8),
// forma de la carga y lectura de respuestas de Apple. Sin red ni BD:
// el envío HTTP/2 vive en lib/notifications/apnsSend.ts y el cableado
// de canales en lib/notifications/sendPush.ts.

export type ApnsConfig = {
  /** Contenido PEM de la llave .p8 (AuthKey). Solo vive en el servidor. */
  privateKeyPem: string;
  keyId: string;
  teamId: string;
  bundleId: string;
};

export const DEFAULT_APNS_BUNDLE_ID = "com.destiladoradelnorte";

// Lee la configuración APNs del entorno. Si falta cualquier pieza, el
// canal nativo se considera NO configurado (null) y los envíos a
// dispositivos de la app se saltan, igual que la Etapa 1 trataba la
// ausencia de llaves VAPID: nada se rompe, solo no hay canal nativo.
export function getApnsConfig(
  env: Record<string, string | undefined>,
): ApnsConfig | null {
  const rawKey = env.APNS_KEY_P8?.trim();
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APNS_TEAM_ID?.trim();

  if (!rawKey || !keyId || !teamId) return null;

  return {
    // En los paneles de variables es común que el PEM llegue con los
    // saltos de línea escapados como "\n" literales; se normalizan.
    privateKeyPem: rawKey.replace(/\\n/g, "\n"),
    keyId,
    teamId,
    bundleId: env.APNS_BUNDLE_ID?.trim() || DEFAULT_APNS_BUNDLE_ID,
  };
}

export function base64UrlEncode(input: Buffer | string): string {
  const buffer = typeof input === "string" ? Buffer.from(input) : input;
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

// Token de proveedor APNs: un JWT firmado con ES256 usando la llave .p8.
// Apple lo acepta hasta por una hora; quien envía lo cachea y lo renueva.
export function createApnsProviderToken(
  config: ApnsConfig,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const header = base64UrlEncode(
    JSON.stringify({ alg: "ES256", kid: config.keyId }),
  );
  const claims = base64UrlEncode(
    JSON.stringify({ iss: config.teamId, iat: nowSeconds }),
  );
  const signingInput = `${header}.${claims}`;

  const signer = createSign("SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign({
    key: config.privateKeyPem,
    dsaEncoding: "ieee-p1363",
  });

  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export type ApnsPayloadInput = {
  title: string;
  body: string;
  url?: string;
};

// Misma carga lógica que el Web Push ({ title, body, url }) pero en la
// forma que APNs espera: el texto visible va dentro de aps.alert.
export function buildApnsPayload(input: ApnsPayloadInput): string {
  const payload: Record<string, unknown> = {
    aps: {
      alert: { title: input.title, body: input.body },
      sound: "default",
    },
  };

  if (input.url) {
    payload.url = input.url;
  }

  return JSON.stringify(payload);
}

export type ApnsResult = {
  ok: boolean;
  statusCode: number;
  /** Razón que devuelve Apple en el cuerpo JSON (p. ej. "BadDeviceToken"). */
  reason: string | null;
};

export function parseApnsResult(
  statusCode: number,
  responseBody: string,
): ApnsResult {
  let reason: string | null = null;

  if (responseBody) {
    try {
      const parsed = JSON.parse(responseBody) as { reason?: unknown };
      if (typeof parsed.reason === "string") {
        reason = parsed.reason;
      }
    } catch {
      reason = null;
    }
  }

  return { ok: statusCode === 200, statusCode, reason };
}

// Un token APNs muerto no se reintenta: 410 "Unregistered" (la app se
// desinstaló o el token rotó) y 400 "BadDeviceToken" (el token no
// corresponde al tema/entorno). Todo lo demás (500 de Apple, errores de
// tema o de credenciales) conserva el registro y solo se anota.
export function isDeadApnsResult(result: ApnsResult): boolean {
  if (result.statusCode === 410) return true;
  return result.statusCode === 400 && result.reason === "BadDeviceToken";
}

// El núcleo de envío compartido poda por código 404/410. Para que el
// canal APNs reuse esa misma poda, un resultado muerto se normaliza a
// 410 y cualquier otro fallo conserva su código original.
export function normalizeApnsStatusCode(result: ApnsResult): number {
  return isDeadApnsResult(result) ? 410 : result.statusCode;
}
