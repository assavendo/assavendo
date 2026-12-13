import test from "node:test";
import assert from "node:assert/strict";
import { isStorefrontProduct, isStorefrontKind, publicationIssue } from "../lib/product-rules.ts";
import { legalInfo } from "../lib/legal.ts";
import type { Category, Product } from "../lib/types.ts";

const product = (overrides: Partial<Product> = {}): Product => ({
  id: "p1", slug: "guide-seo", title: "Guide SEO", summary: "Guide pratique pour améliorer votre référencement.",
  description: "Un guide complet pour travailler le référencement naturel de votre site web.", kind: "digital", price_cents: 1200,
  currency: "eur", features: ["Guide PDF de 40 pages"], images: [{ url: "https://images.unsplash.com/photo-1", alt: "Couverture du guide" }],
  demo_url: null, status: "published", allow_comments: false, allow_reviews: false, published_at: new Date().toISOString(), created_at: new Date().toISOString(), category_id: "c1", ...overrides,
});
const category: Category = { id: "c1", parent_id: null, slug: "guides", name: "Guides", kind: "digital", description: "", sellable: true, note: "", attributes: [], sort: 1 };

test("publication/catalogue: fiche complète, catégorie conforme et type boutique contrôlés", () => {
  assert.equal(publicationIssue(product()), null);
  assert.equal(isStorefrontProduct(product(), category, false), true);
  assert.equal(isStorefrontProduct(product({ slug: "adresse-slug" }), category, false), false);
  assert.equal(isStorefrontProduct(product({ kind: "physical" }), { ...category, kind: "physical" }, false), false);
  assert.equal(isStorefrontKind("physical", true), true);
  assert.equal(isStorefrontKind("physical", false), false);
  assert.match(publicationIssue(product({ images: [{ url: "https://images.unsplash.com/x", alt: "" }] })) ?? "", /texte alternatif/);
  assert.match(publicationIssue(product({ price_cents: 49 })) ?? "", /0,50/);
  assert.equal(isStorefrontProduct(product(), { ...category, sellable: false }, false), false);
});

test("mentions légales: les coordonnées et le statut doivent être explicitement confirmés", () => {
  const result = legalInfo({ LEGAL_COUNTRY: "GB", LEGAL_NAME: " Test ", LEGAL_FORM: "Sole trader", LEGAL_ADDRESS: "1 Test Road, London", LEGAL_EMAIL: "test@example.uk" });
  assert.deepEqual(result.missing, []);
  assert.equal(result.legal.name, "Test");
  assert.equal(result.legal.form, "Sole trader");
  assert.equal(result.legal.registration, undefined);
  assert.equal(result.legal.host, "Vercel (hébergeur)");
  const unconfigured = legalInfo({});
  assert.deepEqual(unconfigured.missing, ["LEGAL_NAME", "LEGAL_ADDRESS", "LEGAL_EMAIL"]);
  assert.equal(unconfigured.legal.country, "GB");
  assert.equal(unconfigured.legal.form, "Sole trader (individual)");
  assert.equal(unconfigured.legal.registration, undefined);
  assert.equal(unconfigured.legal.name, undefined);
  assert.equal(unconfigured.legal.businessName, "Assavendo");
  assert.equal(unconfigured.legal.address, undefined);
  assert.equal(unconfigured.legal.email, undefined);
  assert.equal(unconfigured.legal.vat, undefined);
  const incomplete = legalInfo({ LEGAL_NAME: "Test", LEGAL_ADDRESS: "London", LEGAL_EMAIL: "test@example.uk" });
  assert.deepEqual(incomplete.missing, []);
  assert.equal(incomplete.legal.country, "GB");
  assert.equal(incomplete.legal.form, "Sole trader (individual)");
});
