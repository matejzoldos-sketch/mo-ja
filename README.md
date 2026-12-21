# mo-ja — Shopify → Supabase → dashboard

Analytický stack pre e-shop **MO–JA**: sync objednávok a skladu zo Shopify, cashflow z Tatra banky a Next.js dashboard (Predaj, Zdravie, Sklad, Cash flow, Marketing, P&L) na Vercel.

Repo: [github.com/matejzoldos-sketch/mo-ja](https://github.com/matejzoldos-sketch/mo-ja)

## Požiadavky

- Python **3.12** (CI aj lokálne odporúčané)
- Shopify **Admin API** so scopes: `read_inventory`, `read_locations`, **`read_products`** (bez neho Sklad nevie spájať predaj so skladom) a **`read_all_orders`** (pre YTD; bez neho ~posledných 60 dní). Alternatíva `read_orders` = kratšia história. Pre sessiony (konverzný pomer shopu na Marketingu): **`read_reports`** (ShopifyQL `sessions`).
- KPI „vracajúci sa“ nepotrebuje `read_customers` — sync berie `email` z objednávky (`customer_email`). Voliteľne `read_customers` + GraphQL `customer { id }` → `customer_id`.
- Supabase projekt `kqsmsegcqdhuhiofxyuu` — pred sync/webom `supabase db push` (migrácie `001`–`095` plus timestampované scaling / marketing MER / P&L vrátane `pnl_cogs_rate_42_goods` / `moja_revoke_anon` / MER agency `honzabartos` Tatra fallback / `pnl_accounting_journal_cogs_only` / `pnl_accounting_full_journal_accounts` / Predaj net sales after discounts / MER Google Ads v Ads stĺpci / CEO Meta–Google split / agentúra alikvot / Google Ads Tatra fallback / VK Google agentúra Tatra fallback / BigDharma spend snapshots).

### Shopify auth (od 1. 1. 2026)

Nové appky: [Dev Dashboard](https://dev.shopify.com/dashboard/) → **Client ID + Client secret** (client credentials grant). V `.env` / Secrets: `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`, `SHOPIFY_STORE`. `SHOPIFY_ACCESS_TOKEN` môže byť prázdny.

Legacy custom app: stačí `SHOPIFY_ACCESS_TOKEN` (Reveal v Develop apps).

## Setup

```bash
cp .env.example .env
supabase link --project-ref kqsmsegcqdhuhiofxyuu
supabase db push

python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python sync_shopify.py
```

Root `.env`: Shopify + Supabase + Tatra (`TATRA_*`; `TATRA_ENV` default v skripte `sandbox`, v `.env.example` a Actions cron `production`). Web: `web/.env.example` → `.env.local` (`SUPABASE_*`, `DASHBOARD_PASSWORD` alebo legacy alias `DASHBOARD_TOKEN`). Bez hesla je dashboard fail-closed (503 / redirect na `/login`), okrem lokálneho `ALLOW_OPEN_DASHBOARD=1` — **nikdy v Production**.

## Štruktúra

| Cesta | Účel |
|-------|------|
| `sync_shopify.py` | Hlavný Shopify → Supabase sync |
| `etl/sync_tatra.py` | Tatra AIS → Supabase |
| `etl/import_meta_ads_csv.py` | Meta Ads CSV (kampaň alebo zostava reklám) → MER; pred upsertom vymaže dni v súbore |
| `etl/import_accounting_journal_csv.py` | Účtovný denník → MER / P&L |
| `etl/import_pnl_xls_results.py` | XLS „Výsledky“ → `pnl_xls_*` |
| `etl/import_sklad_xls.py` | XLS „Sklad_sumár“ → `physical_inventory_monthly` (fyzický sklad) |
| `scripts/tatra_*.py` | OAuth / auth check |
| `supabase/migrations/` | SQL (Shopify, Tatra, marketing, …) |
| `web/` | Next.js 14 dashboard (Vercel Root Directory = `web`) |
| `docs/` | OAuth callback, insights design, ukážkové CSV |

## Dashboard (Next.js)

```bash
cd web
cp .env.example .env.local
npm install && npm run dev
```

| Route | Modul |
|-------|--------|
| `/` | Predaj — KPI, grafy, objednávky (`get_shopify_dashboard_summary` + `get_shopify_dashboard_kpis`; heatmapa `get_shopify_order_time_heatmap`; analytika `get_shopify_dashboard_mvp` cez `/api/dashboard/analytics`; tržby = net product revenue po zľavách) |
| `/zdravie` | Finančné zdravie — hybrid P&L + cash runway (executive); export MD/PDF |
| `/sklad` | Inventár: Shopify + potvrdený fyzický stav (EuShipments, Lazaretská), Pending Orin, odporúčaný runway; história z XLS Sklad_sumár |
| `/cashflow` | Tatra banka + runway forecast |
| `/marketing` | Jeden marketing: tržby, spend kanálov, MER / PNO, ročný graf, BigDharma paste (`GET /api/marketing/overview`); predvolene aktuálny mesiac; otvorený mesiac má odhad do konca |
| `/scaling` | Redirect → `/marketing` (v menu skryté) |
| `/pnl` | P&L — štyri pohľady (predvolený **Účtovníctvo**); export MD všetkých pohľadov |
| `/login` | Heslo (`DASHBOARD_PASSWORD`) |

`/insighty` je WIP: `page.tsx` robí `redirect("/")`, položka je v `HeaderNav` skrytá. Engine (`web/lib/insights/`, `GET /api/insights`) je v kóde — návrh a stav v `docs/insights-dashboard-design.md`. `/scaling` tiež `redirect("/marketing")` a v menu je skryté. UTM tab (`MarketingUtmClient.tsx`) je v kóde, v živom `/marketing` nie je.

- Mock bez DB: pridaj `?mock=1` k volaniu API (`/api/dashboard`, `/api/dashboard/analytics`, `/api/dashboard/sku-ytd`, `/api/marketing`, `/api/insights`).
- Prihlásenie: cookie `dashboard_session` (30 dní) alebo `Authorization: Bearer` s rovnakým secretom (`DASHBOARD_PASSWORD` / `DASHBOARD_TOKEN`). `/api/auth/login` rate-limituje zlyhania (8 / 15 min / IP → 429).
- Idle logout: default 30 min (`NEXT_PUBLIC_DASHBOARD_IDLE_MINUTES`).
- Vercel: Root Directory = `web`, rovnaké env ako `web/.env.example`.

## `sync_shopify.py`

| Príkaz | Popis |
|--------|--------|
| `python sync_shopify.py` | Predvolené: YTD (`created_at` od 1. 1.) + lokácie + sklad |
| `python sync_shopify.py --days 7` | Inkrement: `updated_at` ≥ dnes − N dní |
| `python sync_shopify.py --ytd` | YTD aktuálny rok |
| `python sync_shopify.py --ytd --ytd-year 2026` | YTD konkrétny rok |
| `python sync_shopify.py --from 2026-01-01` | `updated_at` ≥ dátum |
| `python sync_shopify.py --created-from 2025-11-01` | `created_at` ≥ dátum |
| `python sync_shopify.py --utm-backfill` | UTM backfill |
| `python sync_shopify.py --sessions-only` / `--sessions-from YYYY-MM-DD` | ShopifyQL sessions → `shopify_sessions_daily` (`read_reports`) |
| `python sync_shopify.py --orders-only` / `--inventory-only` | Bez inventory / len sklad |

## GitHub Actions

**Secrets:** `SHOPIFY_STORE` + (`SHOPIFY_CLIENT_ID`/`SECRET` alebo `SHOPIFY_ACCESS_TOKEN`), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, voliteľne `SHOPIFY_API_VERSION`; pre Tatra: `TATRA_CLIENT_ID`, `TATRA_CLIENT_SECRET`, `TATRA_REFRESH_TOKEN`.

| Workflow | Čas (UTC) | Predvolený beh |
|----------|-----------|----------------|
| Shopify sync | 00:00 | **`--days 14`** (inkrementálny) |
| Tatra sync | 00:30 | **`--days 400`** (min. dátum 2026-01-01) |

Manuálne `workflow_dispatch`:
- **Shopify:** režim **`ytd`** / **`daily`** (14 dní); voliteľne `created_from` (YYYY-MM-DD backfill) alebo `utm_backfill`. Bežný sync zahŕňa aj ShopifyQL sessiony (`read_reports`).
- **Tatra:** parametre `days` (default 400) a `tatra_env` (`production` / `sandbox`).

### Shopify 401

1. Token = Admin API access token z Develop apps (Reveal), nie Client secret z Partner Dashboardu.
2. `SHOPIFY_STORE` = handle (napr. `yttmhc-p0`), ten istý obchod ako token.
3. V logu Actions: `Token prefix OK`. Skús `SHOPIFY_API_VERSION=2026-01`.

```bash
curl -sS -w "\nHTTP %{http_code}\n" \
  -H "Content-Type: application/json" \
  -H "X-Shopify-Access-Token: $SHOPIFY_ACCESS_TOKEN" \
  -d '{"query":"{ shop { name } }"}' \
  "https://${SHOPIFY_STORE}.myshopify.com/admin/api/2026-01/graphql.json"
```

## Tatra banka

Migrácie od `051` (pohyby), `052`+ (zostatky a view `tatra_cashflow_dashboard`) — súčasť `supabase db push`.

Vlastná Tatra appka pre mo-ja (iné credentials než ZITA). AIS súhlas FAC_BBTB pre tento `client_id`.

```bash
python scripts/tatra_check_auth.py
python etl/sync_tatra.py --days 7 --dry-run
python etl/sync_tatra.py --days 45
```

OAuth refresh token: `docs/tatra-oauth-callback/` + `scripts/tatra_oauth_pkce.py` → Secret `TATRA_REFRESH_TOKEN`.

## Marketing

```bash
python etl/import_meta_ads_csv.py   # default: docs/MOJA-Kampane-1.-1.-2026-8.-8.-2026.csv
python etl/import_accounting_journal_csv.py   # default: docs/Moja - Denník.csv
```

CSV môže byť export **kampaní** alebo **zostáv reklám** (`Názov kampane` / `Názov zostavy reklám`). Pred upsertom sa pre každý `report_date` v súbore vymažú existujúce riadky v `meta_ads_campaign_daily` (aby sa nemiešala granularita); `--no-replace-dates` mazanie vypne.

Živý `/marketing` (`MarketingOverview.tsx`) volá `GET /api/marketing/overview`. Filter mesiaca alebo celého roka; predvolene **aktuálny mesiac** (Europe/Bratislava). Štyri karty: tržby (bez DPH, cieľ 19 300 €/mes. z `web/lib/marketingMerTargets.ts`), marketing spend, MER (≥ 5,5×), blended PNO (max 18 % tržieb). V otvorenom mesiaci menší riadok = odhad do konca mesiaca (tržby, Meta a BigDharma podľa denného tempa; Google spend z banky sa nenaťahuje; Google agentúra po poslednom denníku tiež nie; ostatné poplatky na celý mesiac). V uzavretom mesiaci menší riadok = celý rok doteraz (bez odhadu). V roku KPI len uzavreté mesiace; menší riadok = celý rok doteraz vrátane prebiehajúceho mesiaca (bez odhadu); graf uzavreté mesiace + bledší odhad aktuálneho mesiaca — Google a poplatky mimo denníka sú šrafované (nie z denníka) a nenaťahujú sa denným tempom. Tabuľka kanálov: spend vedľa Shopify last-touch (ROAS/CPA = naše tržby a objednávky ÷ spend); v roku vrátane prebiehajúceho mesiaca, bez odhadu konca; riadok **Meta podľa Meta** (nákupy a hodnota z Meta reportu) sa do súčtu marketingu nepočíta. Riadok **Meta podľa Shopify** je last-touch UTM. Odznak Porovnať s Meta Ads znamená porovnať tieto dva riadky. Pod Shopify kanálmi sú UTM kampane (objednávky a tržby, bez vlastného spendu). Pod **Meta podľa Meta** kampane z Meta CSV. Pod BigDharmou formáty z paste; pixel konverzie pri názve formátu, v stĺpci objednávok ostáva Shopify.

- **Ads / media:** Meta spend z CSV (`meta_ads_campaign_daily`; kampaň alebo ad set, default replace dní) od 2026-01-01; Google Ads z denníka (`google_ads`), ak v mesiaci chýba — z Tatra MOJA účtu (debet: `tradingPartyIdentification` google+ads, text „google reklamy“, nie Workspace). Meta FP v denníku ostáva `ads_skip` (bez double-count). Spend v prehľade ide cez RPC `get_shopify_marketing_mer_dashboard`.
- **Agentúra / poplatky:** Google agentúra (VK) z denníka, ak v mesiaci chýba — z Tatra MOJA účtu. Meta agency: riadky denníka (`meta_agency_journal`) → ak chýbajú, debet Tatra `honzabartos` → od 2026-09-01 dočasný fix 1014,71 €/mes (kým nepríde faktúra). Prebiehajúci mesiac sa alikvotuje podľa uplynutých dní. V tabuľke kanálov ako riadok Poplatky.
- **BigDharma:** ručný paste Data summary (`POST /api/marketing/bigdharma` → `bigdharma_spend_snapshots`; kumulatívny stav mesiaca, zobrazenie berie najnovší paste). Čip aj paste formulár sú v mesačnom aj ročnom pohľade; v roku sa ukladá aktuálny mesiac. Spend od 2026-11; v ročnom pohľade súčet vložených mesiacov. Chýbajúci paste sa do súčtu marketingu nepočíta. Pixel konverzie z paste nie sú Shopify objednávky.
- UTM atribúcia (`MarketingUtmClient.tsx`) nie je v živom `/marketing`. `/scaling` redirectuje sem.

## P&L

```bash
python etl/import_pnl_xls_results.py --xlsx-path "docs/MO-JA_report_2026.xlsx"
```

Import ide do `pnl_xls_results_monthly` a `pnl_xls_expenses_monthly`. Dashboard `/pnl` má štyri pohľady (predvolený **XLS · reálne COGS**):

1. **Účtovníctvo** — `get_pnl_dashboard`: tržby 6xx a OPEX 5xx z denníka, COGS = účet **504** (bez 42 % flooru); OPEX zahŕňa aj odpisy 551.
2. **Účtovníctvo · reálne COGS** — tržby a OPEX z denníka; COGS = **42 %** čistých tržieb za tovar z XLS (produkty − doprava, nákup Orin).
3. **XLS (Výsledky)** — `get_pnl_xls_dashboard`.
4. **XLS · reálne COGS** — tržby a OPEX z XLS, COGS = **42 %** tovaru (predtým „Hybrid“); predvolený pohľad a model `/zdravie`.

Cost-structure tabuľka má sekcie Tovar a Prevádzka. MD export vie stiahnuť všetky štyri pohľady naraz. `/zdravie` ostáva na hybridnom modeli (XLS + 42 % tovaru).

## Sklad

```bash
python etl/import_sklad_xls.py   # default: docs/MO-JA_report_2026.xlsx, hárok Sklad_sumár
```

Import ide do `physical_inventory_monthly` (história Swiss Point). Dashboard `/sklad` ukazuje aj potvrdený fyzický stav (EuShipments = e-shop, Lazaretská mimo Shopify) a Pending Orin — hodnoty a ETA sú v `web/lib/skladConfirmed.ts`. Odporúčaný runway = potvrdený stav ÷ predaj Shopify 30 dní, plus výhľad po naskladnení Orin.

## Tabuľky (výber)

- Shopify: `shopify_orders`, `shopify_order_line_items`, `shopify_locations`, `shopify_inventory_levels`, `shopify_inventory_snapshots`, `shopify_sync_state`, `shopify_sessions_daily`
- Tatra: `tatra_transactions`, `tatra_account_balances`, view `tatra_cashflow_dashboard`
- Marketing: `meta_ads_campaign_daily`, `accounting_journal_lines`, `marketing_expense_map`, `bigdharma_spend_snapshots`
- P&L: `pnl_xls_results_monthly`, `pnl_xls_expenses_monthly`
- Sklad (XLS): `physical_inventory_monthly` — potvrdený stav a Pending Orin sú v `web/lib/skladConfirmed.ts`

PostgREST: migrácia `20260818133611_moja_revoke_anon` **revokuje** USAGE/SELECT/EXECUTE pre **anon** aj **authenticated** na schéme `public`. Dashboard aj ETL idú cez **service role** v Next.js API (`web/app/api/*`) a Python syncu.

Hlavička „Posledný sync“ berie max z `last_success_at` a `fetched_at`. Actions a Vercel musia smerovať na **ten istý** Supabase projekt.

## Webhooks

Zatiaľ polling cez cron. Edge Function + Shopify webhooks sú možné neskôr.
