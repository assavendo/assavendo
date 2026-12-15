import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { getCatalog } from "@/lib/catalog";
import { checkoutBlockers } from "@/lib/checkout";
import { getShippingMarkets } from "@/lib/dropship/logistics";
import { getPhysicalSalesEnabled } from "@/lib/store-settings";
import { isAvailable } from "@/lib/search";

export default async function Dashboard() {
  const { sb } = await requireAdmin();
  const count = async (table: string, status: string) => {
    const { count, error } = await sb.from(table).select("*", { count: "exact", head: true }).eq("status", status);
    return error ? null : count;
  };
  const physicalSalesEnabled = await getPhysicalSalesEnabled();
  const [pub, drafts, products, pendingC, pendingR, newMsg, paid, catalog, markets] = await Promise.all([
    count("problems", "published"), count("problems", "draft"), count("products", "published"),
    count("product_comments", "pending"), count("product_reviews", "pending"), count("contact_messages", "new"),
    count("orders", "paid"), getCatalog().catch(() => null), physicalSalesEnabled ? getShippingMarkets().catch(() => null) : [],
  ]);
  const blockers = checkoutBlockers(true);
  const offers = catalog?.products.filter((p) => {
    const variants = catalog.variants.filter((v) => v.product_id === p.id);
    if (p.kind === "physical" && !markets?.length) return false;
    return isAvailable(p, variants) && (p.price_cents > 0 || (p.kind === "physical" && (p.shipping_cents || variants.some((v) => v.price_cents))));
  });
  const k = (label: string, n: number | null, href: string) => <Link href={href} className="kpi" style={{ textDecoration: "none", color: "inherit" }}><b>{n ?? "—"}</b><small>{label}</small></Link>;
  return <div>
    <h1 style={{ fontSize: "2rem" }}>Tableau de bord</h1>
    <div className="kpis">
      {k("problèmes publiés", pub, "/admin/problemes")}{k("brouillons à rédiger", drafts, "/admin/problemes")}
      {k("produits publiés", products, "/admin/produits")}{k("à modérer", pendingC == null || pendingR == null ? null : pendingC + pendingR, "/admin/moderation")}
      {k("nouveaux messages", newMsg, "/admin/messages")}{k("commandes payées", paid, "/admin/commandes")}
    </div>
    <section className="panel" aria-labelledby="sales-title" style={{ marginTop: "1.5rem", overflowWrap: "anywhere" }}>
      <h2 id="sales-title" style={{ fontSize: "1.3rem" }}>Ouverture des ventes</h2>
      <p className={blockers.length || !offers?.length ? "notice" : "alert alert-ok"}>
        {blockers.length || !offers?.length ? "Paiements en ligne : points à résoudre" : "Prérequis détectés. Validez un achat complet avant d’ouvrir."}
      </p>
      <ul>
        <li>{catalog ? <><strong>{catalog.products.length}</strong> fiche(s) visible(s) en boutique sur {products ?? "—"} publiée(s).</> : "Catalogue indisponible."}
          {offers && !offers.length ? <> Aucune offre payante disponible. <Link href="/admin/produits">Vérifier les produits</Link></> : null}</li>
        <li>{physicalSalesEnabled ? `Ventes physiques activées · livraison : ${markets?.map((m) => m.name).join(", ") || "aucun marché validé accessible"}.` : <>Ventes physiques désactivées. Activez-les dans <Link href="/admin/parametres">Réglages du site</Link> après validation du transport et du checkout.</>}</li>
        {blockers.length ? <li>Réglages manquants ou invalides : <code>{blockers.join(", ")}</code>. Corrigez l’environnement du site puis redéployez.</li> : null}
        <li>Stripe Tax : {process.env.STRIPE_TAX_ENABLED === "true" ? "activé" : "désactivé"}. Vérifiez le régime fiscal et les <Link href="/conditions-de-vente">conditions de vente</Link>.</li>
      </ul>
      <p className="muted small">La présence des réglages ne prouve pas la réception des paiements. Testez le webhook Stripe, l’e-mail, la livraison et le remboursement en environnement de test. <Link href="/admin/commandes">Suivre les commandes</Link></p>
    </section>
  </div>;
}
