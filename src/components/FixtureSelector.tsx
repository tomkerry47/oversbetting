'use client';

import { useEffect, useState } from 'react';
import { Fixture, PlayerName, PLAYERS, MAX_SELECTIONS_PER_PLAYER } from '@/types';

import { Bet, Choice, Market, choices } from '@/lib/specials';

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

interface FixtureSelectorProps {
  special?: { bet: Bet; save: (data: object) => Promise<void>; busy: boolean };
  fixtures: Fixture[];
  weekId: number;
  existingSelections: Record<string, number[]>;
  onSelectionSubmitted?: () => void;
}

export interface FixtureDetails {
  homeForm: Array<{
    result: 'W' | 'D' | 'L';
    homeScore: number;
    awayScore: number;
    opponent: string;
    opponentPosition?: number | null;
    homeAway: 'H' | 'A';
    date: string;
    competition: string;
  }>;
  awayForm: Array<{
    result: 'W' | 'D' | 'L';
    homeScore: number;
    awayScore: number;
    opponent: string;
    opponentPosition?: number | null;
    homeAway: 'H' | 'A';
    date: string;
    competition: string;
  }>;
  odds: {
    over: string;
    under: string;
  } | null;
  predictedScore?: string | null;
  expectedHomeGoals?: number | null;
  expectedAwayGoals?: number | null;
  expectedTotalGoals?: number | null;
}

// Reuse prediction details when switching markets or opening a saved pick.
const predictions = new WeakMap<Fixture, { expires: number; request: Promise<Partial<FixtureDetails>> }>();
export function predictionFor(fixture: Fixture) {
  const cached = predictions.get(fixture);
  if (cached && cached.expires > Date.now()) return cached.request;
  const request = fetch(`/api/fixtures/bsd-insights?fixtureId=${fixture.id}`, {cache: 'no-store'})
    .then(response => response.ok ? response.json() : {})
    .catch(() => ({}));
  predictions.set(fixture, {expires: Date.now()+300000, request});
  return request;
}

function RecentFormBadge({fixture, market}: {fixture:Fixture; market:Market}) {
  const home=formStats(fixture.home_form,true);
  const away=formStats(fixture.away_form,false);
  const count=home.games.length+away.games.length;
  if (!home.games.length || !away.games.length) return null;
  const text=market==='BTTS'
    ? `${Math.round(100*(home.both+away.both)/count)}% recent BTTS`
    : `Recent wins · H ${home.count('W')}/${home.games.length} · A ${away.count('W')}/${away.games.length}`;
  return <span className="inline-flex items-center rounded-md bg-violet-500/15 border border-violet-400/40 px-1.5 py-0.5 text-[10px] text-violet-200">{text}</span>;
}

export function FixtureInsights({ fixture, details, market }: { fixture: Fixture; details: FixtureDetails; market?: Market }) {
  const recentMatches = [...details.homeForm, ...details.awayForm];
  const recentAverageGoals = recentMatches.length > 0
    ? recentMatches.reduce((total, match) => total + match.homeScore + match.awayScore, 0) / recentMatches.length
    : null;
  const recentOver25 = recentMatches.length > 0
    ? recentMatches.filter((match) => match.homeScore + match.awayScore >= 3).length / recentMatches.length * 100
    : null;

  return <>
    {fixture.data_provider === 'bsd' && <>
      <h4 className="mb-2 text-xs font-bold text-white">Prediction</h4>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-2 text-center">
          <div className="text-[9px] uppercase tracking-wide text-violet-300">Predicted score</div>
          <div className="mt-1 text-lg font-black text-white">{details.predictedScore || '–'}</div>
        </div>
        <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-2 text-center">
          <div className="text-[9px] uppercase tracking-wide text-violet-300">Expected total goals</div>
          <div className="mt-1 text-lg font-black text-white">{details.expectedTotalGoals?.toFixed(2) ?? '–'}</div>
          {details.expectedHomeGoals != null && details.expectedAwayGoals != null && <div className="text-[9px] text-slate-400">{details.expectedHomeGoals.toFixed(2)} + {details.expectedAwayGoals.toFixed(2)}</div>}
        </div>
      </div>
      {!market && <>
      <h4 className="mb-2 text-xs font-bold text-white">⚽ Recent goal trend</h4>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-2 text-center"><div className="text-[9px] uppercase tracking-wide text-slate-400">Average total goals</div><div className="mt-1 text-base font-bold text-white">{recentAverageGoals?.toFixed(2) ?? '–'}</div></div>
        <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-2 text-center"><div className="text-[9px] uppercase tracking-wide text-slate-400">Recent Over 2.5</div><div className="mt-1 text-base font-bold text-white">{recentOver25 != null ? `${Math.round(recentOver25)}%` : '–'}</div><div className="text-[9px] text-slate-500">Last {recentMatches.length} combined</div></div>
      </div>
      </>}
    </>}
    <h4 className="mb-2 text-xs font-bold text-white">📊 Form {market ? '· '+market : '(Last 5)'}</h4>
    <div className="grid grid-cols-2 gap-2">
      {([
        { team: fixture.home_team, position: fixture.home_team_position, form: details.homeForm },
        { team: fixture.away_team, position: fixture.away_team_position, form: details.awayForm },
      ] as const).map(({ team, position, form }) => (
        <div key={team} className="min-w-0 rounded-lg border border-slate-700 bg-slate-800/40 p-2">
          <div className="mb-1 truncate text-[10px] font-semibold text-slate-300">
            {team}{position ? ` (#${position})` : ''}
          </div>
          {market && <FormSummary form={form} home={team===fixture.home_team} market={market}/>}
          <div className="mb-1 flex flex-wrap gap-1">
            {form.slice(0,market?10:5).map((match, idx) => <div key={idx} className={`flex h-5 w-5 items-center justify-center rounded text-[9px] font-bold text-white ${match.result === 'W' ? 'bg-emerald-500' : match.result === 'D' ? 'bg-slate-500' : 'bg-red-500'}`}>{match.result}</div>)}
          </div>
          <div className="space-y-0.5">
            {form.slice(0,market?10:5).map((match, idx) => <div key={idx} className="truncate text-[9px] text-slate-400">{match.homeAway === 'H' ? 'vs' : '@'} {match.opponent}: {match.homeScore}-{match.awayScore}</div>)}
          </div>
        </div>
      ))}
    </div>
  </>;
}

function FormSummary({form,home,market}:{form:Form;home:boolean;market:Market}) {
  const {games,both,venue,scored,conceded,count}=formStats(form,home);
  const n=games.length;
  if (!n) return <p className="text-xs text-slate-400">No recent scores</p>;
  const btts=market==='BTTS';
  const hits=venue.filter(g=>btts?g.homeScore*g.awayScore>0:g.result==='W').length;
  return <div className="text-[10px] text-slate-400 mb-2">
    <div className="text-emerald-300">{btts?'BTTS '+both+'/'+n:count('W')+'W '+count('D')+'D '+count('L')+'L'}</div>
    <div>{home?'Home':'Away'} {btts?'BTTS':'wins'} {venue.length?hits+'/'+venue.length:'–'}</div>
    <div>Scored {scored}/{n} · Conceded {conceded}/{n}</div>
  </div>;
}

export default function FixtureSelector({
  special,
  fixtures,
  weekId,
  existingSelections,
  onSelectionSubmitted,
}: FixtureSelectorProps) {
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerName | null>(null);
  const [selectedFixtures, setSelectedFixtures] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [expandedFixture, setExpandedFixture] = useState<number | null>(null);
  const [fixtureDetails, setFixtureDetails] = useState<Record<number, FixtureDetails>>({});

  useEffect(() => {
    setSelectedPlayer(null);
    setSelectedFixtures([]);
    setSubmitting(false);
    setError(null);
    setSuccess(null);
    setExpandedFixture(null);
    setFixtureDetails({});
  }, [weekId]);

  useEffect(() => {
    setExpandedFixture(null);
    setFixtureDetails({});
  }, [fixtures]);

  const formatKickoffTime = (isoDate: string): string => {
    const date = new Date(isoDate);
    return date.toLocaleTimeString('en-GB', {
      timeZone: 'Europe/London',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };

  const getOddsTone = (oddsRaw: string) => {
    const value = parseFloat(oddsRaw);
    if (Number.isNaN(value)) {
      return 'bg-slate-700/70 text-slate-300 border border-slate-600';
    }
    if (value > 2) {
      return 'bg-red-900/60 text-red-200 border border-red-700/70';
    }
    if (value < 1.5) {
      return 'bg-emerald-900/60 text-emerald-200 border border-emerald-700/70';
    }
    return 'bg-amber-900/60 text-amber-200 border border-amber-700/70';
  };

  const market = special?.bet.market as Market | undefined;
  const [draft,setDraft] = useState<Record<number,{choice?:Choice;price:number|null}>>({});
  const [query, search] = useState('');
  const [sort, setSort] = useState('');
  const score = (f: Fixture) => {
    const h = formStats(f.home_form, true),
      a = formStats(f.away_form, false);
    if (sort === 'BTTS') return (h.both + a.both) / (h.games.length + a.games.length || 1);
    if (sort === 'Draw') return (h.count('D') + a.count('D')) / (h.games.length + a.games.length || 1);
    const team = sort === 'Home' ? h : a;
    return team.count('W') / (team.games.length || 1);
  };
  const available = fixtures.filter(f=>!query || (f.home_team+' '+f.away_team+' '+f.league_name).toLowerCase().includes(query.toLowerCase()));
  if (sort) available.sort((a,b)=>score(b)-score(a));
  const ready = selectedFixtures.length === MAX_SELECTIONS_PER_PLAYER &&
    (!market || selectedFixtures.every(id=>draft[id]?.choice));

  // Group fixtures by league
  const groupedFixtures = available.reduce<Record<string, Fixture[]>>((acc, f) => {
    if (!acc[f.league_name]) acc[f.league_name] = [];
    acc[f.league_name].push(f);
    return acc;
  }, {});

  // Initialize collapsed state with all leagues collapsed by default
  const [collapsedLeagues, setCollapsedLeagues] = useState<Record<string, boolean>>(() => {
    const initialState: Record<string, boolean> = {};
    Object.keys(groupedFixtures).forEach(league => {
      initialState[league] = true;
    });
    return initialState;
  });

  // Define league order (by league ID mapping)
  const leagueOrder: Record<string, number> = {
    'FA Cup': 1,
    'Scottish Cup': 2,
    'Premier League': 3,
    'Championship': 4,
    'League One': 5,
    'League Two': 6,
    'National League': 7,
    'Scottish Premiership': 8,
    'Scottish Championship': 9,
    'Scottish League Two': 10,
    'Scottish League One': 11,
  };

  // Sort leagues by defined order
  const sortedLeagues = Object.entries(groupedFixtures).sort(([leagueA], [leagueB]) => {
    const orderA = leagueOrder[leagueA] ?? 999;
    const orderB = leagueOrder[leagueB] ?? 999;
    return orderA - orderB;
  });

  const toggleLeague = (league: string) => {
    setCollapsedLeagues(prev => ({
      ...prev,
      [league]: !prev[league]
    }));
  };

  const convertOddsToDecimal = (odds: string): string => {
    if (!odds || odds === 'N/A') return odds;
    if (odds.includes('.')) return odds;
    if (odds.includes('/')) {
      const parts = odds.split('/');
      const numerator = parseFloat(parts[0]);
      const denominator = parseFloat(parts[1]);
      if (!isNaN(numerator) && !isNaN(denominator) && denominator !== 0) {
        return ((numerator / denominator) + 1).toFixed(2);
      }
    }
    return odds;
  };

  const loadFixtureDetails = async (fixture: Fixture): Promise<FixtureDetails | null> => {
    if (market && (!fixture.home_team_id || !fixture.away_team_id || !fixture.home_form || !fixture.away_form)) {
      const details = {homeForm:fixture.home_form||[],awayForm:fixture.away_form||[],odds:null};
      setFixtureDetails(prev=>({...prev,[fixture.id]:details}));
      return details;
    }
    if (!fixture.home_team_id || !fixture.away_team_id) {
      console.error('Missing team IDs for fixture');
      return null;
    }

    if (fixtureDetails[fixture.id]) {
      return fixtureDetails[fixture.id];
    }

    // Use cached form/odds from fixtures table when available. BSD prediction
    // detail is fetched on expansion because it can change after the schedule.
    if (fixture.home_form && fixture.away_form) {
      const details: FixtureDetails = {
        homeForm: fixture.home_form || [],
        awayForm: fixture.away_form || [],
        odds: fixture.odds_over_25 || fixture.odds_under_25 ? {
          over: convertOddsToDecimal(fixture.odds_over_25 || 'N/A'),
          under: convertOddsToDecimal(fixture.odds_under_25 || 'N/A'),
        } : null,
      };
      if (fixture.data_provider === 'bsd') {
        Object.assign(details, await predictionFor(fixture));
      }
      setFixtureDetails(prev => ({ ...prev, [fixture.id]: details }));
      return details;
    }

    try {
      const res = await fetch(
        `/api/test/fixture-details?fixtureId=${fixture.api_fixture_id}&homeTeamId=${fixture.home_team_id}&awayTeamId=${fixture.away_team_id}&leagueId=${fixture.league_id}`
      );
      const data = await res.json();

      if (res.ok) {
        if (data.odds) {
          data.odds = {
            over: convertOddsToDecimal(data.odds.over),
            under: convertOddsToDecimal(data.odds.under),
          };
        }
        setFixtureDetails(prev => ({ ...prev, [fixture.id]: data }));
        return data;
      }
    } catch (err) {
      console.error('Error fetching fixture details:', err);
    }
    return null;
  };

  const fetchFixtureDetails = async (fixture: Fixture) => {
    if (expandedFixture === fixture.id) {
      setExpandedFixture(null);
      return;
    }
    const details = await loadFixtureDetails(fixture);
    if (details) setExpandedFixture(fixture.id);
  };

  const handleFixtureToggle = (fixtureId: number) => {
    const pickedBy = fixturePickedByPlayers[fixtureId] || [];
    const pickedByOtherPlayers = pickedBy.filter((name) => name !== selectedPlayer);
    if (pickedByOtherPlayers.length > 0 && !selectedFixtures.includes(fixtureId)) {
      setError(`That fixture is already picked by ${pickedByOtherPlayers.join(', ')}`);
      return;
    }

    if (market && !selectedFixtures.includes(fixtureId)) {
      const choice = market === 'BTTS' ? 'Yes' : undefined;
      const fixture = fixtures.find(f=>f.id===fixtureId);
      setDraft(prev=>({...prev,[fixtureId]:{choice,price:choice?fixture?.special_prices?.[choice]??null:null}}));
    }
    setSelectedFixtures((prev) => {
      if (prev.includes(fixtureId)) {
        return prev.filter((id) => id !== fixtureId);
      }
      if (prev.length >= MAX_SELECTIONS_PER_PLAYER) {
        return prev;
      }
      return [...prev, fixtureId];
    });
    setError(null);
  };

  const handleSubmit = async () => {
    if (!selectedPlayer) {
      setError('Select a player first');
      return;
    }
    if (selectedFixtures.length !== MAX_SELECTIONS_PER_PLAYER) {
      setError(`Select exactly ${MAX_SELECTIONS_PER_PLAYER} fixtures`);
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      if (special) {
        if (ready) await special.save({action:'save', player:selectedPlayer, picks:selectedFixtures.map(id=>({id,...draft[id]}))});
        return;
      }
      const res = await fetch('/api/selections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          player_name: selectedPlayer,
          fixture_ids: selectedFixtures,
          week_id: weekId,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Failed to submit selections');
        return;
      }

      setSuccess(`${selectedPlayer}'s picks submitted! ✅`);
      setSelectedPlayer(null);
      setSelectedFixtures([]);
      onSelectionSubmitted?.();

      setTimeout(() => setSuccess(null), 3000);
    } catch (err) {
      setError('Network error, please try again');
    } finally {
      setSubmitting(false);
    }
  };

  const playerHasSelected = (player: PlayerName) => {
    return (existingSelections[player] || []).length > 0;
  };

  const fixturePickedByPlayers = PLAYERS.reduce<Record<number, PlayerName[]>>((acc, player) => {
    const picked = existingSelections[player] || [];
    picked.forEach((fixtureId) => {
      if (!acc[fixtureId]) acc[fixtureId] = [];
      acc[fixtureId].push(player);
    });
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      {/* Player Selection */}
      <div className="card">
        <h3 className="text-base font-semibold text-white mb-3">Who&apos;s picking?</h3>
        <div className="grid grid-cols-2 gap-2">
          {PLAYERS.map((player) => {
            const hasSelected = playerHasSelected(player);
            const isActive = selectedPlayer === player;

            return (
              <button
                key={player}
                onClick={() => {
                  setSelectedPlayer(player);
                  if (special) setDraft(Object.fromEntries(special.bet.picks.filter(p=>p.player===player).map(p=>[p.id,{choice:p.choice,price:p.price}])));
                  setSelectedFixtures([...(existingSelections[player] || [])]);
                  setError(null);
                }}
                className={`py-4 px-3 rounded-xl border-2 transition-all font-semibold text-center active:scale-[0.97] ${
                  isActive
                    ? 'border-emerald-500 bg-emerald-900/40 text-emerald-400'
                    : hasSelected
                    ? 'border-slate-600 bg-slate-700/50 text-slate-300'
                    : 'border-slate-600 bg-slate-800 text-white'
                }`}
              >
                <div className="text-base">{player}</div>
                {hasSelected && (
                  <div className="text-xs text-emerald-400 mt-1">✅ Picked</div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Fixture Selection */}
      {selectedPlayer && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-base font-semibold text-white">
              {selectedPlayer}&apos;s Picks
              <span className="text-xs text-slate-400 ml-1">
                ({selectedFixtures.length}/{MAX_SELECTIONS_PER_PLAYER})
              </span>
            </h3>
            {playerHasSelected(selectedPlayer) && (
              <span className="text-[10px] text-amber-400">
                ⚠️ Replaces picks
              </span>
            )}
          </div>

          {market && <div className="mb-3 space-y-2 text-xs text-slate-400">
            <div className="flex gap-2">
              <input className="min-w-0 flex-1 bg-slate-900 border border-slate-700 rounded-lg p-2" value={query} onChange={e=>{search(e.target.value);setCollapsedLeagues(Object.fromEntries(fixtures.map(f=>[f.league_name,false])))}} placeholder="Team or league"/>
              <select className="bg-slate-900 border border-slate-700 rounded-lg p-2" value={sort} onChange={e=>{setSort(e.target.value);setCollapsedLeagues(Object.fromEntries(fixtures.map(f=>[f.league_name,false])))}}>
                <option value="">League</option>
                {(market==='BTTS'?['BTTS']:['Home','Draw','Away']).map(k=><option key={k} value={k}>{k} rate ↓</option>)}
              </select>
            </div>
            <p>{market==='BTTS'?'Both teams to score · Yes':'Select a match, then choose Home, Draw or Away.'} Use Refresh BSD for latest prices.</p>
            {playerHasSelected(selectedPlayer)&&<button className="text-rose-300" disabled={special?.busy} onClick={()=>{if(confirm('Clear both saved picks for '+selectedPlayer+'?'))special?.save({action:'clear',player:selectedPlayer})}}>Clear saved picks</button>}
          </div>}

          {sortedLeagues.map(([league, leagueFixtures]) => {
            const isCollapsed = collapsedLeagues[league] ?? true;
            const starCount = market ? 0 : leagueFixtures.filter((fixture) => fixture.is_star_pick).length;

            return (
              <div key={league} className="mb-3">
                <button
                  onClick={() => toggleLeague(league)}
                  className="w-full text-left"
                >
                  <h4 className="text-xs font-medium text-emerald-400 mb-2 flex items-center gap-1.5">
                    <span className={`transition-transform ${isCollapsed ? '' : 'rotate-90'}`}>▶</span>
                    <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full"></span>
                    {league} ({leagueFixtures.length})
                    {starCount > 0 && (
                      <span className="inline-flex items-center rounded-md bg-amber-500/20 border border-amber-400/60 px-1 py-0.5 text-[10px] text-amber-300">
                        ⭐ {starCount}
                      </span>
                    )}
                  </h4>
                </button>

                {!isCollapsed && (
                  <div className="space-y-1.5">{leagueFixtures.map((fixture) => {
                      const isSelected = selectedFixtures.includes(fixture.id);
                      const pickedBy = fixturePickedByPlayers[fixture.id] || [];
                      const pickedByOtherPlayers = pickedBy.filter((name) => name !== selectedPlayer);
                      const isPickedByOther = pickedByOtherPlayers.length > 0;
                      const isFull =
                        selectedFixtures.length >= MAX_SELECTIONS_PER_PLAYER &&
                        !isSelected;
                      const isLocked = isPickedByOther && !isSelected;
                      const isExpanded = expandedFixture === fixture.id;
                      const details = fixtureDetails[fixture.id];
                      return (
                        <div key={fixture.id} className="relative">
                          <button
                            onClick={() => handleFixtureToggle(fixture.id)}
                            aria-pressed={isSelected}
                            disabled={isFull || isLocked}
                            className={`w-full text-left p-3.5 border transition-all fixture-selectable
                              ${
                                isSelected
                                  ? 'fixture-selected border-emerald-500'
                                  : isLocked
                                  ? 'border-slate-700 bg-slate-800/50 opacity-45 cursor-not-allowed'
                                  : isFull
                                  ? 'border-slate-700 bg-slate-800/50 opacity-40 cursor-not-allowed'
                                  : 'border-slate-700 bg-slate-800/50'
                              }
                              ${isExpanded ? 'rounded-t-xl border-b-0' : 'rounded-xl'}`}
                          >
                            <div className="flex items-start gap-3 pr-9">
                              <div
                                className={`w-6 h-6 rounded-md border-2 flex-shrink-0 flex items-center justify-center text-xs
                                  ${
                                    isSelected
                                      ? 'border-emerald-500 bg-emerald-500 text-white'
                                      : 'border-slate-500'
                                  }`}
                              >
                                {isSelected && '✓'}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="w-full min-w-0">
                                  <div className="text-sm font-medium text-white whitespace-normal break-words leading-snug">
                                    {fixture.home_team}
                                    {fixture.home_team_position && <span className="ml-1 text-[10px] font-normal text-slate-400">#{fixture.home_team_position}</span>}
                                    <span className="text-slate-500 text-xs mx-1">vs</span>
                                    {fixture.away_team}
                                    {fixture.away_team_position && <span className="ml-1 text-[10px] font-normal text-slate-400">#{fixture.away_team_position}</span>}
                                  </div>
                                  <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5 whitespace-nowrap">
                                    <span className="inline-flex items-center rounded-md bg-slate-700/60 border border-slate-600 px-1.5 py-0.5 text-[10px] text-slate-200">
                                      KO {formatKickoffTime(fixture.kick_off)}
                                    </span>
                                    {market ? choices(market).map(c=>{
                                      const price=fixture.special_prices?.[c]?.toFixed(2) || '–';
                                      return <span key={c} className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${getOddsTone(price)}`}>{c==='Yes'?'BTTS':c} {price}</span>
                                    }) : (() => {
                                      const over = convertOddsToDecimal(fixture.odds_over_25 || 'N/A');
                                      const under = convertOddsToDecimal(fixture.odds_under_25 || 'N/A');
                                      return (
                                        <>
                                          <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${getOddsTone(over)}`}>
                                            O {over}
                                          </span>
                                          <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${getOddsTone(under)}`}>
                                            U {under}
                                          </span>
                                        </>
                                      );
                                    })()}
                                    {market && <RecentFormBadge fixture={fixture} market={market}/>}
                                    {!market && fixture.data_provider === 'bsd' && fixture.over_25_prediction != null && (
                                      <span className="inline-flex items-center rounded-md bg-violet-500/15 border border-violet-400/40 px-1.5 py-0.5 text-[10px] text-violet-200">
                                        {Math.round(fixture.over_25_prediction)}% O2.5
                                      </span>
                                    )}
                                    {!market && fixture.is_star_pick && (
                                      <span
                                        className="inline-flex items-center rounded-md bg-amber-500/20 border border-amber-400/60 px-1.5 py-0.5 text-[10px] text-amber-300"
                                        title={fixture.star_rank ? `Star pick #${fixture.star_rank}` : 'Star pick'}
                                      >
                                        ⭐
                                      </span>
                                    )}
                                  </div>
                                </div>
                                {isPickedByOther && (
                                  <div className="mt-1 text-[10px] text-amber-400">
                                    Picked by {pickedByOtherPlayers.join(', ')}
                                  </div>
                                )}
                              </div>
                            </div>
                          </button>
                              {(market || (fixture.home_team_id && fixture.away_team_id)) && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    fetchFixtureDetails(fixture);
                                  }}
                                  aria-label={`Toggle insights for ${fixture.home_team} v ${fixture.away_team}`}
                                  className="absolute top-3 right-3 text-blue-400 text-xs hover:text-blue-300 px-2 py-1 rounded bg-slate-700/50"
                                >
                                  {isExpanded ? '▲' : '▼'}
                                </button>
                              )}
                          {market && isSelected && <div className="space-y-2 rounded-xl border border-emerald-500/40 bg-slate-900 p-2 text-xs">
                            {market==='Result'&&<div className="grid grid-cols-3 gap-1">
                              {choices(market).map(c=><button key={c} aria-pressed={draft[fixture.id]?.choice===c}
                                onClick={()=>setDraft(prev=>({...prev,[fixture.id]:{choice:c,price:fixture.special_prices?.[c]??null}}))}
                                className={`rounded-lg py-2 font-semibold ${draft[fixture.id]?.choice===c?'bg-emerald-500 text-white':'bg-slate-700 text-slate-200'}`}>{c}</button>)}
                            </div>}
                            {draft[fixture.id]?.choice && <label className="flex justify-between items-center px-1 text-slate-300">{market==='BTTS'?'BTTS Yes':draft[fixture.id].choice} · Decimal odds
                              <input type="number" step="0.01" min="1.01" placeholder="Odds" className="w-20 bg-slate-800 rounded p-2" value={draft[fixture.id]?.price??''}
                                onChange={e=>{const price=e.target.value?Number(e.target.value):null;setDraft(prev=>({...prev,[fixture.id]:{...prev[fixture.id],price}}))}}/>
                            </label>}
                          </div>}

                          {isExpanded && details && (
                            <div className="bg-slate-900 border border-slate-700 border-t-0 rounded-b-xl p-3">
                              <FixtureInsights fixture={fixture} details={details} market={market} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {fixtures.length === 0 && (
            <p className="text-slate-400 text-center py-8">
              No 15:00 fixtures found for this Saturday. Try refreshing.
            </p>
          )}
        </div>
      )}

      {/* Submit */}
      {selectedPlayer && selectedFixtures.length > 0 && (
        <div className={`card sticky bottom-20 z-10 transition-all ${
          ready
            ? 'bg-gradient-to-r from-emerald-900 to-emerald-800 border-2 border-emerald-500 shadow-lg shadow-emerald-500/50'
            : ''
        }`}>
          <p className={`font-medium text-sm text-center mb-1 ${
            ready
              ? 'text-emerald-100 text-base'
              : 'text-white'
          }`}>
            {selectedFixtures.length}/{MAX_SELECTIONS_PER_PLAYER} selected
            {ready
              ? ' — Ready to submit! ✅'
              : selectedFixtures.length===MAX_SELECTIONS_PER_PLAYER ? ' — Choose both results' : ` — Pick ${MAX_SELECTIONS_PER_PLAYER - selectedFixtures.length} more`}
          </p>
          <button
            onClick={handleSubmit}
            disabled={
              submitting ||
              special?.busy || !ready
            }
            className={`w-full text-base py-4 rounded-xl font-bold transition-all ${
              ready
                ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-lg animate-pulse'
                : 'btn-primary'
            }`}
          >
            {submitting ? 'Submitting...' : `Submit ${selectedPlayer}'s Picks 🎯`}
          </button>
        </div>
      )}

      {/* Messages */}
      {error && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-400 p-3 rounded-xl text-sm">
          ❌ {error}
        </div>
      )}
      {success && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 p-3 rounded-xl text-sm">
          {success}
        </div>
      )}

    </div>
  );
}
