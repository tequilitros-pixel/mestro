import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUserWithAnyModuleAccess, getAccessibleBranchIds } from "@/lib/auth";
import { addDaysToDateOnly, businessDayStart } from "@/lib/dateOnly";
import { getCashCutScope, redactDifferenceAuditEntry, withCashCutReadScope } from "@/lib/cash-cuts/access";

export async function GET(req: NextRequest) {
  const user = await getCurrentUserWithAnyModuleAccess(["/cash-cuts/audit"]);

  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const scope = await getCashCutScope(["/cash-cuts/audit"]);
  if (!scope) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const allowedBranchIds = await getAccessibleBranchIds();

  const { searchParams } = new URL(req.url);
  const cashCutId = searchParams.get("cashCutId");
  const requestedBranchId = searchParams.get("branchId");
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");
  const rangeStart = dateFrom ? businessDayStart(dateFrom) : undefined;
  const rangeEnd = dateTo ? businessDayStart(addDaysToDateOnly(dateTo, 1)) : undefined;

  // Si el usuario tiene sucursales restringidas y pidió una específica,
  // solo se respeta si está dentro de lo que puede ver.
  let branchFilter: string | { in: string[] } | undefined;

  if (requestedBranchId) {
    if (allowedBranchIds && !allowedBranchIds.includes(requestedBranchId)) {
      return NextResponse.json([]);
    }
    branchFilter = requestedBranchId;
  } else if (allowedBranchIds) {
    branchFilter = { in: allowedBranchIds };
  }

  const entries = await prisma.cashCutAuditEntry.findMany({
    where: {
      cashCut: withCashCutReadScope(scope, {
        ...(cashCutId ? { id: cashCutId } : {}),
        ...(branchFilter ? { branchId: branchFilter } : {}),
      }),
      ...(dateFrom || dateTo
        ? {
            createdAt: {
              gte: rangeStart,
              lt: rangeEnd,
            },
          }
        : {}),
    },
    include: {
      cashCut: { include: { branch: true } },
      user: true,
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return NextResponse.json(
    entries.map((e) => {
      // Corte ciego: el asiento de cierre incrusta la diferencia en
      // newValue ("diferencia: -50"); para no ADMIN se oculta.
      const visible = redactDifferenceAuditEntry(e, user.role);
      return {
        id: e.id,
        cashCutId: e.cashCutId,
        cashCutCode: e.cashCut.code,
        branch: e.cashCut.branch.name,
        action: e.action,
        field: e.field,
        oldValue: visible.oldValue,
        newValue: visible.newValue,
        user: e.user.name,
        createdAt: e.createdAt,
      };
    }),
  );
}
