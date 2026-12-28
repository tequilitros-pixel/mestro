/**
 * Reglas puras de las solicitudes de turno nuevo (ADD_SHIFT): el
 * trabajador pide un turno que no existe — fecha, sucursal y horas
 * propuestas, con motivo obligatorio — y solo el ADMIN lo aprueba o
 * rechaza. Al aprobarse, el turno se crea solo (sin recaptura).
 *
 * Aquí vive solo la lógica decidible sin base de datos (validación de
 * la propuesta, estado de publicación del turno creado y la forma del
 * turno a crear); las consultas y la transacción viven en
 * app/actions/shiftRequests.ts.
 */

export type AddShiftProposal = {
  /** Fecha pedida, formato "YYYY-MM-DD". */
  date: string;
  branchId: string;
  startTime: string;
  endTime: string;
  reason: string;
};

export type AddShiftContext = {
  /** Sucursales a las que el trabajador tiene acceso (UserBranch). */
  branchIds: readonly string[];
  /** Ya existe una solicitud ADD_SHIFT pendiente suya para esa fecha y sucursal. */
  hasPendingDuplicate: boolean;
};

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;

/**
 * Devuelve el mensaje de error a mostrar, o null si la propuesta es
 * válida. Los mensajes siguen el tono de las validaciones existentes
 * de solicitudes de cambio (app/actions/shiftRequests.ts).
 */
export function validateAddShiftProposal(
  proposal: AddShiftProposal,
  context: AddShiftContext,
): string | null {
  if (!proposal.reason.trim()) {
    return "Explica el motivo de la solicitud.";
  }
  if (
    !DATE_ONLY_PATTERN.test(proposal.date) ||
    !proposal.branchId ||
    !TIME_PATTERN.test(proposal.startTime) ||
    !TIME_PATTERN.test(proposal.endTime)
  ) {
    return "Indica la fecha, la sucursal y el horario solicitado.";
  }
  if (!context.branchIds.includes(proposal.branchId)) {
    return "Esa sucursal no está entre las tuyas.";
  }
  if (context.hasPendingDuplicate) {
    return "Ya tienes una solicitud pendiente para ese día y sucursal.";
  }
  return null;
}

/**
 * Estado de publicación con el que nace el turno creado al aprobarse
 * una solicitud ADD_SHIFT. Sigue el modelo de publicación existente
 * (ScheduleWeek + publicationStatus por turno): si la semana ya está
 * publicada — la semana completa o al menos los turnos de ese
 * trabajador — el turno nace PUBLISHED para que el trabajador lo vea
 * de inmediato en Mi horario; si la semana sigue en borrador, nace
 * DRAFT y aparecerá cuando el ADMIN publique.
 */
export function publicationStatusForApprovedAdd(input: {
  weekStatus: "PUBLISHED" | "DRAFT" | null;
  employeeHasPublishedShiftInWeek: boolean;
}): "PUBLISHED" | "DRAFT" {
  if (input.weekStatus === "PUBLISHED" || input.employeeHasPublishedShiftInWeek) {
    return "PUBLISHED";
  }
  return "DRAFT";
}

export type ApprovedAddRequest = {
  requestedById: string;
  proposedDate: Date;
  proposedBranchId: string;
  proposedStartTime: string;
  proposedEndTime: string;
};

/** Datos del ScheduledShift que se crea al aprobar un ADD_SHIFT. */
export function buildShiftDataFromApprovedAdd(
  request: ApprovedAddRequest,
  publicationStatus: "PUBLISHED" | "DRAFT",
) {
  return {
    userId: request.requestedById,
    branchId: request.proposedBranchId,
    date: request.proposedDate,
    type: "TURNO" as const,
    startTime: request.proposedStartTime,
    endTime: request.proposedEndTime,
    position: null,
    notes: null,
    eventId: null,
    publicationStatus,
  };
}
