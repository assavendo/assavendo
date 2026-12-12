import { supabaseAdmin } from "@/lib/supabase/server";
import { callSupplierOrder, checkSupplierOrderStatus, getSupplierBalanceUsd, loadSupplierConnection } from "./connector";
import { getRatesToEur } from "./fx";
import { planSupplierOrder } from "./order-plan";

function modeFor(connection: Awaited<ReturnType<typeof loadSupplierConnection>>): "manual" | "auto" {
  return connection.fulfillment_mode === "auto" && connection.auto_order_enabled ? "auto" : "manual";
}

async function markOrderNeedsReview(orderId: string, message: string) {
  const db = supabaseAdmin();
  const [order, group] = await Promise.all([
    db.from("orders").update({ needs_review: true, review_note: message }).eq("id", orderId),
    db.from("supplier_order_groups").update({ status: "needs_review" }).eq("order_id", orderId),
  ]);
  if (order.error) throw order.error;
  if (group.error) throw group.error;
}

export async function queueSupplierOrders(orderId: string) {
  const db = supabaseAdmin();
  const skip = { queued: 0, manual: 0, needsReview: false };
  const review = { ...skip, needsReview: true };
  const { data: order, error: orderError } = await db.from("orders")
    .select("order_number,status,needs_review,fulfilment,shipping,shipping_method_code,shipping_quote")
    .eq("id", orderId).maybeSingle();
  if (orderError || !order) throw new Error(orderError?.message || "Commande introuvable.");
  if (order.status !== "paid" || order.needs_review || order.fulfilment !== "to_prepare") return skip;

  const { data: items, error: itemsError } = await db.from("order_items")
    .select("id,product_id,variant_id,qty,products!inner(seller_type)")
    .eq("order_id", orderId).eq("kind", "physical").eq("products.seller_type", "supplier");
  if (itemsError) throw itemsError;
  if (!items?.length) return skip;

  // La cotation ne couvre qu'une connexion : ne jamais basculer de fournisseur après paiement.
  const quote = order.shipping_quote;
  const connectionId = quote?.connectionId ?? order.shipping_method_code?.split(":")[0];
  const country = order.shipping?.country ?? order.shipping?.address?.country;
  if (!connectionId || !quote?.providerOption?.logisticsName || quote.destinationCountry !== country) return review;
  const idempotencyKey = `${orderId}:${connectionId}`;
  const existing = await db.from("supplier_orders").select("id").eq("idempotency_key", idempotencyKey).maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return skip;

  const connection = await loadSupplierConnection(connectionId);
  if (!connection.enabled) return review;
  const { data: mappings, error: mappingError } = await db.from("product_supplier_mappings")
    .select("id,supplier_connection_id,product_id,variant_id,external_sku,external_product_id,external_variant_id,enabled,available,supplier_qty,supplier_cost_cents,supplier_currency,last_synced_at,destination_countries")
    .eq("enabled", true).eq("supplier_connection_id", connectionId).in("product_id", [...new Set(items.map((i) => i.product_id))]).order("priority");
  if (mappingError) throw mappingError;
  const plan = planSupplierOrder(items, mappings ?? [], connection, country, Number(connection.config?.max_supplier_order_cents ?? 100000));
  if (!plan) return review;

  const mode = modeFor(connection);
  const group = await db.from("supplier_order_groups").upsert({ order_id: orderId, status: mode === "auto" ? "processing" : "pending" },
    { onConflict: "order_id", ignoreDuplicates: true }).select("id").maybeSingle();
  if (group.error) throw group.error;
  const current = group.data ? group : await db.from("supplier_order_groups").select("id").eq("order_id", orderId).single();
  if (!current.data) throw new Error("Groupe fournisseur introuvable.");

  // Ne rendre la commande visible au worker qu'une fois TOUTES les lignes enregistrées.
  const created = await db.from("supplier_orders").upsert({
    order_group_id: current.data.id, supplier_connection_id: connectionId, order_id: orderId,
    status: "needs_review", fulfillment_mode: mode, logistics_name: quote.providerOption.logisticsName,
    client_reference: order.order_number || orderId, currency: "eur", supplier_total_cents: plan.totalCents,
    idempotency_key: idempotencyKey,
  }, { onConflict: "idempotency_key", ignoreDuplicates: true }).select("id").maybeSingle();
  if (created.error) throw created.error;
  if (!created.data) return skip;
  const supplierOrderId = created.data.id;
  const inserted = await db.from("supplier_order_items").insert(plan.items.map((i) => ({ ...i, supplier_order_id: supplierOrderId, currency: "eur", status: "queued" })));
  if (inserted.error) throw inserted.error;
  const ready = await db.from("supplier_orders").update({
    status: mode === "auto" ? "queued" : "manual_pending", next_attempt_at: mode === "auto" ? new Date().toISOString() : null,
  }).eq("id", supplierOrderId).eq("status", "needs_review");
  if (ready.error) throw ready.error;
  return { queued: mode === "auto" ? 1 : 0, manual: mode === "manual" ? 1 : 0, needsReview: false };
}

function orderContext(order: Record<string, unknown>, supplierItems: Array<Record<string, unknown>>) {
  return {
    order: {
      id: order.id, order_number: order.order_number, created_at: order.created_at, currency: order.currency,
      amount_cents: order.amount_cents, subtotal_cents: order.subtotal_cents,
      shipping_method_code: order.shipping_method_code ?? null,
    },
    customer: { email: order.customer_email },
    shipping: order.shipping ?? {}, billing: order.billing ?? {},
    shipping_quote: order.shipping_quote ?? null,
    items: supplierItems.map((item) => ({
      sku: item.external_sku, external_product_id: item.external_product_id ?? null, external_variant_id: item.external_variant_id ?? null,
      store_line_item_id: item.id, quantity: item.quantity, unit_cost_cents: item.supplier_unit_cost_cents, currency: item.currency,
      title: item.order_items && typeof item.order_items === "object" ? (item.order_items as Record<string, unknown>).title ?? null : null,
      variant_label: item.order_items && typeof item.order_items === "object" ? (item.order_items as Record<string, unknown>).variant_label ?? null : null,
    })),
  };
}

function statusClass(status: string | null): string {
  const value = String(status ?? "").toLowerCase();
  if (value.includes("cancel")) return "canceled";
  if (value.includes("deliver")) return "delivered";
  if (value.includes("ship")) return "shipped";
  if (value.includes("process")) return "processing";
  if (value.includes("confirm")) return "confirmed";
  if (value.includes("unknown")) return "unknown";
  return "submitted";
}

async function dispatchOne(supplierOrderId: string) {
  const db = supabaseAdmin();
  const { data: row, error: readError } = await db.from("supplier_orders").select("id,order_id,supplier_connection_id,attempts,fulfillment_mode,supplier_total_cents").eq("id", supplierOrderId).maybeSingle();
  if (readError || !row) return { skipped: true };
  if (row.fulfillment_mode !== "auto") return { skipped: true, manual: true };

  const claim = await db.from("supplier_orders").update({
    status: "submitting", attempts: Number(row.attempts ?? 0) + 1, last_attempt_at: new Date().toISOString(),
  }).eq("id", supplierOrderId).eq("fulfillment_mode","auto").in("status",["queued","failed"])
    .select("id,order_id,supplier_connection_id,attempts,fulfillment_mode,supplier_total_cents").maybeSingle();
  if (claim.error || !claim.data) return { skipped: true };
  const current = claim.data;

  const { data: order, error: orderError } = await db.from("orders")
    .select("id,order_number,created_at,status,needs_review,customer_email,shipping,billing,currency,amount_cents,subtotal_cents,fulfilment,shipping_method_code,shipping_method_label,shipping_quote")
    .eq("id", current.order_id).maybeSingle();
  const { data: items, error: itemError } = await db.from("supplier_order_items")
    .select("id,mapping_id,external_sku,external_product_id,external_variant_id,quantity,supplier_unit_cost_cents,currency,order_items(title,variant_label)")
    .eq("supplier_order_id", supplierOrderId);
  if (orderError || itemError || !order || !items?.length) throw new Error(orderError?.message ?? itemError?.message ?? "Commande fournisseur incomplète.");

  if (order.status !== "paid" || order.needs_review || order.fulfilment !== "to_prepare") {
    await db.from("supplier_orders").update({ status: order.status === "refunded" ? "canceled" : "needs_review" }).eq("id", supplierOrderId);
    return { skipped: true };
  }
  const connection = await loadSupplierConnection(current.supplier_connection_id);
  if (!connection.enabled || modeFor(connection) !== "auto") {
    await db.from("supplier_orders").update({ status: "needs_review", last_error: "La connexion fournisseur n'est plus en mode automatique." }).eq("id", supplierOrderId);
    throw new Error("Mode automatique désactivé.");
  }

  const quote = order.shipping_quote && typeof order.shipping_quote === "object" ? order.shipping_quote as Record<string, unknown> : {};
  const providerOption = quote.providerOption && typeof quote.providerOption === "object" ? quote.providerOption as Record<string, unknown> : {};
  const quotedAt = typeof quote.quotedAt === "string" ? Date.parse(quote.quotedAt) : 0;
  const logisticsName = String(providerOption.logisticsName ?? "").trim();
  if (!order.shipping_method_code || !logisticsName || !quotedAt || Date.now() - quotedAt > 30 * 60 * 1000) {
    await markOrderNeedsReview(current.order_id, "Le devis logistique sélectionné est absent ou expiré avant l'envoi fournisseur.");
    await db.from("supplier_orders").update({ status: "needs_review", last_error: "Devis logistique absent ou expiré." }).eq("id", supplierOrderId);
    return { needsReview: true };
  }

  const mappingIds = [...new Set(items.map((item: any) => String(item.mapping_id)).filter(Boolean))];
  const { data: liveMappings, error: liveMappingError } = await db.from("product_supplier_mappings")
    .select("id,available,supplier_qty,last_synced_at,supplier_cost_cents,supplier_currency")
    .in("id", mappingIds);
  if (liveMappingError || liveMappings?.length !== mappingIds.length) throw new Error("Impossible de revalider le stock fournisseur.");
  for (const mapping of liveMappings) {
    const item = items.find((x: any) => String(x.mapping_id) === String(mapping.id));
    const connectionInterval = Number(connection.sync_interval_seconds ?? 900);
    if (!mapping.available || Number(mapping.supplier_qty ?? 0) < Number(item?.quantity ?? 0) || !mapping.last_synced_at || Date.now() - new Date(mapping.last_synced_at).getTime() > Math.max(connectionInterval * 3,1800) * 1000) {
      const msg = "Le stock fournisseur ou sa fraîcheur ne permet plus l'envoi automatique.";
      await markOrderNeedsReview(current.order_id, msg);
      await db.from("supplier_orders").update({ status: "needs_review", last_error: msg }).eq("id", supplierOrderId);
      return { needsReview: true };
    }
  }

  const payType = Number(connection.config?.cj_pay_type ?? 2);
  if (String(connection.provider_key ?? "").toLowerCase() === "cj_dropshipping" && payType !== 2) {
    const msg = "Le paiement automatique CJ doit utiliser le solde fournisseur (payType=2).";
    await markOrderNeedsReview(current.order_id, msg);
    await db.from("supplier_orders").update({ status: "needs_review", last_error: msg }).eq("id", supplierOrderId);
    return { needsReview: true };
  }
  if (payType === 2) {
    const balance = await getSupplierBalanceUsd(current.supplier_connection_id);
    const rates = await getRatesToEur(["USD"]);
    const quoteUsd = Number(providerOption.totalUsd);
    const productUsd = Number(current.supplier_total_cents ?? 0) / 100 * rates.USD.rate;
    const requiredUsd = productUsd + (Number.isFinite(quoteUsd) ? quoteUsd : 0);
    if (balance === null || balance + 0.01 < requiredUsd) {
      const msg = "Solde fournisseur insuffisant pour le coût produit et le transport sélectionné.";
      await markOrderNeedsReview(current.order_id, msg);
      await db.from("supplier_orders").update({ status: "needs_review", last_error: msg }).eq("id", supplierOrderId);
      return { needsReview: true, balanceUsd: balance, requiredUsd };
    }
  }

  const context = orderContext(order as Record<string, unknown>, items as Array<Record<string, unknown>>);
  const result = await callSupplierOrder(current.supplier_connection_id, context, current.id);
  const now = new Date().toISOString();
  const status = statusClass(result.external_status);
  const { error: supplierUpdateError } = await db.from("supplier_orders").update({
    status: result.external_order_id ? status : "unknown",
    external_order_id: result.external_order_id, external_status: result.external_status,
    tracking_number: result.tracking_number, tracking_url: result.tracking_url,
    request_payload: context, response_payload: result.raw && typeof result.raw === "object" ? result.raw : {},
    submitted_at: now, last_error: result.external_order_id ? null : "Le fournisseur n'a pas confirmé la création de la commande.",
    next_attempt_at: null,
  }).eq("id", supplierOrderId);
  if (supplierUpdateError) throw supplierUpdateError;

  const { error: itemUpdateError } = await db.from("supplier_order_items")
    .update({ status: result.external_order_id ? "submitted" : "failed", response_payload: result.raw ?? {} }).eq("supplier_order_id", supplierOrderId);
  if (itemUpdateError) throw itemUpdateError;

  if (result.external_order_id && ["submitted","confirmed","processing"].includes(status)) {
    const { error: orderUpdateError } = await db.from("orders").update({ fulfilment: "preparing" }).eq("id", current.order_id).eq("status","paid").in("fulfilment",["none","to_prepare"]);
    if (orderUpdateError) throw orderUpdateError;
    const { error: groupUpdateError } = await db.from("supplier_order_groups").update({ status: "processing" }).eq("order_id", current.order_id);
    if (groupUpdateError) throw groupUpdateError;
  } else if (!result.external_order_id) {
    await markOrderNeedsReview(current.order_id, "Le fournisseur n'a pas confirmé la création de la commande; intervention humaine obligatoire.");
  }
  return { submitted: Boolean(result.external_order_id), externalOrderId: result.external_order_id };
}

export async function dispatchSupplierOrders(limit = 10) {
  const db = supabaseAdmin();
  const { data: queued, error } = await db.from("supplier_orders")
    .select("id").eq("fulfillment_mode","auto").in("status",["queued","failed"])
    .or("next_attempt_at.is.null,next_attempt_at.lte." + new Date().toISOString()).order("created_at").limit(limit);
  if (error) throw error;
  const results: unknown[] = [];
  for (const row of queued ?? []) {
    try { results.push(await dispatchOne(String(row.id))); }
    catch (error) {
      const message = error instanceof Error ? error.message : "Échec de l'envoi fournisseur automatique.";
      const { error: oe } = await db.from("supplier_orders").update({ status: "unknown", last_error: message.slice(0,1000), next_attempt_at: null }).eq("id", row.id).eq("fulfillment_mode","auto");
      const { data: failedOrder } = await db.from("supplier_orders").select("order_id").eq("id", row.id).maybeSingle();
      if (oe) results.push({ id: row.id, error: oe.message }); else if (failedOrder?.order_id) {
        await markOrderNeedsReview(failedOrder.order_id, "L'envoi automatique au fournisseur a échoué. Aucune nouvelle tentative automatique ne sera effectuée sans revue.");
        results.push({ id: row.id, error: message });
      } else results.push({ id: row.id, error: message });
    }
  }
  return results;
}

export async function refreshSupplierOrders(limit = 10) {
  const db = supabaseAdmin();
  const { data: orders, error } = await db.from("supplier_orders")
    .select("id,supplier_connection_id,external_order_id,order_id,tracking_number,tracking_url,fulfillment_mode")
    .eq("fulfillment_mode","auto").in("status",["submitted","confirmed","processing","shipped"]).not("external_order_id","is",null).limit(limit);
  if (error) throw error;
  const results: unknown[] = [];
  for (const row of orders ?? []) {
    try {
      const status = await checkSupplierOrderStatus(row.supplier_connection_id, String(row.external_order_id), { external_order_id: row.external_order_id });
      const klass = statusClass(status.external_status);
      const { error: supplierUpdateError } = await db.from("supplier_orders").update({
        status: klass, external_status: status.external_status, tracking_number: status.tracking_number ?? row.tracking_number, tracking_url: status.tracking_url ?? row.tracking_url,
      }).eq("id", row.id);
      if (supplierUpdateError) throw supplierUpdateError;
      if (klass === "shipped" || klass === "delivered") {
        const { error: orderUpdateError } = await db.from("orders").update({
          fulfilment: klass === "delivered" ? "delivered" : "shipped",
          tracking_number: status.tracking_number ?? row.tracking_number, tracking_url: status.tracking_url ?? row.tracking_url,
          delivered_at: klass === "delivered" ? new Date().toISOString() : undefined,
        }).eq("id", row.order_id);
        if (orderUpdateError) throw orderUpdateError;
      }
      if (klass === "delivered") {
        const { error } = await db.from("supplier_order_groups").update({ status: "complete" }).eq("order_id", row.order_id); if (error) throw error;
      } else if (klass === "shipped") {
        const { error } = await db.from("supplier_order_groups").update({ status: "processing" }).eq("order_id", row.order_id); if (error) throw error;
      }
      results.push({ id: row.id, status: klass });
    } catch (error) {
      results.push({ id: row.id, error: error instanceof Error ? error.message : "status refresh failed" });
    }
  }
  return results;
}

export async function processSupplierAutomation() {
  const sync = await import("./sync");
  return {
    sync: await sync.syncDueSupplierConnections(5),
    dispatch: await dispatchSupplierOrders(10),
    status: await refreshSupplierOrders(10),
  };
}
