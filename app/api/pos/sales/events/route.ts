import { NextRequest, NextResponse } from "next/server";
import { getAccessibleBranchIds, getCurrentUserWithAnyModuleAccess } from "@/lib/auth";
import { parseDateOnly } from "@/lib/dateOnly";
import { getEventSalesReport } from "@/lib/pos/eventSalesReport";
import { getSalesReadScope } from "@/lib/pos/salesReadScope";
import { withRlsContext } from "@/lib/rls";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Ventas completadas de POS/POSpress agrupadas por el evento del corte.
 * El rango se interpreta por fecha de cobro, como el analytics de ventas.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUserWithAnyModuleAccess(["/pos/sales"]);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");

  if (
    !dateFrom ||
    !dateTo ||
    !DATE_ONLY_PATTERN.test(dateFrom) ||
    !DATE_ONLY_PATTERN.test(dateTo) ||
    dateFrom > dateTo
  ) {
    return NextResponse.json({ error: "Rango de fechas requerido" }, { status: 400 });
  }

  try {
    parseDateOnly(dateFrom);
    parseDateOnly(dateTo);
  } catch {
    return NextResponse.json({ error: "Rango de fechas inválido" }, { status: 400 });
  }

  const allowedBranchIds = await getAccessibleBranchIds();
  const scope = await getSalesReadScope(user);
  const report = await withRlsContext(user, (tx) =>
    getEventSalesReport(tx, { allowedBranchIds, dateFrom, dateTo, scope }),
  );

  return NextResponse.json(report);
}
