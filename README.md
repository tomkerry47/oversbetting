# Betting Overs

A football betting tracker for Saturday 15:00 kick-offs. Four players make 2 fixture selections each week, tracking whether games go over 2.5 goals.

## Setup

### 1. Supabase
- Create a Supabase project at [supabase.com](https://supabase.com)
- Run the SQL from `supabase/schema.sql` in the Supabase SQL editor
- Copy your project URL and anon key

### 2. Environment Variables
Copy `.env.local.example` to `.env.local` and fill in:
```
NEXT_PUBLIC_SUPABASE_URL=your-supabase-url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
NEXT_PUBLIC_ARENA_EMBED_KEY=your-arena-embed-key
RAPIDAPI_KEY=your-rapidapi-key
USE_RAPIDAPI=true
ENRICH_FIXTURES=true
ENRICH_ODDS=false
ROUND_REQUEST_BUDGET=100
```

Create the Arena3D embed key in the Arena dashboard and allow both the production
domain and `localhost` if you want to preview WS+ matches locally. The key is an
iframe credential intended to appear in the embed URL; the BSD Sports API token
remains server-side and is not interchangeable with it.

### 3. Install & Run
```bash
npm install
npm run dev
```

### 4. Deploy to Vercel
- Push to GitHub
- Connect repo to Vercel
- Add the same environment variables in Vercel dashboard
- Add `RAPIDAPI_KEY` to GitHub Actions secrets for the scheduled/manual fixture and results workflows
- Run `supabase/migrations/add_week_request_usage.sql` to store per-round RapidAPI request budget/usage
- Deploy!

## SofaScore / RapidAPI Notes

See `SOFASCORE_RAPIDAPI_MCP.md` for the working MCP health checks, direct
RapidAPI fixture commands, local trigger commands, and the low-call enrichment
plan.

## Features
- Select from Saturday 15:00 kick-offs (English top 5 + Scottish top 3 leagues)
- 4 players: Kezza, Mikey, Krissy, Tommy
- Auto-check results after 17:00 Saturday
- Fine system (0-0 = £5, 1 goal = £2, both 0-0 = £20)
- Weekly performance tracking & stats
- Auto-reset on Sunday

## Special Saturdays

Apply `supabase/migrations/20261211_special_saturdays.sql` and then `supabase/migrations/20261212_uncapped_saturday_fines.sql` before enabling extra markets. Deploy the app and the updated scheduled results script together. Standard Saturdays and existing custom .5 kick-offs continue using the original Over 2.5 flow.

1. On Picks, select a standard Saturday and open **Custom round**. Add Match Result, BTTS Yes or both. The first extra gets .1 and the next gets .2.
2. Use **Refresh BSD** to load prices and up to ten recent league matches. The venue counts are a subset of those matches. Prices are read-only and come from saved fixtures. The five stars per market rank one outcome per fixture using available odds and recent form. Each fixture can appear once in each accumulator.
3. Confirm a special bet to lock the calculated accumulator odds. This records the price only. Unlocking before kick-off allows edits. Expand a slip to copy it, or copy all bets together.
4. Live groups picks by fixture. Use History to check results and copy the Saturday summary. Stats defaults to Over 2.5. Special stakes are independent of the History stake calculator.

A wrong result costs £2 for a one-goal margin and £5 for two or more. A draw when backing a team is free. BTTS costs £5 for 0–0 and £2 for a defeat to nil by two or more. Two £5 penalties in one market become £20. Fines add up across all bets without a Saturday cap. Postponed and abandoned special legs are void. Explicit AET or PEN scores need regulation-time verification.

Run `node --test tests/*.test.cjs` for the app tests. Run `tests/specials.sql` only in a disposable PostgreSQL database after loading the base schema and both migrations.
