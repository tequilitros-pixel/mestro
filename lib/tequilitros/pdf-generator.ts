import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import {
  OFFICIAL_WHATSAPP_DISPLAY,
  OFFICIAL_CONTRACT_CLAUSES,
  CONSUMO_PRICES_CATALOG,
  type TequilitrosQuoteMetadata,
} from "./quote-types";
import {
  BANK_PAYMENT_INFO,
  BARRA_LIBRE_MENU,
  IVA_NOTE,
  QUOTE_VALIDITY_DAYS,
  amountInWords,
  buildBreakdownText,
  buildQuoteTerms,
  buildSchedule,
  cleanZoneLabel,
  formatBusinessDate,
  formatLongDate,
  formatMoney,
  isMinimumApplied,
  quoteValidityDate,
  type QuoteDocumentFacts,
} from "./quote-document";

export interface QuotePdfData {
  code: string;
  clientName: string;
  clientPhone?: string | null;
  clientEmail?: string | null;
  location: string;
  eventDate: string;
  guestCount: number;
  saleAmount: number;
  documentType: "QUOTE" | "CONTRACT";
  metadata: TequilitrosQuoteMetadata;
  /** Hora de inicio del servicio en formato "HH:MM" (24 h), si se capturó. */
  startTime?: string | null;
  /** Personas capturadas antes de aplicar el mínimo de 40 (solo informativo). */
  requestedGuestCount?: number;
}

// ---------------------------------------------------------------------------
// Utilidades de dibujo (pdf-lib + fuentes estándar = alfabeto WinAnsi)
// ---------------------------------------------------------------------------

const WINANSI_EXTRA = new Set([
  0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac, 0x2122,
]);

/** Evita que un emoji o símbolo en el nombre/lugar tumbe la generación (B-5). */
function sanitizePdfText(text: string): string {
  return Array.from(text)
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRA.has(cp);
    })
    .join("");
}

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const TOP_Y = PAGE_HEIGHT - 44;
const BOTTOM_Y = 58;

const COLORS = {
  brandOrange: rgb(0.88, 0.53, 0.21),
  dark: rgb(0.15, 0.18, 0.22),
  medium: rgb(0.4, 0.45, 0.5),
  lightBg: rgb(0.96, 0.96, 0.97),
  lightBorder: rgb(0.85, 0.87, 0.9),
  green: rgb(0.08, 0.6, 0.35),
  greenBg: rgb(0.93, 0.98, 0.95),
  bannerBg: rgb(0.98, 0.93, 0.87),
  contractPurple: rgb(0.5, 0.2, 0.7),
};

interface Flow {
  doc: PDFDocument;
  page: PDFPage;
  y: number;
  regular: PDFFont;
  bold: PDFFont;
}

function addPage(flow: Flow): void {
  flow.page = flow.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  flow.y = TOP_Y;
}

function ensureSpace(flow: Flow, height: number): void {
  if (flow.y - height < BOTTOM_Y) addPage(flow);
}

function textWidth(flow: Flow, text: string, font: PDFFont, size: number): number {
  return font.widthOfTextAtSize(sanitizePdfText(text), size);
}

function drawText(
  flow: Flow,
  text: string,
  opts: { x?: number; size: number; font?: PDFFont; color?: RGB; align?: "left" | "right" | "center" },
): void {
  const font = opts.font ?? flow.regular;
  const clean = sanitizePdfText(text);
  let x = opts.x ?? MARGIN;
  if (opts.align === "right") x = PAGE_WIDTH - MARGIN - font.widthOfTextAtSize(clean, opts.size);
  if (opts.align === "center") x = MARGIN + (CONTENT_WIDTH - font.widthOfTextAtSize(clean, opts.size)) / 2;
  flow.page.drawText(clean, { x, y: flow.y, size: opts.size, font, color: opts.color ?? COLORS.dark });
}

/** Dibuja una línea de texto y baja el cursor. */
function line(
  flow: Flow,
  text: string,
  opts: { size: number; font?: PDFFont; color?: RGB; x?: number; align?: "left" | "right" | "center"; lineHeight?: number },
): void {
  ensureSpace(flow, opts.lineHeight ?? opts.size * 1.35);
  drawText(flow, text, opts);
  flow.y -= opts.lineHeight ?? opts.size * 1.35;
}

function wrapLines(flow: Flow, text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = sanitizePdfText(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(test, size) > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Párrafo con ajuste de línea; devuelve nada, avanza el cursor. */
function paragraph(
  flow: Flow,
  text: string,
  opts: { size?: number; font?: PDFFont; color?: RGB; lineHeight?: number; x?: number; maxWidth?: number } = {},
): void {
  const size = opts.size ?? 9.5;
  const font = opts.font ?? flow.regular;
  const lineHeight = opts.lineHeight ?? size * 1.45;
  const maxWidth = opts.maxWidth ?? CONTENT_WIDTH - ((opts.x ?? MARGIN) - MARGIN);
  for (const wrapped of wrapLines(flow, text, font, size, maxWidth)) {
    ensureSpace(flow, lineHeight);
    flow.page.drawText(wrapped, {
      x: opts.x ?? MARGIN,
      y: flow.y,
      size,
      font,
      color: opts.color ?? COLORS.dark,
    });
    flow.y -= lineHeight;
  }
}

function gap(flow: Flow, height: number): void {
  flow.y -= height;
}

function sectionHeading(flow: Flow, text: string): void {
  ensureSpace(flow, 26);
  gap(flow, 4);
  line(flow, text.toUpperCase(), { size: 10.5, font: flow.bold, color: COLORS.brandOrange, lineHeight: 14 });
  gap(flow, 2);
}

function drawRule(flow: Flow, color: RGB = COLORS.lightBorder, thickness = 1): void {
  flow.page.drawLine({
    start: { x: MARGIN, y: flow.y },
    end: { x: PAGE_WIDTH - MARGIN, y: flow.y },
    thickness,
    color,
  });
}

// ---------------------------------------------------------------------------
// Generador principal
// ---------------------------------------------------------------------------

export async function generateTequilitrosPdfBlob(data: QuotePdfData): Promise<Blob> {
  const doc = await PDFDocument.create();
  const flow: Flow = {
    doc,
    page: doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]),
    y: TOP_Y,
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };

  const { metadata } = data;
  const isContract = data.documentType === "CONTRACT" || metadata.isContractConfirmed;
  const isConsumo = metadata.modality === "consumo";

  const eventDate = new Date(data.eventDate);
  const issueDate = new Date();
  const formattedEventDate = formatLongDate(eventDate);
  const formattedIssueDate = formatBusinessDate(issueDate);
  const validityDate = quoteValidityDate(issueDate);
  const formattedValidityDate = formatBusinessDate(validityDate);

  const schedule = buildSchedule(data.eventDate, data.startTime, metadata.durationHours);
  const zoneClean = cleanZoneLabel(metadata.viaticosZone);
  const requestedGuests = data.requestedGuestCount ?? data.guestCount;
  const minimumApplied = isMinimumApplied(metadata.modality, requestedGuests);

  const baseAmount = isConsumo
    ? metadata.durationHours * 250
    : data.guestCount * metadata.pricePerGuest;
  const totalAmount = data.saleAmount;
  const depositRequired = isConsumo
    ? totalAmount
    : metadata.depositRequired || Math.round(totalAmount * 0.5);
  const depositPaid = metadata.depositPaid;
  const balanceRemaining = isConsumo ? 0 : totalAmount - (depositPaid ?? depositRequired);

  const facts: QuoteDocumentFacts = {
    modality: metadata.modality,
    billedGuests: data.guestCount,
    minimumApplied,
    durationHours: metadata.durationHours,
    baseAmount,
    extraHours: metadata.extraHours,
    extraHoursCost: metadata.extraHoursCost,
    viaticosCost: metadata.viaticosCost,
    viaticosZone: zoneClean,
    totalAmount,
    depositRequired,
    balanceRemaining: isConsumo ? 0 : totalAmount - depositRequired,
    eventDateLong: formattedEventDate,
    schedule,
    scheduleEndDateLong: schedule ? formatLongDate(new Date(schedule.endDateISO)) : null,
  };

  // ------------------------------------------------------------- Encabezado
  drawText(flow, "TEQUILITROS", { size: 23, font: flow.bold, color: COLORS.brandOrange });
  const docTitle = isContract ? "CONTRATO Y RECIBO OFICIAL" : "COTIZACIÓN DE SERVICIO";
  drawText(flow, docTitle, {
    size: 11.5,
    font: flow.bold,
    color: isContract ? COLORS.contractPurple : COLORS.brandOrange,
    align: "right",
  });
  flow.y -= 15;
  drawText(flow, "BARRAS MÓVILES & EVENTOS", { size: 9, font: flow.bold, color: COLORS.dark });
  const folioText = `Folio: ${isContract ? metadata.contractFolio || data.code : data.code}`;
  drawText(flow, folioText, { size: 10.5, font: flow.bold, color: COLORS.dark, align: "right" });
  flow.y -= 12;
  drawText(flow, `Destiladora del Norte · WhatsApp Oficial: ${OFFICIAL_WHATSAPP_DISPLAY}`, {
    size: 8.5,
    color: COLORS.medium,
  });
  drawText(flow, `Fecha de emisión: ${formattedIssueDate}`, {
    size: 8.5,
    color: COLORS.medium,
    align: "right",
  });
  flow.y -= 12;
  if (!isContract) {
    drawText(
      flow,
      `Vigencia: ${QUOTE_VALIDITY_DAYS} días para confirmar (válida hasta el ${formattedValidityDate})`,
      { size: 8.5, font: flow.bold, color: COLORS.dark, align: "right" },
    );
    flow.y -= 4;
  }
  flow.y -= 6;
  drawRule(flow, COLORS.brandOrange, 1.5);
  flow.y -= 20;

  // ------------------------------------------------- Título y datos base
  line(flow, isConsumo ? "Barra a consumo para evento" : "Barra libre para evento", {
    size: 15,
    font: flow.bold,
    color: COLORS.dark,
    lineHeight: 19,
  });
  line(
    flow,
    `${formattedEventDate} · ${data.guestCount} invitados · ${data.location}`,
    { size: 9.5, color: COLORS.medium, lineHeight: 13 },
  );
  line(flow, `Tipo de evento: ${metadata.eventType}`, { size: 9, color: COLORS.medium, lineHeight: 12 });
  gap(flow, 2);
  line(flow, "Datos del cliente", { size: 8, font: flow.bold, color: COLORS.medium, lineHeight: 10 });
  line(
    flow,
    `${data.clientName} · Tel: ${data.clientPhone || "No especificado"}${metadata.clientEmail ? ` · ${metadata.clientEmail}` : ""}`,
    { size: 10, font: flow.bold, color: COLORS.dark, lineHeight: 13 },
  );
  line(flow, `Atendido por: ${metadata.creatorName} (${metadata.branchName || "Sucursal"})`, {
    size: 8.5,
    color: COLORS.medium,
    lineHeight: 11,
  });
  gap(flow, 8);

  // ------------------------------------------------------------- Ficha
  drawEventSheet(flow, {
    fecha: formattedEventDate,
    horario: schedule ? `${schedule.startLabel} a ${schedule.endLabel}` : "A acordar con el cliente",
    lugar: data.location,
    invitados: `${data.guestCount} personas`,
    invitadosNota: minimumApplied ? "Se aplicó el mínimo de 40 personas" : null,
    duracion: `${metadata.durationHours} horas`,
    viaticos: formatMoney(metadata.viaticosCost),
  });

  // ---------------------------------------------------------- Propuesta
  sectionHeading(flow, "Propuesta de servicio");
  line(flow, isConsumo ? "BARRA A CONSUMO" : "BARRA LIBRE", {
    size: 15,
    font: flow.bold,
    color: COLORS.dark,
    lineHeight: 18,
  });
  line(flow, formatMoney(totalAmount), { size: 28, font: flow.bold, color: COLORS.brandOrange, lineHeight: 32 });
  const parts: string[] = isConsumo
    ? [`${formatMoney(baseAmount)} atención`, `${formatMoney(metadata.viaticosCost)} viáticos`]
    : [
        `${formatMoney(baseAmount)} servicio`,
        ...(metadata.extraHoursCost > 0 ? [`${formatMoney(metadata.extraHoursCost)} horas extra`] : []),
        `${formatMoney(metadata.viaticosCost)} viáticos`,
      ];
  line(flow, parts.join(" + "), { size: 9.5, color: COLORS.medium, lineHeight: 13 });
  paragraph(flow, `Total en letra: ${amountInWords(totalAmount)}`, {
    size: 9,
    font: flow.bold,
    color: COLORS.dark,
    lineHeight: 12,
  });
  line(flow, "Con El Colotlense, el destilado de agave de la casa · Destiladora del Norte", {
    size: 9,
    font: flow.bold,
    color: COLORS.brandOrange,
    lineHeight: 12,
  });
  line(flow, IVA_NOTE, { size: 8.5, color: COLORS.medium, lineHeight: 11 });
  gap(flow, 4);

  // ------------------------------------------- Desglose y alcance
  sectionHeading(flow, "Desglose de la cotización");
  paragraph(flow, buildBreakdownText(facts), { size: 9.5, lineHeight: 13.5 });
  gap(flow, 4);
  line(flow, "ALCANCE DEL SERVICIO", { size: 9, font: flow.bold, color: COLORS.dark, lineHeight: 12 });
  paragraph(
    flow,
    isConsumo
      ? "Incluye bartenders/personal de preparación, mobiliario de barra, mezcladores, hielo, vasos e insumos; el producto se cobra por consumo conforme al tarifario oficial. La atención y entrega de bebidas se realiza directamente en la barra."
      : "Incluye bartenders/personal de preparación, las bebidas del menú, mezcladores, hielo, vasos e insumos. La atención y entrega de bebidas se realiza directamente en la barra.",
    { size: 9.5, lineHeight: 13.5 },
  );
  gap(flow, 6);

  // ------------------------------------------------------------- Banner
  ensureSpace(flow, 52);
  const bannerTop = flow.y + 10;
  flow.page.drawRectangle({
    x: MARGIN,
    y: bannerTop - 46,
    width: CONTENT_WIDTH,
    height: 46,
    color: COLORS.bannerBg,
  });
  flow.y = bannerTop - 14;
  drawText(flow, "INCLUYE TODO LO NECESARIO PARA LA PREPARACIÓN DE BEBIDAS EN BARRA", {
    size: 9.5,
    font: flow.bold,
    color: COLORS.dark,
    align: "center",
  });
  flow.y -= 13;
  drawText(flow, "Servicio exclusivamente de preparación. No incluye meseros ni distribución en mesas.", {
    size: 8.5,
    color: COLORS.medium,
    align: "center",
  });
  flow.y -= 11;
  drawText(flow, "TEQUILITROS | Preparación de bebidas en barra", {
    size: 7.5,
    color: COLORS.medium,
    align: "center",
  });
  flow.y = bannerTop - 46 - 8;

  // ------------------------------------------- Menú (libre) o tarifario (consumo)
  if (isConsumo) {
    sectionHeading(flow, "Tarifario oficial por producto (Barra a Consumo)");
    paragraph(flow, "El producto se cobra únicamente por lo consumido, conforme a estos precios oficiales por unidad.", {
      size: 9,
      color: COLORS.medium,
      lineHeight: 12,
    });
    gap(flow, 2);
    const half = Math.ceil(CONSUMO_PRICES_CATALOG.length / 2);
    CONSUMO_PRICES_CATALOG.forEach((item, index) => {
      const isCol2 = index >= half;
      const rowInCol = isCol2 ? index - half : index;
      const itemX = isCol2 ? MARGIN + CONTENT_WIDTH / 2 + 10 : MARGIN;
      const itemY = flow.y - rowInCol * 13;
      flow.page.drawText(sanitizePdfText(`• ${item.item}:`), {
        x: itemX,
        y: itemY,
        size: 7.8,
        font: flow.regular,
        color: COLORS.dark,
      });
      flow.page.drawText(sanitizePdfText(`$${item.price} MXN / ${item.unit}`), {
        x: itemX + 165,
        y: itemY,
        size: 7.8,
        font: flow.bold,
        color: COLORS.dark,
      });
    });
    flow.y -= half * 13 + 6;
  } else {
    sectionHeading(flow, "Menú de Barra Libre");
    line(flow, "Bebidas incluidas en tu evento", { size: 11, font: flow.bold, color: COLORS.dark, lineHeight: 14 });
    paragraph(
      flow,
      `Once opciones incluidas en la barra libre para ${data.guestCount} invitados durante las ${metadata.durationHours} horas contratadas.`,
      { size: 9, color: COLORS.medium, lineHeight: 12 },
    );
    gap(flow, 3);
    const rows = Math.ceil(BARRA_LIBRE_MENU.length / 2);
    ensureSpace(flow, rows * 15 + 16);
    BARRA_LIBRE_MENU.forEach((drink, index) => {
      const isCol2 = index >= rows;
      const rowInCol = isCol2 ? index - rows : index;
      const itemX = isCol2 ? MARGIN + CONTENT_WIDTH / 2 + 10 : MARGIN;
      const itemY = flow.y - rowInCol * 15;
      flow.page.drawText(sanitizePdfText(String(index + 1).padStart(2, "0")), {
        x: itemX,
        y: itemY,
        size: 9.5,
        font: flow.bold,
        color: COLORS.brandOrange,
      });
      flow.page.drawText(sanitizePdfText(drink), {
        x: itemX + 24,
        y: itemY,
        size: 9.5,
        font: flow.regular,
        color: COLORS.dark,
      });
    });
    flow.y -= rows * 15 + 2;
    paragraph(flow, "Todas las bebidas de este menú están incluidas en el servicio de barra libre cotizado.", {
      size: 8.5,
      color: COLORS.medium,
      lineHeight: 11,
    });
  }

  // ------------------------------------------- Pago / comprobante
  if (isContract) {
    drawDepositReceipt(flow, {
      depositPaid: depositPaid ?? depositRequired,
      depositMethod: metadata.depositMethod || "Efectivo en Sucursal",
      depositPaidAt: metadata.depositPaidAt,
      receivedBy: metadata.depositReceivedByName || metadata.creatorName,
      receivedBranch: metadata.depositBranchName || metadata.branchName || "Sucursal",
      totalAmount,
      balanceRemaining,
      isConsumo,
    });
  } else {
    drawPaymentBox(flow, {
      depositRequired,
      balanceRemaining,
      isConsumo,
    });
  }

  // ------------------------------------------------------------- Términos
  if (isContract) {
    sectionHeading(flow, "Términos, condiciones y políticas contractuales");
    for (const clause of OFFICIAL_CONTRACT_CLAUSES) {
      ensureSpace(flow, 30);
      line(flow, clause.title, { size: 9.5, font: flow.bold, color: COLORS.dark, lineHeight: 12 });
      paragraph(flow, clause.body, { size: 8.8, color: COLORS.medium, lineHeight: 12 });
      gap(flow, 5);
    }
  } else {
    sectionHeading(flow, "Términos y condiciones");
    const terms = buildQuoteTerms(facts);
    terms.forEach((term, index) => {
      if (index === 7) {
        ensureSpace(flow, 24);
        gap(flow, 2);
        line(flow, "TÉRMINOS Y CONTRATACIÓN", { size: 10, font: flow.bold, color: COLORS.dark, lineHeight: 13 });
        gap(flow, 2);
      }
      ensureSpace(flow, 30);
      line(flow, `${index + 1}. ${term.title}`, { size: 9.5, font: flow.bold, color: COLORS.dark, lineHeight: 12 });
      paragraph(flow, term.body, { size: 8.8, color: COLORS.medium, lineHeight: 12 });
      gap(flow, 5);
    });
  }

  // ------------------------------------------------------------- Resumen
  ensureSpace(flow, 130);
  gap(flow, 4);
  line(
    flow,
    isContract ? "Resumen del servicio" : isConsumo ? "Resumen de barra a consumo" : "Resumen de barra libre",
    { size: 11, font: flow.bold, color: COLORS.dark, lineHeight: 14 },
  );
  gap(flow, 2);
  const summaryRows: Array<[string, string, boolean?]> = [
    ["Fecha", formattedEventDate],
    ["Lugar", data.location],
    ["Invitados", `${data.guestCount} personas`],
    ["Duración", `${metadata.durationHours} horas`],
    ["Viáticos", formatMoney(metadata.viaticosCost)],
    ["Total", formatMoney(totalAmount), true],
  ];
  for (const [label, value, strong] of summaryRows) {
    ensureSpace(flow, 16);
    drawText(flow, label, { size: 9, font: flow.bold, color: COLORS.medium });
    drawText(flow, value, {
      x: MARGIN + 90,
      size: strong ? 10.5 : 9.5,
      font: flow.bold,
      color: COLORS.dark,
    });
    flow.y -= 6;
    drawRule(flow);
    flow.y -= 9;
  }
  if (schedule) {
    line(flow, `${metadata.durationHours} horas · ${schedule.startLabel} a ${schedule.endLabel}`, {
      size: 9,
      color: COLORS.medium,
      lineHeight: 12,
    });
  }
  if (metadata.specialNotes) {
    paragraph(flow, `Notas: ${metadata.specialNotes}`, { size: 8.5, color: COLORS.medium, lineHeight: 11 });
  }
  gap(flow, 10);

  // ---------------------------------------------------------- Aceptación
  ensureSpace(flow, 80);
  if (isContract) {
    const sigY = flow.y;
    flow.page.drawLine({ start: { x: 70, y: sigY }, end: { x: 230, y: sigY }, thickness: 1, color: rgb(0.7, 0.7, 0.7) });
    flow.page.drawLine({ start: { x: 380, y: sigY }, end: { x: 540, y: sigY }, thickness: 1, color: rgb(0.7, 0.7, 0.7) });
    flow.y = sigY - 12;
    drawText(flow, "TEQUILITROS® EVENTOS", { x: 92, size: 8, font: flow.bold, color: COLORS.dark });
    // Nombre del cliente centrado sobre su línea de firma
    const nameWidth = textWidth(flow, data.clientName, flow.bold, 8);
    flow.page.drawText(sanitizePdfText(data.clientName), {
      x: 460 - nameWidth / 2,
      y: flow.y,
      size: 8,
      font: flow.bold,
      color: COLORS.dark,
    });
    flow.y -= 10;
    drawText(flow, "Prestador del Servicio", { x: 105, size: 7, color: COLORS.medium });
    drawText(flow, "Firma de Conformidad del Cliente", { x: 392, size: 7, color: COLORS.medium });
    flow.y -= 12;
  } else {
    line(flow, "Aceptación del cliente", { size: 11, font: flow.bold, color: COLORS.dark, lineHeight: 14 });
    gap(flow, 22);
    const sigY = flow.y;
    flow.page.drawLine({ start: { x: MARGIN, y: sigY }, end: { x: MARGIN + 240, y: sigY }, thickness: 1, color: rgb(0.7, 0.7, 0.7) });
    flow.page.drawLine({ start: { x: MARGIN + 300, y: sigY }, end: { x: MARGIN + 430, y: sigY }, thickness: 1, color: rgb(0.7, 0.7, 0.7) });
    flow.y = sigY - 12;
    drawText(flow, "Nombre y firma", { x: MARGIN + 70, size: 8, color: COLORS.medium });
    drawText(flow, "Fecha", { x: MARGIN + 345, size: 8, color: COLORS.medium });
    flow.y -= 12;
  }

  // ------------------------------------------------------------- Pie
  const pages = doc.getPages();
  pages.forEach((page, index) => {
    page.drawLine({
      start: { x: MARGIN, y: 44 },
      end: { x: PAGE_WIDTH - MARGIN, y: 44 },
      thickness: 0.75,
      color: COLORS.lightBorder,
    });
    page.drawText(sanitizePdfText(`TEQUILITROS · Barras Móviles & Eventos · WhatsApp ${OFFICIAL_WHATSAPP_DISPLAY}`), {
      x: MARGIN,
      y: 32,
      size: 7.5,
      font: flow.regular,
      color: COLORS.medium,
    });
    const pageLabel = `Página ${index + 1} de ${pages.length}`;
    page.drawText(pageLabel, {
      x: PAGE_WIDTH - MARGIN - flow.regular.widthOfTextAtSize(pageLabel, 7.5),
      y: 32,
      size: 7.5,
      font: flow.regular,
      color: COLORS.medium,
    });
  });

  const pdfBytes = await doc.save();
  // pdf-lib expone una vista que puede estar respaldada por ArrayBufferLike.
  // Crear una copia DOM-compatible evita el conflicto de tipos de TS 5.9 y
  // mantiene el PDF idéntico para descarga, compartir y AirDrop.
  return new Blob([Uint8Array.from(pdfBytes)], { type: "application/pdf" });
}

// ---------------------------------------------------------------------------
// Bloques compuestos
// ---------------------------------------------------------------------------

function drawEventSheet(
  flow: Flow,
  cells: {
    fecha: string;
    horario: string;
    lugar: string;
    invitados: string;
    invitadosNota: string | null;
    duracion: string;
    viaticos: string;
  },
): void {
  const colWidth = CONTENT_WIDTH / 3;
  const rows: Array<Array<{ label: string; value: string; nota?: string | null }>> = [
    [
      { label: "FECHA", value: cells.fecha },
      { label: "HORARIO", value: cells.horario },
      { label: "LUGAR", value: cells.lugar },
    ],
    [
      { label: "INVITADOS", value: cells.invitados, nota: cells.invitadosNota },
      { label: "DURACIÓN", value: cells.duracion },
      { label: "VIÁTICOS", value: cells.viaticos },
    ],
  ];

  const rowHeights = rows.map((row) => {
    let maxLines = 1;
    for (const cell of row) {
      const lines = wrapLines(flow, cell.value, flow.bold, 9.5, colWidth - 18).length;
      maxLines = Math.max(maxLines, lines + (cell.nota ? 1 : 0));
    }
    return 26 + maxLines * 12;
  });
  const totalHeight = rowHeights.reduce((a, b) => a + b, 0);

  ensureSpace(flow, totalHeight + 6);
  const top = flow.y + 6;
  flow.page.drawRectangle({
    x: MARGIN,
    y: top - totalHeight,
    width: CONTENT_WIDTH,
    height: totalHeight,
    color: COLORS.lightBg,
    borderColor: COLORS.lightBorder,
    borderWidth: 1,
  });
  for (let c = 1; c < 3; c++) {
    flow.page.drawLine({
      start: { x: MARGIN + colWidth * c, y: top },
      end: { x: MARGIN + colWidth * c, y: top - totalHeight },
      thickness: 0.75,
      color: COLORS.lightBorder,
    });
  }
  flow.page.drawLine({
    start: { x: MARGIN, y: top - rowHeights[0] },
    end: { x: PAGE_WIDTH - MARGIN, y: top - rowHeights[0] },
    thickness: 0.75,
    color: COLORS.lightBorder,
  });

  let rowTop = top;
  rows.forEach((row, rowIndex) => {
    row.forEach((cell, colIndex) => {
      const cellX = MARGIN + colWidth * colIndex + 9;
      flow.page.drawText(sanitizePdfText(cell.label), {
        x: cellX,
        y: rowTop - 14,
        size: 7,
        font: flow.bold,
        color: COLORS.medium,
      });
      const valueLines = wrapLines(flow, cell.value, flow.bold, 9.5, colWidth - 18);
      valueLines.forEach((valueLine, i) => {
        flow.page.drawText(valueLine, {
          x: cellX,
          y: rowTop - 27 - i * 12,
          size: 9.5,
          font: flow.bold,
          color: COLORS.dark,
        });
      });
      if (cell.nota) {
        flow.page.drawText(sanitizePdfText(cell.nota), {
          x: cellX,
          y: rowTop - 27 - valueLines.length * 12,
          size: 7.5,
          font: flow.regular,
          color: COLORS.medium,
        });
      }
    });
    rowTop -= rowHeights[rowIndex];
  });

  flow.y = top - totalHeight - 6;
}

function drawPaymentBox(
  flow: Flow,
  args: { depositRequired: number; balanceRemaining: number; isConsumo: boolean },
): void {
  const height = 118;
  // Encabezado y recuadro viajan juntos: si no caben ambos, pasan a la siguiente página.
  ensureSpace(flow, 26 + height + 10);
  sectionHeading(flow, "Para apartar tu fecha");
  const top = flow.y + 6;
  flow.page.drawRectangle({
    x: MARGIN,
    y: top - height,
    width: CONTENT_WIDTH,
    height,
    color: COLORS.greenBg,
    borderColor: COLORS.green,
    borderWidth: 1,
  });
  flow.y = top - 16;
  if (args.isConsumo) {
    line(flow, `Monto para congelar la fecha (100% horas + viáticos): ${formatMoney(args.depositRequired)}`, {
      size: 10.5,
      font: flow.bold,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 14,
    });
    line(flow, "Consumo de producto: se liquida al concluir el evento, conforme al tarifario oficial.", {
      size: 9,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 12,
    });
  } else {
    line(flow, `Anticipo requerido (50%): ${formatMoney(args.depositRequired)}`, {
      size: 10.5,
      font: flow.bold,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 14,
    });
    line(flow, `Saldo el día del evento: ${formatMoney(args.balanceRemaining)}`, {
      size: 9.5,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 12,
    });
  }
  gap(flow, 2);
  line(flow, "Datos para transferencia o depósito:", { size: 9, font: flow.bold, color: COLORS.dark, x: MARGIN + 12, lineHeight: 12 });
  line(flow, `CLABE: ${BANK_PAYMENT_INFO.clabe} · Beneficiario: ${BANK_PAYMENT_INFO.beneficiary}`, {
    size: 9,
    color: COLORS.dark,
    x: MARGIN + 12,
    lineHeight: 12,
  });
  line(flow, `Institución: ${BANK_PAYMENT_INFO.institution} · Celular vinculado a Dimo®: ${BANK_PAYMENT_INFO.dimoPhone}`, {
    size: 9,
    color: COLORS.dark,
    x: MARGIN + 12,
    lineHeight: 12,
  });
  line(flow, `También puedes pagar en efectivo en sucursal. Valida tu apartado por WhatsApp: ${OFFICIAL_WHATSAPP_DISPLAY}.`, {
    size: 8.5,
    color: COLORS.medium,
    x: MARGIN + 12,
    lineHeight: 11,
  });
  flow.y = top - height - 8;
}

function drawDepositReceipt(
  flow: Flow,
  args: {
    depositPaid: number;
    depositMethod: string;
    depositPaidAt?: string;
    receivedBy: string;
    receivedBranch: string;
    totalAmount: number;
    balanceRemaining: number;
    isConsumo: boolean;
  },
): void {
  const hasBalance = !args.isConsumo && args.balanceRemaining > 0;
  const height = hasBalance ? 158 : 104;
  // Encabezado y recuadro viajan juntos: si no caben ambos, pasan a la siguiente página.
  ensureSpace(flow, 26 + height + 10);
  sectionHeading(flow, "Comprobante de anticipo");
  const top = flow.y + 6;
  flow.page.drawRectangle({
    x: MARGIN,
    y: top - height,
    width: CONTENT_WIDTH,
    height,
    color: COLORS.greenBg,
    borderColor: COLORS.green,
    borderWidth: 1,
  });
  flow.y = top - 16;
  line(flow, `Anticipo recibido: ${formatMoney(args.depositPaid)}`, {
    size: 11.5,
    font: flow.bold,
    color: COLORS.green,
    x: MARGIN + 12,
    lineHeight: 15,
  });
  line(flow, `Método de pago: ${args.depositMethod}`, { size: 9.5, color: COLORS.dark, x: MARGIN + 12, lineHeight: 12 });
  if (args.depositPaidAt) {
    line(flow, `Fecha de pago: ${new Date(args.depositPaidAt).toLocaleString("es-MX")}`, {
      size: 9.5,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 12,
    });
  }
  line(flow, `Recibido por: ${args.receivedBy} (${args.receivedBranch})`, {
    size: 9.5,
    color: COLORS.dark,
    x: MARGIN + 12,
    lineHeight: 12,
  });
  line(flow, `Total del servicio: ${formatMoney(args.totalAmount)}`, {
    size: 9.5,
    font: flow.bold,
    color: COLORS.dark,
    x: MARGIN + 12,
    lineHeight: 13,
  });
  if (args.isConsumo) {
    line(flow, "Consumo de producto: se liquida al concluir el evento, conforme al tarifario oficial.", {
      size: 9,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 12,
    });
  } else if (hasBalance) {
    line(flow, `Saldo pendiente: ${formatMoney(args.balanceRemaining)}`, {
      size: 9.5,
      font: flow.bold,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 13,
    });
    gap(flow, 2);
    line(flow, "Datos para liquidar el saldo:", { size: 9, font: flow.bold, color: COLORS.dark, x: MARGIN + 12, lineHeight: 12 });
    line(flow, `CLABE: ${BANK_PAYMENT_INFO.clabe} · Beneficiario: ${BANK_PAYMENT_INFO.beneficiary}`, {
      size: 9,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 12,
    });
    line(flow, `Institución: ${BANK_PAYMENT_INFO.institution} · Celular vinculado a Dimo®: ${BANK_PAYMENT_INFO.dimoPhone}`, {
      size: 9,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 12,
    });
  } else {
    line(flow, "Saldo pendiente: $0 MXN. Servicio liquidado en su totalidad.", {
      size: 9.5,
      font: flow.bold,
      color: COLORS.dark,
      x: MARGIN + 12,
      lineHeight: 13,
    });
  }
  flow.y = top - height - 8;
}
