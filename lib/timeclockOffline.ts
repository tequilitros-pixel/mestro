import { distanceMeters, hasGeofence, type BranchLocation } from "./geo";
import { formatBusinessDateOnly } from "./dateTime";

/**
 * Lógica pura del checador sin conexión (F1+F2, dic 2026).
 *
 * Vive fuera de `lib/timeclockShared.ts` a propósito: este módulo no
 * importa Prisma, así que lo pueden usar tanto el cliente
 * (`ClockWidget`) como la ruta de sincronización y los tests sin
 * arrastrar la base de datos.
 *
 * Decisión de Adan (17 dic 2026): la checada capturada sin internet
 * con evidencia de ubicación débil (sin GPS, GPS impreciso o fuera
 * del radio) SE ACEPTA en el dispositivo y al sincronizar queda
 * PENDIENTE DE APROBACIÓN DEL ADMIN; no se rechaza.
 */

/**
 * Precisión máxima del GPS para considerar "buena" la evidencia al
 * capturar sin conexión. Espejo del umbral que el widget ya aplicaba
 * y del default del servidor (`WorkforceSettings.maximumAccuracyMeters`
 * = 100). El servidor siempre revalida con su propia política al
 * sincronizar; este umbral solo decide si la captura se marca débil.
 */
export const OFFLINE_MAX_ACCURACY_METERS = 100;

export type OfflineCaptureCoords = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
};

/**
 * ¿La evidencia de ubicación de una captura offline es débil?
 * Débil = la sucursal tiene geocerca y (no hay coordenadas, o la
 * distancia supera el radio, o la precisión es peor que el umbral).
 * Sin geocerca no hay nada que validar: nunca es débil.
 */
export function hasWeakLocationEvidence(
  branch: BranchLocation,
  coords: OfflineCaptureCoords | null | undefined,
): boolean {
  if (!hasGeofence(branch)) return false;
  if (!coords) return true;
  const distance = distanceMeters(
    branch.geofence.latitude,
    branch.geofence.longitude,
    coords.latitude,
    coords.longitude,
  );
  return (
    distance > branch.geofence.radius ||
    (coords.accuracyMeters ?? Infinity) > OFFLINE_MAX_ACCURACY_METERS
  );
}

/**
 * Día de negocio (YYYY-MM-DD) al que pertenece una checada. La liga
 * del turno programado de las checadas offline se hace contra ESTE
 * día (el de la captura en el dispositivo), no contra el día en que
 * la sincronización llega al servidor.
 */
export function scheduledShiftDateOnly(punchAt: Date): string {
  return formatBusinessDateOnly(punchAt);
}

/**
 * Umbral de "llegada tardía" de una checada offline: la sincronización
 * llegó en un día de negocio POSTERIOR al día de la checada (es
 * decir, después del cierre del día en que se checó). Una checada de
 * la noche que sube de madrugada ya cuenta como tardía. La marca solo
 * informa (queda guardada en la checada); nunca bloquea el registro.
 */
export function isLateOfflineArrival(punchAt: Date, syncedAt: Date): boolean {
  return formatBusinessDateOnly(syncedAt) > formatBusinessDateOnly(punchAt);
}

/** Sello de llegada que la ruta de sincronización guarda en la checada. */
export function offlineSyncStamp(punchAt: Date, syncedAt: Date = new Date()) {
  return { syncedAt, offlineLateArrival: isLateOfflineArrival(punchAt, syncedAt) };
}

export type WeakLocationDetail = {
  /** Resultado de la revalidación de geocerca en el servidor. */
  result: string;
  distanceMeters?: number;
  accuracyMeters?: number;
};

/**
 * Motivo que se guarda en la solicitud de aprobación
 * (`TimeClockLocationRequest.reason`) cuando una entrada offline llega
 * con evidencia débil. Debe dejar claro, sin abrir ningún otro lado,
 * que vino de una checada offline sin ubicación válida y cuál fue la
 * hora original registrada en el dispositivo.
 */
export function offlineWeakLocationReason(detail: WeakLocationDetail, clockIn: Date): string {
  const parts = [
    "Checada offline sin ubicación válida (pendiente de aprobación del administrador).",
    `Resultado de la geocerca al sincronizar: ${detail.result}.`,
  ];
  if (typeof detail.accuracyMeters === "number") {
    parts.push(`Precisión del GPS: ${Math.round(detail.accuracyMeters)} m.`);
  }
  if (typeof detail.distanceMeters === "number") {
    parts.push(`Distancia a la sucursal: ${detail.distanceMeters} m.`);
  }
  parts.push(`Hora de entrada registrada en el dispositivo: ${clockIn.toISOString()}.`);
  return parts.join(" ").slice(0, 500);
}
