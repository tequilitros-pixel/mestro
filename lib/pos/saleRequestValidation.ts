/**
 * Validaciones puras del cuerpo de POST /api/pos/sales, extraídas de la
 * ruta para poder probarlas sin base de datos.
 */

/**
 * Cantidad de una línea personalizada (cobro del teclado). Antes la ruta
 * la ignoraba y fijaba 1, así que una cuenta con cantidad > 1 cobraba de
 * menos y el total del servidor no coincidía con el de la cuenta.
 * Sin cantidad explícita se asume 1; si viene, debe ser entera y positiva.
 */
export function resolveCustomLineQuantity(
  quantity: number | undefined,
): { quantity: number } | { error: string } {
  if (quantity === undefined || quantity === null) return { quantity: 1 };
  const value = Number(quantity);
  if (!Number.isInteger(value) || value <= 0) {
    return { error: "La cantidad del cobro personalizado debe ser un entero mayor a cero." };
  }
  return { quantity: value };
}

/**
 * Ventana aceptada para `clientCreatedAt` (fecha que el dispositivo dice
 * que ocurrió la venta, usada al sincronizar cobros offline):
 * - máximo 7 días hacia atrás: cubre un evento completo sin conexión y su
 *   conciliación posterior, sin aceptar fechas arbitrarias que ensucien
 *   cortes viejos;
 * - máximo 5 minutos hacia el futuro: tolera relojes de dispositivo
 *   ligeramente desfasados sin aceptar ventas "del futuro".
 * Fuera de la ventana la venta se rechaza con error claro para que el
 * cajero la registre con la fecha real.
 */
export const CLIENT_CREATED_AT_MAX_PAST_MS = 7 * 24 * 60 * 60 * 1000;
export const CLIENT_CREATED_AT_MAX_FUTURE_MS = 5 * 60 * 1000;

export function validateClientCreatedAt(
  value: string | undefined,
  now: Date = new Date(),
): { date: Date } | { error: string } {
  if (!value) return { date: now };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return { error: "La fecha de la venta no es válida." };
  }
  if (date.getTime() < now.getTime() - CLIENT_CREATED_AT_MAX_PAST_MS) {
    return {
      error:
        "La fecha de la venta es demasiado antigua (más de 7 días). Registra el cobro con la fecha real para no alterar cortes pasados.",
    };
  }
  if (date.getTime() > now.getTime() + CLIENT_CREATED_AT_MAX_FUTURE_MS) {
    return {
      error:
        "La fecha de la venta está en el futuro. Revisa la fecha y hora del dispositivo y vuelve a intentarlo.",
    };
  }
  return { date };
}
