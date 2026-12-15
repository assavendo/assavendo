import type { Metadata } from "next";
import { CatalogView } from "@/components/CatalogView";
import { getCatalog } from "@/lib/catalog";
import { parseFilters } from "@/lib/search";

export const metadata: Metadata = {
  title: "Boutique Assavendo",
  description: "Découvrez les produits et services Assavendo : offres disponibles, descriptions détaillées, tarifs transparents et modalités adaptées.",
  alternates: { canonical: "/" },
};
export const revalidate = 60;

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [sp, catalog] = await Promise.all([searchParams, getCatalog()]);
  const filters = parseFilters(sp);
  const page = Number(Array.isArray(sp.page) ? sp.page[0] : sp.page) || 1;
  const title = catalog.physicalSalesEnabled ? "Boutique Assavendo" : "Catalogue numérique et services";
  const description = catalog.physicalSalesEnabled
    ? "Découvrez les produits et services Assavendo, comparez les offres disponibles et consultez les tarifs, les caractéristiques et les modalités de livraison."
    : "Découvrez le catalogue numérique et les services web Assavendo : offres disponibles, descriptions détaillées, tarifs transparents et accompagnement adapté à vos besoins.";
  return (
    <CatalogView
      catalog={catalog}
      filters={filters}
      basePath="/"
      page={page}
      title={filters.q ? "Résultats de recherche" : title}
      intro={filters.q ? undefined : description}
    />
  );
}
