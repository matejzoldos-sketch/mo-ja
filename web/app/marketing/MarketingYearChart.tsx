"use client";

import { useMemo } from "react";
import {
  Chart as ChartJS,
  BarElement,
  CategoryScale,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js";
import type { ChartData, ChartDataset, ChartOptions, TooltipItem } from "chart.js";
import { Chart } from "react-chartjs-2";
import { MER_GOAL_MIN } from "@/lib/marketingMerTargets";

ChartJS.register(
  BarElement,
  CategoryScale,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip
);

export type MarketingYearMonth = {
  month: string;
  forecast?: boolean;
  /** Google a poplatky nie sú z denníka (banka alebo mesačný odhad). */
  provisional?: boolean;
  revenue: number;
  meta: number | null;
  google: number | null;
  bigdharma: number | null;
  fees: number | null;
  mer: number | null;
};

function formatMoney(n: number): string {
  return new Intl.NumberFormat("sk-SK", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
}

function formatRatio(n: number): string {
  return `${new Intl.NumberFormat("sk-SK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n)}×`;
}

function monthLabel(ym: string, forecast = false): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  const short = new Intl.DateTimeFormat("sk-SK", { month: "short" }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
  return forecast ? `${short} odhad` : short;
}

function monthName(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  const label = new Intl.DateTimeFormat("sk-SK", { month: "long" }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function barColors(solid: string, faded: string, months: MarketingYearMonth[]): string[] {
  return months.map((row) => (row.forecast ? faded : solid));
}

function stripePattern(base: string): CanvasPattern | string {
  if (typeof document === "undefined") return base;
  const canvas = document.createElement("canvas");
  canvas.width = 8;
  canvas.height = 8;
  const ctx = canvas.getContext("2d");
  if (!ctx) return base;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 8, 8);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.lineTo(8, 0);
  ctx.stroke();
  return ctx.createPattern(canvas, "repeat") ?? base;
}

function spendColors(
  solid: string,
  faded: string,
  months: MarketingYearMonth[],
  hatch: boolean
): (string | CanvasPattern)[] {
  return months.map((row) => {
    const color = row.forecast ? faded : solid;
    return hatch && row.provisional ? stripePattern(color) : color;
  });
}

function hasAmount(values: (number | null)[]): boolean {
  return values.some((value) => value != null && value !== 0);
}

export default function MarketingYearChart({
  months,
}: {
  months: MarketingYearMonth[];
}) {
  const chart = useMemo(() => {
    const labels = months.map((row) => monthLabel(row.month, row.forecast));
    const revenue = months.map((row) => row.revenue);
    const meta = months.map((row) => row.meta);
    const google = months.map((row) => row.google);
    const bigdharma = months.map((row) => row.bigdharma);
    const fees = months.map((row) => row.fees);
    const mer = months.map((row) => row.mer);
    const showMer = mer.some((value) => value != null);
    const datasets: ChartDataset<"bar" | "line", (number | null)[]>[] = [
      {
        type: "bar",
        label: "Tržby",
        data: revenue,
        backgroundColor: barColors(
          "rgba(74, 93, 66, 0.9)",
          "rgba(74, 93, 66, 0.35)",
          months
        ),
        borderColor: "rgba(74, 93, 66, 0.9)",
        borderWidth: months.map((row) => (row.forecast ? 1.5 : 0)),
        stack: "revenue",
        yAxisID: "y",
        order: 2,
      },
    ];
    if (hasAmount(meta)) {
      datasets.push({
        type: "bar",
        label: "Meta",
        data: meta,
        backgroundColor: barColors(
          "rgba(91, 141, 239, 0.92)",
          "rgba(91, 141, 239, 0.35)",
          months
        ),
        borderColor: "rgba(91, 141, 239, 0.92)",
        borderWidth: months.map((row) => (row.forecast ? 1.5 : 0)),
        stack: "spend",
        yAxisID: "y",
        order: 2,
      });
    }
    if (hasAmount(google)) {
      datasets.push({
        type: "bar",
        label: "Google",
        data: google,
        backgroundColor: spendColors(
          "rgba(232, 185, 49, 0.95)",
          "rgba(232, 185, 49, 0.4)",
          months,
          true
        ),
        borderColor: "rgba(232, 185, 49, 0.95)",
        borderWidth: months.map((row) => (row.forecast ? 1.5 : 0)),
        stack: "spend",
        yAxisID: "y",
        order: 2,
      });
    }
    if (hasAmount(bigdharma)) {
      datasets.push({
        type: "bar",
        label: "BigDharma",
        data: bigdharma,
        backgroundColor: barColors(
          "rgba(196, 123, 74, 0.92)",
          "rgba(196, 123, 74, 0.35)",
          months
        ),
        borderColor: "rgba(196, 123, 74, 0.92)",
        borderWidth: months.map((row) => (row.forecast ? 1.5 : 0)),
        stack: "spend",
        yAxisID: "y",
        order: 2,
      });
    }
    if (hasAmount(fees)) {
      datasets.push({
        type: "bar",
        label: "Poplatky",
        data: fees,
        backgroundColor: spendColors(
          "rgba(148, 138, 128, 0.9)",
          "rgba(148, 138, 128, 0.35)",
          months,
          true
        ),
        borderColor: "rgba(148, 138, 128, 0.9)",
        borderWidth: months.map((row) => (row.forecast ? 1.5 : 0)),
        stack: "spend",
        yAxisID: "y",
        order: 2,
      });
    }
    if (showMer) {
      datasets.push(
        {
          type: "line",
          label: "MER",
          data: mer,
          borderColor: "#0d1117",
          backgroundColor: "#0d1117",
          borderWidth: 2,
          pointRadius: 3,
          pointBackgroundColor: "#fff",
          pointBorderColor: "#0d1117",
          pointBorderWidth: 2,
          yAxisID: "y1",
          tension: 0.2,
          spanGaps: false,
          order: 1,
        },
        {
          type: "line",
          label: `cieľ ${formatRatio(MER_GOAL_MIN)}`,
          data: months.map(() => MER_GOAL_MIN),
          borderColor: "#16a34a",
          backgroundColor: "transparent",
          borderWidth: 1.5,
          borderDash: [5, 4],
          pointRadius: 0,
          yAxisID: "y1",
          order: 1,
        }
      );
    }
    const data = { labels, datasets } as ChartData<"bar">;
    const options: ChartOptions<"bar"> = {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "top",
          labels: {
            color: "#0d1117",
            boxWidth: 12,
            padding: 14,
            font: { family: "DM Sans, sans-serif", size: 12 },
          },
        },
        tooltip: {
          callbacks: {
            label: (item: TooltipItem<"bar">) => {
              const value = item.parsed.y;
              const label = item.dataset.label ?? "";
              const forecast = months[item.dataIndex]?.forecast;
              if (value == null) return `${label}: —`;
              if (label.startsWith("cieľ")) return label;
              if (item.dataset.yAxisID === "y1") {
                return forecast ? `MER odhad: ${formatRatio(value)}` : `MER: ${formatRatio(value)}`;
              }
              const provisional =
                months[item.dataIndex]?.provisional &&
                (label === "Google" || label === "Poplatky");
              const suffix = provisional ? " · nie z denníka" : "";
              return forecast
                ? `${label} odhad: ${formatMoney(value)}${suffix}`
                : `${label}: ${formatMoney(value)}${suffix}`;
            },
          },
        },
      },
      scales: {
        y: {
          stacked: true,
          position: "left",
          ticks: {
            color: "#0d1117",
            callback: (value) => formatMoney(Number(value)),
          },
          grid: { color: "rgba(13, 17, 23, 0.08)" },
        },
        y1: {
          position: "right",
          display: showMer,
          ticks: {
            color: "#0d1117",
            callback: (value) => formatRatio(Number(value)),
          },
          grid: { drawOnChartArea: false },
        },
        x: {
          stacked: true,
          ticks: { color: "#0d1117" },
          grid: { display: false },
        },
      },
    };
    return { data, options };
  }, [months]);

  const forecast = months.find((row) => row.forecast);
  const forecastMkt = forecast
    ? (forecast.meta ?? 0) +
      (forecast.google ?? 0) +
      (forecast.bigdharma ?? 0) +
      (forecast.fees ?? 0)
    : 0;

  return (
    <section className="chart-card">
      <h2>Mesiace</h2>
      <p className="chart-card__subtitle">
        Zelený stĺpec sú tržby. Vedľa neho je spend: Meta, Google, BigDharma a
        poplatky. Čierna čiara je MER, zelená prerušovaná je cieľ{" "}
        {formatRatio(MER_GOAL_MIN)}. Šrafované Google a poplatky nie sú z denníka.
        {forecast
          ? ` ${monthName(forecast.month)} je bledší odhad: tržby ${formatMoney(forecast.revenue)}, marketing ${formatMoney(forecastMkt)}${forecast.mer != null ? `, MER ${formatRatio(forecast.mer)}` : ""}. Tempo sa počíta pre tržby, Meta a BigDharmu. Google ostáva doterajšia suma. Poplatok za Meta sa dopočíta na mesiac, platba za Google sa nenaťahuje.`
          : ""}
      </p>
      <div className="marketing-overview__chart">
        <Chart type="bar" data={chart.data} options={chart.options} />
      </div>
    </section>
  );
}
