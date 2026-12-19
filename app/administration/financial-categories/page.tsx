import { permanentRedirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";

// Ruta anterior de Categorías (rediseño de Contabilidad C1): la pantalla se
// movió a /accounting/categorias. Se conserva la misma protección (solo
// ADMIN) antes de redirigir, para que la ruta vieja no quede como puerta
// alterna con menos candado.
export default async function FinancialCategoriesLegacyPage() {
  await requireAdmin();
  permanentRedirect("/accounting/categorias");
}
