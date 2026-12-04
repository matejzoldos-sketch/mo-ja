export type MarketingChannelId =
  | "meta"
  | "google"
  | "bigdharma"
  | "email"
  | "direct"
  | "unknown"
  | "other";

const PAID_SOCIAL_MEDIUMS = new Set(["cpc", "paid", "paidsocial"]);

/** Rovnaké pravidlo ako shopify_order_is_paid_meta_utm, plus ostatné kanály. */
export function marketingChannelId(
  utmSource: string | null | undefined,
  utmMedium: string | null | undefined
): MarketingChannelId {
  const source = (utmSource || "").trim().toLowerCase();
  const medium = (utmMedium || "").trim().toLowerCase();
  if (source.includes("bigdharma")) return "bigdharma";
  if (source === "meta" || source === "facebook" || source === "fb") return "meta";
  if (
    (source === "ig" || source === "instagram") &&
    PAID_SOCIAL_MEDIUMS.has(medium)
  ) {
    return "meta";
  }
  if (source === "google") return "google";
  if (source === "newsletter" || source === "shopify_email" || source === "email") {
    return "email";
  }
  if (source === "direct") return "direct";
  if (!source) return "unknown";
  return "other";
}
