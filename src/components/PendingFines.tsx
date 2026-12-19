import type { Bet, PickLeg } from '@/lib/specials';
import type { Fixture, PlayerName } from '@/types';

type FineRow = {
  fixture: Fixture;
  live?: { status?: string; period?: number | null } | null;
  player_name: PlayerName;
  legs?: (PickLeg & { market: Bet['market'] })[];
};

const afterHalfTime = new Set(['2h', '2ndhalf', 'secondhalf', 'ft', 'finished', 'ended']);
const extraTimeStatuses = new Set(['aet', 'pen', 'extratime', 'penalties']);

export default function PendingFines({ rows }: { rows: FineRow[] }) {
  const penalties = new Map<string, {
    player: PlayerName;
    market: Bet['market'];
    charges: { amount: number; score: string }[];
  }>();

  let eligible = false;
  for (const row of rows) {
    const fixture = row.fixture;
    const status = String(row.live?.status || fixture.match_status).toLowerCase().replace(/[ _-]/g, '');
    const extraTime = extraTimeStatuses.has(status) || extraTimeStatuses.has(fixture.match_status.toLowerCase());
    const home = fixture.home_score;
    const away = fixture.away_score;
    // A minute over 45 can still be first-half stoppage time.
    const secondPeriod = (status === 'live' || status === 'inprogress') && row.live?.period === 2;
    if (!afterHalfTime.has(status) && !secondPeriod && !extraTime) continue;
    if (home == null || away == null) continue;
    eligible = true;

    const legs = row.legs ?? [{ player: row.player_name, market: 'O2.5', choice: 'Over 2.5' } as const];
    const margin = Math.abs(home - away);
    const result = home === away ? 'Draw' : home > away ? 'Home' : 'Away';
    for (const { player, market, choice } of legs) {
      let amount = 0;
      if (market === 'O2.5') {
        amount = home + away === 0 ? 5 : home + away === 1 ? 2 : 0;
      } else if (!extraTime && market === 'BTTS' && Math.min(home, away) === 0) {
        amount = margin === 0 ? 5 : margin >= 2 ? 2 : 0;
      } else if (!extraTime && market === 'Result' && choice !== result) {
        amount = margin >= 2 ? 5 : margin === 1 ? 2 : 0;
      }
      if (!amount) continue;

      const key = `${player}-${market}`;
      const group = penalties.get(key) ?? { player, market, charges: [] };
      group.charges.push({ amount, score: `${fixture.home_team} ${home}–${away} ${fixture.away_team}` });
      penalties.set(key, group);
    }
  }

  if (!eligible) return null;

  const fines = Array.from(penalties.values(), group => {
    const severe = group.charges.filter(charge => charge.amount === 5).length;
    const double = group.market === 'O2.5' ? severe >= 2 : severe === 2;
    return {
      ...group,
      double,
      amount: group.charges.reduce((total, charge) => total + (double && charge.amount === 5 ? 0 : charge.amount), double ? 20 : 0),
    };
  });
  const total = fines.reduce((sum, fine) => sum + fine.amount, 0);

  return (
    <details className="card text-sm">
      <summary className="cursor-pointer font-bold text-white">Pending fines · £{total.toFixed(2)}</summary>
      <p className="mb-2 mt-2 text-xs text-slate-400">Estimates include each match from the start of its second half.</p>
      {fines.length ? (
        <ul className="divide-y divide-slate-700">
          {fines.map(fine => (
            <li key={`${fine.player}-${fine.market}`} className="flex justify-between gap-3 py-2">
              <div>
                <div className="font-semibold text-white">{fine.player} · {fine.market}{fine.double && ' · Double penalty'}</div>
                {fine.charges.map((charge, index) => <div key={index} className="text-xs text-slate-300">{charge.score}</div>)}
              </div>
              <span className="font-bold text-amber-300">£{fine.amount.toFixed(2)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-slate-300">No pending fines.</p>}
    </details>
  );
}
