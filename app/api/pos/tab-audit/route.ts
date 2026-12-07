import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUserWithAnyModuleAccess } from "@/lib/auth";
import { withRlsContext } from "@/lib/rls";
import { appendAuditEvent } from "@/lib/pos2/audit";
import { TAB_AUDIT_ACTIONS, validateTabAuditEventInput } from "@/lib/pos/tabAudit";

const ROLES_QUE_PUEDEN_VENDER = ["ADMIN", "GERENTE", "ENCARGADO"];

/**
 * Recibe los eventos sensibles de las cuentas abiertas locales de
 * POSpress (cerrar/borrar sin cobrar, quitar productos) y los guarda en
 * el AuditEvent central. El motivo es obligatorio y se valida también
 * aquí: el cliente no es la única barrera.
 */
export async function POST(request: NextRequest) {
  const user = await getCurrentUserWithAnyModuleAccess(["/pos"]);

  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  if (!ROLES_QUE_PUEDEN_VENDER.includes(user.role)) {
    return NextResponse.json(
      { error: "No tienes permiso para registrar acciones de cuentas de POSpress" },
      { status: 403 },
    );
  }

  const body = await request.json().catch(() => null);
  const result = validateTabAuditEventInput(body);
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  const { event } = result;

  if (user.role !== "ADMIN") {
    const access = await prisma.userBranch.findFirst({
      where: { userId: user.id, branchId: event.branchId },
    });
    if (!access) {
      return NextResponse.json({ error: "No autorizado en esta sucursal" }, { status: 403 });
    }
  }

  await withRlsContext(user, (tx) =>
    appendAuditEvent(tx, {
      actorId: user.id,
      branchId: event.branchId,
      action: TAB_AUDIT_ACTIONS[event.kind],
      entityType: "PospressLocalAccount",
      entityId: event.eventId,
      metadata: {
        kind: event.kind,
        label: event.label,
        reason: event.reason,
        lines: event.lines,
        total: event.total,
      },
    }),
  );

  return NextResponse.json({ ok: true }, { status: 201 });
}
