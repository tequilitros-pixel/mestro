/**
 * Preferencia del modo expandido de cobro del punto de venta.
 *
 * En modo expandido la pantalla de venta (PosSellClient) oculta todo lo
 * que no es cobrar — navegación del sistema, pestañas secundarias y
 * banners — y la cuadrícula de productos crece, estilo Square. La
 * preferencia vive en el dispositivo (localStorage) para que la tableta
 * de un evento amanezca en modo expandido entre sesiones.
 */

export const POS_EXPANDED_STORAGE_KEY = "maestro:pos-expanded";

/**
 * Clase que PosSellClient pone en <body> mientras el modo expandido está
 * activo. globals.css la usa para ocultar el chrome del AppShell
 * (encabezado, barra lateral de módulos y botón de módulos), que vive en
 * layouts padres fuera del alcance del componente de venta.
 */
export const POS_EXPANDED_BODY_CLASS = "pos-expanded";

export function parseExpandedPreference(value: string | null): boolean {
  return value === "true";
}

/**
 * Visibilidad de las acciones de descuento/cortesía del carrito.
 *
 * El modo expandido oculta la navegación, las pestañas y los banners
 * para dar espacio a los productos y al total — pero nunca debe
 * ocultar las acciones de descuento y cortesía del carrito. Antes la
 * fila de cada producto ("Aplicar descuento" / "Marcar como
 * cortesía") y el botón de descuento de la venta se escondían en modo
 * expandido, y como la preferencia persiste en la tableta, la
 * cortesía quedaba inalcanzable sin salir del modo con "Reducir"
 * (reporte de Adán, 10 dic 2026). Estas funciones fijan la regla:
 * las acciones se muestran en ambos modos; lo único sin acciones es
 * la línea de cobro personalizado, que no es un producto de catálogo
 * y por eso no admite descuento ni cortesía por línea.
 */
export function shouldShowLineDiscountActions(input: {
  isCustom: boolean;
  expanded: boolean;
}): boolean {
  void input.expanded; // visible en ambos modos, a propósito
  return !input.isCustom;
}

export function shouldShowSaleDiscountAction(input: { expanded: boolean }): boolean {
  void input.expanded; // visible en ambos modos, a propósito
  return true;
}

export function serializeExpandedPreference(expanded: boolean): string {
  return expanded ? "true" : "false";
}
