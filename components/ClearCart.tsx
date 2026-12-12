"use client";
import { useEffect } from "react";
import { clearPaidCart } from "@/app/actions/cart";

/** Le serveur revérifie la commande et l'absence de changement du panier. */
export function ClearCart({ sessionId }: { sessionId: string }) {
  useEffect(() => {
    void clearPaidCart(sessionId).then(() => window.dispatchEvent(new Event("av-cart-update")));
  }, [sessionId]);
  return null;
}
