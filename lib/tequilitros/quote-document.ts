/**
 * Lógica pura del documento de cotización Tequilitros (PDF).
 *
 * Aquí viven las reglas que el generador de PDF, el cotizador interno
 * (cliente y servidor) y la calculadora pública deben compartir:
 * - Mínimo de 40 personas en Barra Libre (decisión D-11, 2026-12-20).
 * - Vigencia impresa de 15 días para confirmar (decisión D-5).
 * - Datos bancarios del anticipo que se imprimen en el PDF (decisión D-4).
 * - Precios sin IVA; con factura es más IVA (decisión D-6).
 * - Total en letra, horario del evento y las 11 cláusulas del formato
 *   base aprobado por Adan (cotización real de Atolinga, 27/12/2026).
 *
 * Sin cambios de precios: $90/persona, $20 hora extra por persona,
 * $250/hora de atención a consumo y el blanco a consumo se queda en
 * $350 (decisión D-2, vive en CONSUMO_PRICES_CATALOG).
 */

export const MIN_BARRA_LIBRE_GUESTS = 40;
export const QUOTE_VALIDITY_DAYS = 15;
export const PRICE_PER_GUEST = 90;
export const EXTRA_HOUR_PER_GUEST = 20;
export const ATENCION_POR_HORA = 250;

/** Datos bancarios EXACTOS que se imprimen en el recuadro de pago (D-4). */
export const BANK_PAYMENT_INFO = {
  clabe: "722969010766627495",
  beneficiary: "Jose Adan Sanchez Jimenez",
  institution: "Mercado Pago W",
  dimoPhone: "3342072444",
} as const;

/** Nota de IVA que se imprime en el documento (D-6). */
export const IVA_NOTE =
  "Precios sin IVA. Si requieres factura, es más IVA sobre el total.";

/**
 * Menú oficial de la Barra Libre: las 11 bebidas del formato base
 * aprobado (en el orden en que aparecen en la referencia).
 */
export const BARRA_LIBRE_MENU = [
  "Vampiro",
  "Cantarito",
  "Paloma",
  "Tequimiche",
  "Tequimora",
  "Tequimojito",
  "Coscorrón",
  "Charro Negro",
  "Tequimango",
  "Cubas",
  "Aguas minerales preparadas",
] as const;

export type QuoteModality = "libre" | "consumo" | "personalizado";

/**
 * Personas que se cobran. En Barra Libre rige el mínimo de 40 (D-11):
 * si se capturan menos, se cobran 40. En consumo los asistentes son
 * referenciales (se cobra por producto), así que no se ajustan.
 */
export function billedGuestCount(modality: QuoteModality, guestCount: number): number {
  if (modality === "libre") {
    return Math.max(MIN_BARRA_LIBRE_GUESTS, guestCount);
  }
  return guestCount;
}

export function isMinimumApplied(modality: QuoteModality, guestCount: number): boolean {
  return modality === "libre" && guestCount < MIN_BARRA_LIBRE_GUESTS;
}

export interface QuoteAmounts {
  billedGuests: number;
  minimumApplied: boolean;
  pricePerGuest: number;
  extraHours: number;
  extraHoursCost: number;
  /** Barra Libre: servicio base. Consumo: atención por horas. */
  baseAmount: number;
  totalAmount: number;
  depositRequired: number;
  balanceRemaining: number;
}

/**
 * Cálculo único de importes. Lo usan el servidor (actions.ts), el
 * formulario interno (CotizadorForm) y el generador de PDF para que
 * el desglose siempre sume el total.
 */
export function computeQuoteAmounts(input: {
  modality: QuoteModality;
  guestCount: number;
  durationHours: number;
  viaticosCost: number;
}): QuoteAmounts {
  const billedGuests = billedGuestCount(input.modality, input.guestCount);
  const minimumApplied = isMinimumApplied(input.modality, input.guestCount);

  if (input.modality === "consumo") {
    // Barra a Consumo: para apartar se cubre el 100% de las horas de
    // atención + viáticos. El producto se liquida en el evento.
    const baseAmount = input.durationHours * ATENCION_POR_HORA;
    const totalAmount = baseAmount + input.viaticosCost;
    return {
      billedGuests,
      minimumApplied,
      pricePerGuest: 0,
      extraHours: 0,
      extraHoursCost: 0,
      baseAmount,
      totalAmount,
      depositRequired: totalAmount,
      balanceRemaining: 0,
    };
  }

  const pricePerGuest = PRICE_PER_GUEST;
  const extraHours = Math.max(0, input.durationHours - 4);
  const extraHoursCost = extraHours * (billedGuests * EXTRA_HOUR_PER_GUEST);
  const baseAmount = billedGuests * pricePerGuest;
  const totalAmount = baseAmount + extraHoursCost + input.viaticosCost;
  const depositRequired = Math.round(totalAmount * 0.5);

  return {
    billedGuests,
    minimumApplied,
    pricePerGuest,
    extraHours,
    extraHoursCost,
    baseAmount,
    totalAmount,
    depositRequired,
    balanceRemaining: totalAmount - depositRequired,
  };
}

/** "Tlaltenango, Jerez, Santa María ($500)" → "Tlaltenango, Jerez, Santa María". */
export function cleanZoneLabel(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

export function formatMoney(amount: number): string {
  return `$${amount.toLocaleString("es-MX")} MXN`;
}

/** Fecha larga en español sin día de la semana: "27 de diciembre de 2026". */
export function formatLongDate(date: Date): string {
  return date.toLocaleDateString("es-MX", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Fecha larga en la zona del negocio (emisión y vigencia del documento):
 * "20 de diciembre de 2026". Zona explícita, como exige la regla del repo.
 */
export function formatBusinessDate(date: Date): string {
  return date.toLocaleDateString("es-MX", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "America/Mexico_City",
  });
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/** Fecha hasta la que vale la cotización: emisión + 15 días (D-5). */
export function quoteValidityDate(issueDate: Date): Date {
  return addDays(issueDate, QUOTE_VALIDITY_DAYS);
}

// ---------------------------------------------------------------------------
// Total en letra (español, formato de cheque mexicano: "PESOS 00/100 M.N.")
// ---------------------------------------------------------------------------

const UNITS = ["", "UN", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE"];
const TEENS = [
  "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE", "QUINCE",
  "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE",
];
const TWENTIES = [
  "VEINTE", "VEINTIÚN", "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO",
  "VEINTICINCO", "VEINTISÉIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE",
];
const TENS = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const HUNDREDS = [
  "", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS",
  "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS",
];

function under100(n: number): string {
  if (n < 10) return UNITS[n];
  if (n < 20) return TEENS[n - 10];
  if (n < 30) return TWENTIES[n - 20];
  const tens = Math.floor(n / 10);
  const units = n % 10;
  return units === 0 ? TENS[tens] : `${TENS[tens]} Y ${UNITS[units]}`;
}

function under1000(n: number): string {
  if (n < 100) return under100(n);
  if (n === 100) return "CIEN";
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return rest === 0 ? HUNDREDS[hundreds] : `${HUNDREDS[hundreds]} ${under100(rest)}`;
}

function numberInWords(n: number): string {
  if (n === 0) return "CERO";
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  const parts: string[] = [];
  if (millions > 0) parts.push(millions === 1 ? "UN MILLÓN" : `${under1000(millions)} MILLONES`);
  if (thousands > 0) parts.push(thousands === 1 ? "MIL" : `${under1000(thousands)} MIL`);
  if (rest > 0) parts.push(under1000(rest));
  return parts.join(" ");
}

/** 4100 → "CUATRO MIL CIEN PESOS 00/100 M.N." */
export function amountInWords(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  const integer = Math.floor(rounded);
  const cents = Math.round((rounded - integer) * 100);
  const centsText = String(cents).padStart(2, "0");
  const words = numberInWords(integer);
  if (integer >= 1_000_000 && integer % 1_000_000 === 0) {
    return `${words} DE PESOS ${centsText}/100 M.N.`;
  }
  const noun = integer === 1 ? "PESO" : "PESOS";
  return `${words} ${noun} ${centsText}/100 M.N.`;
}

// ---------------------------------------------------------------------------
// Horario del evento
// ---------------------------------------------------------------------------

/** Minutos del día → "10:00 p. m." / "2:00 a. m." (formato de la referencia). */
export function formatTimeOfDay(minutesOfDay: number): string {
  const normalized = ((minutesOfDay % 1440) + 1440) % 1440;
  const h24 = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  const suffix = h24 < 12 ? "a. m." : "p. m.";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

export interface EventSchedule {
  startLabel: string;
  endLabel: string;
  crossesMidnight: boolean;
  /** ISO de la fecha en que termina el servicio (día siguiente si cruza medianoche). */
  endDateISO: string;
}

/**
 * Construye el horario a partir de la hora de inicio ("HH:MM", 24 h) y la
 * duración. Devuelve null si no se capturó hora de inicio.
 */
export function buildSchedule(
  eventDateISO: string,
  startTime: string | null | undefined,
  durationHours: number,
): EventSchedule | null {
  if (!startTime) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(startTime.trim());
  if (!match) return null;
  const startMinutes = Number(match[1]) * 60 + Number(match[2]);
  if (startMinutes >= 1440) return null;

  const endMinutes = startMinutes + durationHours * 60;
  const crossesMidnight = endMinutes >= 1440;
  const extraDays = Math.floor(endMinutes / 1440);
  const base = new Date(eventDateISO);
  const endDate = new Date(base.getTime() + extraDays * 86_400_000);

  return {
    startLabel: formatTimeOfDay(startMinutes),
    endLabel: formatTimeOfDay(endMinutes),
    crossesMidnight,
    endDateISO: endDate.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Desglose en párrafo y términos (redacción del formato base aprobado)
// ---------------------------------------------------------------------------

export interface QuoteDocumentFacts {
  modality: QuoteModality;
  billedGuests: number;
  minimumApplied: boolean;
  durationHours: number;
  baseAmount: number;
  extraHours: number;
  extraHoursCost: number;
  viaticosCost: number;
  viaticosZone: string; // etiqueta limpia, sin el precio entre paréntesis
  totalAmount: number;
  depositRequired: number;
  balanceRemaining: number;
  eventDateLong: string;
  schedule: EventSchedule | null;
  scheduleEndDateLong: string | null;
}

/** Párrafo "Desglose de la cotización" del formato base. */
export function buildBreakdownText(facts: QuoteDocumentFacts): string {
  if (facts.modality === "consumo") {
    return (
      `Atención de barra: ${facts.durationHours} horas × $250 MXN = ${formatMoney(facts.baseAmount)}, ` +
      `más ${formatMoney(facts.viaticosCost)} de viáticos. Total fijo: ${formatMoney(facts.totalAmount)}. ` +
      `El producto consumido se liquida al concluir el evento conforme al tarifario oficial.`
    );
  }

  let text =
    `Servicio de ${facts.durationHours} horas: ${facts.billedGuests} personas × $90 MXN = ` +
    `${formatMoney(facts.baseAmount)}`;
  if (facts.extraHours > 0) {
    text +=
      `, más ${facts.extraHours} hora${facts.extraHours > 1 ? "s" : ""} extra ` +
      `(${formatMoney(facts.extraHoursCost)})`;
  }
  text += `, más ${formatMoney(facts.viaticosCost)} de viáticos. Total: ${formatMoney(facts.totalAmount)}.`;
  if (facts.minimumApplied) {
    text += " Se aplicó el mínimo de 40 personas de la modalidad Barra Libre.";
  }
  return text;
}

export interface QuoteTerm {
  title: string;
  body: string;
}

/**
 * Las 11 cláusulas del formato base aprobado, parametrizadas con los
 * datos de la cotización (invitados, duración, horario, viáticos).
 */
export function buildQuoteTerms(facts: QuoteDocumentFacts): QuoteTerm[] {
  const isConsumo = facts.modality === "consumo";

  const clause1 = isConsumo
    ? `Para reservar la fecha se requiere cubrir el 100% de las horas de atención y los viáticos (${formatMoney(facts.depositRequired)}). El producto consumido se liquida al concluir el evento. La fecha se considerará apartada únicamente después de recibir el pago correspondiente.`
    : `Para reservar la fecha se requiere un anticipo equivalente al 50% del total cotizado (${formatMoney(facts.depositRequired)}). La fecha se considerará apartada únicamente después de recibir el pago correspondiente.`;

  const clause2 = isConsumo
    ? "El consumo de producto se contabiliza durante el evento y su saldo deberá liquidarse una vez que termine el evento."
    : `El saldo restante (${formatMoney(facts.balanceRemaining)}) deberá liquidarse una vez que termine el evento.`;

  const clause4 = isConsumo
    ? `La cotización estima ${facts.billedGuests} asistentes como referencia para preparar la barra. El producto se cobra únicamente por lo consumido; cualquier modificación del estimado deberá notificarse previamente.`
    : `La cotización está calculada para ${facts.billedGuests} personas${facts.minimumApplied ? " (mínimo de 40 personas de la modalidad Barra Libre)" : ""}. Cualquier modificación deberá notificarse previamente y podrá generar un ajuste en precio y cantidades de producto.`;

  const schedulePhrase = facts.schedule
    ? `de las ${facts.schedule.startLabel} del ${facts.eventDateLong} a las ${facts.schedule.endLabel} del ${facts.scheduleEndDateLong ?? facts.eventDateLong}`
    : "en el horario acordado con el cliente";
  const extraRate = isConsumo
    ? "La tarifa por hora adicional de atención es de $250 MXN por hora."
    : `La tarifa por hora adicional es de $20 MXN por persona, equivalente a ${formatMoney(facts.billedGuests * EXTRA_HOUR_PER_GUEST)} por hora para ${facts.billedGuests} invitados.`;
  const clause5 =
    `La duración contratada es de ${facts.durationHours} horas, ${schedulePhrase}. ` +
    `Cualquier extensión deberá solicitarse y autorizarse antes de concluir el horario contratado. ${extraRate}`;

  const clause6 =
    facts.viaticosCost > 0
      ? `La cotización contempla ${formatMoney(facts.viaticosCost)} por viáticos (${facts.viaticosZone}). Cualquier cambio de ubicación podrá ocasionar un ajuste en este importe.`
      : `La cotización no contempla viáticos por tratarse de la zona local (${facts.viaticosZone}). Cualquier cambio de ubicación podrá ocasionar un ajuste en este importe.`;

  const clause7 = isConsumo
    ? "Incluye personal de preparación/bartenders, mobiliario de barra, mezcladores, hielo, vasos e insumos; el producto (bebidas) se cobra por consumo conforme al tarifario oficial. No incluye meseros, servicio en mesas ni distribución de bebidas entre los invitados."
    : "Incluye personal de preparación/bartenders, las bebidas del menú de barra libre, mezcladores, hielo, vasos e insumos. No incluye meseros, servicio en mesas ni distribución de bebidas entre los invitados.";

  return [
    { title: "Reservación y anticipo", body: clause1 },
    { title: "Liquidación", body: clause2 },
    {
      title: "Cancelaciones",
      body: "El anticipo no es reembolsable en caso de cancelación por parte del cliente. Cualquier cambio de fecha estará sujeto a disponibilidad y deberá solicitarse con anticipación.",
    },
    { title: "Número de invitados", body: clause4 },
    { title: "Duración del servicio", body: clause5 },
    { title: "Viáticos", body: clause6 },
    { title: "Alcance del servicio", body: clause7 },
    {
      title: "Espacio y condiciones de trabajo",
      body: "El cliente deberá proporcionar un espacio adecuado, seguro y accesible para instalar y operar la barra, así como acceso a energía eléctrica y agua cuando sean necesarios.",
    },
    {
      title: "Daños al equipo",
      body: "Cualquier daño, pérdida o afectación al mobiliario, utensilios o equipo de Tequilitros ocasionado por el cliente, sus invitados o terceros deberá ser cubierto por el contratante.",
    },
    {
      title: "Disponibilidad de productos",
      body: "Las marcas, sabores o presentaciones podrán sustituirse por opciones equivalentes cuando exista falta de disponibilidad, procurando mantener la calidad y características del servicio.",
    },
    {
      title: "Aceptación",
      body: "El pago del anticipo confirma que el cliente conoce y acepta la cotización, el alcance del servicio y estos términos y condiciones.",
    },
  ];
}
