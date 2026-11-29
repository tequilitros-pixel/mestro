import "server-only";

import { prisma } from "@/lib/prisma";

export async function getOpenCashCutBlockingClockOut(userId: string) {
  return prisma.cashCut.findFirst({
    where: { status: "ABIERTO", OR: [{ responsibleId: userId }, { createdById: userId }] },
    orderBy: { openedAt: "desc" },
    select: { code: true, branch: { select: { name: true } } },
  });
}

export function openCashCutClockOutMessage(cut: { code: string; branch: { name: string } }) {
  return `Tienes el corte ${cut.code} abierto en ${cut.branch.name}. Ciérralo desde Caja antes de registrar tu salida.`;
}
