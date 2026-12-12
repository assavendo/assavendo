import type { Metadata } from "next";
import { physicalSalesEnabled } from "@/lib/product-rules";
import { getCatalog } from "@/lib/catalog";
import { parseFilters } from "@/lib/search";
import { CatalogView } from "@/components/CatalogView";

const title = physicalSalesEnabled ? "Boutique Assavendo" : "Catalogue numérique et services";
const intro = physicalSalesEnabled ? "Retrouvez les produits et services disponibles, leurs tarifs et leurs modalités de livraison." : "Parcourez les produits numériques et les services web disponibles dans le catalogue Assavendo.";

export const metadata: Metadata = {
  title, description: intro,
  alternates: { canonical: "/boutique" },
};
export const revalidate = 60;

export default async function Boutique({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const catalog = await getCatalog();
  const filters = parseFilters(sp);
  const page = Number(Array.isArray(sp.page) ? sp.page[0] : sp.page) || 1;
  return <CatalogView catalog={catalog} filters={filters} basePath="/boutique" page={page} title={filters.q ? "Résultats de recherche" : title} intro={filters.q ? undefined : intro} />;
}
