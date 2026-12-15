import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { MobileCta } from "@/components/MobileCta";
import { siteUrl } from "@/lib/env";
import { isStorefrontKind } from "@/lib/product-rules";
import { getCategories } from "@/lib/catalog";
import { getPhysicalSalesEnabled } from "@/lib/store-settings";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: "Assavendo — Développement web et produits numériques", template: "%s — Assavendo" },
  description: "Assavendo développe, corrige et maintient des sites, applications et outils métier, et propose une sélection de produits numériques.",
  openGraph: {
    type: "website",
    locale: "fr_FR",
    siteName: "Assavendo",
    title: "Problèmes web, développement full-stack et solutions numériques",
    description: "Catalogue de problèmes web : symptômes, causes, corrections et vérifications. Assavendo intervient sur le front-end, le back-end et les intégrations.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Problèmes web, développement full-stack et solutions numériques",
    description: "Catalogue de problèmes web : symptômes, causes, corrections et vérifications. Assavendo intervient sur le front-end, le back-end et les intégrations.",
  },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f4f6f9" }, { media: "(prefers-color-scheme: dark)", color: "#09141d" }],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [categories, physicalSalesEnabled] = await Promise.all([getCategories(), getPhysicalSalesEnabled()]);
  const families = categories
    .filter((c) => !c.parent_id && isStorefrontKind(c.kind, physicalSalesEnabled))
    .sort((a, b) => a.sort - b.sort)
    .map((c) => ({ slug: c.slug, name: c.name }));

  return (
    <html lang="fr">
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "Organization",
                  name: "Assavendo",
                  url: siteUrl,
                },
                {
                  "@type": "WebSite",
                  name: "Assavendo",
                  url: siteUrl,
                  inLanguage: "fr-FR",
                  potentialAction: {
                    "@type": "SearchAction",
                    target: siteUrl + "/problemes?q={search_term_string}",
                    "query-input": "required name=search_term_string",
                  },
                },
              ],
            }).replace(/</g, "\\u003c"),
          }}
        />
        <a className="skip" href="#contenu">Aller au contenu</a>
        <Header families={families} />
        <main id="contenu">{children}</main>
        <Footer />
        <MobileCta />
      </body>
    </html>
  );
}
