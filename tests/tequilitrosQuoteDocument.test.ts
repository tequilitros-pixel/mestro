import assert from "node:assert/strict";
import test from "node:test";
import {
  BANK_PAYMENT_INFO,
  MIN_BARRA_LIBRE_GUESTS,
  QUOTE_VALIDITY_DAYS,
  amountInWords,
  billedGuestCount,
  buildBreakdownText,
  buildQuoteTerms,
  buildSchedule,
  cleanZoneLabel,
  computeQuoteAmounts,
  formatBusinessDate,
  formatTimeOfDay,
  isMinimumApplied,
  quoteValidityDate,
  type QuoteDocumentFacts,
} from "../lib/tequilitros/quote-document";

// ---------------------------------------------------------------------------
// Mínimo de 40 personas en Barra Libre (D-11)
// ---------------------------------------------------------------------------

test("barra libre cobra mínimo 40 personas aunque se capturen menos", () => {
  assert.equal(MIN_BARRA_LIBRE_GUESTS, 40);
  assert.equal(billedGuestCount("libre", 35), 40);
  assert.equal(billedGuestCount("libre", 1), 40);
  assert.equal(billedGuestCount("libre", 40), 40);
  assert.equal(billedGuestCount("libre", 120), 120);
  assert.equal(isMinimumApplied("libre", 35), true);
  assert.equal(isMinimumApplied("libre", 40), false);
});

test("barra a consumo no ajusta asistentes: son referenciales", () => {
  assert.equal(billedGuestCount("consumo", 35), 35);
  assert.equal(isMinimumApplied("consumo", 35), false);
});

// ---------------------------------------------------------------------------
// Cálculo único de importes
// ---------------------------------------------------------------------------

test("ejemplo Atolinga: 35 capturados se cobran como 40 (total $4,100)", () => {
  const amounts = computeQuoteAmounts({
    modality: "libre",
    guestCount: 35,
    durationHours: 4,
    viaticosCost: 500,
  });
  assert.equal(amounts.billedGuests, 40);
  assert.equal(amounts.minimumApplied, true);
  assert.equal(amounts.baseAmount, 3600);
  assert.equal(amounts.extraHoursCost, 0);
  assert.equal(amounts.totalAmount, 4100);
  assert.equal(amounts.depositRequired, 2050);
  assert.equal(amounts.balanceRemaining, 2050);
});

test("barra libre con horas extra cobra $20 por persona por hora sobre el aforo facturado", () => {
  const amounts = computeQuoteAmounts({
    modality: "libre",
    guestCount: 50,
    durationHours: 6,
    viaticosCost: 0,
  });
  assert.equal(amounts.extraHours, 2);
  assert.equal(amounts.extraHoursCost, 2000);
  assert.equal(amounts.baseAmount, 4500);
  assert.equal(amounts.totalAmount, 6500);
  assert.equal(amounts.depositRequired, 3250);
  assert.equal(amounts.balanceRemaining, 3250);
});

test("barra a consumo: apartar es 100% de horas + viáticos, sin saldo fijo", () => {
  const amounts = computeQuoteAmounts({
    modality: "consumo",
    guestCount: 35,
    durationHours: 4,
    viaticosCost: 500,
  });
  assert.equal(amounts.baseAmount, 1000);
  assert.equal(amounts.totalAmount, 1500);
  assert.equal(amounts.depositRequired, 1500);
  assert.equal(amounts.balanceRemaining, 0);
});

// ---------------------------------------------------------------------------
// Total en letra
// ---------------------------------------------------------------------------

test("total en letra en formato de cheque mexicano", () => {
  assert.equal(amountInWords(0), "CERO PESOS 00/100 M.N.");
  assert.equal(amountInWords(1), "UN PESO 00/100 M.N.");
  assert.equal(amountInWords(90), "NOVENTA PESOS 00/100 M.N.");
  assert.equal(amountInWords(100), "CIEN PESOS 00/100 M.N.");
  assert.equal(amountInWords(500), "QUINIENTOS PESOS 00/100 M.N.");
  assert.equal(amountInWords(3650), "TRES MIL SEISCIENTOS CINCUENTA PESOS 00/100 M.N.");
  assert.equal(amountInWords(4100), "CUATRO MIL CIEN PESOS 00/100 M.N.");
  assert.equal(amountInWords(2050.5), "DOS MIL CINCUENTA PESOS 50/100 M.N.");
  assert.equal(amountInWords(21000), "VEINTIÚN MIL PESOS 00/100 M.N.");
  assert.equal(amountInWords(1000000), "UN MILLÓN DE PESOS 00/100 M.N.");
  assert.equal(amountInWords(1500000), "UN MILLÓN QUINIENTOS MIL PESOS 00/100 M.N.");
});

// ---------------------------------------------------------------------------
// Zona limpia, vigencia y datos bancarios (D-4, D-5)
// ---------------------------------------------------------------------------

test("la etiqueta de zona se imprime sin el precio entre paréntesis", () => {
  assert.equal(
    cleanZoneLabel("Tlaltenango, Jerez, Santa María ($500)"),
    "Tlaltenango, Jerez, Santa María",
  );
  assert.equal(cleanZoneLabel("Otra localidad (por calcular)"), "Otra localidad");
  assert.equal(cleanZoneLabel("Colotlán y alrededores cercanos"), "Colotlán y alrededores cercanos");
});

test("la vigencia impresa es de 15 días desde la emisión", () => {
  assert.equal(QUOTE_VALIDITY_DAYS, 15);
  const issue = new Date("2026-12-20T12:00:00.000Z");
  assert.equal(quoteValidityDate(issue).toISOString(), "2027-01-04T12:00:00.000Z");
  assert.equal(formatBusinessDate(issue), "20 de diciembre de 2026");
  assert.equal(formatBusinessDate(quoteValidityDate(issue)), "4 de enero de 2027");
});

test("los datos bancarios impresos son los autorizados por Adan", () => {
  assert.equal(BANK_PAYMENT_INFO.clabe, "722969010766627495");
  assert.equal(BANK_PAYMENT_INFO.beneficiary, "Jose Adan Sanchez Jimenez");
  assert.equal(BANK_PAYMENT_INFO.institution, "Mercado Pago W");
  assert.equal(BANK_PAYMENT_INFO.dimoPhone, "3342072444");
});

// ---------------------------------------------------------------------------
// Horario del evento
// ---------------------------------------------------------------------------

test("horario de la referencia: 22:00 por 4 horas termina 2:00 a. m. del día siguiente", () => {
  assert.equal(formatTimeOfDay(22 * 60), "10:00 p. m.");
  assert.equal(formatTimeOfDay(2 * 60), "2:00 a. m.");
  assert.equal(formatTimeOfDay(0), "12:00 a. m.");
  assert.equal(formatTimeOfDay(12 * 60), "12:00 p. m.");

  const schedule = buildSchedule("2026-12-27T12:00:00.000Z", "22:00", 4);
  assert.ok(schedule);
  assert.equal(schedule.startLabel, "10:00 p. m.");
  assert.equal(schedule.endLabel, "2:00 a. m.");
  assert.equal(schedule.crossesMidnight, true);
  assert.equal(schedule.endDateISO.slice(0, 10), "2026-12-28");
});

test("sin hora de inicio capturada no se inventa horario", () => {
  assert.equal(buildSchedule("2026-12-27T12:00:00.000Z", null, 4), null);
  assert.equal(buildSchedule("2026-12-27T12:00:00.000Z", undefined, 4), null);
  assert.equal(buildSchedule("2026-12-27T12:00:00.000Z", "25:00", 4), null);
});

// ---------------------------------------------------------------------------
// Desglose y cláusulas del formato base
// ---------------------------------------------------------------------------

function atolingaFacts(): QuoteDocumentFacts {
  const amounts = computeQuoteAmounts({
    modality: "libre",
    guestCount: 35,
    durationHours: 4,
    viaticosCost: 500,
  });
  const schedule = buildSchedule("2026-12-27T12:00:00.000Z", "22:00", 4);
  return {
    modality: "libre",
    billedGuests: amounts.billedGuests,
    minimumApplied: amounts.minimumApplied,
    durationHours: 4,
    baseAmount: amounts.baseAmount,
    extraHours: amounts.extraHours,
    extraHoursCost: amounts.extraHoursCost,
    viaticosCost: 500,
    viaticosZone: "Tlaltenango, Jerez, Santa María",
    totalAmount: amounts.totalAmount,
    depositRequired: amounts.depositRequired,
    balanceRemaining: amounts.balanceRemaining,
    eventDateLong: "27 de diciembre de 2026",
    schedule,
    scheduleEndDateLong: "28 de diciembre de 2026",
  };
}

test("el desglose en párrafo suma el total y menciona el mínimo aplicado", () => {
  const text = buildBreakdownText(atolingaFacts());
  assert.match(text, /40 personas × \$90 MXN = \$3,600 MXN/);
  assert.match(text, /más \$500 MXN de viáticos\. Total: \$4,100 MXN/);
  assert.match(text, /mínimo de 40 personas/);
});

test("las 11 cláusulas del formato base se parametrizan con la cotización", () => {
  const terms = buildQuoteTerms(atolingaFacts());
  assert.equal(terms.length, 11);
  assert.equal(terms[0].title, "Reservación y anticipo");
  assert.match(terms[0].body, /50% del total cotizado \(\$2,050 MXN\)/);
  assert.equal(terms[3].title, "Número de invitados");
  assert.match(terms[3].body, /calculada para 40 personas/);
  assert.equal(terms[4].title, "Duración del servicio");
  assert.match(terms[4].body, /de las 10:00 p\. m\. del 27 de diciembre de 2026 a las 2:00 a\. m\. del 28 de diciembre de 2026/);
  assert.match(terms[4].body, /equivalente a \$800 MXN por hora para 40 invitados/);
  assert.equal(terms[10].title, "Aceptación");
});

test("en consumo la cláusula 1 congela con el 100% de horas + viáticos", () => {
  const amounts = computeQuoteAmounts({
    modality: "consumo",
    guestCount: 80,
    durationHours: 5,
    viaticosCost: 800,
  });
  const terms = buildQuoteTerms({
    modality: "consumo",
    billedGuests: amounts.billedGuests,
    minimumApplied: false,
    durationHours: 5,
    baseAmount: amounts.baseAmount,
    extraHours: 0,
    extraHoursCost: 0,
    viaticosCost: 800,
    viaticosZone: "Zacatecas Capital, Fresnillo",
    totalAmount: amounts.totalAmount,
    depositRequired: amounts.depositRequired,
    balanceRemaining: 0,
    eventDateLong: "10 de enero de 2027",
    schedule: null,
    scheduleEndDateLong: null,
  });
  assert.match(terms[0].body, /100% de las horas de atención y los viáticos \(\$2,050 MXN\)/);
});
