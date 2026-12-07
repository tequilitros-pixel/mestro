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

export function serializeExpandedPreference(expanded: boolean): string {
  return expanded ? "true" : "false";
}
