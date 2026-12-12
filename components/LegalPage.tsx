import { legal, missing } from "@/lib/legal";

export function Todo() {
  return <div className="notice" role="note">
    <strong>Ébauche — ne pas considérer comme validée pour une ouverture des ventes.</strong>
    <p>Le vendeur a confirmé son statut de sole trader établi au Royaume-Uni et l’autorisation d’utiliser l’adresse professionnelle communiquée. Les champs légaux restent volontairement vides tant qu’ils ne sont pas configurés dans l’environnement de déploiement. Avant toute vente, vérifier les obligations applicables, traitement fiscal (Stripe Tax reste désactivé à la demande du vendeur), règles des pays servis, délais/coûts de livraison, retours, garanties, fournisseurs et transferts internationaux de données.</p>
    {missing.length ? <p>Informations vendeur à renseigner : {missing.join(", ")}.</p> : null}
    <p>La boutique et le paiement restent fermés tant que les informations obligatoires et les contrôles de lancement ne sont pas finalisés.</p>
  </div>;
}
export const v = (x?: string) => x || "À compléter avant publication";
export { legal };
