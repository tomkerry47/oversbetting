'use client';
import { useMemo, useState, ReactNode } from 'react';
import { Week, Selection, Fixture, PLAYERS, Fine } from '@/types';
import { topSpecialPicks, Bet, Market, overs, slip, payout, title } from '@/lib/specials';
import FixtureSelector from './FixtureSelector';
import SelectionsDisplay from './SelectionsDisplay';
import { roundKickoff } from '@/lib/utils';

const button =
  'rounded-lg bg-slate-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 hover:bg-slate-600';
const accent = 'rounded-lg px-3 py-2 text-xs font-bold bg-emerald-400 text-slate-950 disabled:opacity-50';
const input = 'rounded-lg bg-slate-950 border border-slate-600 p-2 text-sm text-white';
function Copy({ text, children }: { text: string; children: ReactNode }) {
  const [status, set] = useState('');
  return (
    <button
      className={button}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set('Copied ✓');
        } catch {
          window.prompt('Copy this text', text);
        }
        setTimeout(() => set(''), 1800);
      }}
    >
      {status || children}
    </button>
  );
}
export function BetSlips({
  week,
  selections,
  fines,
}: {
  week: Week;
  selections: Selection[];
  fines?: Fine[];
}) {
  const bets = [overs(selections), ...(week.special_bets || [])].filter((b) => b.picks.length);
  const all = bets.map((b) => slip(week, b)).join('\n\n');
  const finished = bets.every((b) => payout(b).settled && payout(b).amount != null);
  const total = bets.reduce((n, b) => n + b.stake, 0);
  const returns = bets.reduce((n, b) => n + (payout(b).amount || 0), 0);
  const awards = PLAYERS.filter(
    (player) =>
      bets.flatMap((b) => b.picks).filter((p) => p.player === player && p.result === 'won').length === 6,
  );
  const scores = PLAYERS.map((player) => {
    const picks = bets
      .flatMap((b) => b.picks)
      .filter((p) => p.player === player && ['won', 'lost'].includes(p.result || ''));
    return (
      player +
      ' · ' +
      picks.filter((p) => p.result === 'won').length +
      '/' +
      picks.length +
      ' won · £' +
      (fines || []).filter((f) => f.player_name === player).reduce((n, f) => n + Number(f.amount), 0) +
      ' fines'
    );
  });
  const summary = [
    'Week ' + week.week_number + ' · Saturday results',
    ...bets.map((b) => b.market + ' · ' + payout(b).status),
    'Staked £' + total.toFixed(2),
    ...(finished ? ['Returned £' + returns.toFixed(2), 'Profit £' + (returns - total).toFixed(2)] : []),
    ...scores,
    ...(awards.length ? ['Perfect Saturday · ' + awards.join(', ')] : []),
  ].join('\n');
  return (
    <section className="space-y-2">
      {bets.map((b) => (
        <details key={b.market} className="rounded-lg bg-slate-900 p-3 text-xs text-slate-300" open={!!fines}>
          <summary className="cursor-pointer font-bold text-white">
            {title(week, b)} · {payout(b).status} · £{b.stake}
          </summary>
          <pre className="whitespace-pre-wrap font-sans leading-6 my-2">{slip(week, b)}</pre>
          <Copy text={slip(week, b)}>Copy {b.market}</Copy>
        </details>
      ))}
      {!!bets.length && (
        <div className="flex gap-2">
          <Copy text={all}>Copy all bets</Copy>
          {fines && <Copy text={summary}>Copy results</Copy>}
        </div>
      )}
    </section>
  );
}
function BetControls({
  bet,
  save,
  busy,
}: {
  bet: Bet;
  save: (data: object) => Promise<void>;
  busy: boolean;
}) {
  const odds = payout(bet).odds;
  return (
    <details className="text-xs text-slate-400">
      <summary className="cursor-pointer mb-2">
        {bet.placed ? 'Placed @ ' + bet.placed : 'Manage ' + bet.market + ' bet · £' + bet.stake}
      </summary>
      {bet.picks.length > 0 ? (
        <div className="flex flex-wrap gap-2 items-center">
          {bet.placed ? (
            <>
              <span>Placed @ {bet.placed}</span>
              <button className={button} disabled={busy} onClick={() => save({ action: 'unplace' })}>
                Unlock bet
              </button>
            </>
          ) : (
            <>
              <span>{odds ? 'Combined odds · ' + odds.toFixed(2) : 'Odds unavailable · Refresh BSD'}</span>
              <button className={button} disabled={busy || !odds} onClick={() => save({ action: 'place' })}>
                Confirm placed · {bet.picks.length} legs
              </button>
            </>
          )}
        </div>
      ) : (
        <button className={button} disabled={busy} onClick={() => save({ action: 'remove' })}>
          Remove empty round
        </button>
      )}
    </details>
  );
}

export default function SpecialSaturday({
  week,
  fixtures,
  selections,
  update,
  menu,
  children,
}: {
  week: Week;
  fixtures: Fixture[];
  selections: Selection[];
  update: (w: Week) => void;
  menu: boolean;
  children: ReactNode;
}) {
  const [active, set] = useState('O2.5');
  const [markets, choose] = useState<Market[]>([]);
  const [stake, setStake] = useState('5');
  const [busy, working] = useState(false);
  const [message, notify] = useState('');
  const [error, report] = useState('');
  const bets = week.special_bets || [];
  const bet = bets.find((b) => b.market === active);
  const stars = useMemo(() => {
    const market = bet?.market;
    const picks = market && market !== 'O2.5' ? topSpecialPicks(fixtures, market) : [];
    return new Map(picks.map((p) => [p.fixture.id, p]));
  }, [fixtures, bet?.market]);
  const specialSelections: Selection[] = (bet?.picks || []).map((p) => ({
    id: p.id,
    fixture_id: p.id,
    player_name: p.player,
    week_id: week.id,
    fixture: fixtures.find((f) => f.id === p.id),
    created_at: week.created_at,
    result: p.result === 'won' || p.result === 'lost' ? p.result : 'pending',
    total_goals: null,
  }));
  const open =
    week.status === 'active' &&
    Date.now() < roundKickoff(week.target_date, week.target_kickoff_time).getTime();
  async function save(data: object) {
    working(true);
    report('');
    notify('');
    try {
      const r = await fetch('/api/specials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ week: week.id, version: week.special_version, market: active, ...data }),
      });
      const next: Week & { error?: string } = await r.json();
      if (!r.ok) throw Error(next.error);
      update(next);
      if ('action' in data && data.action === 'save' && 'player' in data)
        notify(String(data.player) + ' saved · ' + active);
      if ('action' in data && data.action === 'create') {
        set(markets[0]);
        choose([]);
      }
      if ('action' in data && data.action === 'remove') set('O2.5');
    } catch (e: any) {
      report(e.message);
    } finally {
      working(false);
    }
  }
  if (week.is_custom) return <>{children}</>;
  return (
    <>
      {menu && open && bets.length < 2 && (
        <section className="card space-y-3 text-sm">
          <h2 className="font-bold">Special Saturday · Week {week.week_number}</h2>
          <p className="text-xs text-slate-400">
            Add separate bets to this Saturday. Two picks per player. Fines add up across all bets.
          </p>
          <div className="flex gap-4">
            {(['Result', 'BTTS'] as Market[])
              .filter((m) => !bets.some((b) => b.market === m))
              .map((m) => (
                <label key={m}>
                  <input
                    type="checkbox"
                    checked={markets.includes(m)}
                    onChange={(e) =>
                      choose(e.target.checked ? [...markets, m] : markets.filter((x) => x !== m))
                    }
                  />{' '}
                  {m === 'BTTS' ? 'BTTS Yes' : 'Match result'}
                </label>
              ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label>
              Stake per bet £{' '}
              <input
                className={input + ' w-20'}
                type="number"
                value={stake}
                onChange={(e) => setStake(e.target.value)}
              />
            </label>
            <button
              disabled={busy || !markets.length}
              className={accent}
              onClick={() => save({ action: 'create', markets, stake: Number(stake) })}
            >
              Add to Saturday
            </button>
          </div>
        </section>
      )}
      {message && (
        <p role="status" className="text-emerald-300 text-sm">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {!!bets.length && (
        <section className="card space-y-3">
          <div className="flex gap-1">
            {[overs(selections), ...bets].map((b) => (
              <button
                key={b.market}
                className={(active === b.market ? accent : button) + ' flex-1'}
                onClick={() => {
                  set(b.market);
                  notify('');
                }}
              >
                {b.market}
                <br />
                {week.week_number}
                {b.suffix ? '.' + b.suffix : ''} · {b.picks.length}/8
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 items-center justify-between">
            {bet && open && <BetControls key={bet.market} bet={bet} save={save} busy={busy} />}
            {[overs(selections), ...bets].some((b) => b.picks.length > 0) && (
              <Copy
                text={[overs(selections), ...bets]
                  .filter((b) => b.picks.length)
                  .map((b) => slip(week, b))
                  .join('\n\n')}
              >
                Copy all bets
              </Copy>
            )}
          </div>
          <details className="text-xs text-slate-300">
            <summary className="cursor-pointer">Fine rules · No cap</summary>
            <p>Result — wrong by one goal £2, two or more £5. A backed team drawing is free.</p>
            <p>
              BTTS — 0–0 £5, 2–0 or worse to nil £2. Two £5 fines in one bet become £20. Void picks are free.
            </p>
          </details>
        </section>
      )}
      {bet ? (
        <>
          <details className="card text-xs text-slate-300" key={'stars-' + bet.market}>
            <summary className="cursor-pointer font-semibold text-amber-300">
              ⭐ Top {bet.market} picks · {stars.size}/5
            </summary>
            <ol className="mt-2 divide-y divide-slate-700">
              {Array.from(stars.values()).map(({ fixture, choice, price, rank }) => (
                <li key={fixture.id} className="flex items-center gap-2 py-2">
                  <span className="font-bold text-amber-300">#{rank}</span>
                  <span className="min-w-0 flex-1">
                    {fixture.home_team} v {fixture.away_team}
                    <span className="block text-[10px] text-slate-400">{fixture.league_name}</span>
                  </span>
                  <span className="shrink-0 font-semibold text-white">
                    {choice === 'Yes' ? 'BTTS Yes' : choice}
                    {price && ' · ' + price.toFixed(2)}
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-2 text-slate-400">
              Ranked by saved odds and recent form when available. Use Refresh BSD to update.
            </p>
          </details>
          <SelectionsDisplay
            stars={stars}
            week={week}
            selections={specialSelections}
            bet={bet}
            key={bet.market}
          />
          {open && !bet.placed ? (
            <FixtureSelector
              key={bet.market + week.special_version}
              weekId={week.id}
              fixtures={fixtures}
              existingSelections={Object.fromEntries(
                PLAYERS.map((player) => [
                  player,
                  bet.picks.filter((p) => p.player === player).map((p) => p.id),
                ]),
              )}
              special={{ stars, bet, save, busy }}
            />
          ) : (
            <p>Picks locked</p>
          )}
        </>
      ) : (
        children
      )}
    </>
  );
}
