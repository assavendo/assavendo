"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { checkoutBlockers } from "@/lib/checkout";

const back = (kind: "ok" | "erreur", message: string, section?: "market"): never => {
  const context = section ? `&section=${section}` : "";
  const anchor = section === "market" ? "#market-title" : "";
  redirect(`/admin/parametres?${kind}=${encodeURIComponent(message)}${context}${anchor}`);
};
const reason = z.string().trim().min(15, "Expliquez la raison (15 caractères minimum). ").max(500);
const code = z.string().trim().regex(/^[A-Z]{2}$/, "Code de marché à deux lettres requis.");
const status = z.enum(["pending", "approved", "rejected", "legacy"]);
const settingsPath = "/admin/parametres";

async function requireSettingsAdmin() {
  const admin = await requireAdmin(settingsPath);
  if (!admin.mfaRequired) redirect("/admin/securite?erreur=mfa");
  return admin;
}

async function redirectForMfa(sb: Awaited<ReturnType<typeof requireAdmin>>["sb"]): Promise<never> {
  const { data: factors } = await sb.auth.mfa.listFactors();
  const hasVerifiedTotp = (factors?.totp ?? []).some((factor) => factor.status === "verified");
  if (hasVerifiedTotp) redirect(`/admin/mfa?next=${encodeURIComponent(settingsPath)}`);
  redirect("/admin/securite?erreur=mfa");
}

async function settingsError(sb: Awaited<ReturnType<typeof requireAdmin>>["sb"], message: string, section?: "market"): Promise<never> {
  if (message.includes("admin_mfa_required")) return redirectForMfa(sb);
  return back("erreur", safeError(message), section);
}

function safeError(message: string): string {
  if (message.includes("admin_mfa_required")) return "Confirmez votre second facteur (MFA) avant de modifier un réglage sensible.";
  if (message.includes("digital_readiness_incomplete")) return "Marché non activé : passez fiscalité, conformité, prix et paiement à « Validé explicitement ». Le statut Hérité ne suffit pas.";
  if (message.includes("physical_readiness_incomplete")) return "Marché physique non activé : passez fiscalité, transport, conformité, prix et paiement à « Validé explicitement ». Le statut Hérité ne suffit pas.";
  if (message.includes("physical_shipping_disabled")) return "Cochez « Autoriser l’expédition vers ce pays » avant d’ouvrir la vente physique.";
  if (message.includes("physical_checkout_disabled")) return "Activez aussi le checkout administrateur avant les ventes physiques.";
  if (message.includes("physical_route_missing")) return "Marché physique non activé : il faut un produit physique publié, un mapping fournisseur avec stock positif synchronisé depuis moins de 24 h et un service de livraison actif/confirmé couvrant ce pays.";
  if (message.includes("market_in_use")) return "Ce marché est lié à des commandes, des mappings ou des services. Désactivez ou réaffectez ces éléments avant de le supprimer.";
  if (message.includes("market_exists")) return "Ce code marché existe déjà.";
  if (message.includes("market_not_found")) return "Marché introuvable.";
  if (message.includes("currency_not_supported")) return "Seule la devise EUR est actuellement prise en charge par le catalogue et le checkout.";
  if (message.includes("reason_required")) return "Ajoutez une raison détaillée (15 à 500 caractères).";
  return "Enregistrement refusé. Vérifiez les champs, la MFA et les prérequis opérationnels.";
}

function refreshSettings() {
  revalidateTag("store-settings");
  revalidateTag("products");
  revalidateTag("categories");
  revalidatePath("/", "layout");
  revalidatePath("/admin/parametres");
  revalidatePath("/admin/dropshipping");
  revalidatePath("/commande");
  revalidatePath("/panier");
}

export async function saveStoreSettings(form: FormData) {
  const { sb } = await requireSettingsAdmin();
  const parsed = z.object({
    checkout_enabled: z.string().optional(),
    physical_sales_enabled: z.string().optional(),
    currency: z.literal("EUR"),
    default_margin_percent: z.coerce.number().min(0).max(90),
    default_markup_eur: z.coerce.number().min(0).max(100_000),
    reason,
  }).safeParse({
    checkout_enabled: form.get("checkout_enabled") === "on" ? "on" : "",
    physical_sales_enabled: form.get("physical_sales_enabled") === "on" ? "on" : "",
    currency: String(form.get("currency") ?? ""),
    default_margin_percent: String(form.get("default_margin_percent") ?? ""),
    default_markup_eur: String(form.get("default_markup_eur") ?? ""),
    reason: String(form.get("reason") ?? ""),
  });
  if (!parsed.success) return back("erreur", parsed.error.issues[0]?.message ?? "Réglages invalides.");

  const physicalSalesEnabled = parsed.data.physical_sales_enabled === "on";
  const checkoutEnabled = parsed.data.checkout_enabled === "on";
  const blockers = checkoutBlockers(true);
  if (checkoutEnabled && blockers.length) {
    return back("erreur", "Checkout non activé : réglez d’abord les prérequis indiqués sur cette page : " + blockers.join(", ") + ".");
  }
  if (physicalSalesEnabled && !checkoutEnabled) {
    return back("erreur", "Cochez aussi « Autoriser le checkout » pour activer les ventes physiques.");
  }

  const { error } = await sb.rpc("admin_save_store_settings", {
    p_checkout_enabled: parsed.data.checkout_enabled === "on",
    p_physical_sales_enabled: physicalSalesEnabled,
    p_default_currency: parsed.data.currency,
    p_default_supplier_margin_bps: Math.round(parsed.data.default_margin_percent * 100),
    p_default_supplier_markup_cents: Math.round(parsed.data.default_markup_eur * 100),
    p_reason: parsed.data.reason,
  });
  if (error) return settingsError(sb, error.message);
  refreshSettings();
  return back("ok", "Réglages enregistrés et journalisés.");
}

export async function createMarket(form: FormData) {
  const { sb } = await requireSettingsAdmin();
  const parsed = z.object({
    code: code.transform((v) => v.toUpperCase()),
    name: z.string().trim().min(2).max(100),
    language: z.string().trim().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
    reason,
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return back("erreur", parsed.error.issues[0]?.message ?? "Marché invalide.");
  const { error } = await sb.rpc("admin_create_market", {
    p_code: parsed.data.code, p_name: parsed.data.name, p_language: parsed.data.language, p_reason: parsed.data.reason,
  });
  if (error) return settingsError(sb, error.message);
  refreshSettings();
  return back("ok", `${parsed.data.name} ajouté, désactivé et en attente de validation.`);
}

export async function saveMarketSettings(form: FormData) {
  const { sb } = await requireSettingsAdmin();
  const parsed = z.object({
    code,
    digital_sell_enabled: z.string().optional(),
    physical_sell_enabled: z.string().optional(),
    ship_enabled: z.string().optional(),
    tax_status: status,
    shipping_status: status,
    compliance_status: status,
    pricing_status: status,
    payment_status: status,
    reason,
  }).safeParse({
    code: String(form.get("code") ?? ""),
    digital_sell_enabled: form.get("digital_sell_enabled") === "on" ? "on" : "",
    physical_sell_enabled: form.get("physical_sell_enabled") === "on" ? "on" : "",
    ship_enabled: form.get("ship_enabled") === "on" ? "on" : "",
    tax_status: String(form.get("tax_status") ?? "pending"),
    shipping_status: String(form.get("shipping_status") ?? "pending"),
    compliance_status: String(form.get("compliance_status") ?? "pending"),
    pricing_status: String(form.get("pricing_status") ?? "pending"),
    payment_status: String(form.get("payment_status") ?? "pending"),
    reason: String(form.get("reason") ?? ""),
  });
  if (!parsed.success) return back("erreur", parsed.error.issues[0]?.message ?? "Paramètres du marché invalides.", "market");

  const d = parsed.data;
  let error: { message: string } | null = null;
  try {
    ({ error } = await sb.rpc("admin_update_market", {
      p_code: d.code,
      p_digital_sell_enabled: d.digital_sell_enabled === "on",
      p_physical_sell_enabled: d.physical_sell_enabled === "on",
      p_ship_enabled: d.ship_enabled === "on",
      p_tax_status: d.tax_status,
      p_shipping_status: d.shipping_status,
      p_compliance_status: d.compliance_status,
      p_pricing_status: d.pricing_status,
      p_payment_status: d.payment_status,
      p_reason: d.reason,
    }));
  } catch {
    return back("erreur", "Le serveur n’a pas pu joindre la base de données pour enregistrer ce marché. Réessayez.", "market");
  }
  if (error) return settingsError(sb, error.message, "market");
  refreshSettings();
  return back("ok", `Marché ${d.code} enregistré et journalisé.`, "market");
}

export async function deleteMarket(form: FormData) {
  const { sb } = await requireSettingsAdmin();
  const parsed = z.object({ code, confirm: z.literal("SUPPRIMER"), reason }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return back("erreur", parsed.error.issues[0]?.message ?? "Confirmation de suppression invalide.");
  const { error } = await sb.rpc("admin_delete_market", {
    p_code: parsed.data.code, p_confirm: parsed.data.confirm, p_reason: parsed.data.reason,
  });
  if (error) return settingsError(sb, error.message);
  refreshSettings();
  return back("ok", `Marché ${parsed.data.code} supprimé.`);
}
