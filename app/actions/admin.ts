"use server";
import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath, revalidateTag } from "next/cache";
import { requireAdmin, requireAdminBase } from "@/lib/admin";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";
import { slugify } from "@/lib/slug";
import { toolKeys } from "@/lib/tool-keys";
import { slugProblem, validatePublishable } from "@/lib/content-rules";
import { publicationIssue } from "@/lib/product-rules";
import { isAllowedImageUrl } from "@/lib/images";
import { allow } from "@/lib/rate-limit";
import { formValues } from "@/lib/form";
import { sendCartOrderEmail } from "@/lib/orders";
import { esc, sendEmail } from "@/lib/email";
import { siteUrl } from "@/lib/env";
import { parseWholesaleTierInput } from "@/lib/wholesale";
import { safeExternalHttpsUrl } from "@/lib/urls";

export type AdminState = { error?: string; ok?: string; values?: Record<string, string> };
const adminNext = (value: FormDataEntryValue | null) => {
  const v = String(value ?? "");
  return /^\/admin(?:\/[a-z0-9/_-]+)?$/.test(v) ? v : "/admin";
};

export async function verifyAdminMfa(form: FormData) {
  const { sb } = await requireAdminBase();
  const next = adminNext(form.get("next"));
  const fail = () => redirect("/admin/mfa?next=" + encodeURIComponent(next) + "&erreur=1");
  const parsed = z.string().regex(/^\d{6}$/, "Saisissez le code à 6 chiffres.").safeParse(String(form.get("code") ?? ""));
  if (!parsed.success) return fail();
  if (!(await allow("admin-mfa", 6, 600))) return redirect("/admin/mfa?next=" + encodeURIComponent(next) + "&erreur=limite");
  const { data: factors, error: factorsError } = await sb.auth.mfa.listFactors();
  const factor = (factors?.totp ?? []).find((f) => f.status === "verified");
  if (factorsError || !factor) return fail();
  const { data: challenge, error: challengeError } = await sb.auth.mfa.challenge({ factorId: factor.id });
  if (challengeError || !challenge) return fail();
  const { error } = await sb.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code: parsed.data });
  if (error) return fail();
  redirect(next);
}

export async function unenrollAdminMfa(form: FormData) {
  const { sb } = await requireAdmin();
  if (String(form.get("confirm") ?? "") !== "DESACTIVER") redirect("/admin/securite?erreur=confirmation");
  const factorId = z.string().uuid().parse(form.get("factorId"));
  const { error } = await sb.auth.mfa.unenroll({ factorId });
  if (error) throw new Error("Impossible de désactiver le second facteur : " + error.message);
  revalidatePath("/admin"); revalidatePath("/admin/securite");
  redirect("/admin/securite?mfa=off");
}


export async function signIn(_: unknown, form: FormData) {
  const parsed = z.object({ email: z.string().email(), password: z.string().min(8) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Identifiants invalides." };
  if (!(await allow("admin-login", 8, 900))) return { error: "Trop de tentatives de connexion. Réessayez dans quelques minutes." };
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword(parsed.data);
  if (error) return { error: "E-mail ou mot de passe incorrect." };
  redirect("/admin");
}
export async function signOut() { const sb = await supabaseServer(); await sb.auth.signOut(); redirect("/admin/login"); }

const lines = (s: FormDataEntryValue | null) => String(s ?? "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const csv = (s: FormDataEntryValue | null) => String(s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const text = (max: number) => z.string().trim().max(max);

const problemSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  title: z.string().trim().min(4, "Le titre est trop court.").max(160),
  slug: text(80).optional(), domain_id: z.string().uuid().optional().or(z.literal("")),
  hook: text(300), who: text(300), symptom: text(2000), cost: text(2000), cause: text(2000), what_we_do: text(4000), outcome: text(2000), tool_intro: text(600),
  format: z.enum(["tool", "study"]), tool_key: text(40).optional(), status: z.enum(["draft", "published", "archived"]),
  cover_url: z.string().url().max(600).optional().or(z.literal("")), cover_alt: text(300), cover_credit: text(300).optional(), sort: z.coerce.number().int().min(0).max(100000), featured: z.string().optional(),
  seo_title: text(70).optional(), seo_description: text(170).optional(), publish_at: z.string().optional(),
});

export async function saveProblem(_: unknown, form: FormData): Promise<AdminState> {
  const { sb } = await requireAdmin();
  const values = { ...formValues(form), audiences: form.getAll("audiences").map(String).join(",") };
  const fail = (error: string): AdminState => ({ error, values });
  const parsed = problemSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Formulaire invalide.");
  const d = parsed.data;
  if (d.format === "tool" && !(toolKeys as readonly string[]).includes(d.tool_key ?? "")) return fail("Choisissez un outil existant, ou passez le contenu en « Explication ».");
  if (d.cover_url && !isAllowedImageUrl(d.cover_url)) return fail("Cette image ne provient pas d'une source autorisée (Unsplash ou vos envois).");
  if (d.cover_url && !d.cover_alt) return fail("Ajoutez le texte alternatif de l'image de couverture.");
  const slug = slugify(d.slug || d.title);
  const slugErr = slugProblem(slug); if (slugErr) return fail(slugErr);
  const row = {
    title: d.title, slug, domain_id: d.domain_id || null, hook: d.hook, who: d.who, symptom: d.symptom, cost: d.cost, cause: d.cause, what_we_do: d.what_we_do, outcome: d.outcome,
    deliverables: lines(form.get("deliverables")), stack: csv(form.get("stack")), audiences: form.getAll("audiences").map(String).filter((a) => ["entreprise", "particulier"].includes(a)),
    format: d.format, tool_key: d.format === "tool" ? d.tool_key! : null, tool_intro: d.tool_intro, status: d.status, featured: d.featured === "on", sort: d.sort,
    cover_url: d.cover_url || null, cover_alt: d.cover_alt, cover_credit: d.cover_credit || null,
    seo_title: d.seo_title || null, seo_description: d.seo_description || null, publish_at: d.publish_at ? new Date(d.publish_at).toISOString() : null,
  };
  if (d.status === "published") {
    const errors = validatePublishable(row);
    if (errors.length) return fail("Publication impossible : " + errors.join(" "));
  }
  if (d.id) {
    // La date de première publication est conservée ; elle n'est posée que lors du premier passage en « Publié ».
    const { data: cur, error: curErr } = await sb.from("problems").select("published_at").eq("id", d.id).maybeSingle();
    if (curErr) return fail("Lecture impossible : " + curErr.message);
    const published_at = d.status === "published" ? cur?.published_at ?? new Date().toISOString() : cur?.published_at ?? null;
    const { error } = await sb.from("problems").update({ ...row, published_at }).eq("id", d.id);
    if (error) return fail(error.code === "23505" ? "Cette adresse (slug) existe déjà." : "Enregistrement impossible : " + error.message);
  } else {
    const { data, error } = await sb.from("problems").insert({ ...row, published_at: d.status === "published" ? new Date().toISOString() : null }).select("id").single();
    if (error || !data) return fail(error?.code === "23505" ? "Cette adresse (slug) existe déjà." : "Enregistrement impossible : " + (error?.message ?? "inconnu"));
    revalidateTag("problems"); revalidatePath("/problemes"); revalidatePath("/"); revalidatePath("/admin/problemes");
    redirect(`/admin/problemes?id=${data.id}&cree=1`);   // le formulaire repart de l'enregistrement créé : un second clic ne crée pas de doublon
  }
  revalidateTag("problems"); revalidatePath("/problemes"); revalidatePath("/"); revalidatePath("/admin/problemes");
  return { ok: d.status === "published" ? "Enregistré et publié." : "Enregistré." };
}

export async function deleteProblem(form: FormData) {
  const { sb } = await requireAdmin();
  const id = z.string().uuid().parse(form.get("id"));
  const { error } = await sb.from("problems").delete().eq("id", id);
  if (error) throw new Error("Suppression impossible : " + error.message);
  revalidateTag("problems"); revalidatePath("/problemes"); revalidatePath("/admin/problemes"); redirect("/admin/problemes");
}

const productSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")), title: z.string().trim().min(2, "Le nom du produit est obligatoire.").max(180, "Le nom du produit est trop long (180 caractères maximum)."), slug: text(80).optional(),
  summary: z.string().trim().min(12, "Le résumé doit faire au moins 12 caractères.").max(500), description: text(8000),
  kind: z.enum(["digital", "service", "physical"]), price: z.string().trim().regex(/^\d+(?:[.,]\d{1,2})?$/, "Saisissez le prix en euros (0 pour gratuit).").transform((s) => Number(s.replace(",", "."))).pipe(z.number().max(100000)), status: z.enum(["draft", "published", "archived"]),
  demo_url: z.string().url().refine((url) => safeExternalHttpsUrl(url) !== null, "Le lien de démonstration doit être une URL HTTPS publique.").optional().or(z.literal("")), deliverable_path: text(300).optional(), deliverable_name: text(200).optional(),
});
const optInt = (form: FormData, k: string, max = 1_000_000): number | null | "invalid" => {
  const raw = String(form.get(k) ?? "").trim(); if (!raw) return null;
  const n = Number(raw.replace(",", ".")); return Number.isInteger(n) && n >= 0 && n <= max ? n : "invalid";
};
const euros = (form: FormData, k: string): number | null | "invalid" => {
  const raw = String(form.get(k) ?? "").trim(); if (!raw) return null;
  const n = Number(raw.replace(",", ".")); return Number.isFinite(n) && n >= 0 && n <= 100000 ? Math.round(n * 100) : "invalid";
};

export async function saveProduct(_: unknown, form: FormData): Promise<AdminState> {
  const { sb } = await requireAdmin();
  const values = formValues(form);
  const fail = (error: string): AdminState => ({ error, values });
  const parsed = productSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Formulaire invalide.");
  const d = parsed.data; const cents = Math.round(d.price * 100);
  if (cents > 0 && cents < 50) return fail("Stripe exige un montant d'au moins 0,50 €.");
  const wholesale_tiers = form.has("wholesale_tiers") && d.kind === "physical"
    ? parseWholesaleTierInput(String(form.get("wholesale_tiers") ?? "")) : [];
  if (wholesale_tiers === null) return fail("Paliers invalides : utilisez par exemple 5:5, 10:10 (seuil:remise %), sans seuil répété.");
  const images = [...form.getAll("img_url")].map((u, i) => ({ url: String(u), alt: String(form.getAll("img_alt")[i] ?? ""), credit: String(form.getAll("img_credit")[i] ?? "") || undefined })).filter((i) => i.url);
  if (images.some((i) => !isAllowedImageUrl(i.url))) return fail("Une image ne provient pas d'une source autorisée (Unsplash ou vos envois) : elle ne s'afficherait pas.");
  const listing = {
    title: d.title, slug: slugify(d.slug || d.title), summary: d.summary, description: d.description,
    price_cents: cents, features: lines(form.get("features")), images, category_id: String(form.get("category_id") ?? "") || null,
  };
  const issue = publicationIssue(listing);
  if (d.status === "published" && issue) return fail(issue);
  let id = d.id || undefined;
  // Un produit numérique ne peut pas être publié sans fichier livrable réellement enregistré.
  if (d.status === "published" && d.kind === "digital") {
    const { data: existing } = id && !d.deliverable_path
      ? await sb.from("product_deliverables").select("storage_path").eq("product_id", id).maybeSingle() : { data: null };
    const path = d.deliverable_path || existing?.storage_path;
    if (!path || !(await sb.storage.from("deliverables").exists(path)).data) {
      return fail("Fichier introuvable dans le stockage privé. Envoyez le livrable avant de publier.");
    }
  }
  // Pour une nouvelle association, rendre la fiche visible seulement après la liaison réussie.
  const publishAfterUpload = d.status === "published" && d.kind === "digital" && !!d.deliverable_path;
  const { category_id: catId, ...fields } = listing;
  const row: Record<string, unknown> = { ...fields, kind: d.kind, demo_url: d.demo_url || null,
    status: publishAfterUpload ? "draft" : d.status, allow_comments: form.get("allow_comments") === "on", allow_reviews: form.get("allow_reviews") === "on" };
  // Champs de catalogue : présents seulement si la migration catalogue est appliquée (le formulaire les affiche alors)
  if (form.has("category_id")) {
    let attrDefs: { key: string; type: string; values?: string[] }[] = [];
    if (catId) {
      const { data: cat } = await sb.from("categories").select("id, kind, parent_id, sellable, note, attributes").eq("id", catId).maybeSingle();
      if (!cat) return fail("Catégorie introuvable.");
      if (d.status === "published" && cat.kind !== d.kind) return fail("Le type du produit et la catégorie choisie doivent correspondre.");
      if (d.status === "published" && !cat.sellable) return fail("Publication impossible : " + (cat.note || "cette famille n'est pas encore validée pour la vente."));
      attrDefs = [...(cat.attributes ?? [])];
      if (cat.parent_id) { const { data: par } = await sb.from("categories").select("attributes").eq("id", cat.parent_id).maybeSingle(); attrDefs = [...attrDefs, ...(par?.attributes ?? [])]; }
    }
    const attributes: Record<string, string | number | boolean> = {};
    for (const a of attrDefs) {
      const raw = String(form.get(`attr_${a.key}`) ?? "").trim(); if (!raw) continue;
      if (a.type === "enum" && !a.values?.includes(raw)) return fail(`Valeur invalide pour « ${a.key} ».`);
      if (a.type === "number") { const n = Number(raw.replace(",", ".")); if (!Number.isFinite(n)) return fail(`« ${a.key} » doit être un nombre.`); attributes[a.key] = n; }
      else if (a.type === "boolean") attributes[a.key] = raw === "true";
      else attributes[a.key] = raw.slice(0, 120);
    }
    const compare = euros(form, "compare_at");
    if (compare === "invalid") return fail("Ancien prix invalide.");
    if (compare !== null && compare <= cents) return fail("L'ancien prix barré doit être supérieur au prix actuel (aucune fausse remise).");
    let brand_id: string | null = null;
    const brandName = String(form.get("brand") ?? "").trim().slice(0, 120);
    if (brandName) {
      const bslug = slugify(brandName) || "marque";
      const { data: b } = await sb.from("brands").select("id").eq("slug", bslug).maybeSingle();
      if (b) brand_id = b.id;
      else {
        const { data: nb, error: be } = await sb.from("brands").insert({ slug: bslug, name: brandName }).select("id").single();
        if (be || !nb) return fail("Marque non enregistrée : " + (be?.message ?? "erreur"));
        brand_id = nb.id;
      }
    }
    Object.assign(row, { category_id: catId, brand_id, compare_at_cents: compare, attributes, tags: String(form.get("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 20) });
    if (form.has("wholesale_tiers")) row.wholesale_tiers = wholesale_tiers;
    if (form.has("sku")) {
      const gtin = String(form.get("gtin") ?? "").trim();
      if (gtin && !/^[0-9]{8,14}$/.test(gtin)) return fail("Le code-barres doit contenir 8 à 14 chiffres.");
      const origin = String(form.get("origin_country") ?? "").trim().toUpperCase();
      if (origin && !/^[A-Z]{2}$/.test(origin)) return fail("Le pays d'origine s'indique par un code à 2 lettres (FR, DE…).");
      const n = { weight_g: optInt(form, "weight_g"), delivery_min_days: optInt(form, "delivery_min_days", 365), delivery_max_days: optInt(form, "delivery_max_days", 365), warranty_months: optInt(form, "warranty_months", 240), return_days: optInt(form, "return_days", 365), stock_qty: optInt(form, "stock_qty"), low_stock_threshold: optInt(form, "low_stock_threshold", 100_000) };
      for (const [k, val] of Object.entries(n)) if (val === "invalid") return fail(`Valeur invalide pour « ${k} » : entrez un nombre entier positif.`);
      const ship = euros(form, "shipping");
      if (ship === "invalid") return fail("Frais de livraison invalides.");
      const num = (x: number | null | "invalid") => (x === "invalid" ? null : x);
      const dmin = num(n.delivery_min_days), dmax = num(n.delivery_max_days);
      if (dmin !== null && dmax !== null && dmin > dmax) return fail("Le délai minimum ne peut pas dépasser le délai maximum.");
      if (d.status === "published" && d.kind === "physical" && (dmin === null || dmax === null)) return fail("Un produit physique publié doit indiquer son délai de livraison (minimum et maximum).");
      Object.assign(row, {
        sku: String(form.get("sku") ?? "").trim() || null, gtin: gtin || null, origin_country: origin || null, shipping_cents: ship ?? 0,
        track_stock: form.get("track_stock") === "on", weight_g: num(n.weight_g), delivery_min_days: dmin, delivery_max_days: dmax, warranty_months: num(n.warranty_months),
        return_days: num(n.return_days) ?? 14, stock_qty: num(n.stock_qty) ?? 0, low_stock_threshold: num(n.low_stock_threshold) ?? 3,
      });
    }
  }

  if (id) {
    const { data: cur } = await sb.from("products").select("published_at").eq("id", id).maybeSingle();
    const published_at = d.status === "published" ? cur?.published_at ?? new Date().toISOString() : cur?.published_at ?? null;
    const { error } = await sb.from("products").update({ ...row, published_at }).eq("id", id);
    if (error) return fail(error.code === "23505" ? "Cette adresse (slug) ou cette référence (SKU) existe déjà." : error.message);
  } else {
    const { data, error } = await sb.from("products").insert({ ...row, published_at: d.status === "published" ? new Date().toISOString() : null }).select("id").single();
    if (error || !data) return fail(error?.code === "23505" ? "Cette adresse (slug) existe déjà." : (error?.message ?? "Enregistrement impossible."));
    id = data.id;
  }
  if (d.kind === "digital" && d.deliverable_path) {
    const { error } = await sb.from("product_deliverables").upsert({ product_id: id!, storage_path: d.deliverable_path, file_name: d.deliverable_name || "fichier" });
    if (error) return fail("Produit enregistré, mais le fichier livrable n'a pas pu être rattaché : " + error.message);
  }
  if (publishAfterUpload) {
    const { error } = await sb.from("products").update({ status: "published" }).eq("id", id!).select("id").single();
    if (error) return fail("Le fichier est enregistré, mais la publication du brouillon a échoué.");
  }
  revalidateTag("products"); revalidateTag("brands"); revalidatePath("/"); revalidatePath("/boutique"); revalidatePath("/numerique"); revalidatePath("/promotions"); revalidatePath("/admin/produits");
  if (!d.id) redirect(`/admin/produits?id=${id}&cree=1`);
  return { ok: "Produit enregistré." };
}


const productVariantSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  product_id: z.string().uuid(),
  label: z.string().trim().min(1, "Le libellé de la variante est obligatoire.").max(160),
  sku: z.string().trim().max(64).optional().or(z.literal("")),
  options_json: z.string().trim().max(4000).optional().or(z.literal("")),
  price: z.string().trim().max(30).optional().or(z.literal("")),
  stock_qty: z.coerce.number().int().min(0).max(1_000_000),
  sort: z.coerce.number().int().min(0).max(100_000),
  active: z.string().optional(),
});

export async function saveProductVariant(_: unknown, form: FormData): Promise<AdminState> {
  const { sb } = await requireAdmin();
  const values = formValues(form);
  const fail = (error: string): AdminState => ({ error, values });
  const parsed = productVariantSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Variante invalide.");

  const d = parsed.data;
  const { data: product } = await sb.from("products").select("id").eq("id", d.product_id).maybeSingle();
  if (!product) return fail("Produit introuvable.");

  const options: Record<string, string> = {};
  const optionsJson = d.options_json ?? "";
  if (optionsJson) {
    try {
      const raw = JSON.parse(optionsJson) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("Les options doivent être un objet JSON.");
      const entries = Object.entries(raw);
      if (entries.length > 20) return fail("Une variante ne peut pas contenir plus de 20 options.");
      for (const [key, value] of entries) {
        const k = key.trim().slice(0, 80);
        if (!k || typeof value !== "string" || value.trim().length > 120) return fail("Chaque option doit être un couple clé/valeur texte, borné.");
        options[k] = value.trim();
      }
    } catch {
      return fail("Le JSON des options est invalide.");
    }
  }

  let price_cents: number | null = null;
  if (d.price) {
    const parsedPrice = euros(form, "price");
    if (parsedPrice === "invalid") return fail("Le prix de la variante est invalide.");
    price_cents = parsedPrice;
  }

  const sku = (d.sku ?? "").trim() || null;
  const row = {
    product_id: d.product_id,
    sku,
    label: d.label,
    options,
    price_cents,
    stock_qty: d.stock_qty,
    active: d.active === "on",
    sort: d.sort,
  };

  if (d.id) {
    const { data: current, error: currentError } = await sb.from("product_variants").select("id,product_id").eq("id", d.id).maybeSingle();
    if (currentError || !current || current.product_id !== d.product_id) return fail("Variante introuvable pour ce produit.");
    const { error } = await sb.from("product_variants").update(row).eq("id", d.id).eq("product_id", d.product_id);
    if (error) return fail(error.code === "23505" ? "Cette référence SKU existe déjà." : "Variante non enregistrée : " + error.message);
  } else {
    const { error } = await sb.from("product_variants").insert(row);
    if (error) return fail(error.code === "23505" ? "Cette référence SKU existe déjà." : "Variante non créée : " + error.message);
  }

  revalidateTag("products");
  revalidatePath("/boutique");
  revalidatePath("/numerique");
  revalidatePath("/promotions");
  revalidatePath("/admin/produits");
  revalidatePath("/admin/produits?id=" + d.product_id);
  return { ok: d.id ? "Variante enregistrée." : "Variante créée." };
}

export async function deleteProductVariant(_: unknown, form: FormData): Promise<AdminState> {
  const { sb } = await requireAdmin();
  const productId = z.string().uuid().parse(form.get("product_id"));
  const id = z.string().uuid().parse(form.get("id"));
  const { error } = await sb.from("product_variants").delete().eq("id", id).eq("product_id", productId);
  if (error) return { error: "Suppression impossible : " + error.message };
  revalidateTag("products");
  revalidatePath("/boutique");
  revalidatePath("/numerique");
  revalidatePath("/promotions");
  revalidatePath("/admin/produits");
  return { ok: "Variante supprimée." };
}



const collectionSchema = z.object({
  id: z.string().uuid().optional().or(z.literal("")),
  title: z.string().trim().min(2, "Le nom de la collection est obligatoire.").max(120),
  slug: z.string().trim().max(80).optional().or(z.literal("")),
  description: z.string().trim().max(1000).optional().or(z.literal("")),
  status: z.enum(["draft", "published", "archived"]),
  sort: z.coerce.number().int().min(0).max(100000),
});

export async function saveCollection(form: FormData) {
  const { sb } = await requireAdmin();
  const parsed = collectionSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return redirect("/admin/collections?erreur=" + encodeURIComponent(parsed.error.issues[0]?.message ?? "Collection invalide."));
  const d = parsed.data;
  const productIds = [...new Set(form.getAll("product_ids").map(String).filter(Boolean))];
  if (productIds.length > 500) return redirect("/admin/collections?erreur=" + encodeURIComponent("Une collection ne peut pas contenir plus de 500 produits."));
  if (d.status === "published" && productIds.length === 0) return redirect("/admin/collections?erreur=" + encodeURIComponent("Une collection publiée doit contenir au moins un produit."));

  const slug = slugify(d.slug || d.title);
  if (!slug) return redirect("/admin/collections?erreur=" + encodeURIComponent("Le slug de la collection est invalide."));

  if (productIds.length) {
    const { data: products, error: productError } = await sb.from("products").select("id,status").in("id", productIds);
    if (productError || (products ?? []).length !== productIds.length) return redirect("/admin/collections?erreur=" + encodeURIComponent("Un ou plusieurs produits sélectionnés sont introuvables."));
    if ((products ?? []).some((p) => p.status !== "published")) return redirect("/admin/collections?erreur=" + encodeURIComponent("Une collection ne peut référencer que des produits publiés."));
  }

  const row = { slug, title: d.title, description: d.description || "", status: d.status, sort: d.sort };

  if (d.id) {
    const { data: current, error: currentError } = await sb.from("collections").select("id,slug").eq("id", d.id).maybeSingle();
    if (currentError || !current) return redirect("/admin/collections?erreur=" + encodeURIComponent("Collection introuvable."));
    const oldSlug = current.slug as string;
    const { data: oldItems, error: oldItemsError } = await sb.from("collection_items").select("product_id,sort").eq("collection_id", d.id);
    if (oldItemsError) return redirect("/admin/collections?erreur=" + encodeURIComponent("Lecture des produits de la collection impossible."));
    const { error: updateError } = await sb.from("collections").update(row).eq("id", d.id);
    if (updateError) return redirect("/admin/collections?erreur=" + encodeURIComponent(updateError.code === "23505" ? "Ce slug de collection existe déjà." : updateError.message));
    const { error: clearError } = await sb.from("collection_items").delete().eq("collection_id", d.id);
    if (clearError) return redirect("/admin/collections?erreur=" + encodeURIComponent("Les produits de la collection n'ont pas pu être remplacés."));
    if (productIds.length) {
      const { error: insertError } = await sb.from("collection_items").insert(productIds.map((productId, index) => ({ collection_id: d.id!, product_id: productId, sort: (index + 1) * 10 })));
      if (insertError) {
        const { error: restoreError } = await sb.from("collection_items").insert((oldItems ?? []).map((item) => ({ collection_id: d.id!, product_id: item.product_id, sort: item.sort })));
        const message = restoreError
          ? "La nouvelle sélection n'a pas pu être enregistrée et l'ancienne sélection n'a pas pu être restaurée. Vérifiez la collection avant publication."
          : "La collection a été modifiée, mais ses produits n'ont pas pu être enregistrés ; l'ancienne sélection a été restaurée.";
        return redirect("/admin/collections?erreur=" + encodeURIComponent(message));
      }
    }
    revalidateTag("collections");
    revalidatePath("/collections");
    revalidatePath("/collections/" + oldSlug);
    revalidatePath("/collections/" + slug);
    revalidatePath("/admin/collections");
    return redirect("/admin/collections?ok=" + encodeURIComponent("Collection enregistrée."));
  }

  const { data: created, error: createError } = await sb.from("collections").insert(row).select("id").single();
  if (createError || !created) return redirect("/admin/collections?erreur=" + encodeURIComponent(createError?.code === "23505" ? "Ce slug de collection existe déjà." : (createError?.message ?? "Collection non créée.")));
  if (productIds.length) {
    const { error: insertError } = await sb.from("collection_items").insert(productIds.map((productId, index) => ({ collection_id: created.id, product_id: productId, sort: (index + 1) * 10 })));
    if (insertError) {
      await sb.from("collections").delete().eq("id", created.id);
      return redirect("/admin/collections?erreur=" + encodeURIComponent("Les produits n'ont pas pu être enregistrés ; la collection n'a pas été créée."));
    }
  }
  revalidateTag("collections");
  revalidatePath("/collections");
  revalidatePath("/admin/collections");
  return redirect("/admin/collections?ok=" + encodeURIComponent("Collection créée."));
}

export async function deleteCollection(form: FormData) {
  const { sb } = await requireAdmin();
  const id = z.string().uuid().parse(form.get("id"));
  const { data: current, error: currentError } = await sb.from("collections").select("slug").eq("id", id).maybeSingle();
  if (currentError || !current) return redirect("/admin/collections?erreur=" + encodeURIComponent("Collection introuvable."));
  const { error } = await sb.from("collections").delete().eq("id", id);
  if (error) return redirect("/admin/collections?erreur=" + encodeURIComponent("Suppression impossible : " + error.message));
  revalidateTag("collections");
  revalidatePath("/collections");
  revalidatePath("/collections/" + current.slug);
  revalidatePath("/admin/collections");
  return redirect("/admin/collections?ok=" + encodeURIComponent("Collection supprimée."));
}

export async function deleteProduct(form: FormData) {
  const { sb } = await requireAdmin();
  const { error } = await sb.from("products").delete().eq("id", z.string().uuid().parse(form.get("id")));
  if (error) throw new Error("Suppression impossible (une commande est peut-être liée) : archivez le produit à la place. " + error.message);
  revalidateTag("products"); revalidatePath("/boutique"); revalidatePath("/admin/produits"); redirect("/admin/produits");
}

export async function moderate(form: FormData) {
  const { sb } = await requireAdmin();
  const kind = z.enum(["comment", "review"]).parse(form.get("kind")); const id = z.string().uuid().parse(form.get("id"));
  const decision = z.enum(["approved", "rejected"]).parse(form.get("decision"));
  const table = kind === "comment" ? "product_comments" : "product_reviews";
  const { error } = await sb.from(table).update({ status: decision }).eq("id", id);
  if (error) throw new Error("Modération impossible : " + error.message);
  revalidatePath("/admin/moderation");
}
export async function replyAsOwner(form: FormData) {
  const { sb } = await requireAdmin();
  const p = z.object({ parent: z.string().uuid(), product: z.string().uuid(), body: z.string().trim().min(2).max(1500) }).parse({ parent: form.get("parent"), product: form.get("product"), body: form.get("body") });
  const { data: parent, error: parentError } = await sb.from("product_comments").select("id, product_id, status, is_owner_reply, parent_id").eq("id", p.parent).maybeSingle();
  if (parentError || !parent || parent.status !== "approved" || parent.is_owner_reply || parent.parent_id || parent.product_id !== p.product) throw new Error("Commentaire parent invalide.");
  const { error } = await sb.from("product_comments").insert({ product_id: p.product, parent_id: p.parent, author_name: "Assavendo", body: p.body, is_owner_reply: true, status: "approved" });
  if (error) throw new Error("Réponse impossible : " + error.message);
  revalidatePath("/admin/moderation");
}
export async function setMessageStatus(form: FormData) {
  const { sb } = await requireAdmin();
  const status = z.enum(["new", "read", "archived"]).parse(form.get("status"));
  const { error } = await sb.from("contact_messages").update({ status }).eq("id", z.string().uuid().parse(form.get("id")));
  if (error) throw new Error("Mise à jour du message impossible : " + error.message);
  revalidatePath("/admin/messages");
}

// ---------------------------------------------------------------- commandes : rapprochement paiement / livraison
const orderId = (form: FormData) => z.string().uuid().parse(form.get("id"));

/** Reprise manuelle, notamment pour les commandes gratuites sans webhook Stripe. */
export async function retryOrderEmail(form: FormData) {
  const { sb } = await requireAdmin();
  const id = orderId(form);
  const { data } = await sb.from("orders").select("id").eq("id", id).eq("status", "paid")
    .eq("needs_review", false).is("product_id", null).is("email_sent_at", null).maybeSingle();
  if (data && !(await sendCartOrderEmail(supabaseAdmin(), id))) throw new Error("Confirmation non envoyée. Vérifiez les fichiers et le service d’e-mail.");
  revalidatePath("/admin/commandes");
}

/** Désactive immédiatement le lien de téléchargement d'une commande. */
export async function revokeDownload(form: FormData) {
  const { sb } = await requireAdmin();
  const id = orderId(form);
  const { error } = await sb.from("orders").update({ download_token: null }).eq("id", id);
  if (error) throw new Error("Révocation impossible : " + error.message);
  const { error: ie } = await sb.from("order_items").update({ download_token: null }).eq("order_id", id);
  if (ie) throw new Error("Révocation impossible : " + ie.message);
  revalidatePath("/admin/commandes");
}
/** Émet un nouveau lien (30 jours, 5 téléchargements) pour une commande payée : l'ancien lien cesse de fonctionner. */
export async function renewDownload(form: FormData) {
  const { sb } = await requireAdmin();
  const id = orderId(form);
  const { data, error } = await sb.rpc("admin_renew_download", { p_order_id: id, p_ttl_days: 30 });
  if (error) throw new Error("Renouvellement impossible : " + error.message);
  if (Number(data ?? 0) <= 0) throw new Error("Aucun fichier numérique renouvelable pour cette commande ou commande à vérifier.");
  revalidatePath("/admin/commandes");
}
/** Marque une alerte comme traitée (après vérification dans Stripe). */
export async function resolveOrderReview(form: FormData) {
  const { sb } = await requireAdmin();
  const { error } = await sb.from("orders").update({ needs_review: false, review_note: null }).eq("id", orderId(form));
  if (error) throw new Error("Mise à jour impossible : " + error.message);
  revalidatePath("/admin/commandes");
}

/** Avancement d'une commande physique : préparation, expédition (avec suivi), livraison. Le client est prévenu à l'expédition. */
export async function updateFulfilment(form: FormData) {
  const { sb } = await requireAdmin();
  const parsed = z.object({
    id: z.string().uuid(), fulfilment: z.enum(["to_prepare", "preparing", "shipped", "delivered"]),
    tracking_number: z.string().trim().max(80).optional(), tracking_url: z.string().trim().url().refine((url) => safeExternalHttpsUrl(url) !== null, "Le lien doit être une URL HTTPS publique.").optional().or(z.literal("")),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) throw new Error("Suivi invalide : le lien de suivi doit commencer par https://.");
  const d = parsed.data;
  const { data: cur } = await sb.from("orders").select("fulfilment, status, needs_review, customer_email, order_number, access_token, order_items(kind)").eq("id", d.id).maybeSingle();
  if (!cur || cur.status !== "paid" || cur.needs_review) throw new Error("Seule une commande payée peut être expédiée.");
  const items = (cur.order_items ?? []) as { kind: string }[];
  if (!items.some((i) => i.kind === "physical")) throw new Error("Cette commande ne contient aucun article physique.");
  if (cur.fulfilment === "delivered" && d.fulfilment !== "delivered") throw new Error("Une commande livrée ne peut pas revenir à un état antérieur.");
  const { error } = await sb.from("orders").update({
    fulfilment: d.fulfilment,
    tracking_number: d.tracking_number || null,
    tracking_url: d.tracking_url || null,
    delivered_at: d.fulfilment === "delivered" ? new Date().toISOString() : null,
  }).eq("id", d.id);
  if (error) throw new Error("Mise à jour impossible : " + error.message);
  if (d.fulfilment === "shipped" && cur.fulfilment !== "shipped") {
    await sendEmail({ to: cur.customer_email, subject: `Votre commande ${cur.order_number} est expédiée`, html: `<p>Bonne nouvelle : votre commande <strong>${esc(cur.order_number ?? "")}</strong> est expédiée.</p>${d.tracking_url ? `<p>Suivre le colis : <a href="${esc(d.tracking_url)}">${esc(d.tracking_number || d.tracking_url)}</a></p>` : d.tracking_number ? `<p>Numéro de suivi : ${esc(d.tracking_number)}</p>` : ""}<p>Détail de la commande : <a href="${siteUrl}/commande/${cur.access_token}">${siteUrl}/commande/${cur.access_token}</a></p><p>Assavendo</p>` });
  }
  revalidatePath("/admin/commandes");
}

/** Traitement d'une demande de retour. « Colis reçu » peut remettre l'article en stock (journalisé). Le remboursement se fait dans Stripe. */
export async function processReturn(form: FormData) {
  const { sb } = await requireAdmin();
  const d = z.object({ id: z.string().uuid(), status: z.enum(["approved", "refused", "received", "refunded"]), admin_note: z.string().trim().max(2000).optional() }).parse(Object.fromEntries(form));
  const { data: r } = await sb.from("return_requests").select("id, status, email, order_item_id, order_items(title, qty, product_id, variant_id, kind), orders(order_number)").eq("id", d.id).maybeSingle();
  if (!r) throw new Error("Demande introuvable.");
  const db = supabaseAdmin();
  const restock = form.get("restock") === "on";
  const { error } = await db.rpc("admin_process_return", { p_id: d.id, p_status: d.status, p_admin_note: d.admin_note ?? "", p_restock: restock });
  if (error) throw new Error("Traitement du retour impossible : " + error.message);
  const it = r.order_items as unknown as { title: string; qty: number; product_id: string; variant_id: string | null; kind: string } | null;
  if (d.status !== r.status) {
    const label = { approved: "Votre demande de retour est acceptée.", refused: "Votre demande de retour a été refusée.", received: "Nous avons bien reçu votre colis.", refunded: "Votre remboursement a été effectué." }[d.status];
    await sendEmail({ to: r.email, subject: `Retour : ${it?.title ?? "votre article"}`, html: `<p>${esc(label)}</p>${d.admin_note ? `<p>${esc(d.admin_note)}</p>` : ""}<p>Assavendo</p>` });
  }
  revalidatePath("/admin/retours");
}
