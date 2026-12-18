-- Checador offline F2: sello de llegada de la sincronización y marca
-- de llegada tardía en las checadas. Columnas nuevas sin tocar
-- registros históricos: las checadas previas quedan con syncedAt NULL
-- (se registraron en línea o antes de que existiera el sello).
ALTER TABLE "TimeClockEntry" ADD COLUMN "syncedAt" TIMESTAMP(3);
ALTER TABLE "TimeClockEntry" ADD COLUMN "offlineLateArrival" BOOLEAN NOT NULL DEFAULT false;
