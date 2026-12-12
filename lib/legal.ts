/** Les coordonnées publiées sont renseignées explicitement par le vendeur. */
export function legalInfo(env: Record<string, string | undefined> = process.env) {
  const info = {
    name: env.LEGAL_NAME?.trim(), form: env.LEGAL_FORM?.trim(), siret: env.LEGAL_SIRET?.trim(), vat: env.LEGAL_VAT?.trim(),
    address: env.LEGAL_ADDRESS?.trim(), email: env.LEGAL_EMAIL?.trim(), director: env.LEGAL_DIRECTOR?.trim(),
    host: env.LEGAL_HOST?.trim() || "Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723, États-Unis",
  };
  const required = {
    LEGAL_NAME: info.name, LEGAL_FORM: info.form, LEGAL_SIRET: /^\d{14}$/.test(info.siret?.replace(/\s/g, "") ?? ""),
    LEGAL_ADDRESS: info.address, LEGAL_EMAIL: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email ?? ""), LEGAL_DIRECTOR: info.director,
  };
  return { legal: info, missing: Object.entries(required).filter(([, valid]) => !valid).map(([key]) => key) };
}
export const { legal, missing } = legalInfo();

/** Version des conditions de vente acceptées : enregistrée avec chaque commande. À incrémenter à chaque modification du texte. */
export const TERMS_VERSION = "2026-10-20";
