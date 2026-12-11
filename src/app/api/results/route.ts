import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { fetchFixtureResults } from '@/lib/football-api';
import {withSpecials} from '@/lib/special-fixtures';
import { GOAL_THRESHOLD } from '@/types';
import { isMissingWeekColumnError, normalizeWeek } from '@/lib/week-compat';
import { bsdMatchStatsSnapshot, fetchBsdMatch, hasBsdMatchStats } from '@/lib/bsd-api';
import { mapConcurrent } from '@/lib/bsd-refresh';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * POST /api/results - Check results for the current week's selections.
 * Fetches latest scores from the API and updates selections + calculates fines.
 */
export async function POST(request: NextRequest) {
  try {
    // Try to get week_id from request body first (for History page re-checks)
    let weekId: number | null = null;
    try {
      const body = await request.json();
      if (body.week_id !== undefined && body.week_id !== null) {
        weekId = Number(body.week_id);
        if (!Number.isInteger(weekId) || weekId <= 0) return NextResponse.json({ error: 'Invalid week id' }, { status: 400 });
      }
    } catch {
      // No body, will use active week
    }

    let week;
    if (weekId) {
      // Specific week requested
      const { data } = await supabase
        .from('weeks')
        .select('*')
        .eq('id', weekId)
        .single();
      week = data;
    } else {
      // Get active week
      try {
        const response = await supabase
          .from('weeks')
          .select('*')
          .eq('status', 'active')
          .order('target_date', { ascending: false })
          .order('target_kickoff_time', { ascending: false })
          .limit(1)
          .single();
        if (response.error) throw response.error;
        week = response.data;
      } catch (error) {
        if (isMissingWeekColumnError(error)) {
          const fallback = await supabase
            .from('weeks')
            .select('*')
            .eq('status', 'active')
            .order('saturday_date', { ascending: false })
            .limit(1)
            .single();
          if (fallback.error) throw fallback.error;
          week = fallback.data;
        } else {
          throw error;
        }
      }
    }

    week = normalizeWeek(week);

    if (!week) {
      return NextResponse.json({ error: 'No week found' }, { status: 404 });
    }

    console.log(`[Results] Checking results for week ${week.id} (${week.target_date} ${week.target_kickoff_time})`);

    // Only fetch results for selected fixtures. A week can contain dozens of
    // candidates, but result processing only needs the eight actual picks.
    const { data: initialSelections, error: selectionError } = await supabase
      .from('selections')
      .select('*, fixture:fixtures(*)')
      .eq('week_id', week.id);
    if (selectionError) throw selectionError;
    const fixtures = Array.from(new Map(
      (await withSpecials(week,initialSelections || []))
        .map((selection: any) => selection.fixture)
        .filter(Boolean)
        .map((fixture: any) => [fixture.id, fixture])
    ).values()) as any[];

    if (!fixtures || fixtures.length === 0) {
      return NextResponse.json({ error: 'No fixtures found for this week' }, { status: 404 });
    }

    console.log(`[Results] Found ${fixtures.length} fixtures for week ${week.id}`);

    // Fetch latest results from API
    const sofaFixtures = fixtures.filter((f) => f.data_provider !== 'bsd');
    const bsdFixtures = fixtures.filter((f) => f.data_provider === 'bsd' && f.bsd_event_id);
    const apiFixtureIds = sofaFixtures.map((f) => f.provider_fixture_id || f.api_fixture_id);
    console.log(`[Results] Fetching results for fixture IDs:`, apiFixtureIds);
    
    const warnings: string[] = [];
    const apiResults = await fetchFixtureResults(apiFixtureIds, true);
    for (const id of apiFixtureIds) if (!apiResults.some(r => r.fixture.id === id)) warnings.push(`SofaScore ${id} unavailable`);
    console.log(`[Results] API returned ${apiResults.length} results`);

    // Update fixture scores in DB
    for (const result of apiResults) {
      console.log(`[Results] Updating fixture ${result.fixture.id}: ${result.teams.home.name} ${result.goals.home} - ${result.goals.away} ${result.teams.away.name} (${result.fixture.status.short})`);
      
      const { error: updateError } = await supabase
        .from('fixtures')
        .update({
          home_score: result.goals.home,
          away_score: result.goals.away,
          match_status: result.fixture.status.short,
        })
        .eq('id', sofaFixtures.find(f => (f.provider_fixture_id || f.api_fixture_id) === result.fixture.id)!.id);
      
      if (updateError) {
        throw updateError;
      }
    }

    await mapConcurrent(bsdFixtures, async (fixture) => {
      try {
        const live = await fetchBsdMatch(fixture.bsd_event_id);
        const rawStatus = String(live.status || '').toLowerCase().replaceAll('_', '');
        const status = ['finished', 'ft', 'ended'].includes(rawStatus)
          ? 'FT' : ['postponed', 'cancelled', 'canceled', 'abandoned', 'pst'].includes(rawStatus) ? 'PST' : ['inprogress', 'live', '1sthalf', '2ndhalf', 'halftime', 'extratime', 'penalties', 'paused'].includes(rawStatus) ? 'LIVE' : 'NS';
        const stats = bsdMatchStatsSnapshot(live);
        const update: Record<string, any> = {
          home_score: live.homeScore, away_score: live.awayScore,
          match_status: status, live_updated_at: new Date().toISOString(),
        };
        if (hasBsdMatchStats(stats)) {
          update.final_stats = stats;
          update.stats_updated_at = new Date().toISOString();
        }
        const updated = await supabase.from('fixtures').update(update).eq('id', fixture.id);
        if (updated.error && update.final_stats) {
          delete update.final_stats;
          delete update.stats_updated_at;
          const fallback = await supabase.from('fixtures').update(update).eq('id', fixture.id);
          if (fallback.error) throw fallback.error;
        } else if (updated.error) {
          throw updated.error;
        }
      } catch (error) {
        warnings.push(`BSD ${fixture.bsd_event_id} unavailable`);
        console.error(`[Results] BSD fixture ${fixture.bsd_event_id} failed`, error);
      }
    });

    // Get all selections for the week
    const { data: selections, error: selectionsError } = await supabase
      .from('selections')
      .select('*, fixture:fixtures(*)')
      .eq('week_id', week.id);
    if (selectionsError) throw selectionsError;

    if (!selections) {
      return NextResponse.json({ error: 'No selections found' }, { status: 404 });
    }

    console.log(`[Results] Found ${selections.length} selections to process`);

    // Update each selection result
    const fineEntries: Array<{
      week_id: number;
      player_name: string;
      amount: number;
      reason: string;
      fixture_id: number;
    }> = [];

    // Track player 0-0 games for double-0-0 fine
    const playerZeroZero: Record<string, number[]> = {};

    for (const sel of selections) {
      const fixture = sel.fixture;
      if (!fixture || fixture.home_score === null || fixture.away_score === null) {
        console.log(`[Results] Skipping selection ${sel.id} - no scores yet for ${fixture?.home_team} vs ${fixture?.away_team}`);
        continue; // Match not finished yet
      }

      // FT, AET, or PEN statuses indicate match is complete
      const completedStatuses = ['FT', 'AET', 'PEN'];
      if (!completedStatuses.includes(fixture.match_status)) {
        console.log(`[Results] Skipping selection ${sel.id} - match status is ${fixture.match_status}`);
        continue;
      }

      const totalGoals = fixture.home_score + fixture.away_score;
      const won = totalGoals > GOAL_THRESHOLD;

      console.log(`[Results] Processing ${sel.player_name}: ${fixture.home_team} ${fixture.home_score}-${fixture.away_score} ${fixture.away_team} (${totalGoals} goals, ${won ? 'WON' : 'LOST'})`);

      // Update selection result
      const selectionUpdate = await supabase
        .from('selections')
        .update({
          result: won ? 'won' : 'lost',
          total_goals: totalGoals,
        })
        .eq('id', sel.id);
      if (selectionUpdate.error) throw selectionUpdate.error;

      // Check for fines
      if (totalGoals === 0) {
        // 0-0 = £5 fine
        fineEntries.push({
          week_id: week.id,
          player_name: sel.player_name,
          amount: 5,
          reason: `0-0: ${fixture.home_team} vs ${fixture.away_team}`,
          fixture_id: fixture.id,
        });

        if (!playerZeroZero[sel.player_name]) {
          playerZeroZero[sel.player_name] = [];
        }
        playerZeroZero[sel.player_name].push(fixture.id);
      } else if (totalGoals === 1) {
        // 1 goal total = £2 fine
        fineEntries.push({
          week_id: week.id,
          player_name: sel.player_name,
          amount: 2,
          reason: `1 goal: ${fixture.home_team} ${fixture.home_score}-${fixture.away_score} ${fixture.away_team}`,
          fixture_id: fixture.id,
        });
      }
    }

    // Check for both games 0-0 (£20 fine - replaces the two £5 fines)
    for (const [player, fixtureIds] of Object.entries(playerZeroZero)) {
      if (fixtureIds.length >= 2) {
        // Remove the two individual £5 fines
        const zeroFines = fineEntries.filter(
          (f) => f.player_name === player && f.amount === 5
        );
        for (const zf of zeroFines) {
          const idx = fineEntries.indexOf(zf);
          if (idx > -1) fineEntries.splice(idx, 1);
        }
        // Add the £20 both-0-0 fine
        fineEntries.push({
          week_id: week.id,
          player_name: player,
          amount: 20,
          reason: 'Both games 0-0! 💀',
          fixture_id: fixtureIds[0],
        });
      }
    }

    if (week.special_bets?.length) {
      const {error} = await supabase.rpc('settle_saturday',{round_id:week.id});
      if(error) throw error;
      const refreshed=await supabase.from('weeks').select('*').eq('id',week.id).single();
      if(refreshed.error) throw refreshed.error;
      week=refreshed.data;
    } else {
      // Clear existing fines for this week (in case of re-check) then insert new ones
      {
        console.log(`[Results] Clearing existing fines and inserting ${fineEntries.length} new fines`);

        const fineDelete = await supabase
          .from('fines')
          .delete()
          .eq('week_id', week.id)
          .eq('cleared', false);
        if (fineDelete.error) throw fineDelete.error;

        if (fineEntries.length > 0) {
          const { error: fineError } = await supabase.from('fines').insert(fineEntries);
          if (fineError) throw fineError;
        }
      }

      // Mark week as completed if all selections have been processed
      const allSelections = await supabase
        .from('selections')
        .select('result')
        .eq('week_id', week.id);

      const hasSelections = allSelections.data && allSelections.data.length > 0;
      if (allSelections.error) throw allSelections.error;
      const allProcessed = hasSelections && allSelections.data.every(s => s.result !== 'pending');

      if (allProcessed) {
        console.log(`[Results] All selections processed - marking week ${week.id} as completed`);
        const weekUpdate = await supabase
          .from('weeks')
          .update({ status: 'completed' })
          .eq('id', week.id);
        if (weekUpdate.error) throw weekUpdate.error;
        week.status = 'completed'; // Update local object
      }

    }
    // Fetch final state
    const { data: finalSelections } = await supabase
      .from('selections')
      .select('*, fixture:fixtures(*)')
      .eq('week_id', week.id)
      .order('player_name')
      .order('created_at');

    const { data: weekFines } = await supabase
      .from('fines')
      .select('*')
      .eq('week_id', week.id);

    console.log(`[Results] Complete. ${finalSelections?.length || 0} selections processed, ${weekFines?.length || 0} fines applied`);

    return NextResponse.json({
      mode: 'direct',
      warnings,
      week,
      selections: finalSelections,
      fines: weekFines,
    });
  } catch (err: any) {
    console.error('Results API error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
