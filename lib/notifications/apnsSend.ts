import { connect as http2Connect } from "node:http2";

import {
  createApnsProviderToken,
  parseApnsResult,
  type ApnsConfig,
  type ApnsResult,
} from "@/lib/notifications/apnsCore";

// Envío real a APNs por HTTP/2 (host de producción). Pieza delgada de
// red: toda la lógica (JWT, carga, lectura de respuestas, poda) vive en
// apnsCore.ts y pushSendCore.ts, que sí se prueban sin red.

const APNS_HOST = "https://api.push.apple.com";
const REQUEST_TIMEOUT_MS = 15_000;

// Apple invalida los tokens de proveedor a la hora y castiga renovarlos
// demasiado seguido; se cachea por configuración y se renueva a los 50
// minutos.
const PROVIDER_TOKEN_TTL_MS = 50 * 60 * 1000;

let cachedProviderToken: {
  token: string;
  issuedAtMs: number;
  fingerprint: string;
} | null = null;

export function getApnsProviderToken(
  config: ApnsConfig,
  nowMs: number = Date.now(),
): string {
  const fingerprint = `${config.keyId}:${config.teamId}:${config.bundleId}`;

  if (
    cachedProviderToken &&
    cachedProviderToken.fingerprint === fingerprint &&
    nowMs - cachedProviderToken.issuedAtMs < PROVIDER_TOKEN_TTL_MS
  ) {
    return cachedProviderToken.token;
  }

  const token = createApnsProviderToken(config, Math.floor(nowMs / 1000));
  cachedProviderToken = { token, issuedAtMs: nowMs, fingerprint };
  return token;
}

export async function sendApnsRequest(input: {
  config: ApnsConfig;
  deviceToken: string;
  payloadJson: string;
}): Promise<ApnsResult> {
  const providerToken = getApnsProviderToken(input.config);

  return new Promise<ApnsResult>((resolve, reject) => {
    const client = http2Connect(APNS_HOST);
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      client.close();
      reject(error);
    };

    client.on("error", fail);

    const request = client.request({
      ":method": "POST",
      ":path": `/3/device/${input.deviceToken}`,
      authorization: `bearer ${providerToken}`,
      "apns-topic": input.config.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "content-type": "application/json",
      "content-length": Buffer.byteLength(input.payloadJson),
    });

    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      fail(new Error("APNs: tiempo de espera agotado"));
    });

    let statusCode = 0;
    let responseBody = "";

    request.on("response", (headers) => {
      statusCode = Number(headers[":status"] ?? 0);
    });
    request.on("data", (chunk: Buffer) => {
      responseBody += chunk.toString("utf8");
    });
    request.on("error", fail);
    request.on("end", () => {
      if (settled) return;
      settled = true;
      client.close();
      resolve(parseApnsResult(statusCode, responseBody));
    });

    request.end(input.payloadJson);
  });
}
