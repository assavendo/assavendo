type Line = { id: string; product_id: string; variant_id: string | null; qty: number };
type Mapping = {
  id: string; product_id: string; variant_id: string | null; supplier_connection_id: string;
  external_sku: string; external_product_id: string | null; external_variant_id: string | null;
  enabled: boolean; available: boolean; supplier_qty: number; last_synced_at: string | null;
  supplier_cost_cents: number | null; supplier_currency: string | null; destination_countries: string[];
};

/** Une commande par connexion (et non par SKU), avec toutes les lignes du devis ou aucune. */
export function planSupplierOrder(lines: Line[], mappings: Mapping[], connection: { id: string; sync_interval_seconds: number },
  country: string, maxCents: number, now = Date.now()) {
  if (!lines.length || !country || !Number.isSafeInteger(maxCents) || maxCents < 0 || !Number.isFinite(connection.sync_interval_seconds) || connection.sync_interval_seconds < 0) return null;
  const items = [];
  let totalCents = 0;
  const freshness = Math.max(connection.sync_interval_seconds, 60) * 3000;
  for (const line of lines) {
    const mapping = mappings.find((m) => m.enabled && m.supplier_connection_id === connection.id
      && m.product_id === line.product_id && m.variant_id === line.variant_id
      && (!m.destination_countries.length || m.destination_countries.includes(country)));
    const synced = Date.parse(mapping?.last_synced_at ?? "");
    const supplierCost = mapping?.supplier_cost_cents;
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 20 || !mapping?.available
      || !Number.isInteger(mapping.supplier_qty) || mapping.supplier_qty < line.qty
      || !Number.isFinite(synced) || synced > now + 60_000 || now - synced > freshness
      || mapping.supplier_currency?.toLowerCase() !== "eur" || supplierCost == null || !Number.isSafeInteger(supplierCost) || supplierCost < 0) return null;
    totalCents += supplierCost * line.qty;
    if (totalCents > maxCents) return null;
    items.push({
      order_item_id: line.id, mapping_id: mapping.id, quantity: line.qty,
      external_sku: mapping.external_sku, external_product_id: mapping.external_product_id,
      external_variant_id: mapping.external_variant_id, supplier_unit_cost_cents: supplierCost,
    });
  }
  return { items, totalCents };
}
