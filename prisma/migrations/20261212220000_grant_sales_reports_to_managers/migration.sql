-- Permiso nuevo "/pos/sales/reports" (Reportes de ventas — toda la sucursal).
--
-- Con el alcance de lectura de ventas por corte, las superficies de
-- reportes (ventas resumen, analítica, ventas por evento y descuentos)
-- solo muestran el corte abierto propio, salvo que el usuario tenga este
-- permiso. Se otorga de inicio únicamente a los GERENTE que ya tienen
-- "/pos/sales", para que conserven los reportes de su sucursal.
-- ADMIN no necesita la fila: su rol siempre tiene acceso total.
INSERT INTO "ModulePermission" ("id", "userId", "moduleKey", "createdAt")
SELECT
  'mp-sales-reports-' || u."id",
  u."id",
  '/pos/sales/reports',
  NOW()
FROM "User" u
WHERE u."role" = 'GERENTE'
  AND EXISTS (
    SELECT 1
    FROM "ModulePermission" mp
    WHERE mp."userId" = u."id"
      AND mp."moduleKey" = '/pos/sales'
  )
ON CONFLICT ("userId", "moduleKey") DO NOTHING;
