"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { PeriodFilterMenu } from "@/app/components/PeriodFilterMenu";
import MarketingYearChart, {
  type MarketingYearMonth,
} from "@/app/marketing/MarketingYearChart";
import {
  DASHBOARD_LAUNCH_YM,
  periodFilterApiQuery,
  type PeriodFilter,
} from "@/lib/dashboardPeriodFilter";
import {
  lastCompletedCalendarYm,
  resolveScorecardMonth,
} from "@/lib/marketingMerScorecard";
import {
  MER_GOAL_MIN,
  MER_PNO_MAX_PCT,
  MER_REVENUE_GOAL,
  getMerTargetsForMonth,
} from "@/lib/marketingMerTargets";

type ChannelDetail = {
  id: string;
  label: string;
  basis: "shopify" | "meta_ads" | "bigdharma";
  spend: number | null;
  orders: number | null;
  net: number | null;
  roas: number | null;
  cpa: number | null;
  pixels?: number | null;
};

type ChannelRow = {
  id: string;
  label: string;
  spend: number | null;
  orders: number | null;
  net: number | null;
  roas: number | null;
  cpa: number | null;
  inTotal: boolean;
  kind: "channel" | "platform" | "fee";
  details?: ChannelDetail[];
};

type Payload = {
  range: "month" | "year";
  month: string | null;
  year: string | null;
  isPartial: boolean;
  revenue_basis: "net" | "gross";
  revenue: number;
  orders: number;
  total_mkt: number;
  mer: number | null;
  blended_pno_pct: number | null;
  includes_bigdharma: boolean;
  sessions: number | null;
  session_through: string | null;
  covered_through: string | null;
  store_cr_pct: number | null;
  bigdharma_pasted_at: string | null;
  bigdharma_month: string | null;
  shopify_synced_at: string | null;
  meta_through: string | null;
  journal_through: string | null;
  gaps: string[];
  channels: ChannelRow[];
  monthly: MarketingYearMonth[] | null;
  ytd?: {
    revenue: number;
    orders: number;
    total_mkt: number;
    mer: number | null;
    blended_pno_pct: number | null;
  } | null;
  forecast?: {
    revenue: number;
    orders: number;
    total_mkt: number;
    mer: number | null;
    blended_pno_pct: number | null;
  } | null;
};

type FreshnessTone = "ok" | "lag" | "estimate" | "missing";

type FreshnessItem = {
  id: string;
  label: string;
  value: string;
  tone: FreshnessTone;
  title?: string;
};

type ChannelSignal = {
  tone: "scale" | "watch" | "cut" | "info";
  label: string;
};

const MEDIA_IDS = new Set(["meta", "google", "bigdharma"]);
const ORGANIC_IDS = new Set(["email", "direct", "unknown", "other"]);

function formatMoney(n: number | null | undefined): string {
  if (n == null) return "—";
  return new Intl.NumberFormat("sk-SK", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

function formatInt(n: number | null | undefined): string {
  if (n == null) return "—";
  return new Intl.NumberFormat("sk-SK", { maximumFractionDigits: 0 }).format(n);
}

function formatMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return new Intl.DateTimeFormat("sk-SK", {
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("sk-SK", {
    timeZone: "Europe/Bratislava",
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const day = iso.slice(0, 10);
  const [y, m, d] = day.split("-");
  if (!y || !m || !d) return iso;
  return `${Number(d)}. ${Number(m)}. ${y}`;
}

function formatRatio(n: number | null): string {
  if (n == null) return "—";
  return `${n.toFixed(2).replace(".", ",")}×`;
}

function formatPct(n: number | null | undefined): string {
  if (n == null) return "—";
  return `${n.toFixed(1).replace(".", ",")} %`;
}

function monthsInView(data: Payload): number {
  if (data.range === "month") return 1;
  const year = Number(data.year);
  if (!year) return 1;
  const [launchY, launchM] = DASHBOARD_LAUNCH_YM.split("-").map(Number);
  const [closedY, closedM] = lastCompletedCalendarYm().split("-").map(Number);
  const start = year === launchY ? launchM : 1;
  const end =
    year < closedY ? 12 : year === closedY ? closedM : start - 1;
  return Math.max(0, end - start + 1);
}

function yearLead(data: Payload, months: number): string {
  const parts: string[] = [];
  parts.push(
    months > 0
      ? "Len uzavreté mesiace."
      : "V tomto roku ešte nie je uzavretý mesiac."
  );
  if (data.ytd) parts.push("Menší riadok je celý rok doteraz, bez odhadu.");
  if (data.monthly?.some((row) => row.forecast)) {
    parts.push("V grafe je odhad, ako skončí tento mesiac.");
  }
  return `${parts.join(" ")} `;
}

function YearSoFar({ children }: { children: string }) {
  return (
    <span className="kpi-card__compare">
      <span className="kpi-card__prev">{children}</span>
    </span>
  );
}

function ScorecardTip({ tip }: { tip: string | null }) {
  if (!tip) return null;
  return (
    <button
      type="button"
      className="marketing-overview__context-tip"
      title={tip}
      aria-label={tip}
    >
      i
    </button>
  );
}

function goalClass(ok: boolean | null): string {
  if (ok == null) return "kpi-card__goal";
  return ok ? "kpi-card__goal kpi-card__goal--ok" : "kpi-card__goal kpi-card__goal--over";
}

function freshnessToneClass(tone: FreshnessTone): string {
  return `marketing-freshness__chip marketing-freshness__chip--${tone}`;
}

function freshnessLabel(tone: FreshnessTone): string {
  if (tone === "ok") return "Aktuálne";
  if (tone === "lag") return "Mešká";
  if (tone === "estimate") return "Odhad";
  return "Chýba";
}

function dateLagTone(
  through: string | null | undefined,
  coveredThrough: string | null | undefined
): FreshnessTone {
  if (!through) return "missing";
  if (!coveredThrough) return "ok";
  return through < coveredThrough ? "lag" : "ok";
}

function buildFreshness(data: Payload): FreshnessItem[] {
  const covered = data.covered_through;
  const items: FreshnessItem[] = [
    {
      id: "shopify",
      label: "Shopify",
      value: formatWhen(data.shopify_synced_at),
      tone: data.shopify_synced_at ? "ok" : "missing",
      title: "Posledný úspešný sync objednávok",
    },
    {
      id: "sessions",
      label: "Sessions",
      value: data.session_through
        ? formatDay(data.session_through)
        : data.sessions != null
          ? "v období"
          : "—",
      tone: dateLagTone(data.session_through, covered),
      title: data.store_cr_pct != null
        ? `Konverzný pomer shopu ${formatPct(data.store_cr_pct)}`
        : "Shopify sessions",
    },
    {
      id: "meta",
      label: "Meta CSV",
      value: formatDay(data.meta_through),
      tone: dateLagTone(data.meta_through, covered),
      title: data.meta_through
        ? `Meta CSV do ${formatDay(data.meta_through)}. Spend po tomto dni v tabuľke ešte nie je.`
        : "Meta CSV v dátach nie je.",
    },
    {
      id: "journal",
      label: "Denník",
      value: formatDay(data.journal_through),
      tone: data.journal_through
        ? dateLagTone(data.journal_through, covered) === "lag"
          ? "estimate"
          : "ok"
        : "missing",
      title: data.journal_through
        ? `Denník do ${formatDay(data.journal_through)}. Google nad tento dátum je z banky, ak platba odišla. Poplatky sú z faktúry alebo mesačného odhadu.`
        : "Účtovný denník chýba. Google a poplatky sa nemajú z čoho vziať.",
    },
  ];

  const currentYm = resolveScorecardMonth("mtd");
  const expectedPasteMonth =
    data.range === "month"
      ? data.month
      : data.year === currentYm.slice(0, 4)
        ? currentYm
        : null;
  const pasteBehind =
    expectedPasteMonth != null &&
    data.bigdharma_month != null &&
    data.bigdharma_month < expectedPasteMonth;
  items.push({
    id: "bigdharma",
    label: "BigDharma",
    value: data.bigdharma_pasted_at
      ? formatWhen(data.bigdharma_pasted_at)
      : "bez paste",
    tone: data.bigdharma_pasted_at
      ? pasteBehind
        ? "lag"
        : "ok"
      : data.includes_bigdharma
        ? "estimate"
        : "missing",
    title: data.bigdharma_month
      ? `Naposledy uložený Data summary paste za ${formatMonth(data.bigdharma_month)}.`
      : "Naposledy uložený Data summary paste",
  });

  return items;
}

function pasteTargetMonth(data: Payload): string | null {
  if (data.range === "month") return data.month;
  const currentYm = resolveScorecardMonth("mtd");
  return data.year === currentYm.slice(0, 4) ? currentYm : null;
}

function mediaSpendTotal(channels: ChannelRow[]): number {
  return channels.reduce((sum, row) => {
    if (!MEDIA_IDS.has(row.id) || row.spend == null) return sum;
    return sum + row.spend;
  }, 0);
}

function channelShare(
  row: ChannelRow,
  mediaTotal: number,
  mktTotal: number,
  revenue: number
): string {
  if (row.kind === "platform") return "—";
  if (MEDIA_IDS.has(row.id) && row.spend != null && mediaTotal > 0) {
    return `${formatPct((100 * row.spend) / mediaTotal)} spendu`;
  }
  if (row.kind === "fee" && row.spend != null && mktTotal > 0) {
    return `${formatPct((100 * row.spend) / mktTotal)} mkt`;
  }
  if (ORGANIC_IDS.has(row.id) && row.net != null && revenue > 0) {
    return `${formatPct((100 * row.net) / revenue)} tržieb`;
  }
  return "—";
}

function detailShare(detail: ChannelDetail, parent: ChannelRow): string {
  if (detail.basis === "shopify") {
    if (detail.net != null && parent.net != null && parent.net > 0) {
      return formatPct((100 * detail.net) / parent.net);
    }
    return "—";
  }
  if (detail.spend != null && parent.spend != null && parent.spend > 0) {
    return formatPct((100 * detail.spend) / parent.spend);
  }
  return "—";
}

function detailTag(basis: ChannelDetail["basis"]): string {
  if (basis === "shopify") return "UTM";
  if (basis === "meta_ads") return "Meta";
  return "Formát";
}

function channelSignal(
  row: ChannelRow,
  revenue: number
): ChannelSignal | null {
  if (row.kind === "platform" || row.kind === "fee") return null;

  if (row.id === "google" && row.roas != null && row.roas >= 3) {
    return { tone: "scale", label: "Škálovať" };
  }
  if (
    row.id === "bigdharma" &&
    row.spend != null &&
    row.spend > 0 &&
    (row.roas == null || row.roas < 1)
  ) {
    return { tone: "cut", label: "Stopnúť" };
  }
  if (row.id === "meta" && row.spend != null && row.spend > 0) {
    return { tone: "watch", label: "Porovnať s Meta Ads" };
  }
  if (
    ORGANIC_IDS.has(row.id) &&
    row.net != null &&
    revenue > 0 &&
    row.net / revenue >= 0.2
  ) {
    return { tone: "info", label: "Vysoký podiel" };
  }
  return null;
}

export default function MarketingOverview() {
  const [period, setPeriod] = useState<PeriodFilter>({
    range: "month",
    month: resolveScorecardMonth("mtd"),
  });
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paste, setPaste] = useState("");
  const [pasteErr, setPasteErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [bdOpen, setBdOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(
        `/api/marketing/overview?${periodFilterApiQuery(period)}&_=${Date.now()}`,
        { credentials: "same-origin" }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      setData((await res.json()) as Payload);
    } catch (e) {
      setData(null);
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  const pasteMonth = data ? pasteTargetMonth(data) : null;

  useEffect(() => {
    if (!data || !pasteMonth) return;
    if (data.bigdharma_month !== pasteMonth || !data.bigdharma_pasted_at) {
      setBdOpen(true);
    }
  }, [data, pasteMonth]);

  async function savePaste() {
    if (!pasteMonth) return;
    setSaving(true);
    setPasteErr(null);
    try {
      const res = await fetch("/api/marketing/bigdharma", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: pasteMonth, text: paste }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setPaste("");
      setBdOpen(false);
      await load();
    } catch (e) {
      setPasteErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  const freshness = useMemo(
    () => (data ? buildFreshness(data) : []),
    [data]
  );
  const months = data ? monthsInView(data) : 1;
  const revenueTarget =
    data?.revenue_basis === "net" ? MER_REVENUE_GOAL * months : null;
  const spendKnown = data != null && (data.mer != null || data.blended_pno_pct != null);
  const actualMktLimit = data
    ? getMerTargetsForMonth(data.month ?? data.year ?? "", data.revenue)
        .total_mkt_spend
    : null;
  const forecastMktLimit =
    data?.forecast != null
      ? getMerTargetsForMonth(
          data.month ?? data.year ?? "",
          data.forecast.revenue
        ).total_mkt_spend
      : null;
  const mediaTotal = data ? mediaSpendTotal(data.channels) : 0;
  const visibleChannels = data
    ? data.channels.filter(
        (row) =>
          row.kind !== "channel" ||
          row.id === "meta" ||
          row.id === "google" ||
          row.id === "bigdharma" ||
          row.id === "email" ||
          row.id === "direct" ||
          (row.orders ?? 0) > 0
      )
    : [];
  const periodContext = data
    ? data.range === "year"
      ? data.isPartial
        ? yearLead(data, months).trim()
        : "Uzavretý rok."
      : data.isPartial
        ? data.forecast
          ? "Priebeh mesiaca. Menší riadok je odhad do konca: tržby, Meta a BigDharma lineárnym tempom. Google a jeho platba sa nenaťahujú, ak nie sú v denníku."
          : "Priebeh mesiaca."
        : "Uzavretý mesiac."
    : null;
  const sessionsTip =
    data?.sessions != null
      ? `Konverzný pomer shopu ${formatPct(data.store_cr_pct)} (${formatInt(data.sessions)} sessions).`
      : null;
  const revenueTip = [periodContext, sessionsTip].filter(Boolean).join(" ") || null;
  const marketingTip = data
    ? [
        periodContext,
        data.forecast
          ? "Max 18 % aktuálnych je z doterajších tržieb; odhad max je 18 % z odhadu konca mesiaca."
          : `Max spend je ${MER_PNO_MAX_PCT} % tržieb.`,
      ]
        .filter(Boolean)
        .join(" ")
    : null;
  const ratioTip = data
    ? [
        periodContext,
        data.forecast
          ? "Pri rovnakom tempe tržieb aj marketingu vyjde odhad MER/PNO rovnaký ako aktuálny."
          : null,
      ]
        .filter(Boolean)
        .join(" ") || null
    : null;

  return (
    <div className="marketing-overview">
      <div className="marketing-overview__head">
        <PeriodFilterMenu
          className="period-filter period-filter--range marketing-overview__period"
          period={period}
          onChange={setPeriod}
          rangeOrder={[]}
          ariaLabel="Obdobie"
        />
      </div>

      {loading ? <p className="msg">Načítavam marketing…</p> : null}
      {err ? <p className="msg msg--error">{err}</p> : null}

      {data ? (
        <>
          <div
            className="marketing-freshness"
            role="status"
            aria-label="Čerstvosť dát"
          >
            {freshness.map((item) => (
              <span
                key={item.id}
                className={freshnessToneClass(item.tone)}
                title={item.title}
              >
                <span className="marketing-freshness__label">{item.label}</span>
                <strong className="marketing-freshness__value">{item.value}</strong>
                <span className="marketing-freshness__tone">
                  {freshnessLabel(item.tone)}
                </span>
              </span>
            ))}
          </div>

          <div className="kpi-grid kpi-grid--four marketing-overview__kpis">
            <div className="kpi-card">
              <div className="kpi-card__label-row">
                <span className="kpi-card__label">
                  {data.revenue_basis === "gross" ? "Tržby s DPH" : "Tržby bez DPH"}
                </span>
                <ScorecardTip tip={revenueTip} />
              </div>
              <strong className="kpi-card__value">{formatMoney(data.revenue)}</strong>
              <span className="kpi-card__suffix">{formatInt(data.orders)} objednávok</span>
              {revenueTarget != null && months > 0 ? (
                <span
                  className={goalClass(
                    data.revenue >= revenueTarget
                  )}
                >
                  cieľ {formatMoney(revenueTarget)}
                  {data.range === "year" ? ` · ${months} mes.` : ""}
                </span>
              ) : null}
              {data.ytd ? (
                <YearSoFar>
                  {`celý rok doteraz ${formatMoney(data.ytd.revenue)} · ${formatInt(data.ytd.orders)} obj.`}
                </YearSoFar>
              ) : null}
              {data.forecast ? (
                <YearSoFar>
                  {`odhad do konca mesiaca ${formatMoney(data.forecast.revenue)} · ${formatInt(data.forecast.orders)} obj.`}
                </YearSoFar>
              ) : null}
            </div>
            <div className="kpi-card">
              <div className="kpi-card__label-row">
                <span className="kpi-card__label">Marketing</span>
                <ScorecardTip tip={marketingTip} />
              </div>
              <strong className="kpi-card__value">{formatMoney(data.total_mkt)}</strong>
              <span className="kpi-card__suffix">
                {data.includes_bigdharma
                  ? "Meta, Google, fee, BigDharma"
                  : "Meta, Google, fee · bez BigDharma"}
              </span>
              {data.revenue_basis === "net" && actualMktLimit != null ? (
                <span
                  className={goalClass(
                    spendKnown ? data.total_mkt <= actualMktLimit : null
                  )}
                >
                  max {formatMoney(actualMktLimit)} · {MER_PNO_MAX_PCT} % aktuálnych
                </span>
              ) : (
                <span className="kpi-card__goal">max {MER_PNO_MAX_PCT} % tržieb</span>
              )}
              {data.forecast && forecastMktLimit != null ? (
                <YearSoFar>
                  {`odhad max ${formatMoney(forecastMktLimit)} · ${MER_PNO_MAX_PCT} % z odhadu konca mesiaca`}
                </YearSoFar>
              ) : null}
              {data.ytd ? (
                <YearSoFar>{`celý rok doteraz ${formatMoney(data.ytd.total_mkt)}`}</YearSoFar>
              ) : null}
              {data.forecast ? (
                <YearSoFar>{`odhad do konca mesiaca ${formatMoney(data.forecast.total_mkt)}`}</YearSoFar>
              ) : null}
            </div>
            <div className="kpi-card">
              <div className="kpi-card__label-row">
                <span className="kpi-card__label">MER</span>
                <ScorecardTip tip={ratioTip} />
              </div>
              <strong className="kpi-card__value">{formatRatio(data.mer)}</strong>
              <span className="kpi-card__suffix">tržby / marketing</span>
              <span
                className={goalClass(
                  data.mer == null ? null : data.mer >= MER_GOAL_MIN
                )}
              >
                cieľ ≥ {formatRatio(MER_GOAL_MIN)}
              </span>
              {data.ytd ? (
                <YearSoFar>{`celý rok doteraz ${formatRatio(data.ytd.mer)}`}</YearSoFar>
              ) : null}
              {data.forecast ? (
                <YearSoFar>{`odhad do konca mesiaca ${formatRatio(data.forecast.mer)}`}</YearSoFar>
              ) : null}
            </div>
            <div className="kpi-card">
              <div className="kpi-card__label-row">
                <span className="kpi-card__label">Blended PNO</span>
                <ScorecardTip tip={ratioTip} />
              </div>
              <strong className="kpi-card__value">
                {formatPct(data.blended_pno_pct)}
              </strong>
              <span className="kpi-card__suffix">marketing / tržby</span>
              <span
                className={goalClass(
                  data.blended_pno_pct == null
                    ? null
                    : data.blended_pno_pct <= MER_PNO_MAX_PCT
                )}
              >
                max {formatPct(MER_PNO_MAX_PCT)}
              </span>
              {data.ytd ? (
                <YearSoFar>{`celý rok doteraz ${formatPct(data.ytd.blended_pno_pct)}`}</YearSoFar>
              ) : null}
              {data.forecast ? (
                <YearSoFar>{`odhad do konca mesiaca ${formatPct(data.forecast.blended_pno_pct)}`}</YearSoFar>
              ) : null}
            </div>
          </div>

          {data.gaps.length > 0 ? (
            <ul className="marketing-overview__gaps">
              {data.gaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          ) : null}

          {data.range === "year" && data.monthly && data.monthly.length > 0 ? (
            <MarketingYearChart months={data.monthly} />
          ) : null}

          <section className="table-card">
            <h2>Kanály</h2>
            <p className="bigdharma-panel__note">
              Spend vedľa Shopify last-touch. ROAS a CPA sú naše tržby a
              objednávky delené ich spendom. Podiel pri Meta/Google/BigDharma je
              zo mediálneho spendu; pri organických riadkoch zo tržieb. Riadok
              „Meta podľa Meta“ sa do súčtu marketingu nepočíta. Pod ním sú
              kampane z Meta CSV. Pod Shopify kanálmi sú UTM kampane, objednávky
              a tržby bez vlastného spendu. Pod BigDharmou sú formáty z paste;
              pixel konverzie sú pri názve formátu, v objednávkach ostáva Shopify.
              {data.range === "year" && data.ytd
                ? " Tabuľka je celý rok doteraz, vrátane prebiehajúceho mesiaca. Odhad konca mesiaca tu nie je."
                : ""}
            </p>
            <div className="table-scroll">
              <table className="data-table data-table--compact">
                <thead>
                  <tr>
                    <th>Kanál</th>
                    <th>Signál</th>
                    <th className="num">Spend</th>
                    <th className="num">Podiel</th>
                    <th className="num">Objednávky</th>
                    <th className="num">
                      {data.revenue_basis === "gross" ? "S DPH" : "Net"}
                    </th>
                    <th className="num">ROAS</th>
                    <th className="num">CPA</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleChannels.map((row) => {
                    const signal = channelSignal(row, data.revenue);
                    const details = row.details ?? [];
                    return (
                      <Fragment key={row.id}>
                        <tr
                          className={[
                            row.kind === "platform"
                              ? "marketing-overview__platform"
                              : "",
                            signal ? `marketing-channel--${signal.tone}` : "",
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined}
                        >
                          <td>{row.label}</td>
                          <td>
                            {signal ? (
                              <span
                                className={`marketing-channel-signal marketing-channel-signal--${signal.tone}`}
                              >
                                {signal.label}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="num">{formatMoney(row.spend)}</td>
                          <td className="num">
                            {channelShare(
                              row,
                              mediaTotal,
                              data.total_mkt,
                              data.revenue
                            )}
                          </td>
                          <td className="num">{formatInt(row.orders)}</td>
                          <td className="num">{formatMoney(row.net)}</td>
                          <td className="num">{formatRatio(row.roas)}</td>
                          <td className="num">{formatMoney(row.cpa)}</td>
                        </tr>
                        {details.map((detail) => (
                          <tr key={detail.id} className="marketing-channel-detail">
                            <td title={detail.label}>
                              <span className="marketing-channel-detail__label">
                                {detail.label}
                              </span>
                              {detail.pixels != null ? (
                                <span
                                  className="marketing-channel-detail__pixels"
                                  title="Pixel konverzie z BigDharma paste, nie Shopify objednávky"
                                >
                                  {formatInt(detail.pixels)} pixel
                                </span>
                              ) : null}
                            </td>
                            <td>
                              <span className="marketing-channel-detail__tag">
                                {detailTag(detail.basis)}
                              </span>
                            </td>
                            <td className="num">{formatMoney(detail.spend)}</td>
                            <td className="num">{detailShare(detail, row)}</td>
                            <td className="num">{formatInt(detail.orders)}</td>
                            <td className="num">{formatMoney(detail.net)}</td>
                            <td className="num">{formatRatio(detail.roas)}</td>
                            <td className="num">{formatMoney(detail.cpa)}</td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {pasteMonth ? (
            <section className="table-card marketing-bd-collapse">
              <button
                type="button"
                className="marketing-bd-collapse__toggle"
                aria-expanded={bdOpen}
                onClick={() => setBdOpen((open) => !open)}
              >
                <span>
                  BigDharma paste
                  {data.bigdharma_pasted_at
                    ? ` · naposledy ${formatWhen(data.bigdharma_pasted_at)}`
                    : " · ešte nie je"}
                </span>
                <span aria-hidden>{bdOpen ? "▴" : "▾"}</span>
              </button>
              {bdOpen ? (
                <>
                  <p className="bigdharma-panel__note">
                    Celá mesačná tabuľka Data summary pre {formatMonth(pasteMonth)}.
                    Nový paste prepíše predchádzajúci.
                    {data.range === "year"
                      ? " V roku sa ukladá aktuálny mesiac a do súčtu ide posledný paste každého mesiaca."
                      : ""}
                  </p>
                  <form
                    className="bigdharma-paste"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void savePaste();
                    }}
                  >
                    <label className="bigdharma-paste__label" htmlFor="bigdharma-paste">
                      Data summary
                    </label>
                    <textarea
                      id="bigdharma-paste"
                      className="bigdharma-paste__text"
                      rows={8}
                      value={paste}
                      placeholder={"Formats\tCLICKS\tIMPRESSIONS\tCONVERSIONS\tVIDEO VIEWS\tAVG: CPC/CPV (€)\tPRICE (€)"}
                      onChange={(event) => setPaste(event.target.value)}
                    />
                    <button
                      type="submit"
                      className="dashboard-export-btn dashboard-export-btn--accent"
                      disabled={saving || !paste.trim()}
                    >
                      {saving ? "Ukladám…" : "Uložiť paste"}
                    </button>
                    {pasteErr ? <p className="msg msg--error">{pasteErr}</p> : null}
                  </form>
                </>
              ) : null}
            </section>
          ) : (
            <p className="bigdharma-panel__note">
              BigDharma spend sa vkladá po mesiacoch. V tomto roku sa sčítajú
              posledné paste jednotlivých mesiacov.
            </p>
          )}
        </>
      ) : null}
    </div>
  );
}
