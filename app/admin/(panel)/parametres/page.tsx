import Link from "next/link";
import { createMarket, deleteMarket, saveMarketSettings, saveStoreSettings } from "@/app/actions/site-settings";
import { MarketSettingsForm } from "@/components/admin/MarketSettingsForm";
import { requireAdmin } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/env";
import { checkoutBlockers } from "@/lib/checkout";

export const dynamic = "force-dynamic";
const statusLabel: Record<string, string> = {
  pending: "À vérifier", approved: "Validé explicitement", rejected: "Refusé", legacy: "Hérité — non vérifié",
};
const statuses = ["pending", "approved", "rejected", "legacy"];
const statusSelect = (name: string, current: string, label: string) => (
  <label className="field"><span>{label}</span><select className="input" name={name} defaultValue={current}>
    {statuses.map((value) => <option key={value} value={value}>{statusLabel[value]}</option>)}
  </select></label>
);

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; erreur?: string; section?: string }> }) {
  const { mfaRequired } = await requireAdmin("/admin/parametres");
  const sp = await searchParams;
  const db = supabaseAdmin();
  const [settingsResult, marketsResult, auditResult, servicesResult] = await Promise.all([
    db.from("store_settings").select("id,checkout_enabled,physical_sales_enabled,default_currency,default_supplier_margin_bps,default_supplier_markup_cents,updated_at,updated_by").eq("id", 1).maybeSingle(),
    db.from("markets").select("code,name,currency,language,sell_enabled,ship_enabled,digital_sell_enabled,physical_sell_enabled,tax_status,shipping_status,compliance_status,pricing_status,payment_status,updated_at").order("name"),
    db.from("store_settings_audit").select("id,actor_id,action,resource_id,reason,created_at").order("created_at", { ascending: false }).limit(20),
    db.from("supplier_shipping_services").select("id,supplier_connection_id,destination_countries,enabled,terms_confirmed").eq("enabled", true),
  ]);
  const settings = settingsResult.data;
  const markets = marketsResult.data ?? [];
  const allApproved = (values: (string | null)[]) => values.every((status) => status === "approved");
  const digitalReady = (m: typeof markets[number]) => allApproved([m.tax_status, m.compliance_status, m.pricing_status, m.payment_status]);
  const physicalReady = (m: typeof markets[number]) => allApproved([m.tax_status, m.shipping_status, m.compliance_status, m.pricing_status, m.payment_status]);
  const digitalOn = markets.filter((m) => m.digital_sell_enabled && digitalReady(m)).length;
  const activeServices = servicesResult.data ?? [];
  const confirmedServices = activeServices.filter((service) => service.terms_confirmed);
  const physicalOn = markets.filter((m) => m.physical_sell_enabled && m.ship_enabled && physicalReady(m)
    && confirmedServices.some((service) => (service.destination_countries ?? []).includes(m.code))).length;
  const anyError = settingsResult.error || marketsResult.error || auditResult.error || servicesResult.error;
  const checkoutBlockersList = checkoutBlockers(true);
  const physicalCheckoutBlockers = checkoutBlockersList;

  return <div>
    <h1 style={{ fontSize: "1.9rem" }}>Réglages du site</h1>
    <p className="muted" style={{ maxWidth: "75ch" }}>Centre de contrôle des paramètres métier. Chaque modification sensible exige une session administrateur avec MFA et une raison; les changements sont journalisés. Les secrets restent hors de cette interface.</p>
    {sp.section !== "market" && sp.ok ? <p className="alert alert-ok" role="status">{sp.ok}</p> : null}
    {sp.section !== "market" && sp.erreur ? <p className="alert alert-err" role="alert">{sp.erreur}</p> : null}
    {!mfaRequired ? <p className="alert alert-err" role="status">Pour modifier des réglages, configurez et vérifiez d’abord un facteur TOTP dans <Link href="/admin/securite">Sécurité administrateur</Link>, puis connectez-vous avec MFA.</p> : null}
    {anyError ? <p className="alert alert-err" role="alert">Certains réglages sont indisponibles. La page ne tente pas de les créer ni de modifier des valeurs par défaut.</p> : null}

    <section className="panel" aria-labelledby="launch-checklist-title">
      <h2 id="launch-checklist-title">Avant d’ouvrir une vente</h2>
      <p><strong>Interrupteur checkout en base :</strong> {settings?.checkout_enabled ? "activé" : "désactivé"} · <strong>canaux pays avec statuts explicitement approuvés :</strong> numérique {digitalOn}/{markets.length}, physique et transport {physicalOn}/{markets.length} · <strong>services de transport actifs :</strong> {activeServices.length}, dont {confirmedServices.length} avec conditions confirmées.</p>
      {checkoutBlockersList.length ? <div className="alert alert-err" role="status">
        <strong>Checkout payé bloqué. À configurer avant de cocher l’interrupteur :</strong>
        <ul>{checkoutBlockersList.map((blocker) => <li key={blocker}><code>{blocker}</code></li>)}</ul>
        <p>Les clés secrètes, les coordonnées légales et le kill switch <code>COMMERCE_CHECKOUT_ENABLED</code> ne se règlent pas dans cette page : configurez-les dans les variables d’environnement du projet Vercel, puis redéployez. Ne collez jamais de secret dans un motif d’audit ou un formulaire de marché.</p>
      </div> : <p className="alert alert-ok" role="status">Les prérequis techniques communs au checkout payé sont présents dans cet environnement.</p>}
      <p className="muted small">« Validé explicitement » signifie que la fiscalité, la conformité, le prix et le paiement ont été réellement vérifiés pour ce pays. « Hérité — non vérifié » est conservé pour l’historique, mais ne permet pas d’ouvrir une vente.</p>
    </section>

    <section className="panel" aria-labelledby="commerce-settings-title">
      <h2 id="commerce-settings-title">Commerce, devise et marges</h2>
      <p className="notice">La devise du catalogue et du checkout est actuellement l’euro. Les autres devises ne seront proposées qu’après adaptation des prix, conversions, remboursements, affichage et paiements.</p>
      {settings ? <form action={saveStoreSettings} className="form-grid">
        <label className="field"><span>Devise du catalogue</span><select className="input" name="currency" defaultValue="EUR"><option value="EUR">EUR — euro (seule devise prise en charge)</option></select></label>
        <label className="field"><span>Marge par défaut des nouveaux mappings fournisseur (%)</span><input className="input" type="number" name="default_margin_percent" min="0" max="90" step="0.1" defaultValue={(settings.default_supplier_margin_bps / 100).toFixed(1)} required /></label>
        <label className="field"><span>Markup par défaut des nouveaux mappings (€)</span><input className="input" type="number" name="default_markup_eur" min="0" max="100000" step="0.01" defaultValue={(settings.default_supplier_markup_cents / 100).toFixed(2)} required /></label>
        <label className="field"><span>Commande en ligne (interrupteur administrateur)</span><span><input type="checkbox" name="checkout_enabled" defaultChecked={settings.checkout_enabled} /> Autoriser le checkout si les autres garde-fous sont également satisfaits</span></label>
        <label className="field"><span>Ventes physiques (affichage public et achat)</span><span><input type="checkbox" name="physical_sales_enabled" defaultChecked={settings.physical_sales_enabled} /> Afficher et vendre les produits physiques publiés</span></label>
        <p className="notice" style={{ gridColumn: "1 / -1" }}>L’activation physique exige aussi le checkout administrateur, les prérequis paiement/sécurité et au moins une route complète : marché validé, produit physique publié, mapping fournisseur actif et service de transport confirmé. Le serveur refuse l’activation si l’un manque.{physicalCheckoutBlockers.length ? ` Prérequis checkout actuellement absents : ${physicalCheckoutBlockers.join(", ")}.` : ""}</p>
        <p className="muted small" style={{ gridColumn: "1 / -1" }}>Le checkout reste aussi protégé par le kill switch de déploiement COMMERCE_CHECKOUT_ENABLED, les marchés autorisés et les règles de livraison. La marge par défaut ne s’applique qu’aux nouveaux mappings; les mappings déjà enregistrés restent inchangés.</p>
        <label className="field" style={{ gridColumn: "1 / -1" }}><span>Raison (obligatoire, conservée dans l’audit)</span><input className="input" name="reason" minLength={15} maxLength={500} required placeholder="Ex. mise à jour de la politique de marge, décision datée…" /></label>
        <button className="btn btn-primary" type="submit">Enregistrer les réglages</button>
      </form> : <p className="muted">Les réglages globaux n’ont pas encore été provisionnés par la migration.</p>}
    </section>

    <section className="panel" aria-labelledby="market-title" style={{ marginTop: "1rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", alignItems: "baseline", flexWrap: "wrap" }}>
        <div><h2 id="market-title">Marchés par canal</h2><p className="muted small">{markets.length} destinations enregistrées · prérequis numériques validés : {digitalOn} · prérequis physiques validés : {physicalOn} · services de transport actifs : {servicesResult.count ?? "—"}</p></div>
        <Link className="btn btn-ghost btn-sm" href="/admin/dropshipping">Configurer fournisseurs et transport</Link>
      </div>
      {sp.section === "market" && sp.ok ? <p className="alert alert-ok" role="status" aria-live="polite">{sp.ok}</p> : null}
      {sp.section === "market" && sp.erreur ? <p className="alert alert-err" role="alert" aria-live="assertive">{sp.erreur}</p> : null}
      <p className="notice">Un interrupteur ne vaut pas validation. Le numérique exige fiscalité, conformité, prix et paiement. Le physique exige aussi l’expédition, un mapping fournisseur et un service de transport activé couvrant la destination.</p>
      <details className="panel" style={{ margin: "1rem 0" }}>
        <summary>Ajouter un marché (créé fermé et en attente)</summary>
        <form action={createMarket} className="form-grid" style={{ marginTop: "1rem" }}>
          <label className="field"><span>Code à deux lettres</span><input className="input" name="code" required minLength={2} maxLength={2} pattern="[A-Z]{2}" placeholder="TZ" /></label>
          <label className="field"><span>Nom affiché</span><input className="input" name="name" required minLength={2} maxLength={100} /></label>
          <label className="field"><span>Langue par défaut</span><input className="input" name="language" required pattern="[a-z]{2}(-[A-Z]{2})?" defaultValue="fr" /></label>
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Raison (obligatoire)</span><input className="input" name="reason" required minLength={15} maxLength={500} /></label>
          <button className="btn btn-primary" type="submit">Ajouter désactivé</button>
        </form>
      </details>
      {!markets.length ? <p className="muted">Aucun marché disponible.</p> : <div className="table-scroll markets-table-scroll"><table className="tbl markets-table">
        <thead><tr><th>Destination</th><th>Canaux</th><th>Contrôles</th><th>Réglages</th></tr></thead>
        <tbody>{markets.map((m) => <tr key={m.code}>
          <td><strong>{m.name}</strong><br /><code>{m.code}</code> · {m.currency.toUpperCase()} · {m.language}</td>
          <td>Numérique : {m.digital_sell_enabled ? "activé" : "fermé"}<br />Physique : {m.physical_sell_enabled ? "activé" : "fermé"}<br />Expédition : {m.ship_enabled ? "autorisée" : "fermée"}<br /><span className="muted small">État numérique : {digitalReady(m) ? "statuts approuvés" : "validation requise"}<br />Service d’expédition pour ce pays : {confirmedServices.some((service) => (service.destination_countries ?? []).includes(m.code)) ? "conditions confirmées" : "manquant"}</span></td>
          <td>Fiscalité {statusLabel[m.tax_status]}<br />Transport {statusLabel[m.shipping_status]}<br />Conformité {statusLabel[m.compliance_status]}<br />Prix {statusLabel[m.pricing_status]}<br />Paiement {statusLabel[m.payment_status]}</td>
          <td><details><summary>Modifier {m.code}</summary>
            <MarketSettingsForm action={saveMarketSettings} className="form-grid market-settings-form" style={{ marginTop: ".8rem" }}>
              <input type="hidden" name="code" value={m.code} />
              <label className="field"><span><input type="checkbox" name="digital_sell_enabled" defaultChecked={m.digital_sell_enabled} /> Vendre le numérique dans ce pays</span></label>
              <label className="field"><span><input type="checkbox" name="ship_enabled" defaultChecked={m.ship_enabled} /> Autoriser l’expédition vers ce pays</span></label>
              <label className="field"><span><input type="checkbox" name="physical_sell_enabled" defaultChecked={m.physical_sell_enabled} /> Vendre le physique dans ce pays</span></label>
              <p className="notice" style={{ gridColumn: "1 / -1" }}>Pour ouvrir le numérique : approuvez fiscalité, conformité, prix et paiement. Pour le physique : approuvez aussi le transport, cochez l’expédition et configurez un mapping avec stock frais positif plus un service de livraison activé et confirmé pour {m.name}. « Hérité — non vérifié » ne suffit pas. {m.physical_sell_enabled && !confirmedServices.some((service) => (service.destination_countries ?? []).includes(m.code)) ? "Ce canal est actuellement demandé sans service de livraison confirmé : décochez temporairement le physique pour enregistrer les autres réglages, configurez ensuite le transport, puis réactivez-le." : "Vous pouvez préparer ces statuts et l’expédition sans ouvrir le canal physique."}</p>
              {statusSelect("tax_status", m.tax_status, "Fiscalité")}
              {statusSelect("shipping_status", m.shipping_status, "Transport")}
              {statusSelect("compliance_status", m.compliance_status, "Conformité")}
              {statusSelect("pricing_status", m.pricing_status, "Prix")}
              {statusSelect("payment_status", m.payment_status, "Paiement")}
              <label className="field" style={{ gridColumn: "1 / -1" }}><span>Raison du changement (obligatoire)</span><input className="input" name="reason" required minLength={15} maxLength={500} /></label>
            </MarketSettingsForm>
            <details style={{ marginTop: ".7rem" }}><summary>Supprimer ce marché (uniquement s’il est inutilisé)</summary>
              <form action={deleteMarket} className="form-grid" style={{ marginTop: ".6rem" }}>
                <input type="hidden" name="code" value={m.code} />
                <label className="field"><span>Tapez SUPPRIMER</span><input className="input" name="confirm" required pattern="SUPPRIMER" /></label>
                <label className="field"><span>Raison (obligatoire)</span><input className="input" name="reason" required minLength={15} maxLength={500} /></label>
                <button className="btn btn-danger" type="submit">Supprimer {m.code}</button>
              </form>
            </details>
          </details></td>
        </tr>)}</tbody>
      </table></div>}
    </section>

    <section className="panel" aria-labelledby="systems-title" style={{ marginTop: "1rem" }}>
      <h2 id="systems-title">Fournisseurs, transport et sécurité</h2>
      <ul>
        <li><Link href="/admin/dropshipping">Fournisseurs, credentials chiffrés, mappings et marges par produit</Link> — les credentials ne sont jamais réaffichés.</li>
        <li><Link href="/admin/dropshipping">Services de transport, tarifs, délais et confirmation des conditions</Link> — un service ne suffit pas à prouver les formalités douanières ou retours.</li>
        <li><Link href="/admin/securite">MFA administrateur, sessions et sécurité</Link> — la MFA est exigée pour les changements sensibles.</li>
        <li><Link href="/admin/commandes">Commandes, paiements et remboursements</Link>.</li>
      </ul>
      <p className="muted small">Secrets Stripe, Supabase, Resend, Turnstile et chiffrement : variables Vercel uniquement, jamais enregistrées dans les réglages du site. Domaine canonique actuellement configuré : <code>{siteUrl}</code>. <code>assavendo.sho</code> n’est pas encore prêt : DNS/Vercel doivent être valides avant de modifier le domaine canonique, les redirections ou les URLs OAuth. DNS et certificats se gèrent chez le registrar et dans Vercel; cette page n’expose pas de clé d’API.</p>
      <p className="muted small">Paramètres de déploiement (lecture seule ici) — Stripe Tax : {process.env.STRIPE_TAX_ENABLED === "true" ? "activé par environnement" : "désactivé"} · kill switch global du checkout : {process.env.COMMERCE_CHECKOUT_ENABLED === "true" ? "activé par environnement" : "désactivé"}. Les ventes physiques se règlent dans le panneau Commerce ci-dessus, mais ne peuvent pas contourner ces protections.</p>
    </section>

    <section className="panel" aria-labelledby="audit-title" style={{ marginTop: "1rem" }}>
      <h2 id="audit-title">Journal récent des réglages</h2>
      {auditResult.error ? <p className="muted">Journal indisponible.</p> : auditResult.data?.length ? <div className="table-scroll"><table className="tbl"><thead><tr><th>Date</th><th>Action</th><th>Ressource</th><th>Raison</th></tr></thead><tbody>{auditResult.data.map((entry) => <tr key={entry.id}><td>{new Date(entry.created_at).toLocaleString("fr-FR", { timeZone: "UTC" })} UTC</td><td>{entry.action}</td><td>{entry.resource_id}</td><td>{entry.reason}</td></tr>)}</tbody></table></div> : <p className="muted">Aucun changement de réglage journalisé.</p>}
    </section>
  </div>;
}
