import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import {
  configureWebPush,
  sendPushToSubscriptions,
} from "@/lib/notifications/sendPush";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Aviso de prueba: envía un push real SOLO a los dispositivos del
// usuario en sesión, para comprobar en su propio teléfono que las
// tiras del sistema sí llegan. Nadie puede enviar a otros desde aquí.
export async function POST() {
  const user = await getCurrentUser();

  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    configureWebPush();
  } catch {
    return NextResponse.json(
      { error: "Los avisos no están configurados en el servidor" },
      { status: 503 },
    );
  }

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId: user.id },
  });

  if (subscriptions.length === 0) {
    return NextResponse.json(
      {
        error:
          "No tienes dispositivos con avisos activados. Activa los avisos en este dispositivo primero.",
      },
      { status: 400 },
    );
  }

  const summary = await sendPushToSubscriptions(subscriptions, {
    title: "Aviso de prueba — Maestro",
    body: "Si esta tira llegó a tu pantalla, los avisos ya funcionan en este dispositivo.",
    url: "/profile",
  });

  return NextResponse.json({ success: summary.sent > 0, ...summary });
}
