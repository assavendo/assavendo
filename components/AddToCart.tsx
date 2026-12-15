import { addToCart } from "@/app/actions/cart";
import { type Product, type Variant } from "@/lib/types";
import { parseWholesaleTiers } from "@/lib/wholesale";
import { QuantityStepper, VariantPicker } from "@/components/VariantPicker";

/** Formulaire d’achat : les validations et quantités sont revérifiées côté serveur. */
export function AddToCart({ p, variants, slug, notice }: { p: Product; variants: Variant[]; slug: string; notice?: string }) {
  const tracked = p.kind === "physical" && p.track_stock === true;
  const soldOut = tracked && (variants.length ? variants.every((v) => v.stock_qty <= 0) : (p.stock_qty ?? 0) <= 0);
  if (p.price_cents > 0 && p.price_cents < 50) return <p className="muted">Ce produit n&apos;est pas vendu en ligne : <a href="/contact">contactez-nous</a>.</p>;
  if (soldOut) return <p className="stock out" role="status">Épuisé pour le moment. <a href="/contact?sujet=Disponibilit%C3%A9%20produit">Nous écrire</a></p>;
  const maxQty = tracked && !variants.length ? Math.min(100, p.stock_qty ?? 1) : 100;
  const msg: Record<string, string> = { declinaison: "Choisissez au moins une déclinaison.", indisponible: "Ce produit ou une déclinaison n'est plus disponible.", plein: "Votre panier est plein (20 lignes).", invalide: "Vérifiez les quantités choisies (1 à 100 par déclinaison)." };
  const tiers = parseWholesaleTiers(p.wholesale_tiers);
  return (
    <form action={addToCart} className="add-form">
      <input type="hidden" name="p" value={p.id} /><input type="hidden" name="back" value={`/boutique/${slug}`} />
      {notice && msg[notice] ? <p className="alert alert-err" role="alert">{msg[notice]}</p> : null}
      {variants.length ? (
        <fieldset className="panel variant-picker-panel">
          <legend><strong>Choisissez votre modèle</strong></legend>
          <p className="muted small">Sélectionnez un modèle, puis ajustez la quantité. Le total et le stock restant estimé se recalculent aussitôt ; le stock n’est réservé qu’à la commande. Les remises de gros sont calculées sur toutes les déclinaisons réunies.</p>
          <VariantPicker variants={variants} productPrice={p.price_cents} tracked={tracked} />
        </fieldset>
      ) : p.kind === "physical" ? <QuantityStepper name="q" max={maxQty} unitPrice={p.price_cents} tracked={tracked} stockQty={p.stock_qty} /> : null}
      {tiers.length ? <div className="notice" role="note"><strong>Prix de gros</strong><ul className="plain">{tiers.map((tier) => <li key={tier.min_qty}>{tier.min_qty} unités ou plus : −{tier.discount_percent} % sur ce produit</li>)}</ul><span className="small">La remise s&apos;applique automatiquement dans le panier, sur les déclinaisons réunies de ce produit.</span></div> : null}
      <div className="row">
        <button className="btn btn-primary btn-lg" type="submit">{p.price_cents === 0 ? "Recevoir gratuitement" : "Ajouter au panier"}</button>
        <button className="btn btn-ghost btn-lg" type="submit" name="now" value="1">Acheter maintenant</button>
      </div>
      <p className="muted small">Prix affichés en euros par déclinaison. Paiement sécurisé par Stripe : vos données de carte ne transitent jamais par ce site.</p>
    </form>
  );
}
