"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { changeCartQty } from "@/app/actions/cart";

type Props = { productId: string; variantId?: string; quantity: number; max: number; label: string };

export default function CartQuantity({ productId, variantId, quantity, max, label }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [displayQuantity, setDisplayQuantity] = useState(quantity);
  const [message, setMessage] = useState("");

  function change(delta: -1 | 1) {
    if (pending) return;
    setMessage("Mise à jour du panier…");
    setDisplayQuantity((current) => current + delta);
    const form = new FormData();
    form.set("p", productId);
    form.set("v", variantId ?? "");
    form.set("delta", String(delta));

    startTransition(async () => {
      // Si l’utilisateur navigue avant la réponse, attendre l’écriture du cookie puis charger
      // la destination avec les données à jour au lieu de montrer l’ancien panier.
      let destination: string | null = null;
      const holdNavigation = (event: MouseEvent) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const anchor = target.closest("a[href]");
        if (!(anchor instanceof HTMLAnchorElement)) return;
        const url = new URL(anchor.href, window.location.href);
        if (url.origin !== window.location.origin) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        destination = url.href;
      };
      document.addEventListener("click", holdNavigation, true);
      try {
        const result = await changeCartQty(form);
        if (!result.ok) {
          setDisplayQuantity(quantity);
          setMessage(result.message);
          return;
        }
        setMessage("Panier mis à jour.");
        window.dispatchEvent(new Event("av-cart-update"));
        if (destination) window.location.assign(destination);
        else router.refresh();
      } catch {
        setDisplayQuantity(quantity);
        setMessage("La quantité n’a pas pu être mise à jour. Réessayez.");
      } finally {
        document.removeEventListener("click", holdNavigation, true);
      }
    });
  }

  return (
    <div className="cart-quantity" aria-label={`Quantité de ${label}`}>
      <span className="muted small">Quantité</span>
      <div className="qty-stepper">
        <button type="button" className="btn btn-ghost btn-sm qty-step" aria-label={`Diminuer la quantité de ${label}`} disabled={pending || displayQuantity <= 1} onClick={() => change(-1)}>−</button>
        <output aria-live="polite" aria-label="Quantité actuelle">{displayQuantity}</output>
        <button type="button" className="btn btn-ghost btn-sm qty-step" aria-label={`Augmenter la quantité de ${label}`} disabled={pending || displayQuantity >= max} onClick={() => change(1)}>+</button>
      </div>
      {message ? <span className={`cart-quantity-status${pending ? " is-pending" : ""}`} role="status">{message}</span> : null}
    </div>
  );
}
