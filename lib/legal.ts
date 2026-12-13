/** Public seller details are supplied explicitly; do not infer a legal identity from Stripe. */
export function legalInfo(env: Record<string, string | undefined> = process.env) {
  // The owner explicitly confirmed UK establishment and individual sole-trader status.
  // Keep these known facts as defaults; never infer a company number or VAT registration.
  const country = env.LEGAL_COUNTRY?.trim().toUpperCase() || "GB";
  const form = env.LEGAL_FORM?.trim() || "Sole trader (individual)";
  const info = {
    country,
    name: env.LEGAL_NAME?.trim(),
    businessName: env.LEGAL_BUSINESS_NAME?.trim() || "Assavendo",
    form,
    registration: env.LEGAL_REGISTRATION?.trim(),
    // No VAT number is inferred or published unless one is explicitly configured.
    vat: env.LEGAL_VAT?.trim(),
    address: env.LEGAL_ADDRESS?.trim(),
    email: env.LEGAL_EMAIL?.trim(),
    host: env.LEGAL_HOST?.trim() || "Vercel (hébergeur)",
  };
  // Do not publish or treat seller particulars as verified defaults. In particular,
  // the supplied Manchester address still needs the seller's confirmation before use.
  // Company registration and VAT numbers are not inferred from sole-trader status.
  const required = {
    LEGAL_COUNTRY: !!country && /^[A-Z]{2}$/.test(country),
    LEGAL_NAME: !!info.name,
    LEGAL_FORM: !!info.form,
    LEGAL_ADDRESS: !!info.address,
    LEGAL_EMAIL: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email ?? ""),
  };
  return { legal: info, missing: Object.entries(required).filter(([, valid]) => !valid).map(([key]) => key) };
}
export const { legal, missing } = legalInfo();

/** Increment when the seller completes and approves the draft terms. */
export const TERMS_VERSION = "2026-12-12-draft";
