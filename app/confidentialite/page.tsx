import type { Metadata } from "next";
import { Todo, legal, v } from "@/components/LegalPage";
export const metadata: Metadata = { title: "Confidentialité — ébauche", alternates: { canonical: "/confidentialite" }, robots: { index: false } };
export default function Page() {
  return <div className="section legal"><div className="wrap" style={{ maxWidth: 780 }}>
    <h1>Politique de confidentialité</h1><Todo />
    <p>Cette ébauche décrit les principaux traitements prévus. Responsable envisagé : {v(legal.name)}, sole trader établi au Royaume-Uni, contact : {v(legal.email)}. Elle doit être complétée et vérifiée au regard des règles applicables au vendeur et aux pays de résidence des clients avant toute ouverture.</p>
    <h2>Données traitées et finalités</h2>
    <ul>
      <li><strong>Demandes de contact et d&apos;assistance :</strong> coordonnées et contenu du message pour répondre et assurer le suivi.</li>
      <li><strong>Commandes :</strong> adresse e-mail, articles, quantités, état et références de paiement; adresse et coordonnées de livraison pour les produits physiques. Les données de carte sont traitées par Stripe et ne sont pas enregistrées dans le panier Assavendo.</li>
      <li><strong>Expédition :</strong> les informations strictement nécessaires sont communiquées au fournisseur et au service cargo/transporteur qui exécutent la livraison, y compris lorsque ceux-ci se trouvent hors du Royaume-Uni ou du pays du client. Les pays, destinataires, garanties de transfert et durées doivent être renseignés au cas par cas.</li>
      <li><strong>Compte, favoris, avis, commentaires et sécurité :</strong> identifiants de compte, contenu fourni et journaux techniques nécessaires au fonctionnement, à la modération, à la prévention des abus ou à l&apos;exécution de demandes.</li>
    </ul>
    <h2>Paiement et prestataires</h2><p>Le paiement est proposé par Stripe. L&apos;hébergement et la base de données s&apos;appuient sur Vercel et Supabase; des e-mails transactionnels peuvent être envoyés par Resend et la protection anti-robot par Cloudflare/Turnstile. Les prestataires peuvent traiter des données dans plusieurs pays. Le responsable doit publier la liste et les informations de transfert applicables, et confirmer les contrats et garanties correspondants.</p>
    <h2>Cookies et stockage local</h2><p>Le site utilise des cookies techniques pour mémoriser le panier et le retour de paiement, ainsi que les cookies nécessaires à une session lorsqu&apos;un compte est utilisé. Une préférence ou un identifiant technique peut également être utilisé pour assurer certaines fonctions du site. Le détail final (nom, durée, finalité, base juridique et éventuel consentement) doit être vérifié dans la configuration réellement déployée; aucune affirmation générale sur l&apos;absence de traceurs ne vaut sans audit de la production.</p>
    <h2>Durées de conservation et bases de traitement</h2><p>Les données ne doivent être conservées que pendant une durée nécessaire aux finalités et obligations applicables. Les durées de chaque catégorie, la base juridique, les délais de suppression et les éventuelles obligations comptables ou de preuve doivent être déterminés par le responsable avant lancement.</p>
    <h2>Vos droits et réclamations</h2><p>Selon la loi applicable, vous pouvez disposer de droits d&apos;accès, rectification, effacement, limitation, opposition, portabilité ou retrait d&apos;un consentement. Adressez une demande à {v(legal.email)}. Les modalités de vérification de l&apos;identité et les autorités compétentes (notamment l&apos;ICO si elle est applicable) seront précisées dans la version finalisée.</p>
    <h2>Contact du responsable</h2><p>{v(legal.name)}<br />{v(legal.address)}<br />{v(legal.email)}</p>
  </div></div>;
}
