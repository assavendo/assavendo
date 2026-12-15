import type { CartDetail } from "@/lib/cart";
import { digitalMarkets, shippingMarkets } from "@/lib/checkout";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getRatesToEur, toEurCents } from "@/lib/dropship/fx";
import { quoteSupplierShipping } from "@/lib/dropship/connector";
import type { AdapterShippingOption } from "@/lib/dropship/adapters/types";
import { quoteConfiguredTariff } from "@/lib/dropship/tariffs";

async function readMarketRows() {
  const { data, error } = await supabaseAdmin().from("markets")
    .select("code,name,sell_enabled,digital_sell_enabled,physical_sell_enabled,ship_enabled,tax_status,shipping_status,compliance_status,pricing_status,payment_status")
    .order("name");
  if (error) throw new Error("Lecture des marchés indisponible.");
  return data ?? [];
}

export async function getShippingMarkets() {
  return shippingMarkets(await readMarketRows());
}

/** Destinations for digital-only orders: no delivery-service requirement, but all
 * tax, compliance, price, payment and explicit sales-readiness checks still apply. */
export async function getDigitalMarkets() {
  return digitalMarkets(await readMarketRows());
}

export class DeliveryError extends Error {}

export type CheckoutShippingOption = {
  code: string;
  label: string;
  priceCents: number;
  source: "configured" | "supplier";
  snapshot: {
    connectionId: string;
    sourceCountry: string;
    volumeCm3: number;
    destinationCountry: string;
    weightG: number;
    wrapWeightG: number;
    totalGoodsAmountEur: number;
    quotedAt: string;
    providerOption: AdapterShippingOption;
  };
};

type ShippingAddress = Record<string, unknown>;

function requirementLabel(type: string): string {
  const labels: Record<string, string> = {
    phone: "numéro de téléphone", zip: "code postal", province: "région", town: "commune",
    houseNumber: "numéro de maison", email: "adresse e-mail", recipientName: "nom du destinataire",
    recipientAddress: "adresse", city: "ville", iossNumber: "donnée fiscale d’importation",
    dutyNo: "numéro fiscal/douanier", recipientId: "identifiant du destinataire",
  };
  return labels[type] ?? "information de livraison";
}

function optionKey(connectionId: string, option: AdapterShippingOption): string {
  return connectionId + ":" + option.code;
}

function valueForRequirement(type: string, shipping: ShippingAddress): string {
  const values: Record<string, unknown> = {
    phone: shipping.phone,
    zip: shipping.postal_code,
    postalCode: shipping.postal_code,
    city: shipping.city,
    town: shipping.city,
    province: shipping.state,
    state: shipping.state,
    recipientName: shipping.name,
    recipientAddress: [shipping.line1, shipping.line2].filter(Boolean).join(" "),
    houseNumber: shipping.house_number,
    email: shipping.email,
    dutyNo: shipping.duty_no,
    recipientId: shipping.recipient_id,
  };
  return String(values[type] ?? "").trim();
}

function validateShippingRules(option: CheckoutShippingOption, shipping: ShippingAddress): string | null {
  for (const rule of option.snapshot.providerOption.requirements) {
    if (rule.type === "iossNumber") continue;
    let value = valueForRequirement(rule.type, shipping);
    if (rule.type === "houseNumber" && !value) {
      const inferred = String(shipping.line1 ?? "").match(/\b\d+[A-Za-z]?\b/);
      if (inferred) value = inferred[0];
    }
    if (!value) return "Cette méthode exige votre " + requirementLabel(rule.type) + ".";
    if (rule.expression) {
      try {
        if (!new RegExp(rule.expression).test(value)) {
          return "Le " + requirementLabel(rule.type) + " ne respecte pas le format requis par cette méthode de livraison.";
        }
      } catch {
        return "Les exigences de cette méthode de livraison ne peuvent pas être vérifiées.";
      }
    }
  }
  return null;
}

async function resolveShippingContext(cart: CartDetail, destinationCountry: string, shipping?: ShippingAddress) {
  if (cart.blocked) throw new Error("Le panier doit être valide avant de calculer la livraison.");
  const physical = cart.items.filter((item) => item.product.kind === "physical" && item.product.seller_type === "supplier");
  if (!physical.length) return null;

  const db = supabaseAdmin();
  const productIds = [...new Set(physical.map((item) => item.product.id))];
  const variantIds = physical.map((item) => item.variant?.id).filter((v): v is string => Boolean(v));
  const [mappingResult, connectionResult, variantResult] = await Promise.all([
    db.from("product_supplier_mappings").select("id,product_id,variant_id,external_sku,external_variant_id,enabled,available,supplier_qty,last_synced_at,destination_countries,logistics_properties,supplier_weight_g,supplier_volume_cm3,supplier_connection_id,priority").in("product_id", productIds).eq("enabled", true),
    db.from("supplier_connections").select("id,enabled,fulfillment_mode,auto_order_enabled,sync_interval_seconds,config,adapter,provider_key").eq("enabled", true),
    variantIds.length ? db.from("product_variants").select("id,weight_g").in("id", variantIds) : { data: [], error: null },
  ]);
  if (mappingResult.error) throw new Error("Impossible de lire le routage fournisseur.");
  if (connectionResult.error) throw new Error("Impossible de lire les connexions fournisseur.");
  if (variantResult.error) throw new Error("Impossible de lire les poids des variantes.");

  const connectionById = new Map((connectionResult.data ?? []).map((x) => [x.id, x]));
  const variantById = new Map((variantResult.data ?? []).map((x) => [x.id, x]));
  const now = Date.now();
  const contexts = new Map<string, { connection: any; skuLines: Array<{ sku: string; variantId?: string | null; quantity: number; weightG?: number | null; volumeCm3?: number | null }>; props: Set<string>; weightG: number; volumeCm3: number }>();

  for (const item of physical) {
    const matches = (mappingResult.data ?? []).filter((m) =>
      m.product_id === item.product.id && connectionById.has(m.supplier_connection_id) &&
      (m.variant_id ? m.variant_id === item.variant?.id : !item.variant) &&
      (!Array.isArray(m.destination_countries) || !m.destination_countries.length || m.destination_countries.includes(destinationCountry))
    ).sort((a, b) => Number(a.priority ?? 100) - Number(b.priority ?? 100));
    const mapping = matches[0];
    if (!mapping) throw new Error("Aucun routage fournisseur disponible pour « " + item.product.title + " ».");
    const connection = connectionById.get(mapping.supplier_connection_id);
    if (!connection) throw new Error("La connexion fournisseur de « " + item.product.title + " » est indisponible.");
    const syncedAt = mapping.last_synced_at ? Date.parse(mapping.last_synced_at) : 0;
    const freshness = Math.max(Number(connection.sync_interval_seconds ?? 900), 60) * 3 * 1000;
    if (!mapping.available || Number(mapping.supplier_qty ?? 0) < item.line.q) throw new Error("Le stock fournisseur de « " + item.product.title + " » n’est plus disponible.");
    if (!syncedAt || now - syncedAt > freshness) throw new Error("Le stock fournisseur de « " + item.product.title + " » doit être resynchronisé avant le paiement.");

    const variantWeight = item.variant?.id ? variantById.get(item.variant.id)?.weight_g : null;
    const weightG = Number(mapping.supplier_weight_g ?? variantWeight ?? item.product.weight_g ?? 0);
    const volumeCm3 = Number(mapping.supplier_volume_cm3 ?? 0);
    if (!Number.isFinite(weightG) || weightG <= 0) throw new Error("Le poids logistique de « " + item.product.title + " » n’est pas configuré.");
    if (!Number.isFinite(volumeCm3) || volumeCm3 <= 0) throw new Error("Le volume logistique de « " + item.product.title + " » n’est pas configuré.");
    if (!contexts.has(mapping.supplier_connection_id)) contexts.set(mapping.supplier_connection_id, { connection, skuLines: [], props: new Set<string>(), weightG: 0, volumeCm3: 0 });
    const ctx = contexts.get(mapping.supplier_connection_id)!;
    const existing = ctx.skuLines.find((x) => x.sku === mapping.external_sku && x.variantId === mapping.external_variant_id);
    if (existing) existing.quantity += item.line.q;
    else ctx.skuLines.push({ sku: mapping.external_sku, variantId: mapping.external_variant_id, quantity: item.line.q, weightG, volumeCm3 });
    ctx.weightG += weightG * item.line.q;
    ctx.volumeCm3 += volumeCm3 * item.line.q;
    for (const prop of Array.isArray(mapping.logistics_properties) ? mapping.logistics_properties : []) {
      if (typeof prop === "string" && prop.trim()) ctx.props.add(prop.trim().toUpperCase());
    }
  }

  if (contexts.size !== 1) throw new Error("Ce panier combine plusieurs fournisseurs physiques. La sélection de livraison multi-fournisseur doit être configurée avant la vente.");
  const [ctx] = contexts.values();
  const wrapWeightG = Math.max(0, Math.round(Number(ctx.connection.config?.logistics_wrap_weight_g ?? 60)));
  const totalGoodsAmountEur = physical.reduce((sum, { total }) => sum + total, 0) / 100;
  if (!ctx.props.size) ctx.props.add("COMMON");
  return {
    connection: ctx.connection, skuLines: ctx.skuLines, productProperties: [...ctx.props],
    weightG: Math.max(1, Math.round(ctx.weightG)), volumeCm3: Math.max(0.001, ctx.volumeCm3), wrapWeightG, totalGoodsAmountEur, shipping: shipping ?? {},
  };
}

async function normalizeOptions(
  connectionId: string,
  destinationCountry: string,
  base: { connection: any; weightG: number; volumeCm3: number; wrapWeightG: number; totalGoodsAmountEur: number },
  rows: AdapterShippingOption[],
  source: CheckoutShippingOption["source"] = "supplier",
): Promise<CheckoutShippingOption[]> {
  const rates = await getRatesToEur(["USD"]);
  return rows.map((row) => ({
    code: optionKey(connectionId, row), label: row.label,
    priceCents: Math.max(1, toEurCents(Math.round(row.totalUsd * 100), "USD", rates)), source,
    snapshot: {
      connectionId,
      sourceCountry: String(
        row.raw && typeof row.raw === "object" && "originCountry" in row.raw
          ? (row.raw as Record<string, unknown>).originCountry
          : base.connection.config?.cj_from_country_code ?? "CN",
      ).toUpperCase(),
      destinationCountry, weightG: base.weightG, volumeCm3: base.volumeCm3, wrapWeightG: base.wrapWeightG,
      totalGoodsAmountEur: base.totalGoodsAmountEur, quotedAt: new Date().toISOString(),
      providerOption: row,
    },
  }));
}

async function configuredShippingOptions(
  connectionId: string,
  destinationCountry: string,
  base: { connection: any; weightG: number; volumeCm3: number; wrapWeightG: number; totalGoodsAmountEur: number },
): Promise<CheckoutShippingOption[]> {
  const { data, error } = await supabaseAdmin().from("supplier_shipping_services")
    .select("id,code,name,mode,origin_country,destination_countries,calculation_basis,unit_rate,currency,billing_increment,minimum_charge,max_billable_quantity,min_days,max_days")
    .eq("supplier_connection_id", connectionId)
    .eq("enabled", true);
  if (error) throw new Error("Impossible de vérifier les tarifs de transport configurés.");
  const services = (data ?? []).filter((row) => Array.isArray(row.destination_countries)
    && row.destination_countries.includes(destinationCountry));
  if (!services.length) return [];

  const fx = await getRatesToEur([...new Set([...services.map((service) => String(service.currency)), "USD"])]);
  const rows: AdapterShippingOption[] = [];
  for (const service of services) {
    let quote: ReturnType<typeof quoteConfiguredTariff>;
    try {
      quote = quoteConfiguredTariff({
        calculation_basis: service.calculation_basis,
        unit_rate: Number(service.unit_rate),
        billing_increment: Number(service.billing_increment),
        minimum_charge: Number(service.minimum_charge),
        max_billable_quantity: service.max_billable_quantity == null ? null : Number(service.max_billable_quantity),
      }, { weightG: base.weightG + base.wrapWeightG, volumeCm3: base.volumeCm3 });
    } catch {
      // A package outside one carrier's configured limits only removes that method.
      continue;
    }
    const eurCents = toEurCents(Math.round(quote.amount * 100), service.currency, fx);
    const totalUsd = eurCents / 100 * fx.USD.rate;
    rows.push({
      code: String(service.code),
      logisticsName: String(service.name),
      label: `${service.name} · ${service.min_days}–${service.max_days} jours`,
      channelId: String(service.id),
      optionId: String(service.code),
      priceUsd: totalUsd,
      taxesUsd: 0,
      clearanceUsd: 0,
      tariffUsd: 0,
      totalUsd,
      minDays: Number(service.min_days),
      maxDays: Number(service.max_days),
      requirements: [],
      raw: {
        configuredServiceId: service.id,
        mode: service.mode,
        originCountry: service.origin_country,
        destinationCountry,
        currency: service.currency,
        amount: quote.amount,
        calculationBasis: service.calculation_basis,
        actualQuantity: quote.actualQuantity,
        billedQuantity: quote.billedQuantity,
        unitRate: Number(service.unit_rate),
        billingIncrement: Number(service.billing_increment),
        minimumCharge: Number(service.minimum_charge),
      },
    });
  }
  return normalizeOptions(connectionId, destinationCountry, base, rows, "configured");
}

export async function quoteCartShippingOptions(
  cart: CartDetail, destinationCountry: string, shipping?: ShippingAddress,
): Promise<CheckoutShippingOption[]> {
  const country = destinationCountry.trim().toUpperCase();
  const base = await resolveShippingContext(cart, country, shipping);
  if (!base) return [];
  if (!(await getShippingMarkets()).some((market) => market.code === country)) {
    throw new DeliveryError("La destination n’est pas actuellement autorisée pour la vente et la livraison.");
  }
  const adapter = String(base.connection.adapter ?? "").toLowerCase();
  const provider = String(base.connection.provider_key ?? "").toLowerCase();
  const configured = await configuredShippingOptions(base.connection.id, country, base);
  if (!adapter.includes("cj") && provider !== "cj_dropshipping") {
    if (!configured.length) throw new Error("Aucune méthode de livraison configurée et validée n’est disponible pour ce fournisseur et cette destination.");
    return configured.filter((option) => option.code.length <= 120);
  }

  const fx = await getRatesToEur(["USD"]);
  const rows = await quoteSupplierShipping(base.connection.id, {
    destinationCountry: country,
    sourceCountry: String(base.connection.config?.cj_from_country_code ?? "CN").toUpperCase(),
    weightG: base.weightG,
    wrapWeightG: base.wrapWeightG,
    totalGoodsAmountEur: base.totalGoodsAmountEur,
    totalGoodsAmountUsd: base.totalGoodsAmountEur * fx.USD.rate,
    volumeCm3: base.volumeCm3,
    skuLines: base.skuLines,
    productProperties: base.productProperties,
    shipping: base.shipping,
  });
  const providerOptions = await normalizeOptions(base.connection.id, country, base, rows);
  const options = [...configured, ...providerOptions].filter((option) => option.code.length <= 120);
  if (!options.length) throw new Error("Aucune méthode de livraison valide n’est disponible pour cette destination et ce panier.");
  return options;
}

export async function revalidateCartShippingSelection(
  cart: CartDetail, destinationCountry: string, selectedCode: string, shipping: ShippingAddress, email: string,
): Promise<CheckoutShippingOption> {
  const options = await quoteCartShippingOptions(cart, destinationCountry, shipping);
  const selected = options.find((x) => x.code === selectedCode);
  if (!selected) throw new DeliveryError("La méthode de livraison choisie n’est plus disponible. Rechargez la page et choisissez une option proposée.");
  const ruleError = validateShippingRules(selected, { ...shipping, email });
  if (ruleError) throw new DeliveryError(ruleError);
  return selected;
}
