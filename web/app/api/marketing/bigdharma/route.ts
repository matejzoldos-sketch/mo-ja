import { NextResponse } from "next/server";
import { isAuthorizedRequest } from "@/lib/dashboardAuth";
import { jsonNoStoreHeaders } from "@/lib/apiJsonNoStore";
import { MISSING_SUPABASE_CONFIG } from "@/lib/formatRpcError";
import { parseBigDharmaSpendPaste } from "@/lib/bigdharmaSpendPaste";
import { supabasePostgrestGet } from "@/lib/supabasePostgrestRpc";

export const dynamic = "force-dynamic";

const PAID = new Set(["PAID", "PARTIALLY_PAID", "PARTIALLY_REFUNDED"]);

type OrderRow = {
  name: string | null;
  created_at: string;
  financial_status: string | null;
  total_price: number | string | null;
  total_price_net: number | string | null;
  currency: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_landing_page: string | null;
};

type SyncRow = { last_success_at: string | null };

type SpendRow = {
  period_month: string;
  pasted_at: string;
  clicks: number;
  impressions: number;
  conversions: number;
  video_views: number;
  avg_cpc: number | string | null;
  price_eur: number | string;
  formats: unknown;
};

function num(value: number | string | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function bratislavaMonth(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Bratislava",
    year: "numeric",
    month: "2-digit",
  }).format(new Date(iso));
}

function monthToDate(month: string): string | null {
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  return `${month}-01`;
}

function ratio(numerator: number, denominator: number): number | null {
  if (!(denominator > 0)) return null;
  return round2(numerator / denominator);
}

async function supabaseInsert<T>(
  supabaseUrl: string,
  serviceKey: string,
  table: string,
  row: Record<string, unknown>
): Promise<{ data: T | null; error: string | null }> {
  const url = `${supabaseUrl.replace(/\/$/, "")}/rest/v1/${table}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      Prefer: "return=representation",
    },
    body: JSON.stringify(row),
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) return { data: null, error: text.trim() || `HTTP ${res.status}` };
  try {
    return { data: JSON.parse(text) as T, error: null };
  } catch {
    return { data: null, error: "Neplatná JSON odpoveď z PostgREST" };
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

  const month = bratislavaMonth(new Date().toISOString());
  const ordersPath =
    "shopify_orders?select=name,created_at,financial_status,total_price,total_price_net,currency,utm_medium,utm_campaign,utm_landing_page" +
    "&utm_source=ilike.*bigdharma*&order=created_at.asc&limit=1000";

  const monthDate = `${month}-01`;
  const [ordersRes, syncRes, spendRes] = await Promise.all([
    supabasePostgrestGet<OrderRow[]>(supabaseUrl, serviceKey, ordersPath),
    supabasePostgrestGet<SyncRow[]>(
      supabaseUrl,
      serviceKey,
      "shopify_sync_state?select=last_success_at&resource=eq.full_sync"
    ),
    supabasePostgrestGet<SpendRow[]>(
      supabaseUrl,
      serviceKey,
      "bigdharma_spend_snapshots?select=period_month,pasted_at,clicks,impressions,conversions,video_views,avg_cpc,price_eur,formats" +
        `&period_month=eq.${monthDate}&order=pasted_at.desc&limit=1`
    ),
  ]);

  if (ordersRes.error || !ordersRes.data) {
    return NextResponse.json(
      { error: ordersRes.error || "BigDharma objednávky sa nepodarilo načítať." },
      { status: 500, headers: jsonNoStoreHeaders }
    );
  }

  let paidOrders = 0;
  let paidGross = 0;
  let paidNet = 0;
  let monthOrders = 0;
  let monthGross = 0;
  let monthNet = 0;

  const orders = ordersRes.data.map((row) => {
    const status = (row.financial_status || "").toUpperCase();
    const paid = PAID.has(status);
    const gross = num(row.total_price);
    const net = num(row.total_price_net);
    const inMonth = bratislavaMonth(row.created_at) === month;
    if (paid) {
      paidOrders += 1;
      paidGross += gross;
      paidNet += net;
      if (inMonth) {
        monthOrders += 1;
        monthGross += gross;
        monthNet += net;
      }
    }
    return {
      name: row.name,
      created_at: row.created_at,
      financial_status: status || null,
      paid,
      gross: round2(gross),
      net: round2(net),
      currency: row.currency || "EUR",
      utm_medium: row.utm_medium,
      utm_campaign: row.utm_campaign,
      utm_landing_page: row.utm_landing_page,
    };
  });

  const spend = spendRes.data?.[0] ?? null;
  const spendEur = spend ? num(spend.price_eur) : null;
  const monthNetRounded = round2(monthNet);

  return NextResponse.json(
    {
      month,
      synced_at: syncRes.data?.[0]?.last_success_at ?? null,
      since_launch: {
        orders: paidOrders,
        gross: round2(paidGross),
        net: round2(paidNet),
      },
      this_month: {
        orders: monthOrders,
        gross: round2(monthGross),
        net: monthNetRounded,
      },
      spend: spend
        ? {
            pasted_at: spend.pasted_at,
            period_month: spend.period_month,
            clicks: spend.clicks,
            impressions: spend.impressions,
            conversions: spend.conversions,
            video_views: spend.video_views,
            avg_cpc: spend.avg_cpc == null ? null : num(spend.avg_cpc),
            price_eur: round2(spendEur ?? 0),
            formats: spend.formats,
            roas: ratio(monthNetRounded, spendEur ?? 0),
            pno_pct:
              monthNetRounded > 0 && spendEur != null
                ? round2((100 * spendEur) / monthNetRounded)
                : null,
          }
        : null,
      spend_error: spendRes.error,
      orders: orders.slice().reverse(),
    },
    { headers: jsonNoStoreHeaders }
  );
}

export async function POST(request: Request) {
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

  let body: { month?: string; text?: string };
  try {
    body = (await request.json()) as { month?: string; text?: string };
  } catch {
    return NextResponse.json(
      { error: "Neplatný požiadavok." },
      { status: 400, headers: jsonNoStoreHeaders }
    );
  }

  const periodMonth = monthToDate((body.month || "").trim());
  if (!periodMonth) {
    return NextResponse.json(
      { error: "Vyber mesiac, ktorého je tabuľka." },
      { status: 400, headers: jsonNoStoreHeaders }
    );
  }

  let parsed;
  try {
    parsed = parseBigDharmaSpendPaste(body.text || "");
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Paste sa nepodarilo prečítať." },
      { status: 400, headers: jsonNoStoreHeaders }
    );
  }

  const inserted = await supabaseInsert<SpendRow[]>(
    supabaseUrl,
    serviceKey,
    "bigdharma_spend_snapshots",
    {
      period_month: periodMonth,
      clicks: parsed.clicks,
      impressions: parsed.impressions,
      conversions: parsed.conversions,
      video_views: parsed.video_views,
      avg_cpc: parsed.avg_cpc,
      price_eur: parsed.price_eur,
      formats: parsed.formats,
    }
  );
  if (inserted.error) {
    return NextResponse.json(
      { error: inserted.error },
      { status: 500, headers: jsonNoStoreHeaders }
    );
  }

  return NextResponse.json({ ok: true, price_eur: parsed.price_eur }, {
    headers: jsonNoStoreHeaders,
  });
}
