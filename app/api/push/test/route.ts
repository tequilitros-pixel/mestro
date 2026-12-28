import { NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { splitSubscriptionsByChannel } from "@/lib/notifications/pushSendCore";
import {
  configureWebPush,
  sendPushToAllChannels,
} from "@/lib/notifications/sendPush";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Aviso de prueba: envía un push real SOLO a los dispositivos del
// usuario en sesión, para comprobar en su propio teléfono que las
// tiras del sistema sí llegan. Nadie puede enviar a otros desde aquí.
// Desde la Etapa 2 entrega a ambos canales (web y app nativa) y el
// resumen dice cuánto fue por cada canal.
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

  const { web, apns } = splitSubscriptionsByChannel(subscriptions);

  const summary = await sendPushToAllChannels(subscriptions, {
    title: "Aviso de prueba — Maestro",
    body: "Si esta tira llegó a tu pantalla, los avisos ya funcionan en este dispositivo.",
    url: "/profile",
  });

  // Caso honesto: el único dispositivo es de la app nativa y el
  // servidor aún no tiene las credenciales APNs. No es un fallo del
  // envío web: es que el canal de la app falta por configurar.
  if (
    web.length === 0 &&
    apns.length > 0 &&
    !summary.byChannel.apnsConfigured
  ) {
    return NextResponse.json(
      {
        error:
          "El canal de avisos de la app aún no está configurado en el servidor.",
        apnsConfigured: false,
        channels: summary.byChannel,
      },
      { status: 503 },
    );
  }

  return NextResponse.json({
    success: summary.sent > 0,
    sent: summary.sent,
    failed: summary.failed,
    removed: summary.removed,
    channels: {
      web: summary.byChannel.web,
      apns: summary.byChannel.apns,
    },
    apnsConfigured: summary.byChannel.apnsConfigured,
  });
}
