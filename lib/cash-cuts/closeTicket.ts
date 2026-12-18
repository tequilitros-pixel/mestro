/**
 * Ticket de cierre de corte (F1 de impresión): el papel que se
 * engrapa al sobre. Trae lo del turno propio — sucursal, encargado,
 * apertura/cierre, ventas, formas de pago y el efectivo CONTADO que
 * va en el sobre, con su desglose por denominación.
 *
 * CORTE CIEGO: el efectivo esperado y la diferencia SOLO entran al
 * ticket cuando `canSeeExpected` es verdadero, que es exactamente la
 * misma bandera que ya gobierna qué se muestra en pantalla
 * (CashCut.canSeeExpected, solo ADMIN). Este builder no calcula el
 * esperado ni crea ninguna vía nueva de exposición: si la bandera es
 * falsa, los campos ni siquiera existen en el objeto resultante.
 */

export type CashCutTicketData = {
  branchName: string;
  responsibleName: string;
  cutCode: string;
  openedAt: string;
  closedAt: string;
  salesCount: number;
  totalSales: number;
  payments: Array<{ method: string; amount: number }>;
  startingFund: number;
  cashCounted: number;
  countedDenominations: Array<{ value: number; quantity: number }>;
  envelopeAmount: number;
  envelopeNumber: string | null;
  nextFund: number;
  /** Solo presentes cuando quien imprime ya puede verlos en pantalla. */
  cashExpected?: number;
  difference?: number;
};

export function buildCashCutTicketData(input: {
  branchName: string;
  responsibleName: string;
  cutCode: string;
  openedAt: string;
  closedAt: string;
  salesCount: number;
  totalSales: number;
  payments: Array<{ method: string; amount: number }>;
  startingFund: number;
  cashCounted: number;
  countedDenominations?: Array<{ value: number; quantity: number }>;
  envelopeAmount: number;
  envelopeNumber: string | null;
  nextFund: number;
  canSeeExpected: boolean;
  cashExpected?: number | null;
  difference?: number | null;
}): CashCutTicketData {
  const data: CashCutTicketData = {
    branchName: input.branchName,
    responsibleName: input.responsibleName,
    cutCode: input.cutCode,
    openedAt: input.openedAt,
    closedAt: input.closedAt,
    salesCount: input.salesCount,
    totalSales: input.totalSales,
    payments: input.payments.filter((payment) => payment.amount !== 0),
    startingFund: input.startingFund,
    cashCounted: input.cashCounted,
    countedDenominations: (input.countedDenominations ?? []).filter(
      (row) => row.quantity > 0,
    ),
    envelopeAmount: input.envelopeAmount,
    envelopeNumber: input.envelopeNumber,
    nextFund: input.nextFund,
  };
  if (
    input.canSeeExpected &&
    typeof input.cashExpected === "number" &&
    typeof input.difference === "number"
  ) {
    data.cashExpected = input.cashExpected;
    data.difference = input.difference;
  }
  return data;
}

/** Total contado según el desglose: debe cuadrar con el efectivo contado. */
export function denominationsTotal(
  rows: Array<{ value: number; quantity: number }>,
): number {
  return rows.reduce((sum, row) => sum + row.value * row.quantity, 0);
}
