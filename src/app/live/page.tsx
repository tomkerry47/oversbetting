'use client';

import {LegList,SaturdayLive,liveDetail} from '@/components/SaturdayLive';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import LiveMatchClock from '@/components/LiveMatchClock';
import PendingFines from '@/components/PendingFines';
import { applyScoreFrame, scoreStreamIds, mergeBsdLiveEvent } from '@/lib/bsd-live-client';

const goalTargets = { 'O2.5': 24, BTTS: 16 } as const;

async function fetchLiveStage(url: string) {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(60000) });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Live refresh failed');
  return body;
}

type LiveAlert = { id: string; fixtureId: string; title: string; detail: string };

function isFinishedMatch(row: any) {
  const status = String(row.live?.status || row.fixture?.match_status || '')
    .toLowerCase()
    .replaceAll('_', '')
    .replaceAll(' ', '');
  return ['finished', 'ft', 'ended'].includes(status);
}

function MatchCard({ row }: { row: any }) {
  const fixture = row.fixture;
  const storedStats = fixture.final_stats || {};
  const stat = (key: string) => row.live?.[key] ?? storedStats[key] ?? null;
  const goals = Number(fixture.home_score || 0) + Number(fixture.away_score || 0);
  const isBsd = fixture.data_provider === 'bsd';
  const status = String(row.live?.status || fixture.match_status || '').toLowerCase().replaceAll('_', '');
  const finished = isFinishedMatch(row);
  const isLost = finished && goals < 3;
  const hasStarted = goals > 0 || [
    'live', 'inprogress', '1sthalf', '2ndhalf', 'halftime', 'paused',
    'extratime', 'penalties', 'finished', 'ft', 'ended',
  ].includes(status);
  return (
    <Link href={isBsd ? `/live/${fixture.id}` : '#'} className={`block card !p-2.5 sm:!p-3 ${isBsd ? 'active:scale-[.99]' : ''}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-1 text-xs font-bold text-emerald-300">
              {row.legs ? row.legs.length + (row.legs.length===1?' pick':' picks') : row.player_name + '’s pick'}
            </span>
            <span className="text-[10px] uppercase tracking-wide text-slate-400">
              {fixture.league_name}{!isBsd ? ' · 10 min updates' : ''}
            </span>
          </div>
          <div className="text-sm font-semibold text-white truncate">
            {fixture.home_team} <span className="text-slate-500">v</span> {fixture.away_team}
          </div>
          {isBsd && hasStarted && (
            <div className="mt-1 flex gap-3 text-[11px] text-slate-300">
              <span>Shots on target {stat('homeShotsOnTarget') ?? '–'}–{stat('awayShotsOnTarget') ?? '–'}</span>
              <span>xG {stat('homeXg')?.toFixed?.(2) ?? '–'}–{stat('awayXg')?.toFixed?.(2) ?? '–'}</span>
            </div>
          )}
        </div>
        <div className="text-right shrink-0">
          <LiveMatchClock live={row.live} fallbackStatus={fixture.match_status} kickOff={fixture.kick_off} className="mb-0.5 block text-xs font-bold text-emerald-400" />
          <div className="text-2xl font-black text-white">{fixture.home_score ?? 0}–{fixture.away_score ?? 0}</div>
          {!row.legs && <div className={goals >= 3 ? 'text-emerald-400 text-xs font-bold' : isLost ? 'text-red-400 text-xs font-bold' : 'text-amber-300 text-xs'}>
            {goals >= 3 ? (finished ? 'WON ✓' : 'Winning') : isLost ? 'LOST ✕' : `${Math.min(goals, 3)}/3 goals`}
          </div>}
        </div>
      </div>
      {row.legs && <LegList row={row}/>}
    </Link>
  );
}

export default function LivePage() {
  const [data, setData] = useState<any>({ matches: [], goals: 0, target: 24 });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshProgress, setRefreshProgress] = useState({ percent: 0, message: '' });
  const [error, setError] = useState('');
  const [alerts, setAlerts] = useState<LiveAlert[]>([]);
  const [scoresRefreshing, setScoresRefreshing] = useState(false);
  const previousScores = useRef<Record<string, number>>({});
  const [visible, setVisible] = useState(true);
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(Date.now);
  const lastFrame = useRef(new Map<number, number>());
  const lastPoll = useRef(0);
  const lastFallback = useRef(0);
  const lastBootstrap = useRef(0);
  const streamIds = scoreStreamIds(data.matches, now);
  const requestInFlight = useRef(false);
  const lastFullRefresh = useRef(0);
  const statsInFlight = useRef(false);
  const loadDetails = useCallback(async (force = false) => {
    if (document.hidden || statsInFlight.current || (!force && Date.now() - lastFullRefresh.current < 60_000)) return;
    statsInFlight.current = true;
    setRefreshing(true);
    setRefreshProgress({ percent: 50, message: 'Fetching match stats…' });
    try {
      const statsBody = await fetchLiveStage('/api/live?statsOnly=1');
      lastFullRefresh.current = Date.now();
      setData((current: any) => {
        if (!(current.matches || []).length) return current;
        const statsBySelection = new Map((statsBody.matches || []).map((row: any) => [row.id, row]));
        const matches = (current.matches || []).map((row: any) => {
          const updated: any = statsBySelection.get(row.id);
          if (!updated) return row;
          if (row.fixture.data_provider !== 'bsd') return updated;
          // Stats responses can arrive after a newer score response. Merge
          // only statistics so clocks, scores and goal alerts stay current.
          const stats = updated.fixture.final_stats;
          return stats ? {
            ...row,
            fixture: { ...row.fixture, final_stats: stats, stats_updated_at: updated.fixture.stats_updated_at },
            live: row.live ? { ...row.live, ...stats } : row.live,
          } : row;
        });
        return { ...current, matches, goals: matches.reduce((sum: number, row: any) =>
          sum + Math.min(3, Number(row.fixture.home_score || 0) + Number(row.fixture.away_score || 0)), 0) };
      });
      setRefreshProgress({ percent: 100, message: 'Match stats updated' });
    } catch (cause: any) {
      lastFullRefresh.current = 0;
      setError(cause.message);
    } finally {
      statsInFlight.current = false;
      setRefreshing(false);
    }
  }, []);
  const load = useCallback(async (forceFull = false, cached = false, missingIds: number[] = []) => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setScoresRefreshing(true);
    try {
      const started = Date.now();
      const query = cached ? '?cached=1' : missingIds.length ? '?check=' + missingIds.join(',') : '';
      const body = await fetchLiveStage('/api/live/scores' + query);
      if (cached) lastBootstrap.current = started;
      else if (missingIds.length) lastFallback.current = started;
      else lastPoll.current = started;
      setData((current: any) => {
        if (!current || (current.matches || []).length === 0) return body;
        const currentBySelection = new Map(
          (current.matches || []).map((row: any) => [row.id, row])
        );
        const matches = (body.matches || []).map((row: any) => {
          const existing: any = currentBySelection.get(row.id);
          if (!existing) return row;
          // Never roll back a frame received while this request was in flight.
          if (existing.pushedAt >= started || (missingIds.length && !missingIds.includes(row.fixture.id))) return {...existing, legs: row.legs, player_name: row.player_name};
          const hasAuthoritativeLiveScore = Boolean(row.live) || row.fixture?.match_status==='FT';
          const persistedStatus = String(row.fixture?.match_status || '').toUpperCase();
          const persistedLiveStatus = persistedStatus === 'FT'
            ? 'finished'
            : persistedStatus === 'HT'
              ? 'halftime'
              : null;
          return {
            ...existing,
            ...row,
            fixture: {
              ...existing.fixture,
              ...row.fixture,
              home_score: hasAuthoritativeLiveScore ? row.fixture.home_score : existing.fixture.home_score,
              away_score: hasAuthoritativeLiveScore ? row.fixture.away_score : existing.fixture.away_score,
            },
            live: hasAuthoritativeLiveScore
              && row.live ? mergeBsdLiveEvent(existing.live, row.live)
              : existing.live && persistedLiveStatus
                ? { ...existing.live, status: persistedLiveStatus }
                : existing.live,
          };
        });
        return {
          ...current,
          ...body,
          matches,
          goals: matches.reduce((sum: number, row: any) =>
            sum + Math.min(3, Number(row.fixture?.home_score || 0) + Number(row.fixture?.away_score || 0)), 0),
        };
      });
      setError('');
      setLoading(false);
    } catch (cause: any) { setError(cause.message); }
    finally {
      setLoading(false);
      requestInFlight.current = false;
      setScoresRefreshing(false);
      // Detail work has its own lock and never holds up a score request.
      void loadDetails(forceFull);
    }
  }, [loadDetails]);

  useEffect(() => {
      const nextScores: Record<string, number> = {};
      const processedFixtures = new Set<string>();
      for (const row of data.matches || []) {
        const fixture = row.fixture;
        const fixtureId = String(fixture.id);
        const score = Number(fixture.home_score || 0) + Number(fixture.away_score || 0);
        const previous = previousScores.current[fixtureId];
        // The cached first paint may be minutes behind. Baseline on the first live snapshot.
        if (!row.live && fixture.data_provider === 'bsd' && previous == null && Date.parse(fixture.kick_off) < Date.now()) continue;
        nextScores[fixtureId] = score;
        if (processedFixtures.has(fixtureId)) continue;
        processedFixtures.add(fixtureId);
        if (previous != null && score < previous) {
          setAlerts(current => current.filter(alert => alert.fixtureId !== fixtureId));
        }
        if (previous != null && score > previous) {
          let scorer = 'Goal scored';
          let minute = row.live?.minute != null ? `${row.live.minute}′` : 'Live';
          const alertId = `${fixtureId}-${score}-${Date.now()}`;
          setAlerts((current) => current.some((alert) => alert.id === alertId) ? current : [...current, {
            id: alertId, fixtureId,
            title: `⚽ ${fixture.home_team} ${fixture.home_score}–${fixture.away_score} ${fixture.away_team}`,
            detail: `${minute} · ${scorer} · ${row.legs ? liveDetail(row) : 'picked by '+row.player_name}`,
          }]);
          // Scorer enrichment must never hold up the scoreboard.
          if (fixture.data_provider === 'bsd') void (async () => { try {
            const detailResponse = await fetch(`/api/live/${fixtureId}?goals=1`, { cache: 'no-store' });
            const matchDetail = await detailResponse.json();
            const goals = (matchDetail.live?.keyEvents || []).filter((event: any) => event.type === 'goal');
            const goal = goals.find((g:any) => g.homeScore === fixture.home_score && g.awayScore === fixture.away_score)
              || (goals.length === score ? goals.at(-1) : null);
            if (goal?.player) scorer = goal.player;
            if (goal?.minute != null) minute = `${goal.minute}${goal.addedTime ? `+${goal.addedTime}` : ''}′`;
            setAlerts(current => current.map(alert => alert.id === alertId ? { ...alert, detail: `${minute} · ${scorer} · ${row.legs ? liveDetail(row) : 'picked by '+row.player_name}` } : alert));
          } catch { /* Keep the score alert if incident detail is briefly unavailable. */ } })();
          window.setTimeout(() => setAlerts((current) => current.filter((alert) => alert.id !== alertId)), 15_000);
        }

      }
      previousScores.current = nextScores;

  }, [data.matches]);

  useEffect(() => {
    const visibility = () => {
      setVisible(!document.hidden);
      if (!document.hidden) {
        setNow(Date.now());
        void load(false);
      }
    };
    document.addEventListener('visibilitychange', visibility);
    setVisible(!document.hidden);
    if (!document.hidden) void load(true, true);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, [load]);

  useEffect(() => {
    if (!visible || !streamIds || typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/live/stream?fixtures=' + streamIds);
    source.onmessage = event => {
      let frame;
      try { frame = JSON.parse(event.data); } catch { return; }
      const received = Date.now();
      lastFrame.current.set(frame.id, received);
      setConnected(true);
      setData((current:any) => applyScoreFrame(current, frame.id, frame.score, received));
    };
    source.onerror = () => {
      setConnected(false);
      lastFrame.current.clear();
      if (!document.hidden && Date.now() - lastPoll.current > 8000) void load();
    };
    return () => {
      source.close();
      lastFrame.current.clear();
      setConnected(false);
    };
  }, [visible, streamIds, load]);

  useEffect(() => {
    if (!visible) return;
    const ids = streamIds ? streamIds.split(',').map(Number) : [];
    const check = () => {
      const time = Date.now();
      setNow(time);
      const missing = ids.filter(id => time - (lastFrame.current.get(id) || 0) > 75000);
      if (time - Math.max(lastPoll.current, lastBootstrap.current) >= 59500) {
        void load();
      } else if (missing.length && time - Math.max(lastPoll.current, lastFallback.current) >= 9500) {
        void load(false, false, missing);
      }
    };
    const fallback = window.setTimeout(check, 3000);
    const timer = window.setInterval(check, 10000);
    return () => {
      window.clearTimeout(fallback);
      window.clearInterval(timer);
    };
  }, [visible, streamIds, load]);

  const active: any[] = [];
  const lost: any[] = [];
  const winning: any[] = [];
  const won: any[] = [];
  for (const row of data.matches) {
    const goals = Number(row.fixture.home_score ?? 0) + Number(row.fixture.away_score ?? 0);
    const finished = isFinishedMatch(row);
    if (goals >= 3) {
      (finished ? won : winning).push(row);
    } else {
      (finished ? lost : active).push(row);
    }
  }
  const markets = new Set<string>();
  const goalProgress = { 'O2.5': 0, BTTS: 0 };
  for (const row of data.matches) {
    const home = Number(row.fixture.home_score ?? 0);
    const away = Number(row.fixture.away_score ?? 0);
    const oversGoals = Math.min(3, home + away);
    const bttsGoals = Number(home > 0) + Number(away > 0);
    if (row.legs) {
      for (const leg of row.legs) {
        markets.add(leg.market);
        if (leg.market === 'O2.5') goalProgress['O2.5'] += oversGoals;
        if (leg.market === 'BTTS') goalProgress.BTTS += bttsGoals;
      }
    } else {
      markets.add('O2.5');
      goalProgress['O2.5'] += oversGoals;
    }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-5 px-0 py-5 pb-24">
      <div className="live-alerts fixed right-3 z-[90] w-[min(24rem,calc(100vw-1.5rem))] space-y-2 overflow-y-auto" aria-live="polite">
        {alerts.map((alert) => <div key={alert.id} className="relative rounded-xl border border-emerald-500/60 bg-slate-900 shadow-2xl transition hover:border-emerald-300 hover:bg-slate-800">
          <Link href={`/live/${alert.fixtureId}`} className="block p-3 pr-10">
            <div className="text-sm font-bold text-white">{alert.title}</div>
            <div className="mt-1 text-xs text-emerald-300">{alert.detail}</div>
            <div className="mt-2 text-[10px] uppercase tracking-wide text-slate-400">Click to open match →</div>
          </Link>
          <button
            type="button"
            onClick={() => setAlerts((current) => current.filter((currentAlert) => currentAlert.id !== alert.id))}
            className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-sm text-slate-400 transition hover:bg-slate-700 hover:text-white"
            aria-label={`Dismiss ${alert.title} notification`}
            title="Dismiss notification"
          >
            ×
          </button>
        </div>)}
      </div>
      <section className="card overflow-hidden">
        <div className="flex items-end justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-white">Live picks</h1>
            {streamIds && <span className="text-xs text-slate-400">{connected ? '● Streaming' : 'Checking scores'}</span>}
            <button
              type="button"
              onClick={() => load(true)}
              disabled={scoresRefreshing}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-600 bg-slate-700/60 text-base text-slate-300 transition hover:text-white disabled:opacity-50"
              aria-label="Refresh live matches now"
              title={data.refreshedAt ? `Last updated ${new Date(data.refreshedAt).toLocaleTimeString('en-GB')}` : 'Refresh live matches now'}
            >
              <span className={scoresRefreshing ? 'animate-spin' : ''}>↻</span>
            </button>
          </div>
        </div>
        <div className="grid grid-flow-col auto-cols-fr gap-4 empty:hidden mt-3">
          {(['O2.5', 'BTTS'] as const).filter(market => markets.has(market)).map(market => {
            const target = goalTargets[market];
            const scored = Math.min(target, goalProgress[market]);
            const needed = target - scored;
            return (
              <div key={market}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-bold text-white">{market}</span>
                  <span className="text-xl font-black text-emerald-400">{scored}<span className="text-sm text-slate-400">/{target}</span></span>
                </div>
                <div className="my-1 h-2 overflow-hidden rounded-full bg-slate-700" role="progressbar" aria-label={`${market} goals`} aria-valuemin={0} aria-valuemax={target} aria-valuenow={scored}>
                  <div className="h-full bg-emerald-400 transition-all" style={{ width: `${scored / target * 100}%` }} />
                </div>
                <p className="text-xs text-slate-300">{needed} {needed === 1 ? 'goal' : 'goals'} needed</p>
              </div>
            );
          })}
        </div>
        {refreshing && <div className="mt-2" role="status" aria-live="polite">
          <div className="flex justify-between gap-2 text-xs text-slate-400"><span>{refreshProgress.message}</span><span>{refreshProgress.percent}%</span></div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-700" role="progressbar" aria-label="Live refresh progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={refreshProgress.percent}>
            <div className="h-full bg-sky-400 transition-all" style={{ width: `${refreshProgress.percent}%` }} />
          </div>
        </div>}
      </section>
      {!loading && data.matches.length > 0 && data.week?.status !== 'completed' && <PendingFines rows={data.matches} />}
      {error && <div className="rounded-xl border border-red-700 bg-red-950/40 p-3 text-sm text-red-200">{error}</div>}
      {loading ? <div className="text-center text-slate-400 py-12">Loading live matches…</div> : data.week?.special_bets?.length ? <SaturdayLive key={data.week.id} week={data.week} rows={data.matches} card={row=><MatchCard row={row}/>}/> : (
        <>
          <section className="space-y-1.5"><h2 className="pb-0.5 text-sm font-bold text-slate-200">In play / waiting ({active.length})</h2>{active.map((row: any) => <MatchCard key={row.id} row={row} />)}</section>
          {lost.length > 0 && <section className="space-y-1.5 pt-2 border-t border-red-900"><h2 className="pb-0.5 text-sm font-bold text-red-400">Lost ({lost.length})</h2>{lost.map((row: any) => <MatchCard key={row.id} row={row} />)}</section>}
          {data.matches.length === 0 && <div className="card text-center text-slate-400 py-10">No picks have been selected for the active round.</div>}
          {winning.length > 0 && <section className="space-y-1.5 pt-2 border-t border-emerald-900"><h2 className="pb-0.5 text-sm font-bold text-emerald-400">Winning ({winning.length})</h2>{winning.map((row: any) => <MatchCard key={row.id} row={row} />)}</section>}
          {won.length > 0 && <section className="space-y-1.5 pt-2 border-t border-emerald-900"><h2 className="pb-0.5 text-sm font-bold text-emerald-400">Won ({won.length})</h2>{won.map((row: any) => <MatchCard key={row.id} row={row} />)}</section>}
        </>
      )}
    </main>
  );
}
