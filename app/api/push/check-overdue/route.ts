import { NextResponse } from "next/server";

import { prisma, rawPrisma } from "@/lib/prisma";
import { withDatabaseActor } from "@/lib/database-context";
import {
  configureWebPush,
  sendPushToAllChannels,
} from "@/lib/notifications/sendPush";
import {
  checkStockBajo,
  checkLicorCaducidad,
  checkReconteoPendiente,
  checkCorteDiferencia,
  checkProcesoAtrasado,
  type NotificationCheckResult,
} from "@/lib/notifications/checks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function runCheck(
  triggerType: string,
  thresholdConfig: unknown,
  lastCheckedAt: Date | null,
): Promise<NotificationCheckResult> {
  const config = (thresholdConfig ?? {}) as {
    daysBeforeExpiration?: number;
    minDifference?: number;
  };

  switch (triggerType) {
    case "STOCK_BAJO":
      return checkStockBajo();
    case "LICOR_CADUCIDAD":
      return checkLicorCaducidad(config.daysBeforeExpiration ?? 7);
    case "RECONTEO_PENDIENTE":
      return checkReconteoPendiente();
    case "CORTE_DIFERENCIA":
      return checkCorteDiferencia(config.minDifference ?? 10, lastCheckedAt);
    case "PROCESO_ATRASADO":
      return checkProcesoAtrasado();
    default:
      return null;
  }
}

export async function GET(request: Request) {
  try {
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret) {
      console.error("[PUSH CHECK] Falta la variable CRON_SECRET");
      return NextResponse.json(
        { error: "Configuración incompleta del servidor" },
        { status: 500 },
      );
    }

    const authHeader = request.headers.get("authorization");

    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    // El cron no tiene cookie de usuario. Al habilitar RLS para CashCut,
    // necesita un contexto administrativo explícito después de validar el
    // secreto del cron; nunca se toma identidad desde la petición.
    const serviceAdmin = await rawPrisma.user.findFirst({
      where: { active: true, role: "ADMIN" },
      select: { id: true, role: true },
      orderBy: { createdAt: "asc" },
    });
    if (!serviceAdmin) {
      return NextResponse.json(
        { error: "No hay un administrador activo para el servicio" },
        { status: 503 },
      );
    }

    configureWebPush();

    const now = new Date();

    const rules = await prisma.notificationRule.findMany({
      where: { active: true },
    });

    const dueRules = rules.filter((rule) => {
      if (!rule.lastCheckedAt) return true;
      const minutesSinceCheck =
        (now.getTime() - rule.lastCheckedAt.getTime()) / (1000 * 60);
      return minutesSinceCheck >= rule.checkFrequencyMinutes;
    });

    let evaluated = 0;
    let triggered = 0;
    let sent = 0;
    let failed = 0;
    let removed = 0;

    for (const rule of dueRules) {
      evaluated += 1;

      const result = await withDatabaseActor(serviceAdmin, () =>
        runCheck(rule.triggerType, rule.thresholdConfig, rule.lastCheckedAt),
      );

      if (!result) {
        await prisma.notificationRule.update({
          where: { id: rule.id },
          data: { lastCheckedAt: now },
        });
        continue;
      }

      triggered += 1;

      const subscriptions = await prisma.pushSubscription.findMany({
        where: { user: { role: { in: rule.recipientRoles }, active: true } },
      });

      // Etapa 2: las alertas de las reglas llegan a ambos canales
      // (navegador/PWA y app nativa) según el dispositivo de cada quien.
      const summary = await sendPushToAllChannels(
        subscriptions,
        { title: result.title, body: result.body, url: result.url },
        {
          onError: (info) => {
            console.error("[PUSH SEND ERROR]", { ruleId: rule.id, ...info });
          },
        },
      );

      sent += summary.sent;
      failed += summary.failed;
      removed += summary.removed;

      await prisma.notificationRule.update({
        where: { id: rule.id },
        data: { lastCheckedAt: now, lastSentAt: now },
      });
    }

    return NextResponse.json({
      success: true,
      rulesEvaluated: evaluated,
      rulesTriggered: triggered,
      sent,
      failed,
      removed,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error desconocido";

    console.error("[PUSH CHECK ERROR]", error);

    return NextResponse.json(
      {
        success: false,
        error: "No fue posible revisar las notificaciones",
        detail: process.env.NODE_ENV === "development" ? message : undefined,
      },
      { status: 500 },
    );
  }
}
