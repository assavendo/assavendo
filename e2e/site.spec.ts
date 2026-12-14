import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const pages = [
  "/", "/services", "/categorie/logiciels", "/categorie/electronique", "/categorie/smartphones",
  "/numerique", "/promotions", "/aide", "/problemes", "/problemes/site-invisible-sur-google",
  "/offres", "/methode", "/contact", "/boutique", "/conditions-de-vente",
];

for (const path of pages) {
  test(`accessibilité (axe) : ${path}`, async ({ page }) => {
    await page.goto(path);
    const results = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ') + ' => ' + (n.any[0]?.message ?? '')).join(' | ')}`)).toEqual([]);
  });
}

test("canoniques propres à chaque page, jamais localhost", async ({ page }) => {
  for (const path of ["/", "/services", "/boutique", "/aide", "/categorie/logiciels", "/problemes", "/contact", "/offres", "/mentions-legales", "/conditions-de-vente", "/problemes/site-invisible-sur-google"]) {
    await page.goto(path);
    const href = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(href, path).toBe(`https://example.com${path === "/" ? "" : path}`);
  }
});

test("icônes, manifeste et aperçu de partage existent", async ({ request }) => {
  for (const url of ["/icon.svg", "/apple-icon", "/manifest.webmanifest", "/opengraph-image", "/robots.txt", "/sitemap.xml"]) {
    expect((await request.get(url)).status(), url).toBe(200);
  }
});

test("accueil : métadonnées SEO complètes", async ({ page }) => {
  await page.goto("/");
  const description = await page.locator('meta[name="description"]').getAttribute("content");
  expect(description).toBeTruthy();
  expect(description!.length).toBeGreaterThanOrEqual(120);
  expect(description!.length).toBeLessThanOrEqual(160);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://example.com");
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /Catalogue numérique et services|Boutique Assavendo/);
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute("content", description!);
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1);
});

test("badge « Outil à tester » : cohérent avec le format de la fiche", async ({ page }) => {
  for (const [format, expectedBadge] of [["tool", true], ["study", false]] as const) {
    await page.goto(`/problemes?format=${format}`);
    const card = page.locator("article.card").first();
    await expect(card).toBeVisible();
    const badge = (await card.locator(".tag-tool").count()) > 0;
    expect(badge, format).toBe(expectedBadge);
    const href = await card.locator("h3 a").getAttribute("href");
    expect(href, format).toBeTruthy();
    await page.goto(href!);
    expect((await page.locator("#outil").count()) > 0, href!).toBe(expectedBadge);
  }
});

test("aucun numéro dans les adresses du catalogue", async ({ page }) => {
  await page.goto("/problemes");
  for (const href of await page.locator("article.card h3 a").evaluateAll((a) => a.map((x) => x.getAttribute("href") ?? ""))) {
    expect(href).not.toMatch(/\/p\d{1,3}-/);
  }
});

test("les catégories physiques et filtres physiques restent masqués par défaut", async ({ page }) => {
  await page.goto("/boutique");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Catalogue numérique et services");
  await expect(page.getByText("Produits physiques", { exact: true })).toHaveCount(0);
  for (const path of ["/categorie/electronique", "/categorie/smartphones"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page introuvable");
  }
});

test("rapport d'outil : le bouton de correction transmet le résultat au formulaire sans l'exposer dans l'URL", async ({ page }) => {
  await page.route("**/api/tools/seo", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        url: "https://exemple.fr/ma-page",
        status: 200,
        truncated: false,
        score: 94,
        title: "Une page de test",
        description: "Description de test suffisamment longue pour le contrôle.",
        canonical: "https://exemple.fr/ma-page",
        lang: "fr",
        robots: null,
        h1: ["Une page de test"],
        headings: { h2: 2, h3: 1 },
        images: { total: 3, missingAlt: 1 },
        links: { internal: 8, external: 2 },
        openGraph: true,
        jsonLd: false,
        viewport: true,
        wordCount: 620,
        issues: [
          { level: "conseil", text: "Aucune donnée structurée JSON-LD.", fix: "Ajouter le balisage adapté." },
        ],
      }),
    });
  });

  await page.goto("/problemes/site-invisible-sur-google");
  // Attendre l'hydratation React avant de remplir le champ contrôlé et soumettre le formulaire.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Adresse de la page à analyser").fill("exemple.fr/ma-page");
  const response = page.waitForResponse((r) => r.url().includes("/api/tools/seo") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Lancer l'analyse" }).click();
  expect((await response).status()).toBe(200);
  await expect(page.getByRole("link", { name: "Faire corriger ma page" })).toBeVisible();
  await page.getByRole("link", { name: "Faire corriger ma page" }).click();

  await expect(page).toHaveURL(/\/contact\?sujet=/);
  await expect(page).not.toHaveURL(/JSON-LD|Analyse%20SEO|rapport=/);
  await expect(page.getByLabel("Votre besoin")).toContainText("Analyse SEO — https://exemple.fr/ma-page");
  await expect(page.getByLabel("Votre besoin")).toContainText("[conseil] Aucune donnée structurée JSON-LD.");
});

test("formulaire de contact : la saisie est conservée après une erreur", async ({ page }) => {
  await page.goto("/contact");
  await page.getByLabel("Nom", { exact: true }).fill("Awa Test");
  await page.getByLabel("Adresse e-mail").fill("pas-un-email");
  await page.getByLabel("Votre besoin").fill("Mon site est très lent depuis une semaine.");
  await page.getByLabel(/J'accepte que mes informations/).check();
  await page.getByRole("button", { name: "Envoyer ma demande" }).click();
  await expect(page.locator("p.alert-err")).toBeVisible();
  await expect(page.getByLabel("Nom", { exact: true })).toHaveValue("Awa Test");
  await expect(page.getByLabel("Votre besoin")).toHaveValue("Mon site est très lent depuis une semaine.");
});

test("menu mobile : Échap le referme", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile uniquement");
  await page.goto("/");
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.getByRole("navigation", { name: "Navigation principale" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Menu" })).toBeFocused();
});

test("les problèmes sont l'accueil et les services restent accessibles par le menu", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Un problème concret. Une analyse technique. Une correction vérifiée.");
  if (isMobile) await page.getByRole("button", { name: "Menu" }).click();
  await page.getByText("Services & solutions", { exact: true }).first().click();
  await page.getByRole("link", { name: "Problèmes web" }).last().click();
  await expect(page).toHaveURL(/\/problemes$/);
});

test("recherche : un terme sans résultat affiche un état vide honnête, une catégorie inconnue affiche « Page introuvable »", async ({ page }) => {
  await page.goto("/boutique?q=zzzzqqq");
  await expect(page.locator("p.result-count")).toContainText("0 produit");
  await page.goto("/categorie/inexistante");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page introuvable");
});
