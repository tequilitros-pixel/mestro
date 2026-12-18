import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { BRANCH_LOCATION_SELECT, matchTodaysScheduledShift } from "@/lib/timeclockShared";
import type { OfflineOperation } from "@/lib/offline/types";
import { offlineSyncStamp, offlineWeakLocationReason } from "@/lib/timeclockOffline";
import { evaluateGeofence, geofenceDecision, geofenceMessage, type LocationInput } from "@/lib/workforce/geofence";
import { getOpenCashCutBlockingClockOut, openCashCutClockOutMessage } from "@/lib/cash-cuts/clockOutGuard";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user?.active) return response("No autorizado", 401);
  const operation = (await request.json().catch(() => null)) as OfflineOperation | null;
  if (!operation?.id || !operation.payload || !["timeclock.clock-in", "timeclock.clock-out"].includes(operation.kind)) return response("Operación inválida", 400);
  const payload = operation.payload as Record<string, unknown>;

  if (operation.kind === "timeclock.clock-in") {
    const branchId = stringValue(payload.branchId);
    const clockIn = dateValue(payload.clockIn);
    const location = locationValue(payload.location ?? payload.coords);
    if (!branchId || !clockIn) return response("Datos de entrada inválidos", 400);
    const duplicate = await prisma.timeClockEntry.findUnique({ where: { id: operation.id } });
    if (duplicate) return NextResponse.json({ success: true, duplicate: true });
    // Idempotencia también para entradas que ya quedaron como
    // solicitud pendiente de aprobación en un intento anterior (la
    // solicitud usa el id de la operación, como la checada directa).
    const duplicateRequest = await prisma.timeClockLocationRequest.findUnique({ where: { id: operation.id }, select: { id: true } });
    if (duplicateRequest) return NextResponse.json({ success: true, duplicate: true });
    const existingOpen = await prisma.timeClockEntry.findFirst({ where: { userId: user.id, clockOut: null } });
    if (existingOpen) return response("Ya existe un turno abierto", 409);
    const pendingEntry = await prisma.timeClockLocationRequest.findFirst({ where: { userId: user.id, status: "PENDIENTE", clockOut: null }, select: { id: true } });
    if (pendingEntry) return response("Ya existe una entrada sin ubicación pendiente", 409);
    const [branch, assignment, policy] = await Promise.all([
      prisma.branch.findUnique({ where: { id: branchId }, select: BRANCH_LOCATION_SELECT }),
      prisma.userBranch.findUnique({ where: { userId_branchId: { userId: user.id, branchId } }, select: { id: true } }),
      prisma.workforceSettings.upsert({ where: { id: "default" }, update: {}, create: {} }),
    ]);
    if (!branch?.active) return response("Sucursal no encontrada", 404);
    // La liga del turno programado se hace contra el día de la
    // checada (hora del dispositivo), no contra el día en que llega
    // la sincronización.
    const scheduledShiftId = await matchTodaysScheduledShift(user.id, branchId, clockIn);
    if (!assignment && !scheduledShiftId) return response("Sucursal no autorizada", 403);
    const geofence = evaluateGeofence(branch, location, policy.requireGeolocationClockIn, policy.maximumAccuracyMeters);
    if (geofence.result !== "INSIDE" && geofence.result !== "NOT_REQUIRED") {
      // Decisión de Adan (17 dic 2026): si el dispositivo marcó la
      // captura como evidencia débil, la entrada NO se rechaza: queda
      // como solicitud PENDIENTE en el flujo existente de entradas sin
      // ubicación, para que el ADMIN la apruebe o rechace en la
      // pantalla de siempre. Sin la marca (clientes viejos) se
      // mantiene el 409 histórico.
      if (payload.weakLocationEvidence === true) {
        await prisma.timeClockLocationRequest.create({
          data: {
            id: operation.id,
            userId: user.id,
            branchId,
            clockIn,
            reason: offlineWeakLocationReason(geofence, clockIn),
          },
        });
        return NextResponse.json({ success: true, pendingApproval: true });
      }
      return response(`${geofenceMessage(geofence) ?? "No se pudo validar la ubicación"}. Usa el checador con conexión para enviar una entrada sin ubicación con nota a aprobación.`, 409);
    }
    const stamp = offlineSyncStamp(clockIn);
    await prisma.$transaction(async (tx) => {
      await tx.timeClockEntry.create({ data: { id: operation.id, userId: user.id, branchId, clockIn, scheduledShiftId, createdAt: clockIn, syncedAt: stamp.syncedAt, offlineLateArrival: stamp.offlineLateArrival } });
      await tx.clockGeolocationEvidence.create({ data: { timeClockId: operation.id, action: "CLOCK_IN", result: geofence.result, distanceMeters: geofence.distanceMeters, accuracyMeters: geofence.accuracyMeters, checkedAt: geofence.checkedAt, reviewStatus: "NOT_REQUIRED" } });
    });
    return NextResponse.json({ success: true });
  }

  const entryId = stringValue(payload.entryId);
  const clockIn = dateValue(payload.clockIn);
  const clockOut = dateValue(payload.clockOut);
  const location = locationValue(payload.location ?? payload.coords);
  if (!entryId || !clockOut) return response("Datos de salida inválidos", 400);
  const entry = await prisma.timeClockEntry.findUnique({ where: { id: entryId }, include: { branch: { select: BRANCH_LOCATION_SELECT } } });
  if (!entry) {
    // La entrada pudo haber quedado como solicitud pendiente de
    // aprobación (entrada offline con evidencia débil): la checada
    // todavía no existe como TimeClockEntry y la salida se registra
    // sobre la solicitud, igual que en el flujo en línea
    // (closeLocationRequestAction). La solicitud usa como id el id de
    // la operación de entrada, que es el entryId que trae la salida.
    const pendingRequest = await prisma.timeClockLocationRequest.findFirst({ where: { id: entryId, userId: user.id }, select: { id: true, clockIn: true, clockOut: true, status: true } });
    if (!pendingRequest) return response("Turno no encontrado", 404);
    if (pendingRequest.clockOut) return NextResponse.json({ success: true, duplicate: true });
    if (pendingRequest.status !== "PENDIENTE") return response("La entrada sin ubicación ya fue revisada y no quedó aprobada; esta salida no se puede registrar.", 409);
    const openCashCutForRequest = await getOpenCashCutBlockingClockOut(user.id);
    if (openCashCutForRequest) return response(openCashCutClockOutMessage(openCashCutForRequest), 409);
    if (clockOut <= pendingRequest.clockIn) return response("La salida debe ser posterior a la entrada", 400);
    const updatedRequest = await prisma.timeClockLocationRequest.updateMany({
      where: { id: entryId, userId: user.id, status: "PENDIENTE", clockOut: null },
      data: { clockOut },
    });
    if (updatedRequest.count !== 1) return response("La solicitud cambió. Reintenta la sincronización.", 409);
    return NextResponse.json({ success: true, pendingApproval: true });
  }
  if (entry.userId !== user.id) return response("Turno no encontrado", 404);
  if (entry.clockOut) return NextResponse.json({ success: true, duplicate: true });
  const openCashCut = await getOpenCashCutBlockingClockOut(user.id);
  if (openCashCut) return response(openCashCutClockOutMessage(openCashCut), 409);
  const adjustedClockIn = clockIn ?? entry.clockIn;
  if (clockOut <= adjustedClockIn) return response("La salida debe ser posterior a la entrada", 400);
  const forgottenSession = payload.forgottenSession === true;
  if (forgottenSession && Date.now() - entry.clockIn.getTime() < 24 * 60 * 60 * 1000) return response("Esta sesión todavía no cumple el mínimo para cierre excepcional", 400);
  if (forgottenSession) {
    const stamp = offlineSyncStamp(clockOut);
    await prisma.timeClockEntry.update({
      where: { id: entryId },
      data: { clockIn: adjustedClockIn, clockOut, confirmedByEmployee: false, syncedAt: stamp.syncedAt, offlineLateArrival: stamp.offlineLateArrival, notes: entry.notes ? `${entry.notes}\nCierre excepcional de sesión olvidada; requiere revisión de nómina.` : "Cierre excepcional de sesión olvidada; requiere revisión de nómina." },
    });
    return NextResponse.json({ success: true, warning: "Cierre excepcional marcado para revisión de nómina." });
  }
  const policy = await prisma.workforceSettings.upsert({ where: { id: "default" }, update: {}, create: {} });
  const geofence = evaluateGeofence(entry.branch, location, policy.requireGeolocationClockOut, policy.maximumAccuracyMeters);
  const decision = geofenceDecision(geofence.result, policy.outsideBehavior);
  // Con evidencia débil marcada por el dispositivo, la salida no se
  // rechaza: se registra y su evidencia queda PENDIENTE de revisión
  // (el estado de revisión que el modelo ya usa para salidas fuera de
  // zona), en vez del 409 seco. Sin la marca, rige la política de
  // siempre.
  const weakLocationEvidence = payload.weakLocationEvidence === true;
  const forceReview = weakLocationEvidence && geofence.result !== "INSIDE" && geofence.result !== "NOT_REQUIRED";
  if (!decision.allow && !forceReview) return response(geofenceMessage(geofence) ?? "No se pudo validar la ubicación", 409);
  const stamp = offlineSyncStamp(clockOut);
  await prisma.$transaction(async (tx) => {
    await tx.timeClockEntry.update({ where: { id: entryId }, data: { clockIn: adjustedClockIn, clockOut, confirmedByEmployee: true, syncedAt: stamp.syncedAt, offlineLateArrival: stamp.offlineLateArrival } });
    await tx.clockGeolocationEvidence.upsert({ where: { timeClockId_action: { timeClockId: entryId, action: "CLOCK_OUT" } }, update: {}, create: { timeClockId: entryId, action: "CLOCK_OUT", result: geofence.result, distanceMeters: geofence.distanceMeters, accuracyMeters: geofence.accuracyMeters, checkedAt: geofence.checkedAt, reviewStatus: (decision.needsReview && policy.requireOutsideReview) || forceReview ? "PENDING" : "NOT_REQUIRED" } });
  });
  return NextResponse.json({ success: true });
}

function response(error: string, status: number) { return NextResponse.json({ success: false, error }, { status }); }
function stringValue(value: unknown) { return typeof value === "string" && value ? value : null; }
function dateValue(value: unknown) { const date = typeof value === "string" ? new Date(value) : null; return date && !Number.isNaN(date.getTime()) ? date : null; }
function locationValue(value: unknown): LocationInput {
  if (!value || typeof value !== "object") return { failure: "UNAVAILABLE" };
  const location = value as Record<string, unknown>;
  if (location.failure === "PERMISSION_DENIED" || location.failure === "UNAVAILABLE") return { failure: location.failure };
  const sample = (location.sample && typeof location.sample === "object" ? location.sample : location) as Record<string, unknown>;
  return typeof sample.latitude === "number" && typeof sample.longitude === "number"
    ? { sample: { latitude: sample.latitude, longitude: sample.longitude, accuracyMeters: typeof sample.accuracyMeters === "number" ? sample.accuracyMeters : undefined, checkedAt: typeof sample.checkedAt === "string" ? sample.checkedAt : undefined } }
    : { failure: "UNAVAILABLE" };
}
