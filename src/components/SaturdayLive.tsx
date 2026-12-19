'use client';
import { useState, ReactNode } from 'react';
import { DEFAULT_BET_STAKE } from '@/lib/odds';
import { Bet, label, PickLeg, progress, payout, title } from '@/lib/specials';
import { Fixture, Week } from '@/types';
type LiveRow = { fixture: Fixture; live?: { status?: string }; legs: (PickLeg & { market: string })[] };
export function liveDetail(row: LiveRow) {
  return row.legs
    .map((p) => p.player + ' · ' + label(p) + ' · ' + progress(p, row.fixture, row.live?.status))
    .join(' / ');
}
export function LegList({ row }: { row: LiveRow }) {
  return (
    <div className="mt-2 divide-y divide-slate-700 border-t border-slate-700">
      {row.legs.map((p) => {
        const state = progress(p, row.fixture, row.live?.status);
        return (
          <div key={p.market} className="flex justify-between gap-2 pt-1 text-xs">
            <span>
              {p.player} · {label(p)}
            </span>
            <span
              className={
                state === 'Lost'
                  ? 'text-red-300'
                  : ['Won', 'Winning', 'Landed'].includes(state)
                    ? 'text-emerald-300'
                    : 'text-amber-200'
              }
            >
              {state}
            </span>
          </div>
        );
      })}
    </div>
  );
}
export function SaturdayLive({
  week,
  rows,
  card,
}: {
  week: Week;
  rows: LiveRow[];
  card: (row: LiveRow) => ReactNode;
}) {
  const [filter, set] = useState('All');
  const legs = rows.flatMap((row) =>
    row.legs.map((p) => ({ ...p, state: progress(p, row.fixture, row.live?.status) })),
  );
  const configured: Bet[] = [
    { market: 'O2.5', stake: DEFAULT_BET_STAKE, suffix: 0, picks: [] },
    ...(week.special_bets || []),
  ];
  const bets = configured.filter(b => legs.some(p => p.market === b.market));
  const filtered = legs.filter((p) => filter === 'All' || p.market === filter);
  const failed = new Set(legs.filter((p) => p.state === 'Lost').map((p) => p.market));
  const needs = filtered
    .filter((p) => !failed.has(p.market))
    .filter((p) => p.state.startsWith('Need') || p.state === 'Both to score');
  const visible = rows
    .map((row) => ({ ...row, legs: row.legs.filter((p) => filter === 'All' || p.market === filter) }))
    .filter((r) => r.legs.length);
  const ordered = visible.map(row => {
    const states = row.legs.map(p => progress(p, row.fixture, row.live?.status));
    if (states.every(state => state === 'Won')) return { row, order: 2 };
    if (states.every(state => ['Won', 'Winning', 'Landed'].includes(state))) return { row, order: 1 };
    return { row, order: 0 };
  }).sort((a, b) => a.order - b.order);
  return (
    <div className="space-y-3">
      <button className="text-emerald-300 font-semibold text-sm" onClick={() => set('All')}>
        All bets · {rows.length} matches
      </button>
      <div className="grid grid-flow-col auto-cols-fr gap-2">
        {bets.map((b) => {
          const picks = legs.filter((p) => p.market === b.market);
          const won = picks.filter((p) => ['Won', 'Landed', 'Winning'].includes(p.state)).length;
          const result = payout({
            ...b,
            picks: picks.map((p) => ({
              ...p,
              result:
                p.state === 'Lost'
                  ? 'lost'
                  : p.state === 'Void'
                    ? 'void'
                    : p.state === 'Won'
                      ? 'won'
                      : 'pending',
            })),
          });
          return (
            <button
              key={b.market}
              onClick={() => set(filter === b.market ? 'All' : b.market)}
              className={
                'rounded-xl p-2 text-left border text-xs bg-slate-800 ' +
                (filter === b.market ? 'border-emerald-300' : 'border-slate-700')
              }
            >
              <span className="text-slate-400 block">{title(week, b).split(' · ')[0]}</span>
              <strong className="text-white text-base">{b.market}</strong>
              <div className="my-2 h-1 rounded bg-slate-600">
                <div
                  className="h-full bg-emerald-400"
                  style={{ width: (100 * won) / (picks.length || 1) + '%' }}
                />
              </div>
              <p>
                {won}/{picks.length} on track
              </p>
              <p className={result.status === 'Lost' ? 'text-red-300' : 'text-emerald-300'}>
                {result.status === 'Pending'
                  ? picks.every((p) => p.state === 'Waiting')
                    ? 'Waiting'
                    : 'In play'
                  : result.status}
              </p>
              {result.amount != null && (
                <div>
                  {result.settled ? 'Return' : 'Potential'} £{result.amount.toFixed(2)}
                </div>
              )}
            </button>
          );
        })}
      </div>
      <details open className="card text-xs space-y-1">
        <summary className="font-bold cursor-pointer text-sm">What’s needed · {needs.length}</summary>
        {needs.map((p) => (
          <div key={p.id + p.market} className="text-amber-200">
            {p.market} · {p.home} v {p.away} · {p.state}
          </div>
        ))}
      </details>
      {ordered.map(({ row }) => (
        <div key={row.fixture.id}>{card(row)}</div>
      ))}
      {!visible.length && <p>No picks yet.</p>}
    </div>
  );
}
