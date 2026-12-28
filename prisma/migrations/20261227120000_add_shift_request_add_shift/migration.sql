-- Solicitudes de horario: pedir un turno que no existe (ADD_SHIFT).
-- Hasta ahora ShiftChangeRequest solo colgaba de un turno ya creado
-- (cambiar hora, no puedo trabajar, intercambio, día libre). Adan pidió
-- (27 dic 2026) que el trabajador también pueda SOLICITAR AGREGAR un
-- turno: la solicitud trae la fecha y la sucursal propuestas y, al
-- aprobarla el ADMIN, el turno se crea solo.
--
-- Cambios:
-- - Nuevo valor de enum ADD_SHIFT en ShiftChangeRequestType.
-- - shiftId pasa a opcional (una solicitud ADD_SHIFT no tiene turno).
-- - Columnas nuevas proposedDate / proposedBranchId, solo para
--   ADD_SHIFT; en los demás tipos esos datos viven en el turno.
--
-- Ningún registro histórico cambia: las solicitudes existentes quedan
-- con proposedDate/proposedBranchId en NULL y su shiftId intacto.
--
-- REGLA DEL PROYECTO: esta migración debe aplicarse y comprobarse en
-- producción ANTES de mergear el código que usa estos campos (la
-- sesión y varias rutas leen el modelo completo).

-- AlterEnum
ALTER TYPE "ShiftChangeRequestType" ADD VALUE 'ADD_SHIFT';

-- AlterTable: el turno referenciado pasa a ser opcional
ALTER TABLE "ShiftChangeRequest" ALTER COLUMN "shiftId" DROP NOT NULL;

-- AlterTable: fecha y sucursal propuestas (solo ADD_SHIFT)
ALTER TABLE "ShiftChangeRequest" ADD COLUMN "proposedDate" TIMESTAMP(3);
ALTER TABLE "ShiftChangeRequest" ADD COLUMN "proposedBranchId" TEXT;

-- CreateIndex
CREATE INDEX "ShiftChangeRequest_proposedBranchId_idx" ON "ShiftChangeRequest"("proposedBranchId");

-- AddForeignKey
ALTER TABLE "ShiftChangeRequest" ADD CONSTRAINT "ShiftChangeRequest_proposedBranchId_fkey" FOREIGN KEY ("proposedBranchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
