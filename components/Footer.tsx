import Link from "next/link";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="foot-grid">
          <div><h2>Assavendo</h2><p>Développement web full-stack, diagnostic technique et produits numériques. Les prestations sont définies sur un périmètre écrit avant intervention.</p></div>
          <div><h2>Problèmes web</h2><ul><li><Link href="/">Catalogue des problèmes</Link></li><li><Link href="/services">Services &amp; solutions</Link></li><li><Link href="/offres">Offres de service</Link></li><li><Link href="/methode">Méthode et questions</Link></li></ul></div>
          <div><h2>Boutique</h2><ul><li><Link href="/boutique">Catalogue</Link></li><li><Link href="/numerique">Tout le numérique</Link></li><li><Link href="/aide">Aide</Link></li></ul></div>
          <div><h2>Nous joindre</h2><ul><li><Link href="/contact?sujet=Demande%20de%20diagnostic">Demander un diagnostic</Link></li></ul></div>
          <div><h2>Informations</h2><ul><li><Link href="/mentions-legales">Mentions légales</Link></li><li><Link href="/confidentialite">Confidentialité</Link></li><li><Link href="/conditions-de-vente">Conditions de vente</Link></li></ul></div>
        </div>
        <p className="foot-bottom">© {new Date().getFullYear()} Assavendo. Les outils affichent des résultats calculés à partir des données fournies ; ils servent à mesurer et à expliquer, pas à promettre un résultat commercial.</p>
      </div>
    </footer>
  );
}
