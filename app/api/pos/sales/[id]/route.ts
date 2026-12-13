import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUserWithAnyModuleAccess } from "@/lib/auth";
import { getSalesReadScope } from "@/lib/pos/salesReadScope";
import { withRlsContext } from "@/lib/rls";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUserWithAnyModuleAccess(["/pos/sales"]);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const { id } = await params;

  const sale = await withRlsContext(user, (tx) => tx.posSale.findUnique({
    where: { id },
    include: {
      branch: true,
      soldBy: { select: { id: true, name: true } },
      cancelledBy: { select: { id: true, name: true } },
      items: true,
      payments: true,
      cashCut: { select: { id: true, code: true } },
    },
  }));

  if (!sale) {
    return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });
  }

  if (user.role !== "ADMIN") {
    const hasAccess = await prisma.userBranch.findFirst({
      where: { userId: user.id, branchId: sale.branchId },
    });
    if (!hasAccess) {
      return NextResponse.json({ error: "No autorizado" }, { status: 403 });
    }
  }

  // Sin permiso de reportes, el detalle solo es visible si la venta es
  // del corte abierto propio; fuera de alcance se responde 404, igual
  // que si la venta no existiera.
  const scope = await getSalesReadScope(user);
  if (scope.kind !== "branch") {
    if (scope.kind === "none" || sale.cashCutId !== scope.cashCutId) {
      return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });
    }
  }

  return NextResponse.json(sale);
}
