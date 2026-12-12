import { isAllowedImageUrl } from "./images.ts";
import { norm } from "./search.ts";
import type { Category, Product } from "./types.ts";

// L'ouverture du physique reste une décision du marchand, indépendante du statut SQL « publié ».
export const physicalSalesEnabled = process.env.PHYSICAL_SALES_ENABLED === "true";
export function isStorefrontKind(kind: Product["kind"], physical = physicalSalesEnabled): boolean {
  return kind === "digital" || kind === "service" || (kind === "physical" && physical);
}

const placeholders = new Set([
  "Résumé (affiché dans la boutique)",
  "Description complète (paragraphes séparés par une ligne vide)",
  "Ce qui est inclus (un point par ligne)",
].map(norm));
const complete = (s: string) => typeof s === "string" && s.trim() && !placeholders.has(norm(s));

type Listing = Pick<Product, "title" | "slug" | "summary" | "description" | "category_id" | "features" | "images" | "price_cents">;

/** Une seule règle pour l'éditeur, la boutique, les collections et le panier. */
export function publicationIssue(p: Listing): string | null {
  if (!complete(p.title) || !p.slug || p.slug === "adresse-slug") return "Indiquez le nom et l’adresse réelle du produit.";
  if (!complete(p.summary) || !complete(p.description)) return "Complétez le résumé et la description avant de publier.";
  if (!p.category_id) return "Choisissez une catégorie avant de publier.";
  if (!Array.isArray(p.features) || !p.features.length || !p.features.every(complete)) return "Décrivez ce qui est inclus dans le produit.";
  if (!Array.isArray(p.images) || !p.images.length || !p.images.every((i) => i?.alt?.trim() && isAllowedImageUrl(i.url))) {
    return "Ajoutez une image autorisée et un texte alternatif pour chaque image.";
  }
  if (!Number.isSafeInteger(p.price_cents) || p.price_cents < 0 || (p.price_cents > 0 && p.price_cents < 50)) return "Le tarif doit être gratuit ou d’au moins 0,50 €.";
  return null;
}

export function isStorefrontProduct(p: Product, category: Pick<Category, "kind" | "sellable"> | null, physical = physicalSalesEnabled): boolean {
  return p.status === "published" && p.currency === "eur" && isStorefrontKind(p.kind, physical)
    && !!category?.sellable && category.kind === p.kind && !publicationIssue(p)
    && (p.kind !== "physical" || (p.seller_type !== "marketplace" && p.delivery_min_days != null && p.delivery_max_days != null));
}
