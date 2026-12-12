export type SupplierShippingTariff = {
  calculation_basis: "kg" | "cbm";
  unit_rate: number;
  billing_increment: number;
  minimum_charge: number;
  max_billable_quantity: number | null;
};

export type ParcelDimensions = { weightG: number; volumeCm3: number };

export function quoteConfiguredTariff(tariff: SupplierShippingTariff, parcel: ParcelDimensions) {
  const quantity = tariff.calculation_basis === "kg" ? parcel.weightG / 1000 : parcel.volumeCm3 / 1_000_000;
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Poids ou volume de colis invalide.");
  if (!Number.isFinite(tariff.unit_rate) || tariff.unit_rate <= 0
    || !Number.isFinite(tariff.billing_increment) || tariff.billing_increment <= 0
    || !Number.isFinite(tariff.minimum_charge) || tariff.minimum_charge < 0) {
    throw new Error("Tarif de livraison incomplet ou invalide.");
  }
  if (tariff.max_billable_quantity != null && quantity > tariff.max_billable_quantity) {
    throw new Error("Le colis dépasse la limite de cette méthode de livraison.");
  }
  // Round up to the configured billing increment. The tiny epsilon avoids a float
  // representation such as 0.3 / 0.1 being rounded up an extra increment.
  const billedQuantity = Math.ceil(quantity / tariff.billing_increment - 1e-10) * tariff.billing_increment;
  const amount = Math.max(tariff.minimum_charge, billedQuantity * tariff.unit_rate);
  return {
    actualQuantity: quantity,
    billedQuantity: Number(billedQuantity.toFixed(6)),
    amount: Number(amount.toFixed(2)),
  };
}
