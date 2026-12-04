export type BigDharmaFormatRow = {
  format: string;
  clicks: number;
  impressions: number;
  conversions: number;
  video_views: number;
  avg_cpc: number | null;
  price_eur: number;
};

export type BigDharmaSpendPaste = {
  clicks: number;
  impressions: number;
  conversions: number;
  video_views: number;
  avg_cpc: number | null;
  price_eur: number;
  formats: BigDharmaFormatRow[];
};

function parseNumber(raw: string): number | null {
  let s = raw.trim().replace(/\u00a0/g, "").replace(/\s/g, "");
  if (!s || s === "—" || s === "-" || s === "–") return null;
  if (s.includes(",") && s.includes(".")) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (s.includes(",")) {
    s = s.replace(",", ".");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function splitRow(line: string): string[] {
  if (line.includes("\t")) return line.split("\t").map((cell) => cell.trim());
  if (line.includes("|")) {
    return line
      .split("|")
      .map((cell) => cell.trim())
      .filter((cell) => cell.length > 0);
  }
  return line
    .trim()
    .split(/\s{2,}/)
    .map((cell) => cell.trim())
    .filter((cell) => cell.length > 0);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function parseBigDharmaSpendPaste(text: string): BigDharmaSpendPaste {
  const formats: BigDharmaFormatRow[] = [];
  let total: BigDharmaFormatRow | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cells = splitRow(line);
    if (cells.length < 7) continue;
    const clicks = parseNumber(cells[1]);
    const impressions = parseNumber(cells[2]);
    const conversions = parseNumber(cells[3]);
    const videoViews = parseNumber(cells[4]);
    const avgCpc = parseNumber(cells[5]);
    const price = parseNumber(cells[6]);
    if (
      clicks == null ||
      impressions == null ||
      conversions == null ||
      videoViews == null ||
      price == null
    ) {
      continue;
    }
    const row: BigDharmaFormatRow = {
      format: cells[0],
      clicks,
      impressions,
      conversions,
      video_views: videoViews,
      avg_cpc: avgCpc,
      price_eur: round2(price),
    };
    if (/^all$/i.test(row.format)) total = row;
    else formats.push(row);
  }

  if (formats.length === 0) {
    throw new Error(
      "V paste chýba tabuľka formátov. Vlož celý Data summary vrátane stĺpca PRICE."
    );
  }

  const summed = formats.reduce(
    (acc, row) => ({
      clicks: acc.clicks + row.clicks,
      impressions: acc.impressions + row.impressions,
      conversions: acc.conversions + row.conversions,
      video_views: acc.video_views + row.video_views,
      price_eur: round2(acc.price_eur + row.price_eur),
    }),
    { clicks: 0, impressions: 0, conversions: 0, video_views: 0, price_eur: 0 }
  );

  if (total && Math.abs(total.price_eur - summed.price_eur) > 0.05) {
    throw new Error(
      `Súčet formátov ${summed.price_eur.toFixed(2)} € nesedí s riadkom ALL ${total.price_eur.toFixed(2)} €.`
    );
  }

  const spend = total ?? {
    format: "ALL",
    clicks: summed.clicks,
    impressions: summed.impressions,
    conversions: summed.conversions,
    video_views: summed.video_views,
    avg_cpc:
      summed.clicks > 0
        ? Math.round((summed.price_eur / summed.clicks) * 1000) / 1000
        : null,
    price_eur: summed.price_eur,
  };

  return {
    clicks: spend.clicks,
    impressions: spend.impressions,
    conversions: spend.conversions,
    video_views: spend.video_views,
    avg_cpc: spend.avg_cpc,
    price_eur: spend.price_eur,
    formats,
  };
}
