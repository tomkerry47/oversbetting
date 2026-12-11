import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { roundKickoff } from '@/lib/utils';
import { Bet, choices, Market, PickLeg, payout, fixturePrice, refreshBetPrices } from '@/lib/specials';
import { PLAYERS, Fixture } from '@/types';
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!Number.isInteger(body?.week)) return fail('Invalid Saturday');
  const { data: w, error } = await supabase.from('weeks').select('*').eq('id', body.week).single();
  if (error || !w || w.is_custom || new Date(w.target_date).getUTCDay() !== 6)
    return fail('Select a standard Saturday');
  if (!w.special_bets) return fail('Apply the Special Saturdays database migration first.');
  if (w.status !== 'active' || Date.now() >= roundKickoff(w.target_date, w.target_kickoff_time).getTime())
    return fail('Picks are locked');
  if (body.version !== w.special_version) return fail('The round has changed. Refresh and try again.', 409);
  const bets: Bet[] = w.special_bets;
  const bet = bets.find((b) => b.market === body.market);
  if (body.action === 'create') {
    const markets: Market[] = ['Result', 'BTTS'];
    if (
      !Array.isArray(body.markets) ||
      !body.markets.length ||
      !body.markets.every((m: Market) => markets.includes(m) && !bets.some((b) => b.market === m))
    )
      return fail('Choose a new bet type');
    if (
      !Number.isFinite(body.stake) ||
      body.stake <= 0 ||
      body.stake > 10000 ||
      Number(body.stake.toFixed(2)) !== body.stake
    )
      return fail('Enter a valid stake');
    for (const market of markets)
      if (body.markets.includes(market) && !bets.some((b) => b.market === market)) {
        bets.push({ market, stake: body.stake, picks: [], suffix: bets.some((b) => b.suffix === 1) ? 2 : 1 });
      }
  } else if (!bet) return fail('Round not found');
  else if (body.action === 'remove' && !bet.placed && !bet.picks.length) bets.splice(bets.indexOf(bet), 1);
  else if (
    ((body.action === 'place' && !bet.placed) || (body.action === 'unplace' && bet.placed)) &&
    bet.picks.length
  ) {
    const { data, error } = await supabase
      .from('fixtures')
      .select('id,special_prices')
      .eq('week_id', w.id)
      .in(
        'id',
        bet.picks.map((p) => p.id),
      );
    if (error || data?.length !== bet.picks.length) return fail('Matches unavailable');
    delete bet.placed;
    bet.picks = refreshBetPrices(bet, data).picks;
    if (body.action === 'place') {
      const odds = payout(bet).odds;
      if (!odds || !Number.isFinite(odds)) return fail('Refresh BSD for missing prices');
      bet.placed = odds;
    }
  } else if (body.action === 'clear' && !bet.placed && PLAYERS.includes(body.player))
    bet.picks = bet.picks.filter((p) => p.player !== body.player);
  else if (body.action === 'save' && !bet.placed && PLAYERS.includes(body.player)) {
    const ids = Array.isArray(body.picks) ? body.picks.map((p: PickLeg) => p?.id) : [];
    if (ids.length !== 2 || new Set(ids).size !== 2 || !ids.every(Number.isInteger))
      return fail('Choose two different matches');
    const { data: fixtures, error } = await supabase
      .from('fixtures')
      .select('*')
      .eq('week_id', w.id)
      .in('id', ids);
    if (error || fixtures?.length !== 2) return fail('Matches unavailable');
    const next = bet.picks.filter((p) => p.player !== body.player);
    for (const p of body.picks) {
      const f: Fixture | undefined = fixtures.find((f) => f.id === p.id);
      if (
        !f ||
        Math.abs(
          new Date(f.kick_off).getTime() - roundKickoff(w.target_date, w.target_kickoff_time).getTime(),
        ) >= 60000 ||
        !choices(bet.market as Market).includes(p.choice) ||
        next.some((x) => x.id === p.id) ||
        !['NS', 'NOTSTARTED', 'SCHEDULED'].includes(f.match_status.toUpperCase()) ||
        new Date(f.kick_off).getTime() <= Date.now()
      )
        return fail('Invalid or unavailable pick');
      next.push({
        id: f.id,
        player: body.player,
        home: f.home_team,
        away: f.away_team,
        price: fixturePrice(f, p.choice),
        choice: p.choice,
      });
    }
    bet.picks = next;
  } else return fail('Invalid action or locked bet');
  bets.sort((a, b) => a.suffix - b.suffix);
  const saved = await supabase
    .from('weeks')
    .update({ special_bets: bets, special_version: w.special_version + 1 })
    .eq('id', w.id)
    .eq('status', 'active')
    .eq('special_version', w.special_version)
    .select('*')
    .maybeSingle();
  if (saved.error) return fail(saved.error.message, 500);
  if (!saved.data) return fail('Round changed. Please refresh.', 409);
  return NextResponse.json(saved.data);
}
