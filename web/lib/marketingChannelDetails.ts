import {
  marketingChannelId,
  type MarketingChannelId,
} from "@/lib/marketingChannels";

const PAID = new Set(["PAID", "PARTIALLY_PAID", "PARTIALLY_REFUNDED"]);
const DETAIL_LIMIT = 12;

export type ChannelDetailBasis = "shopify" | "meta_ads" | "bigdharma";

export type ChannelDetail = {
  id: string;
  label: string;
  basis: ChannelDetailBasis;
  spend: number | null;
  orders: number | null;
  net: number | null;
  roas: number | null;
  cpa: number | null;
  /** BigDharma paste pixel conversions. Not Shopify orders. */
  pixels?: number | null;
};

export type ShopifyDetailOrder = {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  total_price: number | string | null;
  total_price_net: number | string | null;
  financial_status: string | null;
};

export type MetaDetailRow = {
  campaign_name: string | null;
  spend_eur: number | string | null;
  purchase_value_eur: number | string | null;
  purchases_count: number | string | null;
};

export type FormatSnap = {
  formats?: unknown;
};

function num(value: number | string | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function campaignLabel(raw: string | null | undefined): string | null {
  const label = (raw || "").trim();
  if (!label || label === "—" || label === "-" || label === "–") return null;
  return label;
}

function ratioMetrics(
  spend: number | null,
  orders: number | null,
  net: number | null
): { roas: number | null; cpa: number | null } {
  return {
    roas: spend != null && spend > 0 && net != null ? round2(net / spend) : null,
    cpa:
      spend != null && spend > 0 && orders != null && orders > 0
        ? round2(spend / orders)
        : null,
  };
}

function limitDetails(rows: ChannelDetail[], prefix: string): ChannelDetail[] {
  if (rows.length <= DETAIL_LIMIT) return rows;
  const head = rows.slice(0, DETAIL_LIMIT);
  const tail = rows.slice(DETAIL_LIMIT);
  const spendKnown = tail.some((row) => row.spend != null);
  const ordersKnown = tail.some((row) => row.orders != null);
  const netKnown = tail.some((row) => row.net != null);
  const pixelsKnown = tail.some((row) => row.pixels != null);
  const spend = spendKnown
    ? round2(tail.reduce((sum, row) => sum + (row.spend ?? 0), 0))
    : null;
  const orders = ordersKnown
    ? tail.reduce((sum, row) => sum + (row.orders ?? 0), 0)
    : null;
  const net = netKnown
    ? round2(tail.reduce((sum, row) => sum + (row.net ?? 0), 0))
    : null;
  const pixels = pixelsKnown
    ? tail.reduce((sum, row) => sum + (row.pixels ?? 0), 0)
    : null;
  const basis = tail[0]?.basis ?? "shopify";
  const metrics =
    basis === "meta_ads" ? ratioMetrics(spend, orders, net) : { roas: null, cpa: null };
  head.push({
    id: `${prefix}:rest`,
    label: `Ďalšie (${tail.length})`,
    basis,
    spend,
    orders,
    net,
    pixels,
    ...metrics,
  });
  return head;
}

export function shopifyCampaignDetails(
  orders: ShopifyDetailOrder[],
  channel: MarketingChannelId,
  basis: "net" | "gross"
): ChannelDetail[] {
  const byName = new Map<string, { orders: number; net: number; gross: number }>();
  for (const order of orders) {
    const status = (order.financial_status || "").toUpperCase();
    if (!PAID.has(status)) continue;
    if (marketingChannelId(order.utm_source, order.utm_medium) !== channel) continue;
    const label = campaignLabel(order.utm_campaign);
    if (!label) continue;
    const bucket = byName.get(label) ?? { orders: 0, net: 0, gross: 0 };
    bucket.orders += 1;
    bucket.gross += num(order.total_price);
    if (order.total_price_net != null) bucket.net += num(order.total_price_net);
    byName.set(label, bucket);
  }
  const ranked = Array.from(byName.entries())
    .map(([label, bucket]) => {
      const amount = round2(basis === "gross" ? bucket.gross : bucket.net);
      return {
        id: `utm:${channel}:${label}`,
        label,
        basis: "shopify" as const,
        spend: null,
        orders: bucket.orders,
        net: amount,
        roas: null,
        cpa: null,
      };
    })
    .sort((a, b) => b.net - a.net || b.orders - a.orders || a.label.localeCompare(b.label));
  return limitDetails(ranked, `utm:${channel}`);
}

export function metaCampaignDetails(rows: MetaDetailRow[]): ChannelDetail[] {
  const byName = new Map<
    string,
    { spend: number; value: number; purchases: number; known: boolean }
  >();
  for (const row of rows) {
    const label = campaignLabel(row.campaign_name) ?? "Bez názvu";
    const bucket = byName.get(label) ?? {
      spend: 0,
      value: 0,
      purchases: 0,
      known: false,
    };
    bucket.spend += num(row.spend_eur);
    if (row.purchase_value_eur != null || row.purchases_count != null) {
      bucket.known = true;
      bucket.value += num(row.purchase_value_eur);
      bucket.purchases += num(row.purchases_count);
    }
    byName.set(label, bucket);
  }
  const ranked = Array.from(byName.entries())
    .map(([label, bucket]) => {
      const spend = round2(bucket.spend);
      const orders = bucket.known ? Math.round(bucket.purchases) : null;
      const net = bucket.known ? round2(bucket.value) : null;
      return {
        id: `meta:${label}`,
        label,
        basis: "meta_ads" as const,
        spend,
        orders,
        net,
        ...ratioMetrics(spend, orders, net),
      };
    })
    .filter((row) => (row.spend ?? 0) > 0 || (row.orders ?? 0) > 0 || (row.net ?? 0) > 0)
    .sort(
      (a, b) =>
        (b.spend ?? 0) - (a.spend ?? 0) ||
        (b.net ?? 0) - (a.net ?? 0) ||
        a.label.localeCompare(b.label)
    );
  return limitDetails(ranked, "meta");
}

function readFormats(
  raw: unknown
): { format: string; price_eur: number; conversions: number }[] {
  if (!Array.isArray(raw)) return [];
  const out: { format: string; price_eur: number; conversions: number }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const format = typeof row.format === "string" ? row.format.trim() : "";
    if (!format || /^all$/i.test(format)) continue;
    const price = row.price_eur;
    const conversions = row.conversions;
    out.push({
      format,
      price_eur: num(
        typeof price === "number" || typeof price === "string" ? price : null
      ),
      conversions: num(
        typeof conversions === "number" || typeof conversions === "string"
          ? conversions
          : null
      ),
    });
  }
  return out;
}

export function bigdharmaFormatDetails(snaps: FormatSnap[]): ChannelDetail[] {
  const byFormat = new Map<string, { spend: number; conversions: number }>();
  for (const snap of snaps) {
    for (const format of readFormats(snap.formats)) {
      const bucket = byFormat.get(format.format) ?? { spend: 0, conversions: 0 };
      bucket.spend += format.price_eur;
      bucket.conversions += format.conversions;
      byFormat.set(format.format, bucket);
    }
  }
  const ranked = Array.from(byFormat.entries())
    .map(([label, bucket]) => ({
      id: `bd:${label}`,
      label,
      basis: "bigdharma" as const,
      spend: round2(bucket.spend),
      orders: null,
      net: null,
      roas: null,
      cpa: null,
      pixels: Math.round(bucket.conversions),
    }))
    .filter((row) => (row.spend ?? 0) > 0 || (row.pixels ?? 0) > 0)
    .sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0) || a.label.localeCompare(b.label));
  return limitDetails(ranked, "bd");
}
