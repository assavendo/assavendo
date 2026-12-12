import type { Metadata } from "next";
import Link from "next/link";
import { ClearCart } from "@/components/ClearCart";
import { checkoutReceipt } from "@/lib/orders";

export const metadata: Metadata = { title: "Suivi du paiement", alternates: { canonical: "/paiement/retour" }, robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = "force-dynamic";

export default async function Retour({ searchParams }: { searchParams: Promise<{ session_id?: string; commande?: string }> }) {
  const { session_id: sessionId, commande } = await searchParams;
  const receipt = await checkoutReceipt(sessionId, commande);
  const paid = receipt?.status === "paid";
  const pending = receipt?.status === "pending";
  const title = paid ? "Merci pour votre commande" : pending ? "Confirmation en attente"
    : receipt?.status === "refunded" ? "Commande remboursée" : receipt?.status === "canceled" ? "Commande annulée" : "Commande non vérifiée";
  return (
    <div className="section"><div className="wrap" style={{ maxWidth: 680 }}>
      <h1 style={{ fontSize: "clamp(2rem,4vw,3rem)" }}>{title}</h1>
      {paid ? (
        <>
          {sessionId ? <ClearCart sessionId={sessionId} /> : null}
          <p>{sessionId ? "Votre paiement est confirmé." : "Votre commande gratuite est enregistrée."} {receipt.needsReview ? "Notre équipe vérifie votre commande." : null}</p>
          <p>{receipt.emailSent ? "La confirmation et le lien de suivi ont été envoyés par e-mail. Pensez à vérifier vos courriers indésirables." : "La confirmation par e-mail n’est pas encore partie. Si vous ne la recevez pas dans quelques minutes, contactez-nous."}</p>
        </>
      ) : pending && sessionId ? (
        <>
          <p>Nous attendons la confirmation de Stripe. Ne relancez pas le paiement. Vous pouvez vérifier l’état ici ou attendre notre e-mail.</p>
          <a className="btn btn-primary" href={`/paiement/retour?session_id=${encodeURIComponent(sessionId)}`}>Actualiser le statut</a>
        </>
      ) : receipt ? <p>Cette commande ne sera pas livrée.</p> : (
        <p>Nous ne pouvons pas confirmer cette commande depuis ce navigateur. Si vous venez de payer, vérifiez vos e-mails ou contactez-nous avant de réessayer.</p>
      )}
      <p><Link href="/boutique">Retour à la boutique</Link> · <Link href="/contact?sujet=Suivi%20de%20commande">Contacter le service client</Link></p>
    </div></div>
  );
}
