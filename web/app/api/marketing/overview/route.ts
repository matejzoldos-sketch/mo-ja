import { NextResponse } from "next/server";
import { isAuthorizedRequest } from "@/lib/dashboardAuth";
import { jsonNoStoreHeaders } from "@/lib/apiJsonNoStore";
import { formatRpcError, MISSING_SUPABASE_CONFIG } from "@/lib/formatRpcError";
import {
  marketingChannelId,
  type MarketingChannelId,
} from "@/lib/marketingChannels";
import {
  resolveScorecardMonth,
  type MerScorecardMode,
} from "@/lib/marketingMerScorecard";
import { supabasePostgrestGet, supabasePostgrestRpc } from "@/lib/supabasePostgrestRpc";

export const dynamic = "force-dynamic";

const PAID = new Set(["PAID", "PARTIALLY_PAID", "PARTIALLY_REFUNDED"]);

type OrderRow = {
  utm_source: string | null;
  utm_medium: string | null;
  total_price_net: number | string | null;
  financial_status: string | null;
};

type MetaRow = {
  report_date: string;
  spend_eur: number | string | null;
  purchase_value_eur: number | string | null;
  purchases_count: number | string | null;
};

type SpendSnap = {
  pasted_at: string;
  price_eur: number | string;
};

type SessionRow = { sessions: number | string | null; report_date: string };

type MerKpis = {
  revenue?: number | string | null;
  orders?: number | string | null;
  meta_spend?: number | string | null;
  google_spend?: number | string | null;
  meta_agency_fee?: number | string | null;
  google_agency_fee?: number | string | null;
  other_fees?: number | string | null;
  fees_spend?: number | string | null;
  total_mkt_spend?: number | string | null;
};

type MonthlyCustomers = {
  months?: string[];
  newRevenue?: number[];
  returningRevenue?: number[];
  newCustomers?: number[];
  returningCustomers?: number[];
  pctNewCustomers?: (number | null)[];
};

function num(value: number | string | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function monthBounds(month: string): { start: string; end: string; endDate: string } {
  const [y, m] = month.split("-").map(Number);
  const nextM = m === 12 ? 1 : m + 1;
  const nextY = m === 12 ? y + 1 : y;
  const endMonth = `${nextY}-${String(nextM).padStart(2, "0")}`;
  const lastDay = new Date(Date.UTC(nextY, nextM - 1, 0)).getUTCDate();
  return {
    start: `${month}-01T00:00:00+01:00`,
    end: `${endMonth}-01T00:00:00+01:00`,
    endDate: `${month}-${String(lastDay).padStart(2, "0")}`,
  };
}

function bratislavaToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Bratislava",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function skDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  if (!y || !m || !d) return iso;
  return `${Number(d)}. ${Number(m)}. ${y}`;
}

async function getAll<T>(
  supabaseUrl: string,
  serviceKey: string,
  path: string
): Promise<{ data: T[]; error: string | null }> {
  const out: T[] = [];
  const page = 1000;
  let offset = 0;
  for (;;) {
    const sep = path.includes("?") ? "&" : "?";
    const res = await supabasePostgrestGet<T[]>(
      supabaseUrl,
      serviceKey,
      `${path}${sep}limit=${page}&offset=${offset}`
    );
    if (res.error || !res.data) return { data: out, error: res.error };
    out.push(...res.data);
    if (res.data.length < page) return { data: out, error: null };
    offset += page;
  }
}

export async function GET(request: Request) {
  if (!(await isAuthorizedRequest(request))) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: jsonNoStoreHeaders }
    );
  }

  const supabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json(
      { error: MISSING_SUPABASE_CONFIG },
      { status: 500, headers: jsonNoStoreHeaders }
    );
  }

  const url = new URL(request.url);
  const mode: MerScorecardMode =
    url.searchParams.get("mode") === "mtd" ? "mtd" : "completed";
  const month = resolveScorecardMonth(mode);
  const bounds = monthBounds(month);
  const today = bratislavaToday();
  const isMtd = mode === "mtd";
  const coveredThrough = isMtd && today < bounds.endDate ? today : bounds.endDate;

  const orderPath =
    "shopify_orders?select=utm_source,utm_medium,total_price_net,financial_status" +
    `&created_at=gte.${encodeURIComponent(bounds.start)}` +
    `&created_at=lt.${encodeURIComponent(bounds.end)}`;
  const metaPath =
    "meta_ads_campaign_daily?select=report_date,spend_eur,purchase_value_eur,purchases_count" +
    `&report_date=gte.${month}-01&report_date=lt.${bounds.end.slice(0, 10)}`;

  const [ordersRes, metaRes, merRes, customersRes, snapRes, metaMaxRes, journalMaxRes, syncRes, sessionsRes] =
    await Promise.all([
      getAll<OrderRow>(supabaseUrl, serviceKey, orderPath),
      getAll<MetaRow>(supabaseUrl, serviceKey, metaPath),
      supabasePostgrestRpc<{ kpis?: MerKpis }>(
        supabaseUrl,
        serviceKey,
        "get_shopify_marketing_mer_dashboard",
        { p_range: "month", p_month: month }
      ),
      supabasePostgrestRpc<MonthlyCustomers>(
        supabaseUrl,
        serviceKey,
        "get_shopify_monthly_new_vs_returning_dashboard",
        { p_range: "month", p_month: month }
      ),
      supabasePostgrestGet<SpendSnap[]>(
        supabaseUrl,
        serviceKey,
        "bigdharma_spend_snapshots?select=pasted_at,price_eur" +
          `&period_month=eq.${month}-01&order=pasted_at.desc&limit=1`
      ),
      supabasePostgrestGet<{ report_date: string }[]>(
        supabaseUrl,
        serviceKey,
        "meta_ads_campaign_daily?select=report_date&order=report_date.desc&limit=1"
      ),
      supabasePostgrestGet<{ entry_date: string }[]>(
        supabaseUrl,
        serviceKey,
        "accounting_journal_lines?select=entry_date&order=entry_date.desc&limit=1"
      ),
      supabasePostgrestGet<{ last_success_at: string | null }[]>(
        supabaseUrl,
        serviceKey,
        "shopify_sync_state?select=last_success_at&resource=eq.full_sync"
      ),
      getAll<SessionRow>(
        supabaseUrl,
        serviceKey,
        "shopify_sessions_daily?select=report_date,sessions" +
          `&report_date=gte.${month}-01&report_date=lt.${bounds.end.slice(0, 10)}`
      ),
    ]);

  if (ordersRes.error) {
    return NextResponse.json(
      { error: ordersRes.error },
      { status: 500, headers: jsonNoStoreHeaders }
    );
  }
  if (merRes.error || !merRes.data?.kpis) {
    return NextResponse.json(
      { error: formatRpcError(merRes.error || "MER bez KPI", "marketing-overview") },
      { status: 500, headers: jsonNoStoreHeaders }
    );
  }

  const buckets = new Map<MarketingChannelId, { orders: number; net: number }>();
  for (const id of [
    "meta",
    "google",
    "bigdharma",
    "email",
    "direct",
    "unknown",
    "other",
  ] as const) {
    buckets.set(id, { orders: 0, net: 0 });
  }
  for (const row of ordersRes.data) {
    const status = (row.financial_status || "").toUpperCase();
    if (!PAID.has(status)) continue;
    const id = marketingChannelId(row.utm_source, row.utm_medium);
    const bucket = buckets.get(id);
    if (!bucket) continue;
    bucket.orders += 1;
    bucket.net += num(row.total_price_net);
  }

  let metaPlatformValue = 0;
  let metaPlatformPurchases = 0;
  let metaRowsSpend = 0;
  let metaPlatformKnown = false;
  for (const row of metaRes.data) {
    metaRowsSpend += num(row.spend_eur);
    if (row.purchase_value_eur != null || row.purchases_count != null) {
      metaPlatformKnown = true;
      metaPlatformValue += num(row.purchase_value_eur);
      metaPlatformPurchases += num(row.purchases_count);
    }
  }

  const kpis = merRes.data.kpis;
  const revenue = round2(
    Array.from(buckets.values()).reduce((sum, bucket) => sum + bucket.net, 0)
  );
  const metaSpend = round2(num(kpis.meta_spend));
  const googleSpend = round2(num(kpis.google_spend));
  const fees = round2(
    num(kpis.meta_agency_fee) + num(kpis.google_agency_fee) + num(kpis.other_fees)
  );
  const snap = snapRes.data?.[0] ?? null;
  const bigdharmaSpend = snap ? round2(num(snap.price_eur)) : null;
  const totalMkt = round2(
    metaSpend + googleSpend + fees + (bigdharmaSpend ?? 0)
  );

  const metaThrough = metaMaxRes.data?.[0]?.report_date ?? null;
  const journalThrough = journalMaxRes.data?.[0]?.entry_date ?? null;
  const sessions = sessionsRes.data.reduce((sum, row) => sum + num(row.sessions), 0);
  const sessionThrough = sessionsRes.data.reduce<string | null>(
    (max, row) => (max == null || row.report_date > max ? row.report_date : max),
    null
  );

  const gaps: string[] = [];
  if (!metaThrough) {
    gaps.push("Meta CSV v dátach nie je.");
  } else if (metaThrough < coveredThrough) {
    gaps.push(
      `Meta CSV siaha do ${skDate(metaThrough)}. Spend po tomto dátume v tabuľke chýba.`
    );
  }
  if (!journalThrough) {
    gaps.push("Účtovný denník v dátach nie je. Google a poplatky sa nemajú z čoho vziať.");
  } else if (journalThrough < coveredThrough) {
    gaps.push(
      `Účtovný denník siaha do ${skDate(journalThrough)}. Google nad tento dátum je z banky, ak platba odišla. Poplatky sú len tie, ktoré sa dajú doplniť z faktúry alebo mesačného odhadu.`
    );
  }
  if (bigdharmaSpend == null) {
    gaps.push("BigDharma spend za tento mesiac nie je vložený. Do súčtu marketingu sa nepočíta.");
  }
  if (sessions === 0) {
    gaps.push("Shopify sessions za tento mesiac nie sú, konverzný pomer shopu sa nedá spočítať.");
  } else if (sessionThrough && sessionThrough < coveredThrough) {
    gaps.push(`Shopify sessions siahajú do ${skDate(sessionThrough)}.`);
  }

  function row(args: {
    id: string;
    label: string;
    spend: number | null;
    orders: number | null;
    net: number | null;
    inTotal: boolean;
    kind: "channel" | "platform" | "fee";
  }) {
    const roas =
      args.spend != null && args.spend > 0 && args.net != null
        ? round2(args.net / args.spend)
        : null;
    const cpa =
      args.spend != null &&
      args.spend > 0 &&
      args.orders != null &&
      args.orders > 0
        ? round2(args.spend / args.orders)
        : null;
    return { ...args, roas, cpa };
  }

  const metaUtm = buckets.get("meta")!;
  const channels = [
    row({
      id: "meta",
      label: "Meta",
      spend: metaSpend,
      orders: metaUtm.orders,
      net: round2(metaUtm.net),
      inTotal: true,
      kind: "channel",
    }),
    row({
      id: "meta_reported",
      label: "Meta, ich report",
      spend: metaSpend,
      orders: metaPlatformKnown ? Math.round(metaPlatformPurchases) : null,
      net: metaPlatformKnown ? round2(metaPlatformValue) : null,
      inTotal: false,
      kind: "platform",
    }),
    row({
      id: "google",
      label: "Google",
      spend: googleSpend,
      orders: buckets.get("google")!.orders,
      net: round2(buckets.get("google")!.net),
      inTotal: true,
      kind: "channel",
    }),
    row({
      id: "bigdharma",
      label: "BigDharma",
      spend: bigdharmaSpend,
      orders: buckets.get("bigdharma")!.orders,
      net: round2(buckets.get("bigdharma")!.net),
      inTotal: bigdharmaSpend != null,
      kind: "channel",
    }),
    row({
      id: "email",
      label: "Email",
      spend: null,
      orders: buckets.get("email")!.orders,
      net: round2(buckets.get("email")!.net),
      inTotal: false,
      kind: "channel",
    }),
    row({
      id: "direct",
      label: "Direct",
      spend: null,
      orders: buckets.get("direct")!.orders,
      net: round2(buckets.get("direct")!.net),
      inTotal: false,
      kind: "channel",
    }),
    row({
      id: "unknown",
      label: "Bez zdroja",
      spend: null,
      orders: buckets.get("unknown")!.orders,
      net: round2(buckets.get("unknown")!.net),
      inTotal: false,
      kind: "channel",
    }),
    row({
      id: "other",
      label: "Ostatné",
      spend: null,
      orders: buckets.get("other")!.orders,
      net: round2(buckets.get("other")!.net),
      inTotal: false,
      kind: "channel",
    }),
    row({
      id: "fees",
      label: "Poplatky",
      spend: fees,
      orders: null,
      net: null,
      inTotal: true,
      kind: "fee",
    }),
  ];

  const customers = (() => {
    const data = customersRes.data;
    if (!data?.months?.length) return null;
    const index = data.months.findIndex((value) => value.slice(0, 7) === month);
    if (index < 0) return null;
    return {
      newCustomers: data.newCustomers?.[index] ?? 0,
      returningCustomers: data.returningCustomers?.[index] ?? 0,
      pctNew: data.pctNewCustomers?.[index] ?? null,
      newRevenue: round2(num(data.newRevenue?.[index])),
      returningRevenue: round2(num(data.returningRevenue?.[index])),
    };
  })();

  const shopOrders = num(kpis.orders);

  return NextResponse.json(
    {
      month,
      mode,
      isMtd,
      revenue,
      orders: shopOrders,
      total_mkt: totalMkt,
      mer: totalMkt > 0 ? round2(revenue / totalMkt) : null,
      blended_pno_pct: revenue > 0 ? round1((100 * totalMkt) / revenue) : null,
      includes_bigdharma: bigdharmaSpend != null,
      meta_csv_spend: round2(metaRowsSpend),
      sessions: sessions > 0 ? sessions : null,
      store_cr_pct:
        sessions > 0 ? round2((100 * shopOrders) / sessions) : null,
      bigdharma_pasted_at: snap?.pasted_at ?? null,
      shopify_synced_at: syncRes.data?.[0]?.last_success_at ?? null,
      meta_through: metaThrough,
      journal_through: journalThrough,
      gaps,
      channels,
      customers,
      customers_error: customersRes.error,
    },
    { headers: jsonNoStoreHeaders }
  );
}
