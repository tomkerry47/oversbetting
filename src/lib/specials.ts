import type { Week, Selection, Fixture, PlayerName } from '../types';
import { DEFAULT_BET_STAKE, toDecimalOdds } from './odds';
export type Market = 'Result' | 'BTTS';
export type Choice = 'Home' | 'Away' | 'Draw' | 'Yes' | 'Over 2.5';
export type PickLeg = {
  player: PlayerName;
  id: number;
  home: string;
  away: string;
  choice: Choice;
  price: number | null;
  result?: 'pending' | 'void' | 'won' | 'lost';
  score?: string;
};
export type Bet = {
  market: Market | 'O2.5';
  suffix: number;
  stake: number;
  picks: PickLeg[];
  placed?: number;
};
export const choices = (market: Market): Choice[] =>
  market === 'Result' ? ['Home', 'Draw', 'Away'] : ['Yes'];
export const label = (p: PickLeg) =>
  p.choice === 'Home' ? p.home : p.choice === 'Away' ? p.away : p.choice === 'Yes' ? 'BTTS Yes' : p.choice;
export const title = (w: Week, b: Bet) =>
  'Week ' + w.week_number + (b.suffix ? '.' + b.suffix : '') + ' · ' + b.market;
export function overs(selections: Selection[]): Bet {
  return {
    market: 'O2.5',
    suffix: 0,
    stake: DEFAULT_BET_STAKE,
    picks: selections.flatMap((s) =>
      s.fixture
        ? [
            {
              player: s.player_name,
              id: s.fixture_id,
              choice: 'Over 2.5' as const,
              home: s.fixture.home_team,
              away: s.fixture.away_team,
              price: toDecimalOdds(s.fixture.odds_over_25),
              result: ['PST', 'ABD', 'CANC'].includes(s.fixture.match_status) ? ('void' as const) : s.result,
            },
          ]
        : [],
    ),
  };
}
export function payout(b: Bet) {
  const active = b.picks.filter((p) => p.result !== 'void');
  const lost = active.some((p) => p.result === 'lost');
  const complete = b.picks.length > 0 && active.every((p) => p.result === 'won');
  const odds =
    (active.length === b.picks.length && b.placed) ||
    (b.picks.length && active.every((p) => p.price) ? active.reduce((n, p) => n * p.price!, 1) : null);
  const amount = lost ? 0 : odds ? Number((odds * b.stake).toFixed(2)) : null;
  const status = lost
    ? 'Lost'
    : !b.picks.length
      ? 'No picks'
      : !active.length
        ? 'Refund'
        : complete
          ? 'Won'
          : 'Pending';
  return { odds, amount, status, settled: lost || complete };
}
export const line = (p: PickLeg) =>
  p.player +
  ' · ' +
  p.home +
  ' v ' +
  p.away +
  ' — ' +
  label(p) +
  (p.price ? ' @ ' + p.price : '') +
  (p.result && p.result !== 'pending' ? ' · ' + (p.score || '') + ' ' + p.result : '');
export function slip(w: Week, b: Bet) {
  const { odds, amount, status, settled } = payout(b);
  return [
    title(w, b),
    w.target_date + ' ' + w.target_kickoff_time.slice(0, 5) + ' UK',
    ...b.picks.map(line),
    '£' + b.stake + ' stake' + (odds ? ' · ' + odds.toFixed(2) + ' odds' : '') + ' · ' + status,
    amount == null ? 'Return unpriced' : (settled ? 'Return' : 'Potential return') + ' £' + amount.toFixed(2),
  ].join('\n');
}

type FixtureLeague = Pick<Fixture, 'id' | 'league_name'>;
const copyHeadings = {
  'O2.5': 'Overs 2.5',
  Result: 'Result',
  BTTS: 'Both Teams to Score',
};

export function copyBets(bets: Bet[], fixtures: FixtureLeague[]) {
  const leagues = new Map(fixtures.map((fixture) => [fixture.id, fixture.league_name]));
  return (['O2.5', 'Result', 'BTTS'] as const)
    .flatMap((market) => bets.filter((bet) => bet.market === market && bet.picks.length))
    .map((bet) => [
      copyHeadings[bet.market],
      ...bet.picks.map((pick) => {
        const fixture = pick.home + ' vs ' + pick.away;
        const selection = bet.market === 'Result'
          ? (pick.choice === 'Draw' ? fixture + ' - Draw' : label(pick))
          : fixture;
        const league = leagues.get(pick.id);
        return league ? selection + ' - (' + league + ')' : selection;
      }),
    ].join('\n'))
    .join('\n\n');
}
export function progress(p: PickLeg, f: Fixture, liveStatus?: string) {
  const status = String(liveStatus || f.match_status)
    .toLowerCase()
    .replaceAll('_', '');
  if (['pst', 'canc', 'abd', 'cancelled', 'canceled', 'postponed', 'abandoned'].includes(status))
    return 'Void';
  if (['aet', 'pen', 'extratime', 'penalties'].includes(status)) return 'Check 90 mins';
  const h = f.home_score ?? 0,
    a = f.away_score ?? 0;
  const ft = ['ft', 'finished', 'ended'].includes(status);
  if (['ns', 'notstarted', 'scheduled'].includes(status) && h + a === 0) return 'Waiting';
  const result = h === a ? 'Draw' : h > a ? 'Home' : 'Away';
  const winning = p.choice === 'Yes' ? h * a > 0 : p.choice === 'Over 2.5' ? h + a >= 3 : p.choice === result;
  if (ft) return winning ? 'Won' : 'Lost';
  if (winning) return ['Yes', 'Over 2.5'].includes(p.choice) ? 'Landed' : 'Winning';
  if (p.choice === 'Yes') return h + a ? 'Need ' + (h ? p.away : p.home) : 'Both to score';
  if (p.choice === 'Over 2.5') return 'Need ' + (3 - h - a) + ' more';
  return p.choice === 'Draw' ? 'Need a draw' : 'Need ' + label(p) + ' to lead';
}

// Rank one outcome per fixture. These scores order the shortlist, not calibrated probabilities.
export function topSpecialPicks(fixtures: Fixture[], market: Market) {
  const outcomes = choices(market);
  const recent = (form: Fixture['home_form']) =>
    (form || []).filter((g) => Number.isFinite(g.homeScore) && Number.isFinite(g.awayScore)).slice(0, 10);
  const ranked = fixtures.flatMap((fixture) => {
    const home = recent(fixture.home_form);
    const away = recent(fixture.away_form);
    const prices = outcomes.map((choice) => toDecimalOdds(fixture.special_prices?.[choice]));
    const priced = prices.every((price) => price !== null);
    const haveForm = home.length >= 3 && away.length >= 3;
    if (!priced && !haveForm) return [];
    const total = market === 'BTTS' ? 1 : prices.reduce<number>((sum, p) => sum + (p ? 1 / p : 0), 0);
    const candidates = outcomes
      .map((choice, index) => {
        const price = prices[index];
        const implied = priced && price ? 1 / price / total : null;
        // Reverse the opponent's result when assessing a home or away win.
        const rate = (games: typeof home, side: 'Home' | 'Away') => {
          const hits = games.filter((g) =>
            choice === 'Yes'
              ? g.homeScore > 0 && g.awayScore > 0
              : g.result === (choice === 'Draw' ? 'D' : choice === side ? 'W' : 'L'),
          ).length;
          // Smooth short form runs towards an even split between outcomes.
          const alternatives = market === 'BTTS' ? 2 : 3;
          return (hits + 4 / alternatives) / (games.length + 4);
        };
        const form = (rate(home, 'Home') + rate(away, 'Away')) / 2;
        const score = implied === null ? form : haveForm ? 0.65 * implied + 0.35 * form : implied;
        return { fixture, choice, price, score };
      })
      .sort((a, b) => b.score - a.score);
    // Avoid recommending an arbitrary side where the best outcomes are tied.
    return candidates[0].score === candidates[1]?.score ? [] : [candidates[0]];
  });
  return ranked
    .sort((a, b) => b.score - a.score || a.fixture.id - b.fixture.id)
    .slice(0, 5)
    .map((pick, index) => ({ ...pick, rank: index + 1 }));
}
export type SpecialStars = Map<number, ReturnType<typeof topSpecialPicks>[number]>;

export function fixturePrice(fixture: Pick<Fixture, 'special_prices'>, choice: Choice) {
  return toDecimalOdds(fixture.special_prices?.[choice]);
}

export function refreshBetPrices(bet: Bet, fixtures: Pick<Fixture, 'id' | 'special_prices'>[]) {
  if (bet.placed) return bet;
  return {
    ...bet,
    picks: bet.picks.map((p) => {
      const fixture = fixtures.find((f) => f.id === p.id);
      return fixture ? { ...p, price: fixturePrice(fixture, p.choice) } : p;
    }),
  };
}
