import { legal, missing } from "@/lib/legal";
export function Todo() {
  if (!missing.length) return null;
  return <p className="todo" role="note">Les informations du vendeur sont en cours de finalisation. Les commandes en ligne ne sont pas encore ouvertes.</p>;
}
export const v = (x?: string) => x || "Non renseigné";
export { legal };
