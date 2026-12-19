-- Nómina 2027 sin huecos (F1): datos base que en 2026 no existían.
-- `hireDate` = fecha de ingreso del trabajador (antigüedad), en la
-- persona. `dailySalary` = salario diario explícito junto a la tarifa
-- (general o por sucursal), para no reconstruirlo como tarifa × 8.
-- Ambas columnas son opcionales y sin valores por defecto: ningún
-- registro histórico cambia y ningún monto se recalcula. El código las
-- lee y escribe de forma defensiva (lib/payroll/baseData.ts), así que
-- la aplicación funciona igual antes y después de aplicar esta
-- migración; mientras no se aplique, los campos se comportan como
-- "no capturados".
ALTER TABLE "User" ADD COLUMN "hireDate" TIMESTAMP(3);
ALTER TABLE "SalaryRate" ADD COLUMN "dailySalary" DECIMAL(10,2);
