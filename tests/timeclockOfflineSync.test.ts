import assert from "node:assert/strict";
import test from "node:test";
import {
  hasWeakLocationEvidence,
  isLateOfflineArrival,
  offlineSyncStamp,
  offlineWeakLocationReason,
  scheduledShiftDateOnly,
  OFFLINE_MAX_ACCURACY_METERS,
} from "../lib/timeclockOffline";

// Sucursal de prueba con geocerca en Colotlán (aprox.), radio 150 m.
const BRANCH = {
  geofence: { latitude: 21.1167, longitude: -103.2667, radius: 150 },
};
const NO_GEOFENCE_BRANCH = { geofence: null };
// Punto prácticamente encima de la sucursal.
const INSIDE = { latitude: 21.1167, longitude: -103.2667, accuracyMeters: 12 };
// ~1.1 km al norte: fuera del radio con GPS preciso.
const OUTSIDE = { latitude: 21.1267, longitude: -103.2667, accuracyMeters: 10 };

test("captura offline: sin geocerca nunca hay evidencia débil", () => {
  assert.equal(hasWeakLocationEvidence(NO_GEOFENCE_BRANCH, undefined), false);
  assert.equal(hasWeakLocationEvidence(NO_GEOFENCE_BRANCH, OUTSIDE), false);
});

test("captura offline: dentro del radio con GPS preciso no es débil", () => {
  assert.equal(hasWeakLocationEvidence(BRANCH, INSIDE), false);
});

test("captura offline: sin coordenadas es evidencia débil", () => {
  assert.equal(hasWeakLocationEvidence(BRANCH, undefined), true);
  assert.equal(hasWeakLocationEvidence(BRANCH, null), true);
});

test("captura offline: GPS impreciso es evidencia débil aunque esté dentro", () => {
  assert.equal(
    hasWeakLocationEvidence(BRANCH, { ...INSIDE, accuracyMeters: OFFLINE_MAX_ACCURACY_METERS + 1 }),
    true,
  );
  assert.equal(
    hasWeakLocationEvidence(BRANCH, { latitude: INSIDE.latitude, longitude: INSIDE.longitude }),
    true,
  );
  assert.equal(
    hasWeakLocationEvidence(BRANCH, { ...INSIDE, accuracyMeters: OFFLINE_MAX_ACCURACY_METERS }),
    false,
  );
});

test("captura offline: fuera del radio es evidencia débil", () => {
  assert.equal(hasWeakLocationEvidence(BRANCH, OUTSIDE), true);
});

test("día de liga del turno: es el día de la checada, no el de la llegada", () => {
  // Entrada del viernes 17 a las 20:00 de México (sábado 02:00 UTC).
  const clockIn = new Date("2026-12-18T02:00:00.000Z");
  assert.equal(scheduledShiftDateOnly(clockIn), "2026-12-17");
  // Aunque la sincronización llegue el lunes, el día no cambia.
  assert.equal(scheduledShiftDateOnly(clockIn), "2026-12-17");
});

test("llegada tardía: sincronizar el mismo día de negocio no es tardía", () => {
  const clockIn = new Date("2026-12-18T02:00:00.000Z"); // 17 dic 20:00 MX
  const sameDay = new Date("2026-12-18T05:30:00.000Z"); // 17 dic 23:30 MX
  assert.equal(isLateOfflineArrival(clockIn, sameDay), false);
});

test("llegada tardía: sincronizar después del cierre del día sí es tardía", () => {
  const clockIn = new Date("2026-12-18T02:00:00.000Z"); // 17 dic 20:00 MX
  const nextDay = new Date("2026-12-18T07:00:00.000Z"); // 18 dic 01:00 MX
  assert.equal(isLateOfflineArrival(clockIn, nextDay), true);
  const monday = new Date("2026-12-21T15:00:00.000Z");
  assert.equal(isLateOfflineArrival(clockIn, monday), true);
});

test("sello de sincronización: trae la hora de llegada y la marca correcta", () => {
  const clockIn = new Date("2026-12-18T02:00:00.000Z");
  const syncedAt = new Date("2026-12-18T07:00:00.000Z");
  const stamp = offlineSyncStamp(clockIn, syncedAt);
  assert.equal(stamp.syncedAt, syncedAt);
  assert.equal(stamp.offlineLateArrival, true);
});

test("motivo de evidencia débil: dice que es offline, pendiente y trae la hora del dispositivo", () => {
  const clockIn = new Date("2026-12-18T02:00:00.000Z");
  const reason = offlineWeakLocationReason(
    { result: "LOW_ACCURACY", accuracyMeters: 342 },
    clockIn,
  );
  assert.match(reason, /Checada offline sin ubicación válida/);
  assert.match(reason, /pendiente de aprobación/);
  assert.match(reason, /LOW_ACCURACY/);
  assert.match(reason, /342 m/);
  assert.match(reason, /2026-12-18T02:00:00\.000Z/);
  assert.ok(reason.length >= 10 && reason.length <= 500);
});

test("motivo de evidencia débil: sin GPS no inventa precisión ni distancia", () => {
  const reason = offlineWeakLocationReason(
    { result: "UNAVAILABLE" },
    new Date("2026-12-18T02:00:00.000Z"),
  );
  assert.match(reason, /UNAVAILABLE/);
  assert.doesNotMatch(reason, /Precisión del GPS/);
  assert.doesNotMatch(reason, /Distancia a la sucursal/);
});

test("motivo de evidencia débil: fuera del radio incluye la distancia", () => {
  const reason = offlineWeakLocationReason(
    { result: "OUTSIDE", distanceMeters: 812, accuracyMeters: 18 },
    new Date("2026-12-18T02:00:00.000Z"),
  );
  assert.match(reason, /Distancia a la sucursal: 812 m/);
});
