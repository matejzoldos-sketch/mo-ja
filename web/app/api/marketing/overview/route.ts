import { NextResponse } from "next/server";
import { isAuthorizedRequest } from "@/lib/dashboardAuth";
import { jsonNoStoreHeaders } from "@/lib/apiJsonNoStore";
import { formatRpcError, MISSING_SUPABASE_CONFIG } from "@/lib/formatRpcError";
import {
  bigdharmaFormatDetails,
  metaCampaignDetails,
  shopifyCampaignDetails,
  type ChannelDetail,
} from "@/lib/marketingChannelDetails";
import {
  marketingChannelId,
  type MarketingChannelId,
} from "@/lib/marketingChannels";
import { lastCompletedCalendarYm } from "@/lib/marketingMerScorecard";
import { supabasePostgrestGet, supabasePostgrestRpc } from "@/lib/supabasePostgrestRpc";

export const dynamic = "force-dynamic";

const PAID = new Set(["PAID", "PARTIALLY_PAID", "PARTIALLY_REFUNDED"]);

type OrderRow = {
  created_at: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  total_price: number | string | null;
  total_price_net: number | string | null;
  financial_status: string | null;
};

type MetaRow = {
  report_date: string;
  campaign_name: string | null;
  spend_eur: number | string | null;
  purchase_value_eur: number | string | null;
  purchases_count: number | string | null;
};

type SpendSnap = {
  period_month: string;
  pasted_at: string;
  price_eur: number | string;
  formats?: unknown;
};

type OverviewPeriod = {
  range: "month" | "year";
  month: string | null;
  year: string | null;
  start: string;
  end: string;
  endDate: string;
  isPartial: boolean;
  /** Posledný YYYY-MM zarátaný do roka. Null, kým aktuálny rok nemá uzavretý mesiac. */
  closedThrough: string | null;
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR_RE = /^\d{4}$/;
const LAUNCH_YM = "2025-11";
const SPEND_FROM = "2026-01-01";
const BIGDHARMA_FROM = "2026-11";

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

type MerMonth = {
  month?: string;
  meta_spend?: number | string | null;
  google_spend?: number | string | null;
  meta_agency_fee?: number | string | null;
  google_agency_fee?: number | string | null;
  other_fees?: number | string | null;
  fees_spend?: number | string | null;
};

type MerDashboard = {
  kpis?: MerKpis;
  monthly?: MerMonth[];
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

function bratislavaYm(iso: string): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Bratislava",
    year: "numeric",
    month: "2-digit",
  }).format(date);
  return formatted.slice(0, 7);
}

function bratislavaToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Bratislava",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addMonthYm(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** Ročný pohľad aktuálneho roku končí posledným celým mesiacom. */
function yearClosedThrough(year: string, today: string): string | null {
  if (year < today.slice(0, 4)) return `${year}-12`;
  if (year > today.slice(0, 4)) return null;
  const closed = lastCompletedCalendarYm();
  return closed.startsWith(`${year}-`) ? closed : null;
}

function sumClosedMonthSpend(
  rows: MerMonth[],
  year: string,
  through: string
): { meta: number; google: number; fees: number } {
  let meta = 0;
  let google = 0;
  let fees = 0;
  for (const row of rows) {
    const ym = (row.month || "").slice(0, 7);
    if (!ym.startsWith(year) || ym > through) continue;
    meta += num(row.meta_spend);
    google += num(row.google_spend);
    if (
      row.meta_agency_fee != null ||
      row.google_agency_fee != null ||
      row.other_fees != null
    ) {
      fees +=
        num(row.meta_agency_fee) +
        num(row.google_agency_fee) +
        num(row.other_fees);
    } else {
      fees += num(row.fees_spend);
    }
  }
  return { meta: round2(meta), google: round2(google), fees: round2(fees) };
}

/** Koľkokrát natiahnuť doterajší priebeh na celý kalendárny mesiac. */
function monthPace(today: string): number {
  const day = Number(today.slice(8, 10));
  const [y, m] = today.slice(0, 7).split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (!day || !days || day >= days) return 1;
  return days / day;
}

/** Google spend a Google agentúra po poslednom denníku sú banka, nie denné tempo. */
function monthAfterJournal(ym: string, journalThrough: string | null): boolean {
  const journalYm = journalThrough?.slice(0, 7) ?? null;
  return journalYm == null || ym > journalYm;
}

function forecastMonthSpend(args: {
  ym: string;
  journalThrough: string | null;
  pace: number;
  meta: number;
  google: number;
  bigdharma: number;
  metaFee: number;
  googleFee: number;
  otherFees: number;
}): { meta: number; google: number; bigdharma: number; fees: number; total: number } {
  const cash = monthAfterJournal(args.ym, args.journalThrough);
  const meta = round2(args.meta * args.pace);
  const google = round2(args.google);
  const bigdharma = round2(args.bigdharma * args.pace);
  const fees = round2(
    args.metaFee * args.pace +
      (cash ? args.googleFee : args.googleFee * args.pace) +
      args.otherFees
  );
  return {
    meta,
    google,
    bigdharma,
    fees,
    total: round2(meta + google + bigdharma + fees),
  };
}

function sumPaidOrders(rows: OrderRow[]): {
  net: number;
  gross: number;
  orders: number;
  netMissing: number;
} {
  let net = 0;
  let gross = 0;
  let orders = 0;
  let netMissing = 0;
  for (const row of rows) {
    const status = (row.financial_status || "").toUpperCase();
    if (!PAID.has(status)) continue;
    orders += 1;
    gross += num(row.total_price);
    if (row.total_price_net == null) netMissing += 1;
    else net += num(row.total_price_net);
  }
  return { net, gross, orders, netMissing };
}

function listMonths(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  while (cur <= to && out.length < 36) {
    out.push(cur);
    cur = addMonthYm(cur);
  }
  return out;
}

function monthName(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Intl.DateTimeFormat("sk-SK", { month: "long" }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
}

function resolveOverviewPeriod(
  url: URL,
  today: string
): OverviewPeriod | { error: string } {
  const currentYm = today.slice(0, 7);
  const currentYear = today.slice(0, 4);
  let range = url.searchParams.get("range");
  let month = url.searchParams.get("month");
  let year = url.searchParams.get("year");

  if (!range && !month && !year) {
    range = "month";
    month = currentYm;
  }

  if (range === "year" || (year && range !== "month")) {
    if (!year || !YEAR_RE.test(year) || year < "2025" || year > currentYear) {
      return { error: "Neplatný rok." };
    }
    const closedThrough = yearClosedThrough(year, today);
    const fullYearEnd = `${year}-12-31`;
    if (year === currentYear && closedThrough) {
      const bounds = monthBounds(closedThrough);
      return {
        range: "year",
        month: null,
        year,
        start: `${year}-01-01T00:00:00+01:00`,
        end: bounds.end,
        endDate: bounds.endDate,
        isPartial: today < fullYearEnd,
        closedThrough,
      };
    }
    if (year === currentYear) {
      return {
        range: "year",
        month: null,
        year,
        start: `${year}-01-01T00:00:00+01:00`,
        end: `${year}-01-01T00:00:00+01:00`,
        endDate: `${Number(year) - 1}-12-31`,
        isPartial: true,
        closedThrough: null,
      };
    }
    return {
      range: "year",
      month: null,
      year,
      start: `${year}-01-01T00:00:00+01:00`,
      end: `${Number(year) + 1}-01-01T00:00:00+01:00`,
      endDate: fullYearEnd,
      isPartial: today < fullYearEnd,
      closedThrough,
    };
  }

  if (!month || !MONTH_RE.test(month) || month < LAUNCH_YM || month > currentYm) {
    return { error: "Neplatný mesiac." };
  }
  const bounds = monthBounds(month);
  return {
    range: "month",
    month,
    year: null,
    start: bounds.start,
    end: bounds.end,
    endDate: bounds.endDate,
    isPartial: today.slice(0, 7) === month,
    closedThrough: null,
  };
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
  const today = bratislavaToday();
  const period = resolveOverviewPeriod(url, today);
  if ("error" in period) {
    return NextResponse.json(
      { error: period.error },
      { status: 400, headers: jsonNoStoreHeaders }
    );
  }
  const coveredThrough = period.isPartial && today < period.endDate ? today : period.endDate;
  const dateFrom = period.start.slice(0, 10);
  const dateTo = period.end.slice(0, 10);
  const openYm =
    period.range === "year" &&
    period.year === today.slice(0, 4) &&
    today.slice(0, 7) !== period.closedThrough
      ? today.slice(0, 7)
      : null;
  const openBounds = openYm ? monthBounds(openYm) : null;

  const orderPath =
    "shopify_orders?select=created_at,utm_source,utm_medium,utm_campaign,total_price,total_price_net,financial_status" +
    `&created_at=gte.${encodeURIComponent(period.start)}` +
    `&created_at=lt.${encodeURIComponent(period.end)}`;
  const metaPath =
    "meta_ads_campaign_daily?select=report_date,campaign_name,spend_eur,purchase_value_eur,purchases_count" +
    `&report_date=gte.${dateFrom}&report_date=lt.${dateTo}`;

  const [ordersRes, metaRes, merRes, customersRes, snapRes, metaMaxRes, journalMaxRes, syncRes, sessionsRes, openOrdersRes, openMetaRes] =
    await Promise.all([
      getAll<OrderRow>(supabaseUrl, serviceKey, orderPath),
      getAll<MetaRow>(supabaseUrl, serviceKey, metaPath),
      supabasePostgrestRpc<MerDashboard>(
        supabaseUrl,
        serviceKey,
        "get_shopify_marketing_mer_dashboard",
        period.range === "month"
          ? { p_range: "month", p_month: period.month }
          : { p_range: "year", p_year: period.year }
      ),
      supabasePostgrestRpc<MonthlyCustomers>(
        supabaseUrl,
        serviceKey,
        "get_shopify_monthly_new_vs_returning_dashboard",
        period.range === "month"
          ? { p_range: "month", p_month: period.month }
          : { p_range: "year", p_year: period.year }
      ),
      supabasePostgrestGet<SpendSnap[]>(
        supabaseUrl,
        serviceKey,
        period.range === "month"
          ? "bigdharma_spend_snapshots?select=period_month,pasted_at,price_eur,formats" +
              `&period_month=eq.${period.month}-01&order=pasted_at.desc&limit=1`
          : "bigdharma_spend_snapshots?select=period_month,pasted_at,price_eur,formats" +
              `&period_month=gte.${period.year}-01-01&period_month=lt.${Number(period.year) + 1}-01-01` +
              "&order=pasted_at.desc&limit=200"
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
          `&report_date=gte.${dateFrom}&report_date=lt.${dateTo}`
      ),
      openBounds
        ? getAll<OrderRow>(
            supabaseUrl,
            serviceKey,
            "shopify_orders?select=created_at,utm_source,utm_medium,utm_campaign,total_price,total_price_net,financial_status" +
              `&created_at=gte.${encodeURIComponent(openBounds.start)}` +
              `&created_at=lt.${encodeURIComponent(openBounds.end)}`
          )
        : Promise.resolve({ data: [] as OrderRow[], error: null }),
      openBounds
        ? getAll<MetaRow>(
            supabaseUrl,
            serviceKey,
            "meta_ads_campaign_daily?select=report_date,campaign_name,spend_eur,purchase_value_eur,purchases_count" +
              `&report_date=gte.${openBounds.start.slice(0, 10)}` +
              `&report_date=lt.${openBounds.end.slice(0, 10)}`
          )
        : Promise.resolve({ data: [] as MetaRow[], error: null }),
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

  const buckets = new Map<
    MarketingChannelId,
    { orders: number; net: number; gross: number }
  >();
  for (const id of [
    "meta",
    "google",
    "bigdharma",
    "email",
    "direct",
    "unknown",
    "other",
  ] as const) {
    buckets.set(id, { orders: 0, net: 0, gross: 0 });
  }
  let paidOrders = 0;
  let netMissing = 0;
  const revenueByMonth = new Map<string, { net: number; gross: number }>();
  for (const row of ordersRes.data) {
    const status = (row.financial_status || "").toUpperCase();
    if (!PAID.has(status)) continue;
    const id = marketingChannelId(row.utm_source, row.utm_medium);
    const bucket = buckets.get(id);
    if (!bucket) continue;
    paidOrders += 1;
    bucket.orders += 1;
    bucket.gross += num(row.total_price);
    if (row.total_price_net == null) netMissing += 1;
    else bucket.net += num(row.total_price_net);
    const ym = row.created_at ? bratislavaYm(row.created_at) : null;
    if (!ym) continue;
    const monthBucket = revenueByMonth.get(ym) ?? { net: 0, gross: 0 };
    monthBucket.gross += num(row.total_price);
    if (row.total_price_net != null) monthBucket.net += num(row.total_price_net);
    revenueByMonth.set(ym, monthBucket);
  }
  const revenueBasis: "net" | "gross" =
    paidOrders > 0 && netMissing === paidOrders ? "gross" : "net";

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
    Array.from(buckets.values()).reduce(
      (sum, bucket) => sum + (revenueBasis === "gross" ? bucket.gross : bucket.net),
      0
    )
  );
  const spendAvailable = period.endDate >= SPEND_FROM;
  const currentYearView =
    period.range === "year" && period.year === today.slice(0, 4);
  const closedSpend =
    currentYearView && period.year && period.closedThrough
      ? sumClosedMonthSpend(
          merRes.data.monthly ?? [],
          period.year,
          period.closedThrough
        )
      : null;
  const metaSpend = !spendAvailable
    ? null
    : currentYearView
      ? (closedSpend?.meta ?? 0)
      : round2(num(kpis.meta_spend));
  const googleSpend = !spendAvailable
    ? null
    : currentYearView
      ? (closedSpend?.google ?? 0)
      : round2(num(kpis.google_spend));
  const fees = !spendAvailable
    ? null
    : currentYearView
      ? (closedSpend?.fees ?? 0)
      : round2(
          num(kpis.meta_agency_fee) +
            num(kpis.google_agency_fee) +
            num(kpis.other_fees)
        );
  const snapsByMonth = new Map<string, SpendSnap>();
  let openMonthSnap: SpendSnap | null = null;
  for (const row of snapRes.data ?? []) {
    const key = (row.period_month || "").slice(0, 7);
    if (!key) continue;
    if (openYm && key === openYm) {
      if (!openMonthSnap || row.pasted_at > openMonthSnap.pasted_at) openMonthSnap = row;
    }
    if (
      period.range === "year" &&
      (!period.closedThrough || key > period.closedThrough)
    ) {
      continue;
    }
    const prev = snapsByMonth.get(key);
    if (!prev || row.pasted_at > prev.pasted_at) snapsByMonth.set(key, row);
  }
  const snaps = Array.from(snapsByMonth.values());
  const bigdharmaSpend = snaps.length
    ? round2(snaps.reduce((sum, row) => sum + num(row.price_eur), 0))
    : null;
  const openMerRow =
    openYm == null
      ? null
      : (merRes.data.monthly ?? []).find((row) => (row.month || "").slice(0, 7) === openYm) ??
        null;
  const openSpendOn = openYm != null && openYm >= SPEND_FROM.slice(0, 7);
  const openHasFeeSplit =
    openMerRow?.meta_agency_fee != null ||
    openMerRow?.google_agency_fee != null ||
    openMerRow?.other_fees != null;
  const openMeta = openSpendOn ? round2(num(openMerRow?.meta_spend)) : 0;
  const openGoogle = openSpendOn ? round2(num(openMerRow?.google_spend)) : 0;
  const openFees = openSpendOn
    ? round2(
        openHasFeeSplit
          ? num(openMerRow?.meta_agency_fee) +
            num(openMerRow?.google_agency_fee) +
            num(openMerRow?.other_fees)
          : num(openMerRow?.fees_spend)
      )
    : 0;
  const openBigdharma =
    openSpendOn && openMonthSnap ? round2(num(openMonthSnap.price_eur)) : 0;
  const latestSnap = [openMonthSnap, ...snaps].reduce<SpendSnap | null>(
    (best, row) => {
      if (!row) return best;
      if (!best || row.pasted_at > best.pasted_at) return row;
      return best;
    },
    null
  );
  const bigdharmaPastedAt = latestSnap?.pasted_at ?? null;
  const bigdharmaMonth = latestSnap?.period_month?.slice(0, 7) || null;
  const totalMkt = round2(
    (metaSpend ?? 0) + (googleSpend ?? 0) + (fees ?? 0) + (bigdharmaSpend ?? 0)
  );

  const metaThrough = metaMaxRes.data?.[0]?.report_date ?? null;
  const journalThrough = journalMaxRes.data?.[0]?.entry_date ?? null;
  const sessions = sessionsRes.data.reduce((sum, row) => sum + num(row.sessions), 0);
  const sessionThrough = sessionsRes.data.reduce<string | null>(
    (max, row) => (max == null || row.report_date > max ? row.report_date : max),
    null
  );

  const gaps: string[] = [];
  const yearWithoutClosedMonths =
    period.range === "year" && period.year === today.slice(0, 4) && !period.closedThrough;
  if (yearWithoutClosedMonths) {
    gaps.push("V tomto roku ešte nie je uzavretý mesiac.");
  }
  // Bežné oneskorenie Meta/denníka/sessions je na freshness lište (Aktuálne / Mešká / Odhad).
  // Do gaps dávame len úplne chýbajúci zdroj — mení to, ako čítať KPI.
  if (!yearWithoutClosedMonths) {
    if (!metaThrough) {
      gaps.push("Meta CSV v dátach nie je.");
    }
    if (!journalThrough) {
      gaps.push("Účtovný denník v dátach nie je. Google a poplatky sa nemajú z čoho vziať.");
    }
  }
  if (revenueBasis === "gross") {
    gaps.push(
      "Daň na týchto objednávkach nie je uložená. Tržby v prehľade sú s DPH."
    );
  } else if (netMissing > 0) {
    gaps.push(
      `U ${netMissing} objednávok chýba daň, do tržieb bez DPH sa nepočítali.`
    );
  }
  if (period.endDate < SPEND_FROM) {
    gaps.push(
      "Spend Meta, Google a poplatky je v tomto prehľade od januára 2026. Tento výber ukazuje Shopify objednávky."
    );
  }
  const currentYm = today.slice(0, 7);
  const periodFrom = period.range === "month" ? period.month! : `${period.year}-01`;
  const periodTo =
    period.range === "month"
      ? period.month!
      : openYm
        ? openYm
        : period.closedThrough && period.closedThrough >= periodFrom
          ? period.closedThrough
          : "";
  const bigdharmaFrom = periodFrom > BIGDHARMA_FROM ? periodFrom : BIGDHARMA_FROM;
  const bigdharmaTo = periodTo < currentYm ? periodTo : currentYm;
  if (bigdharmaFrom <= bigdharmaTo) {
    const missing = listMonths(bigdharmaFrom, bigdharmaTo).filter((ym) =>
      openYm != null && ym === openYm ? openMonthSnap == null : !snapsByMonth.has(ym)
    );
    if (missing.length === listMonths(bigdharmaFrom, bigdharmaTo).length) {
      gaps.push(
        "BigDharma spend za toto obdobie nie je vložený. Do súčtu marketingu sa nepočíta."
      );
    } else if (missing.length > 0) {
      gaps.push(
        `BigDharma spend chýba za ${missing.map(monthName).join(", ")}. Do súčtu ide len vložený spend.`
      );
    }
  }
  if (!yearWithoutClosedMonths && sessions === 0) {
    gaps.push("Shopify sessions za toto obdobie nie sú, konverzný pomer shopu sa nedá spočítať.");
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

  const channelBuckets = new Map(
    Array.from(buckets.entries()).map(([id, bucket]) => [id, { ...bucket }])
  );
  if (openYm && !openOrdersRes.error) {
    for (const order of openOrdersRes.data) {
      const status = (order.financial_status || "").toUpperCase();
      if (!PAID.has(status)) continue;
      const id = marketingChannelId(order.utm_source, order.utm_medium);
      const bucket = channelBuckets.get(id);
      if (!bucket) continue;
      bucket.orders += 1;
      bucket.gross += num(order.total_price);
      if (order.total_price_net != null) bucket.net += num(order.total_price_net);
    }
  }
  const channelAmount = (id: MarketingChannelId) => {
    const bucket = channelBuckets.get(id)!;
    return revenueBasis === "gross" ? bucket.gross : bucket.net;
  };
  const channelMeta = metaSpend == null ? null : round2(metaSpend + openMeta);
  const channelGoogle = googleSpend == null ? null : round2(googleSpend + openGoogle);
  const channelFees = fees == null ? null : round2(fees + openFees);
  const channelBigdharma =
    bigdharmaSpend == null && openBigdharma === 0
      ? null
      : round2((bigdharmaSpend ?? 0) + openBigdharma);
  let channelMetaValue = metaPlatformValue;
  let channelMetaPurchases = metaPlatformPurchases;
  let channelMetaKnown = metaPlatformKnown;
  if (openYm && !openMetaRes.error) {
    for (const metaRow of openMetaRes.data) {
      if (metaRow.purchase_value_eur != null || metaRow.purchases_count != null) {
        channelMetaKnown = true;
        channelMetaValue += num(metaRow.purchase_value_eur);
        channelMetaPurchases += num(metaRow.purchases_count);
      }
    }
  }

  const channels = [
    row({
      id: "meta",
      label: "Meta podľa Shopify",
      spend: channelMeta,
      orders: channelBuckets.get("meta")!.orders,
      net: round2(channelAmount("meta")),
      inTotal: true,
      kind: "channel",
    }),
    row({
      id: "meta_reported",
      label: "Meta podľa Meta",
      spend: channelMeta,
      orders: channelMetaKnown ? Math.round(channelMetaPurchases) : null,
      net: channelMetaKnown ? round2(channelMetaValue) : null,
      inTotal: false,
      kind: "platform",
    }),
    row({
      id: "google",
      label: "Google",
      spend: channelGoogle,
      orders: channelBuckets.get("google")!.orders,
      net: round2(channelAmount("google")),
      inTotal: true,
      kind: "channel",
    }),
    row({
      id: "bigdharma",
      label: "BigDharma",
      spend: channelBigdharma,
      orders: channelBuckets.get("bigdharma")!.orders,
      net: round2(channelAmount("bigdharma")),
      inTotal: channelBigdharma != null,
      kind: "channel",
    }),
    row({
      id: "email",
      label: "Email",
      spend: null,
      orders: channelBuckets.get("email")!.orders,
      net: round2(channelAmount("email")),
      inTotal: false,
      kind: "channel",
    }),
    row({
      id: "direct",
      label: "Direct",
      spend: null,
      orders: channelBuckets.get("direct")!.orders,
      net: round2(channelAmount("direct")),
      inTotal: false,
      kind: "channel",
    }),
    row({
      id: "unknown",
      label: "Bez zdroja",
      spend: null,
      orders: channelBuckets.get("unknown")!.orders,
      net: round2(channelAmount("unknown")),
      inTotal: false,
      kind: "channel",
    }),
    row({
      id: "other",
      label: "Ostatné",
      spend: null,
      orders: channelBuckets.get("other")!.orders,
      net: round2(channelAmount("other")),
      inTotal: false,
      kind: "channel",
    }),
    row({
      id: "fees",
      label: "Poplatky",
      spend: channelFees,
      orders: null,
      net: null,
      inTotal: true,
      kind: "fee",
    }),
  ];

  const detailOrders = [
    ...ordersRes.data,
    ...(openYm && !openOrdersRes.error ? openOrdersRes.data : []),
  ];
  const detailMeta = [
    ...metaRes.data,
    ...(openYm && !openMetaRes.error ? openMetaRes.data : []),
  ];
  const detailSnaps = [...snaps, ...(openMonthSnap ? [openMonthSnap] : [])];
  const metaDetails = metaCampaignDetails(detailMeta);
  const formatDetails = bigdharmaFormatDetails(detailSnaps);
  const shopifyDetailChannels = new Set<MarketingChannelId>([
    "meta",
    "google",
    "bigdharma",
    "email",
    "direct",
    "unknown",
    "other",
  ]);
  const channelRows = channels.map((channel) => {
    if (channel.id === "meta_reported") {
      return { ...channel, details: metaDetails };
    }
    if (!shopifyDetailChannels.has(channel.id as MarketingChannelId)) {
      return { ...channel, details: [] as ChannelDetail[] };
    }
    const utm = shopifyCampaignDetails(
      detailOrders,
      channel.id as MarketingChannelId,
      revenueBasis
    );
    return {
      ...channel,
      details: channel.id === "bigdharma" ? [...formatDetails, ...utm] : utm,
    };
  });

  const customers = (() => {
    const data = customersRes.data;
    if (!data?.months?.length) return null;
    if (period.range === "month") {
      const index = data.months.findIndex((value) => value.slice(0, 7) === period.month);
      if (index < 0) return null;
      return {
        newCustomers: data.newCustomers?.[index] ?? 0,
        returningCustomers: data.returningCustomers?.[index] ?? 0,
        pctNew: data.pctNewCustomers?.[index] ?? null,
        newRevenue: round2(num(data.newRevenue?.[index])),
        returningRevenue: round2(num(data.returningRevenue?.[index])),
      };
    }
    let newCustomers = 0;
    let newRevenue = 0;
    let returningRevenue = 0;
    let any = false;
    data.months.forEach((value, index) => {
      const ym = value.slice(0, 7);
      if (period.year && !ym.startsWith(period.year)) return;
      if (!period.closedThrough || ym > period.closedThrough) return;
      any = true;
      newCustomers += num(data.newCustomers?.[index]);
      newRevenue += num(data.newRevenue?.[index]);
      returningRevenue += num(data.returningRevenue?.[index]);
    });
    if (!any) return null;
    return {
      newCustomers,
      returningCustomers: null,
      pctNew: null,
      newRevenue: round2(newRevenue),
      returningRevenue: round2(returningRevenue),
    };
  })();

  const shopOrders = Array.from(buckets.values()).reduce(
    (sum, bucket) => sum + bucket.orders,
    0
  );

  const merByMonth = new Map<string, MerMonth>();
  for (const row of merRes.data.monthly ?? []) {
    if (row.month) merByMonth.set(row.month, row);
  }
  const chartFrom =
    period.range === "year" && period.year
      ? period.year === LAUNCH_YM.slice(0, 4)
        ? LAUNCH_YM
        : `${period.year}-01`
      : null;
  const chartTo = period.range === "year" ? period.closedThrough : null;
  const monthly =
    period.range === "year" && chartFrom
      ? (chartTo && chartFrom <= chartTo
          ? listMonths(chartFrom, chartTo)
          : []
        ).map((ym) => {
          const bucket = revenueByMonth.get(ym);
          const monthRevenue = round2(
            revenueBasis === "gross" ? bucket?.gross ?? 0 : bucket?.net ?? 0
          );
          const spendOn = ym >= SPEND_FROM.slice(0, 7);
          const merRow = merByMonth.get(ym);
          const meta = spendOn ? round2(num(merRow?.meta_spend)) : null;
          const google = spendOn ? round2(num(merRow?.google_spend)) : null;
          const fees = spendOn ? round2(num(merRow?.fees_spend)) : null;
          const bigdharma = spendOn
            ? round2(num(snapsByMonth.get(ym)?.price_eur))
            : null;
          const monthMkt =
            (meta ?? 0) + (google ?? 0) + (fees ?? 0) + (bigdharma ?? 0);
          return {
            month: ym,
            forecast: false,
            provisional: monthAfterJournal(ym, journalThrough),
            revenue: monthRevenue,
            meta,
            google,
            bigdharma,
            fees,
            mer: spendOn && monthMkt > 0 ? round2(monthRevenue / monthMkt) : null,
          };
        })
      : null;

  let ytd: {
    revenue: number;
    orders: number;
    total_mkt: number;
    mer: number | null;
    blended_pno_pct: number | null;
  } | null = null;
  if (monthly && openYm && openBounds && !openOrdersRes.error) {
    const pace = monthPace(today);
    const openPaid = sumPaidOrders(openOrdersRes.data);
    const openBasis: "net" | "gross" =
      paidOrders > 0
        ? revenueBasis
        : openPaid.orders > 0 && openPaid.netMissing === openPaid.orders
          ? "gross"
          : "net";
    const merRow = merByMonth.get(openYm);
    const spendOn = openYm >= SPEND_FROM.slice(0, 7);
    const hasFeeSplit =
      merRow?.meta_agency_fee != null ||
      merRow?.google_agency_fee != null ||
      merRow?.other_fees != null;
    const actualRevenue = round2(
      openBasis === "gross" ? openPaid.gross : openPaid.net
    );
    const actualMeta = spendOn ? round2(num(merRow?.meta_spend)) : 0;
    const actualGoogle = spendOn ? round2(num(merRow?.google_spend)) : 0;
    const actualFees = spendOn
      ? round2(
          hasFeeSplit
            ? num(merRow?.meta_agency_fee) +
              num(merRow?.google_agency_fee) +
              num(merRow?.other_fees)
            : num(merRow?.fees_spend)
        )
      : 0;
    const actualBigdharma =
      spendOn && openMonthSnap ? round2(num(openMonthSnap.price_eur)) : 0;
    const actualMkt = round2(
      actualMeta + actualGoogle + actualFees + actualBigdharma
    );
    if (actualRevenue > 0 || actualMkt > 0) {
      const ytdRevenue = round2(revenue + actualRevenue);
      const ytdMkt = round2(totalMkt + actualMkt);
      ytd = {
        revenue: ytdRevenue,
        orders: shopOrders + openPaid.orders,
        total_mkt: ytdMkt,
        mer: ytdMkt > 0 ? round2(ytdRevenue / ytdMkt) : null,
        blended_pno_pct:
          ytdRevenue > 0 ? round1((100 * ytdMkt) / ytdRevenue) : null,
      };
    }
    const forecastRevenue = round2(actualRevenue * pace);
    const cashMonth = monthAfterJournal(openYm, journalThrough);
    const forecastParts = forecastMonthSpend({
      ym: openYm,
      journalThrough,
      pace,
      meta: actualMeta,
      google: actualGoogle,
      bigdharma: actualBigdharma,
      metaFee: hasFeeSplit ? num(merRow?.meta_agency_fee) : cashMonth ? 0 : actualFees,
      googleFee: hasFeeSplit ? num(merRow?.google_agency_fee) : 0,
      otherFees: hasFeeSplit ? num(merRow?.other_fees) : cashMonth ? actualFees : 0,
    });
    const forecastMeta = spendOn ? forecastParts.meta : null;
    const forecastGoogle = spendOn ? forecastParts.google : null;
    const forecastFees = spendOn ? forecastParts.fees : null;
    const forecastBigdharma = spendOn && openMonthSnap ? forecastParts.bigdharma : null;
    const forecastMkt = spendOn
      ? round2(
          (forecastMeta ?? 0) +
            (forecastGoogle ?? 0) +
            (forecastFees ?? 0) +
            (forecastBigdharma ?? 0)
        )
      : 0;
    if (forecastRevenue > 0 || forecastMkt > 0) {
      monthly.push({
        month: openYm,
        forecast: true,
        provisional: monthAfterJournal(openYm, journalThrough),
        revenue: forecastRevenue,
        meta: forecastMeta,
        google: forecastGoogle,
        bigdharma: forecastBigdharma,
        fees: forecastFees,
        mer: forecastMkt > 0 ? round2(forecastRevenue / forecastMkt) : null,
      });
    }
  }

  let monthForecast: {
    revenue: number;
    orders: number;
    total_mkt: number;
    mer: number | null;
    blended_pno_pct: number | null;
  } | null = null;
  if (period.range === "month" && period.isPartial && period.month) {
    const pace = monthPace(today);
    if (pace > 1) {
      const forecastRevenue = round2(revenue * pace);
      const forecastParts = forecastMonthSpend({
        ym: period.month,
        journalThrough,
        pace,
        meta: metaSpend ?? 0,
        google: googleSpend ?? 0,
        bigdharma: bigdharmaSpend ?? 0,
        metaFee: num(kpis.meta_agency_fee),
        googleFee: num(kpis.google_agency_fee),
        otherFees: num(kpis.other_fees),
      });
      const forecastMkt = spendAvailable ? forecastParts.total : 0;
      if (forecastRevenue > 0 || forecastMkt > 0) {
        monthForecast = {
          revenue: forecastRevenue,
          orders: Math.round(shopOrders * pace),
          total_mkt: forecastMkt,
          mer: forecastMkt > 0 ? round2(forecastRevenue / forecastMkt) : null,
          blended_pno_pct:
            forecastRevenue > 0 ? round1((100 * forecastMkt) / forecastRevenue) : null,
        };
      }
    }
  }

  return NextResponse.json(
    {
      range: period.range,
      month: period.month,
      year: period.year,
      isPartial: period.isPartial,
      revenue_basis: revenueBasis,
      revenue,
      orders: shopOrders,
      total_mkt: totalMkt,
      mer: spendAvailable && totalMkt > 0 ? round2(revenue / totalMkt) : null,
      blended_pno_pct:
        spendAvailable && revenue > 0 ? round1((100 * totalMkt) / revenue) : null,
      includes_bigdharma: bigdharmaSpend != null,
      meta_csv_spend: round2(metaRowsSpend),
      sessions: sessions > 0 ? sessions : null,
      session_through: sessionThrough,
      covered_through: coveredThrough,
      store_cr_pct:
        sessions > 0 ? round2((100 * shopOrders) / sessions) : null,
      bigdharma_pasted_at: bigdharmaPastedAt,
      bigdharma_month: bigdharmaMonth,
      shopify_synced_at: syncRes.data?.[0]?.last_success_at ?? null,
      meta_through: metaThrough,
      journal_through: journalThrough,
      gaps,
      channels: channelRows,
      monthly,
      ytd,
      forecast: monthForecast,
      customers,
      customers_error: customersRes.error,
    },
    { headers: jsonNoStoreHeaders }
  );
}
