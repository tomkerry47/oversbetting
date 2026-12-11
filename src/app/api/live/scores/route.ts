import {withSpecials} from '@/lib/special-fixtures';
import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { fetchBsdRealtimeScores } from '@/lib/bsd-api';
import { getActiveRoundWindow, getRoundResultsAvailableAt } from '@/lib/utils';

export const dynamic = 'force-dynamic';
const LIVE_ROUND_RETENTION_MS = 12 * 60 * 60 * 1000;

function shortStatus(value: unknown) {
  const status = String(value || '').toLowerCase().replaceAll('_', '');
  if (['finished', 'ft', 'ended'].includes(status)) return 'FT';
  if (['halftime', 'ht'].includes(status)) return 'HT';
  if (['inprogress', 'live', '1sthalf', '2ndhalf', 'halftime', 'extratime', 'penalties', 'paused'].includes(status)) return 'LIVE';
  if (['postponed', 'cancelled', 'canceled'].includes(status)) return 'PST';
  return 'NS';
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const cached = params.has('cached');
  const check = params.get('check')?.split(',').map(Number);
  try {
    const { startDate, endDate } = getActiveRoundWindow(8, 2);
    const { data: candidateWeeks, error: weekError } = await supabase
      .from('weeks')
      .select('*')
      .gte('target_date', startDate)
      .lte('target_date', endDate)
      .order('target_date', { ascending: true })
      .order('target_kickoff_time', { ascending: true });
    if (weekError) throw weekError;
    if (!candidateWeeks?.length) return NextResponse.json({ matches: [], goals: 0, target: 24 });

    const { data: selections, error } = await supabase
      .from('selections')
      .select('*, fixture:fixtures(*)')
      .in('week_id', candidateWeeks.map((candidate: any) => candidate.id))
      .order('created_at');
    if (error) throw error;

    const selectedWeekIds = new Set((selections || []).map((selection: any) => selection.week_id));
    const now = Date.now();
    const visibleWeeks = candidateWeeks.filter((candidate: any) =>
      now < getRoundResultsAvailableAt(candidate.target_date, candidate.target_kickoff_time).getTime() + LIVE_ROUND_RETENTION_MS
    );
    const week = visibleWeeks.find((candidate: any) => selectedWeekIds.has(candidate.id) || candidate.special_bets?.some((b:any)=>b.picks.length)) || visibleWeeks[0];
    const baseSelections = week
      ? (selections || []).filter((selection: any) => selection.week_id === week.id)
      : [];

    const weekSelections = await withSpecials(week, baseSelections);
    const eventIds = weekSelections
      .map((selection: any) => selection.fixture)
      .filter((fixture: any) => {
        if (check && !check.includes(fixture?.id)) return false;
        if (fixture?.data_provider !== 'bsd' || !fixture.bsd_event_id || fixture.match_status === 'FT') return false;
        const elapsed = now - new Date(fixture.kick_off).getTime();
        return elapsed >= -15 * 60 * 1000 && elapsed <= 4 * 60 * 60 * 1000;
      })
      .map((fixture: any) => Number(fixture.bsd_event_id));
    const liveByEventId: Record<number, any> = cached ? {} : await fetchBsdRealtimeScores(eventIds);
    const fixtureUpdates = new Map<number, Record<string, any>>();

    const matches = weekSelections.map((selection: any) => {
      const fixture = selection.fixture;
      let live = fixture?.bsd_event_id ? liveByEventId[Number(fixture.bsd_event_id)] || null : null;
      if (live && fixture?.match_status === 'FT') live = { ...live, status: 'finished' };
      if (live) {
        const homeScore = live.homeScore ?? fixture?.home_score ?? 0;
        const awayScore = live.awayScore ?? fixture?.away_score ?? 0;
        const matchStatus = fixture?.match_status === 'FT' ? 'FT' : shortStatus(live.status);
        if (
          Number(fixture?.home_score ?? 0) !== Number(homeScore) ||
          Number(fixture?.away_score ?? 0) !== Number(awayScore) ||
          fixture?.match_status !== matchStatus
        ) {
          fixtureUpdates.set(fixture.id, {
            home_score: homeScore,
            away_score: awayScore,
            match_status: matchStatus,
            live_updated_at: new Date().toISOString(),
          });
        }
      }
      return {
        ...selection,
        fixture: {
          ...fixture,
          home_form: undefined, away_form: undefined,
          home_score: live?.homeScore ?? fixture?.home_score ?? 0,
          away_score: live?.awayScore ?? fixture?.away_score ?? 0,
        },
        live,
      };
    });
    await Promise.all(Array.from(fixtureUpdates.entries()).map(async ([fixtureId, update]) => {
      const { error: updateError } = await supabase.from('fixtures').update(update).eq('id', fixtureId);
      if (updateError) console.error(`[Live scores] Failed to persist fixture ${fixtureId}:`, updateError.message);
    }));
    const goals = matches.reduce((sum: number, row: any) =>
      sum + Math.min(3, Number(row.fixture?.home_score || 0) + Number(row.fixture?.away_score || 0)), 0);

    return NextResponse.json({ week: week || null, matches, goals, target: 24, scoreOnly: true, refreshedAt: new Date().toISOString() });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Unable to refresh live scores' }, { status: 500 });
  }
}
