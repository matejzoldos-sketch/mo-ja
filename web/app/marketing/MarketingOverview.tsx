"use client";

import { useCallback, useEffect, useState } from "react";
import { PeriodFilterMenu } from "@/app/components/PeriodFilterMenu";
import {
  periodFilterApiQuery,
  type PeriodFilter,
} from "@/lib/dashboardPeriodFilter";
import { lastCompletedCalendarYm } from "@/lib/marketingMerScorecard";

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
};

type Customers = {
  newCustomers: number;
  returningCustomers: number | null;
  pctNew: number | null;
  newRevenue: number;
  returningRevenue: number;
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
  store_cr_pct: number | null;
  bigdharma_pasted_at: string | null;
  shopify_synced_at: string | null;
  gaps: string[];
  channels: ChannelRow[];
  customers: Customers | null;
};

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

function formatRatio(n: number | null): string {
  if (n == null) return "—";
  return `${n.toFixed(2).replace(".", ",")}×`;
}

function formatPct(n: number | null | undefined): string {
  if (n == null) return "—";
  return `${n.toFixed(1).replace(".", ",")} %`;
}

export default function MarketingOverview() {
  const [period, setPeriod] = useState<PeriodFilter>({
    range: "month",
    month: lastCompletedCalendarYm(),
  });
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paste, setPaste] = useState("");
  const [pasteErr, setPasteErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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

  async function savePaste() {
    if (!data?.month) return;
    setSaving(true);
    setPasteErr(null);
    try {
      const res = await fetch("/api/marketing/bigdharma", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: data.month, text: paste }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setPaste("");
      await load();
    } catch (e) {
      setPasteErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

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
        {data ? (
          <p className="marketing-overview__lead">
            {data.range === "year"
              ? data.isPartial
                ? "Priebeh roka. "
                : "Uzavretý rok. "
              : data.isPartial
                ? "Priebeh mesiaca. "
                : "Uzavretý mesiac. "}
            Shopify sync {formatWhen(data.shopify_synced_at)}.
            {data.sessions != null
              ? ` Konverzný pomer shopu ${formatPct(data.store_cr_pct)} (${formatInt(data.sessions)} sessions).`
              : ""}
          </p>
        ) : null}
      </div>

      {loading ? <p className="msg">Načítavam marketing…</p> : null}
      {err ? <p className="msg msg--error">{err}</p> : null}

      {data ? (
        <>

          <div className="kpi-grid kpi-grid--four marketing-overview__kpis">
            <div className="kpi-card">
              <span className="kpi-card__label">
                {data.revenue_basis === "gross" ? "Tržby s DPH" : "Tržby bez DPH"}
              </span>
              <strong className="kpi-card__value">{formatMoney(data.revenue)}</strong>
              <span className="kpi-card__suffix">{formatInt(data.orders)} objednávok</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-card__label">Marketing</span>
              <strong className="kpi-card__value">{formatMoney(data.total_mkt)}</strong>
              <span className="kpi-card__suffix">
                {data.includes_bigdharma
                  ? "Meta, Google, fee, BigDharma"
                  : "Meta, Google, fee · bez BigDharma"}
              </span>
            </div>
            <div className="kpi-card">
              <span className="kpi-card__label">MER</span>
              <strong className="kpi-card__value">{formatRatio(data.mer)}</strong>
              <span className="kpi-card__suffix">tržby / marketing</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-card__label">Blended PNO</span>
              <strong className="kpi-card__value">
                {formatPct(data.blended_pno_pct)}
              </strong>
              <span className="kpi-card__suffix">marketing / tržby</span>
            </div>
          </div>

          {data.gaps.length > 0 ? (
            <ul className="marketing-overview__gaps">
              {data.gaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          ) : null}

          <section className="table-card">
            <h2>Kanály</h2>
            <p className="bigdharma-panel__note">
              Spend vedľa Shopify last-touch. ROAS a CPA sú naše tržby a
              objednávky delené ich spendom. Riadok „Meta, ich report“ sa do
              súčtu marketingu nepočíta.
            </p>
            <div className="table-scroll">
              <table className="data-table data-table--compact">
                <thead>
                  <tr>
                    <th>Kanál</th>
                    <th className="num">Spend</th>
                    <th className="num">Objednávky</th>
                    <th className="num">
                      {data.revenue_basis === "gross" ? "S DPH" : "Net"}
                    </th>
                    <th className="num">ROAS</th>
                    <th className="num">CPA</th>
                  </tr>
                </thead>
                <tbody>
                  {data.channels
                    .filter(
                      (row) =>
                        row.kind !== "channel" ||
                        row.id === "meta" ||
                        row.id === "google" ||
                        row.id === "bigdharma" ||
                        row.id === "email" ||
                        row.id === "direct" ||
                        (row.orders ?? 0) > 0
                    )
                    .map((row) => (
                      <tr
                        key={row.id}
                        className={
                          row.kind === "platform" ? "marketing-overview__platform" : undefined
                        }
                      >
                        <td>{row.label}</td>
                        <td className="num">{formatMoney(row.spend)}</td>
                        <td className="num">{formatInt(row.orders)}</td>
                        <td className="num">{formatMoney(row.net)}</td>
                        <td className="num">{formatRatio(row.roas)}</td>
                        <td className="num">{formatMoney(row.cpa)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>

          {data.customers ? (
            <section className="table-card">
              <h2>Noví a vracajúci sa</h2>
              <div className="kpi-grid kpi-grid--hero marketing-overview__kpis">
                <div className="kpi-card">
                  <span className="kpi-card__label">Noví zákazníci</span>
                  <strong className="kpi-card__value">
                    {formatInt(data.customers.newCustomers)}
                  </strong>
                  <span className="kpi-card__suffix">
                    {formatMoney(data.customers.newRevenue)}
                    {data.customers.pctNew != null
                      ? ` · ${formatPct(data.customers.pctNew)} z zákazníkov`
                      : ""}
                  </span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-card__label">Vracajúci sa</span>
                  <strong className="kpi-card__value">
                    {data.customers.returningCustomers != null
                      ? formatInt(data.customers.returningCustomers)
                      : formatMoney(data.customers.returningRevenue)}
                  </strong>
                  <span className="kpi-card__suffix">
                    {data.customers.returningCustomers != null
                      ? formatMoney(data.customers.returningRevenue)
                      : "tržby za celé obdobie"}
                  </span>
                </div>
              </div>
            </section>
          ) : null}

          {data.range === "month" && data.month ? (
          <section className="table-card">
            <h2>BigDharma paste</h2>
            <p className="bigdharma-panel__note">
              Celá mesačná tabuľka Data summary pre {formatMonth(data.month)}.
              Nový paste prepíše predchádzajúci.
              {data.bigdharma_pasted_at
                ? ` Naposledy ${formatWhen(data.bigdharma_pasted_at)}.`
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
          </section>
          ) : (
            <p className="bigdharma-panel__note">
              BigDharma spend sa vkladá po mesiacoch. V ročnom pohľade sa sčítajú
              posledné paste jednotlivých mesiacov.
            </p>
          )}
        </>
      ) : null}
    </div>
  );
}
