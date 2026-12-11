'use client';
import { useState, ReactNode } from 'react';
import { Week, Selection, Fixture, PLAYERS, PlayerName, Fine } from '@/types';
import { Bet, Market, PickLeg, choices, overs, slip, payout, title, line } from '@/lib/specials';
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
type Form = NonNullable<Fixture['home_form']>;
function formStats(form: Form | null, home: boolean) {
  const games = (form || [])
    .filter((g) => Number.isFinite(g.homeScore) && Number.isFinite(g.awayScore))
    .slice(0, 10);
  const count = (r: string) => games.filter((g) => g.result === r).length;
  const both = games.filter((g) => g.homeScore * g.awayScore > 0).length;
  const venue = games.filter((g) => g.homeAway === (home ? 'H' : 'A'));
  const scored = games.filter((g) => (g.homeAway === 'H' ? g.homeScore : g.awayScore)).length;
  const conceded = games.filter((g) => (g.homeAway === 'H' ? g.awayScore : g.homeScore)).length;
  return { games, both, venue, scored, conceded, count };
}
function FormLine({ f, home, market }: { f: Fixture; home: boolean; market: Market }) {
  const { games, both, venue, scored, conceded, count } = formStats(home ? f.home_form : f.away_form, home);
  const n = games.length;
  const btts = market === 'BTTS';
  const team = home ? f.home_team : f.away_team;
  return (
    <div className="py-2 text-xs text-slate-300">
      <div className="font-semibold text-white">
        {team}{' '}
        <span className="text-slate-400">#{(home ? f.home_team_position : f.away_team_position) ?? '–'}</span>
      </div>
      {!n ? (
        'No recent scores'
      ) : (
        <>
          <p className="text-emerald-300 my-1">
            {btts ? 'BTTS ' + both + '/' + n : count('W') + 'W ' + count('D') + 'D ' + count('L') + 'L'}
          </p>
          <p>
            {home ? 'Home' : 'Away'} {btts ? 'BTTS' : 'wins'}{' '}
            {venue.length
              ? venue.filter((g) => (btts ? g.homeScore * g.awayScore > 0 : g.result === 'W')).length +
                '/' +
                venue.length
              : '–'}
          </p>
          <p>
            Scored {scored}/{n} · Conceded {conceded}/{n}
          </p>
          <details>
            <summary className="cursor-pointer mt-1">Last {n} scores</summary>
            {games.map((g, i) => (
              <div
                key={i}
                className={btts ? (g.homeScore * g.awayScore ? 'text-emerald-300' : 'text-red-300') : ''}
              >
                {g.homeAway} · {g.homeScore}–{g.awayScore} {g.opponent}
              </div>
            ))}
          </details>
        </>
      )}
    </div>
  );
}
function Editor({
  bet,
  fixtures,
  save,
  busy,
}: {
  bet: Bet;
  fixtures: Fixture[];
  save: (data: object) => Promise<void>;
  busy: boolean;
}) {
  const market = bet.market as Market;
  const [player, setPlayer] = useState<PlayerName>(
    PLAYERS.find((p) => !bet.picks.some((x) => x.player === p)) || PLAYERS[0],
  );
  const [picks, setPicks] = useState<PickLeg[]>(bet.picks.filter((p) => p.player === player));
  const [query, search] = useState('');
  const [sort, setSort] = useState('');
  const [odds, setOdds] = useState('');
  const score = (f: Fixture) => {
    const h = formStats(f.home_form, true),
      a = formStats(f.away_form, false);
    if (sort === 'BTTS') return (h.both + a.both) / (h.games.length + a.games.length || 1);
    if (sort === 'Draw') return (h.count('D') + a.count('D')) / (h.games.length + a.games.length || 1);
    const team = sort === 'Home' ? h : a;
    return team.count('W') / (team.games.length || 1);
  };
  const available = fixtures.filter((f) =>
    (f.home_team + ' ' + f.away_team + ' ' + f.league_name).toLowerCase().includes(query.toLowerCase()),
  );
  if (sort) available.sort((a, b) => score(b) - score(a));
  return (
    <div className="space-y-3">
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
              <input
                aria-label="Actual accumulator odds"
                className={input + ' w-32'}
                placeholder="Actual odds"
                type="number"
                step=".01"
                value={odds}
                onChange={(e) => setOdds(e.target.value)}
              />
              <button
                className={button}
                disabled={busy || Number(odds) <= 1}
                onClick={() => save({ action: 'place', odds: Number(odds) })}
              >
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
      {!bet.placed && (
        <>
          <div className="grid grid-cols-4 gap-1">
            {PLAYERS.map((p) => (
              <button
                key={p}
                className={player === p ? accent : button}
                onClick={() => {
                  setPlayer(p);
                  setPicks(bet.picks.filter((x) => x.player === p));
                }}
              >
                {p} {bet.picks.some((x) => x.player === p) ? '✓' : ''}
              </button>
            ))}
          </div>
          {bet.picks.some((p) => p.player === player) && (
            <button
              disabled={busy}
              className="text-xs text-rose-300"
              onClick={() => {
                if (confirm('Clear both saved picks for ' + player + '?')) save({ action: 'clear', player });
              }}
            >
              Clear {player}’s saved picks
            </button>
          )}
          <div className="sticky top-1 z-10 card space-y-2 shadow-xl">
            {picks.map((p) => (
              <div key={p.id} className="flex gap-2 items-center text-xs">
                <span className="flex-1">{line({ ...p, price: null })}</span>
                <input
                  className={input + ' w-20'}
                  aria-label={'Decimal odds for ' + p.home}
                  type="number"
                  step=".01"
                  placeholder="Odds"
                  value={p.price ?? ''}
                  onChange={(e) =>
                    setPicks(
                      picks.map((x) =>
                        x === p ? { ...p, price: e.target.value ? Number(e.target.value) : null } : x,
                      ),
                    )
                  }
                />
                <button
                  aria-label={'Remove ' + p.home}
                  className={button}
                  onClick={() => setPicks(picks.filter((x) => x !== p))}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              className={accent + ' w-full'}
              disabled={busy || picks.length !== 2}
              onClick={() => save({ action: 'save', player, picks })}
            >
              Save {player} · {picks.length}/2
            </button>
          </div>
          <div className="flex gap-2">
            <input
              className={input + ' min-w-0 flex-1'}
              placeholder="Team or league"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select className={input} value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="">League</option>
              {(market === 'Result' ? ['Home', 'Draw', 'Away'] : ['BTTS']).map((k) => (
                <option key={k} value={k}>
                  {k} rate ↓
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-slate-400">
            Use Refresh BSD for prices and recent league form. Edit decimal prices above before saving.
          </p>
          {available.map((f) => {
            const taken = bet.picks.find((p) => p.id === f.id && p.player !== player);
            const selected = picks.find((p) => p.id === f.id);
            return (
              <article key={f.id} className="card">
                <div className="text-xs text-slate-400">
                  {f.league_name} {taken && ' · Taken by ' + taken.player}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <FormLine f={f} home market={market} />
                  <FormLine f={f} home={false} market={market} />
                </div>
                <div className="flex gap-2">
                  {choices(market).map((choice) => (
                    <button
                      key={choice}
                      disabled={!!taken || (!selected && picks.length === 2)}
                      className={(selected?.choice === choice ? accent : button) + ' flex-1'}
                      onClick={() =>
                        setPicks([
                          ...picks.filter((p) => p.id !== f.id),
                          {
                            id: f.id,
                            home: f.home_team,
                            away: f.away_team,
                            choice,
                            price: f.special_prices?.[choice] ?? null,
                            player,
                          },
                        ])
                      }
                    >
                      {choice === 'Yes' ? 'BTTS Yes' : choice} · {f.special_prices?.[choice] ?? '–'}
                    </button>
                  ))}
                </div>
              </article>
            );
          })}
        </>
      )}
    </div>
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
            Add separate bets to this Saturday. Two picks per player, £30 maximum fines per player across all
            bets.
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
          <BetSlips week={week} selections={selections} />
          <details className="text-xs text-slate-300">
            <summary className="cursor-pointer">Fine rules · £30 Saturday cap</summary>
            <p>Result — wrong by one goal £2, two or more £5. A backed team drawing is free.</p>
            <p>
              BTTS — 0–0 £5, 2–0 or worse to nil £2. Two £5 fines in one bet become £20. Void picks are free.
            </p>
          </details>
        </section>
      )}
      {bet ? (
        <>
          {bet.picks.map((p) => (
            <div className="flex justify-between items-center text-xs" key={p.id}>
              {line(p)}
              <Copy text={line(p)}>Copy</Copy>
            </div>
          ))}
          {open ? (
            <Editor
              key={bet.market + week.special_version}
              bet={bet}
              fixtures={fixtures}
              save={save}
              busy={busy}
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
