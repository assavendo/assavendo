import type { Metadata } from "next";
import { getCatalog } from "@/lib/catalog";
import { parseFilters } from "@/lib/search";
import { CatalogView } from "@/components/CatalogView";

export const metadata: Metadata = {
  title: "Boutique Assavendo",
  description: "Parcourez le catalogue Assavendo : produits, services, tarifs et modalités de livraison.",
  alternates: { canonical: "/boutique" },
};
export const revalidate = 60;

export default async function Boutique({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const catalog = await getCatalog();
  const filters = parseFilters(sp);
  const page = Number(Array.isArray(sp.page) ? sp.page[0] : sp.page) || 1;
  const title = catalog.physicalSalesEnabled ? "Boutique Assavendo" : "Catalogue numérique et services";
  const intro = catalog.physicalSalesEnabled ? "Retrouvez les produits et services disponibles, leurs tarifs et leurs modalités de livraison." : "Parcourez les produits numériques et les services web disponibles dans le catalogue Assavendo.";
  return <CatalogView catalog={catalog} filters={filters} basePath="/boutique" page={page} title={filters.q ? "Résultats de recherche" : title} intro={filters.q ? undefined : intro} />;
}
