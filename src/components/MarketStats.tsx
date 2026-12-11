import { PLAYERS } from '@/types';
import { payout } from '@/lib/specials';
import type { WeeklyBreakdown } from '@/app/stats/page';
export default function MarketStats({
  rows,
  market,
  days,
}: {
  rows: WeeklyBreakdown[];
  market: string;
  days: string;
}) {
  const bets = rows
    .filter(
      (r) =>
        days === 'all' ||
        r.week.target_date >= new Date(Date.now() - Number(days) * 86400000).toISOString().slice(0, 10),
    )
    .flatMap((r) => r.week.special_bets || [])
    .filter((b) => market === 'All' || b.market === market);
  const records = bets.flatMap((b) => b.picks);
  const special = records.map((p) => ({ player: p.player, result: p.result }));
  const all =
    market === 'All'
      ? [
          ...special,
          ...rows.flatMap((r) => r.selections.map((s) => ({ player: s.player_name, result: s.result }))),
        ]
      : special;
  return (
    <section className="card space-y-3 text-sm">
      <h2 className="font-bold">{market} · settled selections</h2>
      {PLAYERS.map((player) => {
        const picks = all.filter((p) => p.player === player && (p.result === 'won' || p.result === 'lost'));
        const wins = picks.filter((p) => p.result === 'won').length;
        return (
          <div key={player} className="flex justify-between">
            <span>{player}</span>
            <span>
              {wins}/{picks.length} · {picks.length ? Math.round((100 * wins) / picks.length) + '%' : '–'}
            </span>
          </div>
        );
      })}
      {['Result', 'BTTS']
        .filter((m) => market === 'All' || m === market)
        .map((m) => {
          const group = bets.filter((b) => b.market === m);
          const priced = group.filter((b) => payout(b).settled && payout(b).amount != null);
          const net = priced.reduce((n, b) => n + payout(b).amount! - b.stake, 0);
          return (
            <div className="border-t border-slate-700 pt-3" key={m}>
              <h3>
                {m} · {priced.length} priced settled bets · Net £{net.toFixed(2)}
              </h3>
              {(m === 'Result' ? ['Home', 'Draw', 'Away'] : ['Yes']).map((c) => {
                const legs = group
                  .flatMap((b) => b.picks)
                  .filter((p) => p.choice === c && ['won', 'lost'].includes(p.result || ''));
                return (
                  <p className="text-xs text-slate-400" key={c}>
                    {c} · {legs.filter((p) => p.result === 'won').length}/{legs.length} won{' '}
                    {c === 'Yes' ? ' · ' + legs.filter((p) => p.score === '0-0').length + ' goalless' : ''}
                  </p>
                );
              })}
            </div>
          );
        })}
    </section>
  );
}
