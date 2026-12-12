import type { Metadata } from "next";
import { Todo, legal, v } from "@/components/LegalPage";
export const metadata: Metadata = { title: "Mentions légales — ébauche", alternates: { canonical: "/mentions-legales" }, robots: { index: false } };
export default function Page() {
  return <div className="section legal"><div className="wrap" style={{ maxWidth: 780 }}>
    <h1>Mentions légales</h1><Todo />
    <h2>Éditeur du site</h2>
    <p>Nom légal de l&apos;exploitant : {v(legal.name)}{legal.businessName ? <><br />Nom commercial : {legal.businessName}</> : null}{legal.form ? <><br />Statut déclaré : {legal.form}</> : null}<br />Pays d&apos;établissement déclaré : {v(legal.country)}<br />Adresse postale : {v(legal.address)}<br />E-mail : {v(legal.email)}{legal.registration ? <><br />Numéro d&apos;enregistrement (si applicable) : {legal.registration}</> : null}{legal.vat ? <><br />Numéro de TVA (si applicable) : {legal.vat}</> : null}</p>
    <p>Assavendo est le nom commercial déclaré par l&apos;exploitant individuel. Le numéro de société figurant sur le document fourni correspond à une société distincte et n&apos;est pas présenté ici comme le numéro d&apos;enregistrement de l&apos;exploitant individuel.</p>
    <h2>Hébergement</h2><p>{legal.host}</p>
    <h2>Propriété intellectuelle</h2><p>Les contenus, outils, code et éléments graphiques du site sont exploités par l&apos;éditeur, sauf mention contraire. Les visuels de fournisseurs, marques et tiers restent soumis aux droits de leurs titulaires ; les droits et crédits de chaque produit doivent être vérifiés avant publication.</p>
    <h2>Responsabilité</h2><p>Les outils proposés sont fournis à titre d&apos;information et d&apos;aide au calcul. Leurs résultats dépendent des données saisies et ne constituent ni un conseil juridique ou fiscal, ni un conseil financier, ni un engagement de résultat.</p>
  </div></div>;
}
