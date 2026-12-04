type CutOwner = { responsibleId: string; status: string };
type CashCutViewer = { user: { id: string; role: string }; canSeeHistory: boolean };

/** A cashier does not receive the comparison for their own count. */
export function canReviewCashCount(scope: CashCutViewer, cut: CutOwner): boolean {
  return scope.user.role === "ADMIN"
    || (scope.canSeeHistory && cut.status !== "ABIERTO" && cut.responsibleId !== scope.user.id);
}

/** Also used for offline storage: never retain reconciliation on the device. */
export function blindCashCount<T extends object>(cut: T) {
  return {
    ...cut,
    cashExpected: null,
    difference: null,
    canReviewCashCount: false,
    ...("auditEntries" in cut ? { auditEntries: [] } : {}),
  };
}

type CloseReceiptFields = {
  id: string; status: string; closedAt: Date | null; cashCounted: number | null;
  envelopeAmount: number | null; envelopeNumber: string | null; nextFund: number | null;
};

/** Same small receipt for every role, even for duplicate close requests. */
export function cashCloseReceipt(cut: CloseReceiptFields): CloseReceiptFields {
  const { id, status, closedAt, cashCounted, envelopeAmount, envelopeNumber, nextFund } = cut;
  return { id, status, closedAt, cashCounted, envelopeAmount, envelopeNumber, nextFund };
}
