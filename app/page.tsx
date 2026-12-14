import type { Metadata } from "next";
import { CatalogView } from "@/components/CatalogView";
import { getCatalog } from "@/lib/catalog";
import { physicalSalesEnabled } from "@/lib/product-rules";
import { parseFilters } from "@/lib/search";

const title = physicalSalesEnabled ? "Boutique Assavendo" : "Catalogue numérique et services";
const description = physicalSalesEnabled
  ? "Découvrez les produits et services Assavendo, comparez les offres disponibles et consultez les tarifs, les caractéristiques et les modalités de livraison."
  : "Découvrez le catalogue numérique et les services web Assavendo : offres disponibles, descriptions détaillées, tarifs transparents et accompagnement adapté à vos besoins.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/" },
};
export const revalidate = 60;

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [sp, catalog] = await Promise.all([searchParams, getCatalog()]);
  const filters = parseFilters(sp);
  const page = Number(Array.isArray(sp.page) ? sp.page[0] : sp.page) || 1;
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
