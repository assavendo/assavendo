import { addToCart } from "@/app/actions/cart";
import { eur, type Product, type Variant } from "@/lib/types";
import { parseWholesaleTiers } from "@/lib/wholesale";

/** Multi-variant quantity form: styles/colors can be mixed in one order, including without JavaScript. */
export function AddToCart({ p, variants, slug, notice }: { p: Product; variants: Variant[]; slug: string; notice?: string }) {
  const tracked = p.kind === "physical" && p.track_stock;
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
        <fieldset className="panel" style={{ margin: 0 }}>
          <legend><strong>Choisissez vos modèles et quantités</strong></legend>
          <p className="muted small">Vous pouvez combiner plusieurs styles ou couleurs. Les seuils de gros comptent le total de toutes les déclinaisons de ce produit.</p>
          <div className="table-scroll"><table className="tbl"><thead><tr><th>Modèle / couleur</th><th>Prix unitaire</th><th>Disponible</th><th>Quantité</th></tr></thead><tbody>
            {variants.map((v) => {
              const sold = tracked && v.stock_qty <= 0;
              const qtyMax = tracked ? Math.min(100, v.stock_qty) : 100;
              const unit = v.price_cents ?? p.price_cents;
              const details = Object.entries(v.options ?? {}).map(([key, value]) => `${key} : ${value}`).join(" · ");
              return <tr key={v.id}>
                <th scope="row">{v.label}{details && details !== v.label ? <><br /><span className="muted small">{details}</span></> : null}</th>
                <td>{eur(unit)}</td><td>{sold ? <span className="stock out">Épuisé</span> : tracked ? v.stock_qty : "Disponible"}</td>
                <td><label className="sr-only" htmlFor={`qty-${v.id}`}>Quantité — {v.label}</label><input id={`qty-${v.id}`} className="input" style={{ maxWidth: "7rem" }} type="number" name={`variant_qty_${v.id}`} min={0} max={qtyMax} defaultValue={0} inputMode="numeric" disabled={sold} /></td>
              </tr>;
            })}
          </tbody></table></div>
        </fieldset>
      ) : p.kind === "physical" ? (
        <label className="field" style={{ maxWidth: "10rem" }}>Quantité<input className="input" type="number" name="q" min={1} max={maxQty} defaultValue={1} inputMode="numeric" /></label>
      ) : null}
      {tiers.length ? <div className="notice" role="note"><strong>Prix de gros</strong><ul className="plain">{tiers.map((tier) => <li key={tier.min_qty}>{tier.min_qty} unités ou plus : −{tier.discount_percent} % sur ce produit</li>)}</ul><span className="small">Le total comprend tous les modèles/couleurs choisis. La remise s&apos;applique automatiquement dans le panier.</span></div> : null}
      <div className="row">
        <button className="btn btn-primary btn-lg" type="submit">{p.price_cents === 0 ? "Recevoir gratuitement" : "Ajouter au panier"}</button>
        <button className="btn btn-ghost btn-lg" type="submit" name="now" value="1">Acheter maintenant</button>
      </div>
      <p className="muted small">Prix affichés en euros par déclinaison. Paiement sécurisé par Stripe : vos données de carte ne transitent jamais par ce site.</p>
    </form>
  );
}
