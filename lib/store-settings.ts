import { unstable_cache } from "next/cache";
import { isSupabaseConfigured } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabase/server";

/** Fail closed: physical products stay hidden if this audited setting cannot be read. */
export const getPhysicalSalesEnabled = unstable_cache(async (): Promise<boolean> => {
  if (!isSupabaseConfigured || !process.env.SUPABASE_SECRET_KEY) return false;
  const { data, error } = await supabaseAdmin()
    .from("store_settings")
    .select("physical_sales_enabled")
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    console.error("[store-settings] physical sales setting unavailable", error.message);
    return false;
  }
  return data?.physical_sales_enabled === true;
}, ["physical-sales-enabled"], { revalidate: 60, tags: ["store-settings"] });
