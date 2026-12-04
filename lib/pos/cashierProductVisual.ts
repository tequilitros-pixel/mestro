import { getProductVisual, type ProductVisual } from "./productVisual";

const tequilitrosPhotos: ReadonlyMap<string, string> = new Map([
  ["vampiro", "vampiro"],
  ["cantarito", "cantarito"],
  ["paloma", "paloma"],
  ["tequimiche", "tequimiche"],
  ["tequimora", "tequimora"],
  ["tequimojito", "tequimojito"],
  ["tequimango", "tequimango"],
]);

const normalize = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, "");

export function getCashierProductVisual(category: string, name: string, icon: string | null): ProductVisual {
  const configured = getProductVisual(icon);
  if (configured.type === "image") return configured;
  const photo = normalize(category) === "tequilitros" ? tequilitrosPhotos.get(normalize(name)) : undefined;
  return photo ? { type: "image", url: `/tequilitros/pos-thumbnails/${photo}.webp` } : configured;
}
