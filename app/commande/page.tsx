import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { loadCart, readCart } from "@/lib/cart";
import { checkoutBlockers, checkoutClosed, deliveryOptions, type DeliveryOption, type ShippingMarket } from "@/lib/checkout";
import { CheckoutForm } from "@/components/CheckoutForm";
import { getDigitalMarkets, getShippingMarkets, quoteCartShippingOptions } from "@/lib/dropship/logistics";

export const metadata: Metadata = { title: "Commande", robots: { index: false }, alternates: { canonical: "/commande" } };
export const dynamic = "force-dynamic";

export default async function Commande({ searchParams }: { searchParams: Promise<{ paiement?: string; pays?: string }> }) {
  const sp = await searchParams;
  const cart = await loadCart(await readCart());
  if (!cart.items.length || cart.blocked) redirect("/panier");

  let error = checkoutBlockers(cart.total > 0 || cart.hasPhysical).length ? checkoutClosed : "";
  let markets: ShippingMarket[] = [];
  let country: ShippingMarket | null = null;
  let options: DeliveryOption[] = [];
  let marketCountry: ShippingMarket | null = null;
  if (!error) {
    try {
      markets = cart.hasPhysical ? await getShippingMarkets() : await getDigitalMarkets();
      marketCountry = markets.find((m) => m.code === (sp.pays ?? "FR")) ?? markets[0] ?? null;
      if (!marketCountry) error = "Aucune destination n’est actuellement ouverte à la vente.";
      if (cart.hasPhysical && marketCountry) {
        country = marketCountry;
        const quotes = cart.shippingDynamic ? await quoteCartShippingOptions(cart, country.code) : null;
        options = deliveryOptions(cart.shipping, quotes);
        if (!options.length) error = "Aucune livraison disponible pour ce panier et cette destination.";
      }
    } catch {
      error = cart.hasPhysical ? "Le calcul de la livraison est temporairement indisponible. Veuillez réessayer ou nous contacter." : "Les destinations de vente ne peuvent pas être vérifiées. Réessayez dans un instant.";
    }
  }

  return (
    <div id="top" className="section"><div className="wrap">
      <h1 style={{ fontSize: "clamp(2rem,4vw,3rem)" }}>Commande</h1>
      {sp.paiement === "annule" ? <p className="notice" role="status">Vous avez quitté le paiement. Votre panier est conservé.</p> : null}
      {markets.length > 1 ? (
        <form method="get" className="row" action="/commande">
          <label className="field">{cart.hasPhysical ? "Pays de livraison" : "Pays de résidence ou d’utilisation"}
            <select className="input" name="pays" defaultValue={marketCountry?.code}>
              {markets.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
            </select>
          </label>
          <button className="btn btn-ghost" type="submit">Mettre à jour le pays</button>
        </form>
      ) : null}
      {error ? (
        <div className="notice" role="status"><p>{error}</p><Link href="/panier">Modifier le panier</Link> · <Link href="/contact">Nous écrire</Link></div>
      ) : (
        <CheckoutForm key={country?.code ?? marketCountry?.code} hasPaidDigital={cart.hasPaidDigital} country={country} buyerCountry={marketCountry?.code ?? null} shippingOptions={options}
          automaticTaxEnabled={process.env.STRIPE_TAX_ENABLED === "true"} subtotalCents={cart.subtotal} items={cart.items.map(({ line, product, variant, total }) => ({
            id: line.p + (line.v ?? ""), qty: line.q, title: variant ? `${product.title} (${variant.label})` : product.title, total,
          }))} />
      )}
    </div></div>
  );
}
