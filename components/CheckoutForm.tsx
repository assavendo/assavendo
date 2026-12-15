"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { startCartCheckout } from "@/app/actions/checkout";
import type { FormState } from "@/app/actions/contact";
import type { DeliveryOption, ShippingMarket } from "@/lib/checkout";
import { eur } from "@/lib/types";
import { Turnstile } from "./Turnstile";

type Props = {
  hasPaidDigital: boolean;
  country: ShippingMarket | null;
  buyerCountry: string | null;
  shippingOptions: DeliveryOption[];
  automaticTaxEnabled: boolean;
  subtotalCents: number;
  items: { id: string; title: string; qty: number; total: number }[];
};

export function CheckoutForm({ hasPaidDigital, country, buyerCountry, shippingOptions, automaticTaxEnabled, subtotalCents, items }: Props) {
  const [state, action, pending] = useActionState(startCartCheckout, { ok: false, message: "" } as FormState);
  const v = state.values ?? {};
  const [selectedCode, setSelectedCode] = useState(shippingOptions[0]?.code);
  const selected = shippingOptions.find((x) => x.code === selectedCode) ?? shippingOptions[0];
  const totalCents = subtotalCents + (selected?.priceCents ?? 0);
  const free = !country && totalCents === 0;

  return (
    <div className="cart-layout">
      <form action={action} className="buy-form">
        <input className="hp" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
        <input type="hidden" name="expected_total" value={totalCents} />
        {!country && buyerCountry ? <input type="hidden" name="buyer_country" value={buyerCountry} /> : null}
        <label className="field">Adresse e-mail<input className="input" type="email" name="email" autoComplete="email" required defaultValue={v.email} /></label>
        <p className="muted small">Votre confirmation sera envoyée à cette adresse. Vous pouvez commander sans compte.</p>
        {country ? (
          <>
            <fieldset className="buy-form" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend>Adresse de livraison · {country.name}</legend>
              <input type="hidden" name="country" value={country.code} />
              <label className="field">Nom complet<input className="input" name="name" autoComplete="name" required defaultValue={v.name} /></label>
              <label className="field">Adresse<input className="input" name="line1" autoComplete="address-line1" required defaultValue={v.line1} /></label>
              <label className="field">Complément d’adresse<input className="input" name="line2" autoComplete="address-line2" defaultValue={v.line2} /></label>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(120px,.4fr) minmax(0,1fr)", gap: ".7rem" }}>
                <label className="field">Code postal<input className="input" name="postal_code" autoComplete="postal-code" required defaultValue={v.postal_code} /></label>
                <label className="field">Ville<input className="input" name="city" autoComplete="address-level2" required defaultValue={v.city} /></label>
              </div>
              <label className="field">Région (si nécessaire)<input className="input" name="state" autoComplete="address-level1" defaultValue={v.state} /></label>
              <label className="field">Téléphone (si nécessaire)<input className="input" type="tel" name="phone" autoComplete="tel" defaultValue={v.phone} /></label>
            </fieldset>
            <fieldset className="buy-form shipping-methods" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend>Mode de livraison</legend>
              <p className="notice shipping-method-note">Les offres sont proposées par le transporteur fournisseur et/ou par un tarif configuré. Pour les produits fournisseur, le devis varie selon le pays, le poids et les articles du panier.</p>
              {shippingOptions.map((option) => (
                <label key={option.code} className="check shipping-option">
                  <input type="radio" name="shipping_method" value={option.code} checked={selected?.code === option.code} onChange={() => setSelectedCode(option.code)} />
                  <span className="shipping-option-content">
                    <span><strong>{option.label}</strong><small className="shipping-option-source">{option.source === "supplier" ? "Devis en direct du fournisseur" : "Tarif configuré"}</small></span>
                    <strong>{option.priceCents ? eur(option.priceCents) : "Offerte"}</strong>
                  </span>
                </label>
              ))}
            </fieldset>
          </>
        ) : null}
        <label className="check"><input type="checkbox" name="terms" required defaultChecked={v.terms === "on"} /><span>J&apos;ai lu et j&apos;accepte les <a href="/conditions-de-vente" target="_blank" rel="noopener">conditions de vente</a>.</span></label>
        {hasPaidDigital ? <label className="check"><input type="checkbox" name="waiver" required defaultChecked={v.waiver === "on"} /><span>Je demande la livraison immédiate du contenu numérique et je reconnais que je perds mon droit de rétractation dès le début du téléchargement.</span></label> : null}
        <Turnstile resetKey={state} />
        <button className="btn btn-primary btn-lg" type="submit" disabled={pending || (!!country && !selected)}>{pending ? (free ? "Envoi…" : "Redirection vers le paiement…") : free ? "Valider ma commande" : `Payer ${eur(totalCents)}`}</button>
        {state.message ? <p className="alert alert-err" role="alert">{state.message}</p> : null}
        {!free ? <p className="muted small">Le paiement s’effectue sur la page sécurisée de Stripe.</p> : null}
      </form>
      <aside className="cart-sum" aria-labelledby="rec-t">
        <h2 id="rec-t" style={{ fontSize: "1.2rem" }}>Votre commande</h2>
        <ul className="plain">{items.map((item) => (
          <li key={item.id} style={{ display: "flex", justifyContent: "space-between", gap: ".8rem", padding: ".3rem 0" }}>
            <span>{item.qty} × {item.title}</span><span>{item.total ? eur(item.total) : "Gratuit"}</span>
          </li>
        ))}</ul>
        <dl aria-live="polite">
          <div><dt>Sous-total</dt><dd>{eur(subtotalCents)}</dd></div>
          {selected ? <div><dt>Livraison</dt><dd>{selected.priceCents ? eur(selected.priceCents) : "Offerte"}</dd></div> : null}
          <div className="grand"><dt>Total de la commande</dt><dd>{eur(totalCents)}</dd></div>
        </dl>
        <aside className="notice checkout-tax-note" role="status" aria-label="Information sur les taxes">
          <strong>Taxes et frais éventuels</strong>
          <p>{automaticTaxEnabled
            ? "Stripe calcule les taxes applicables selon l’adresse de facturation ; le détail final apparaît avant paiement. Le devis transporteur peut aussi inclure des frais de douane dans le prix de livraison."
            : "Stripe Tax est désactivé : aucune taxe de vente n’est ajoutée automatiquement. Le devis transporteur peut inclure certains frais de douane ; d’autres droits peuvent rester dus à destination."}</p>
        </aside>
        <p><Link href="/panier">← Modifier le panier</Link></p>
      </aside>
    </div>
  );
}
