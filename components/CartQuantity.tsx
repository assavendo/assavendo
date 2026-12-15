"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { changeCartQty } from "@/app/actions/cart";

type Props = { productId: string; variantId?: string; quantity: number; max: number; label: string };

export default function CartQuantity({ productId, variantId, quantity, max, label }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");

  function change(delta: -1 | 1) {
    setMessage("");
    const form = new FormData();
    form.set("p", productId);
    form.set("v", variantId ?? "");
    form.set("delta", String(delta));
    startTransition(async () => {
      const result = await changeCartQty(form);
      setMessage(result.message);
      if (result.ok) router.refresh();
    });
  }

  return (
    <div className="cart-quantity" aria-label={`Quantité de ${label}`}>
      <span className="muted small">Quantité</span>
      <div className="qty-stepper">
        <button type="button" className="btn btn-ghost btn-sm qty-step" aria-label={`Diminuer la quantité de ${label}`} disabled={pending || quantity <= 1} onClick={() => change(-1)}>−</button>
        <output aria-live="polite" aria-label="Quantité actuelle">{quantity}</output>
        <button type="button" className="btn btn-ghost btn-sm qty-step" aria-label={`Augmenter la quantité de ${label}`} disabled={pending || quantity >= max} onClick={() => change(1)}>+</button>
      </div>
      {message ? <span className="sr-only" role="status">{message}</span> : null}
    </div>
  );
}
