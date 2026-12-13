import { legal, missing } from "@/lib/legal";

export function Todo() {
  return <div className="notice" role="note">
    <strong>Ébauche — ne pas considérer comme validée pour une ouverture des ventes.</strong>
    <p>Le vendeur a confirmé son établissement au Royaume-Uni, son statut d’exploitant individuel (sole trader) et l’autorisation d’utiliser l’adresse professionnelle communiquée. Le nom légal complet, l’adresse publique et l’e-mail de contact ne sont pas renseignés ici. Aucun numéro de société ni numéro de TVA n’est inventé ou déduit. Stripe Tax reste désactivé à la demande du vendeur; cela ne confirme pas l’absence d’obligations fiscales. Avant toute vente, vérifier les obligations applicables, les pays effectivement servis, les délais/coûts de livraison, les retours, garanties, fournisseurs et transferts internationaux de données.</p>
    {missing.length ? <p>Informations vendeur à renseigner : {missing.join(", ")}.</p> : null}
    <p>La boutique et le paiement restent fermés tant que les informations obligatoires et les contrôles de lancement ne sont pas finalisés.</p>
  </div>;
}
export const v = (x?: string) => x || "À compléter avant publication";
export { legal };
