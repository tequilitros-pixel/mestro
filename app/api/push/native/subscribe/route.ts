import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { plainObject } from "@/lib/inputValidation";
import {
  parseNativeSubscriptionBody,
  registerNativeToken,
  unregisterNativeToken,
  type NativeSubscriptionStore,
} from "@/lib/notifications/nativeSubscriptionCore";

// Almacén real sobre PushSubscription (sin migración: el token APNs es
// un endpoint "apns:<token>" con las llaves Web Push vacías).
const store: NativeSubscriptionStore = {
  upsert: (args) => prisma.pushSubscription.upsert(args),
  deleteMany: (args) => prisma.pushSubscription.deleteMany(args),
};

// Alta del token APNs de ESTE dispositivo para el usuario en sesión. El
// token identifica al aparato; el dueño siempre sale de la sesión.
export async function POST(request: Request) {
  const user = await getCurrentUser();

  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const body = plainObject(await request.json().catch(() => null));
  const parsed = parseNativeSubscriptionBody(body);
  if (!parsed) {
    return NextResponse.json({ error: "Token inválido" }, { status: 400 });
  }

  await registerNativeToken(store, user.id, parsed.token);

  return NextResponse.json({ success: true });
}

// Baja del token APNs de este dispositivo: solo borra el registro cuyo
// endpoint coincida y le pertenezca al usuario en sesión.
export async function DELETE(request: Request) {
  const user = await getCurrentUser();

  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const body = plainObject(await request.json().catch(() => null));
  const parsed = parseNativeSubscriptionBody(body);
  if (!parsed) {
    return NextResponse.json({ error: "Token inválido" }, { status: 400 });
  }

  await unregisterNativeToken(store, user.id, parsed.token);

  return NextResponse.json({ success: true });
}
