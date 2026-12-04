-- Týždenný paste BigDharma „Data summary“.
-- Riadok je kumulatívny stav mesiaca, nie prírastok. Zobrazenie berie najnovší paste daného mesiaca.

CREATE TABLE IF NOT EXISTS public.bigdharma_spend_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  period_month date NOT NULL,
  pasted_at timestamptz NOT NULL DEFAULT now(),
  clicks integer NOT NULL,
  impressions integer NOT NULL,
  conversions integer NOT NULL,
  video_views integer NOT NULL,
  avg_cpc numeric(12, 4),
  price_eur numeric(12, 2) NOT NULL,
  formats jsonb NOT NULL,
  CONSTRAINT bigdharma_spend_snapshots_period_month_check
    CHECK (period_month = date_trunc('month', period_month)::date),
  CONSTRAINT bigdharma_spend_snapshots_formats_array
    CHECK (jsonb_typeof(formats) = 'array')
);

CREATE INDEX IF NOT EXISTS bigdharma_spend_snapshots_period_pasted_idx
  ON public.bigdharma_spend_snapshots (period_month, pasted_at DESC);

COMMENT ON TABLE public.bigdharma_spend_snapshots IS
  'Ručný týždenný paste BigDharma Data summary. Riadok je kumulatívny stav mesiaca. Zobrazenie berie najnovší paste daného mesiaca.';

COMMENT ON COLUMN public.bigdharma_spend_snapshots.conversions IS
  'Pixel eventy z ich stĺpca CONVERSIONS (All Conversions), nie Shopify objednávky.';

COMMENT ON COLUMN public.bigdharma_spend_snapshots.price_eur IS
  'Spend zo stĺpca PRICE, riadok ALL.';

ALTER TABLE public.bigdharma_spend_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.bigdharma_spend_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.bigdharma_spend_snapshots TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.bigdharma_spend_snapshots_id_seq TO service_role;
