"use client";

import { useId, useState } from "react";
import { eur, type Variant } from "@/lib/types";

export function QuantityStepper({ name, max, initial = 1, label = "Quantité", unitPrice, tracked, stockQty }: {
  name: string;
  max: number;
  initial?: number;
  label?: string;
  unitPrice: number;
  tracked: boolean;
  stockQty?: number;
}) {
  const [quantity, setQuantity] = useState(Math.min(max, Math.max(1, initial)));
  const id = useId();

  return (
    <div className="quantity-field">
      <span className="quantity-label" id={`${id}-label`}>{label}</span>
      <div className="quantity-stepper" role="group" aria-labelledby={`${id}-label`}>
        <button type="button" className="quantity-stepper-button" onClick={() => setQuantity((value) => Math.max(1, value - 1))} disabled={quantity <= 1} aria-label="Retirer une unité">−</button>
        <output className="quantity-stepper-value" aria-live="polite" aria-atomic="true">{quantity}</output>
        <button type="button" className="quantity-stepper-button" onClick={() => setQuantity((value) => Math.min(max, value + 1))} disabled={quantity >= max} aria-label="Ajouter une unité">+</button>
      </div>
      <div className="quantity-preview" aria-live="polite">
        <span><span className="muted small">Total sélectionné</span><strong>{eur(unitPrice * quantity)}</strong></span>
        {tracked ? <span><span className="muted small">Stock après sélection</span><strong>{Math.max(0, (stockQty ?? 0) - quantity)} disponible{(stockQty ?? 0) - quantity > 1 ? "s" : ""}</strong></span> : null}
      </div>
      <input type="hidden" name={name} value={quantity} />
    </div>
  );
}

export function VariantPicker({ variants, productPrice, tracked }: {
  variants: Variant[];
  productPrice: number;
  tracked: boolean;
}) {
  const selectId = useId();
  const [selectedId, setSelectedId] = useState("");
  const [quantity, setQuantity] = useState(1);
  const selected = variants.find((variant) => variant.id === selectedId);
  const maxQuantity = selected ? Math.max(1, Math.min(100, tracked ? selected.stock_qty : 100)) : 1;

  return (
    <div className="variant-picker">
      <label className="field" htmlFor={selectId}>Modèle / couleur</label>
      <select
        id={selectId}
        className="input variant-select"
        value={selectedId}
        onChange={(event) => { setSelectedId(event.target.value); setQuantity(1); }}
        required
      >
        <option value="">Choisissez une déclinaison</option>
        {variants.map((variant) => {
          const unavailable = tracked && variant.stock_qty <= 0;
          const price = variant.price_cents ?? productPrice;
          const stock = tracked ? ` · ${variant.stock_qty} en stock` : " · Disponible";
          return <option key={variant.id} value={variant.id} disabled={unavailable}>
            {variant.label} · {eur(price)}{stock}
          </option>;
        })}
      </select>

      {selected ? (
        <div className="variant-selection-summary" aria-live="polite">
          <div><span className="muted small">Prix unitaire</span><strong>{eur(selected.price_cents ?? productPrice)}</strong></div>
          <div><span className="muted small">Disponibilité après sélection</span><strong>{tracked ? `${Math.max(0, selected.stock_qty - quantity)} restante${selected.stock_qty - quantity > 1 ? "s" : ""}` : "Disponible"}</strong></div>
          <div><span className="muted small">Total sélectionné</span><strong>{eur((selected.price_cents ?? productPrice) * quantity)}</strong></div>
          <div className="quantity-field">
            <span className="quantity-label" id={`${selectId}-quantity`}>Quantité</span>
            <div className="quantity-stepper" role="group" aria-labelledby={`${selectId}-quantity`}>
              <button type="button" className="quantity-stepper-button" onClick={() => setQuantity((value) => Math.max(1, value - 1))} disabled={quantity <= 1} aria-label="Retirer une unité">−</button>
              <output className="quantity-stepper-value" aria-live="polite" aria-atomic="true">{quantity}</output>
              <button type="button" className="quantity-stepper-button" onClick={() => setQuantity((value) => Math.min(maxQuantity, value + 1))} disabled={quantity >= maxQuantity} aria-label="Ajouter une unité">+</button>
            </div>
          </div>
        </div>
      ) : <p className="muted small variant-picker-hint">Sélectionnez un modèle pour choisir la quantité.</p>}

      {variants.map((variant) => (
        <input key={variant.id} type="hidden" name={`variant_qty_${variant.id}`} value={variant.id === selectedId ? quantity : 0} />
      ))}
    </div>
  );
}
