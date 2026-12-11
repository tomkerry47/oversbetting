import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { bsdRequest, parseBsdMatch, fetchBsdMatch } from '@/lib/bsd-api';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, { params }: { params: { fixtureId: string } }) {
  try {
    const fixtureId = Number(params.fixtureId);
    const { data: fixture, error } = await supabase.from('fixtures').select('*').eq('id', fixtureId).single();
    if (error) throw error;
    if (_request.nextUrl.searchParams.has('goals') && fixture?.bsd_event_id) {
      const incidents = await bsdRequest(`/events/${fixture.bsd_event_id}/incidents/`, undefined, 5000);
      const {keyEvents} = parseBsdMatch({}, {}, incidents);
      return NextResponse.json({live:{keyEvents}});
    }
    const { data: selections } = await supabase
      .from('selections')
      .select('player_name')
      .eq('fixture_id', fixtureId);
    const pickedBy = (selections || []).map((selection) => selection.player_name);
    const {data:week}=await supabase.from('weeks').select('*').eq('id',fixture.week_id).single();
    for(const bet of week?.special_bets||[])for(const pick of bet.picks){
      if(pick.id===fixtureId&&!pickedBy.includes(pick.player))pickedBy.push(pick.player);
    }
    if (fixture.data_provider !== 'bsd' || !fixture.bsd_event_id) {
      return NextResponse.json({ fixture, live: null, pickedBy, message: 'Live match centre is available for BSD fixtures only.' });
    }
    const live = await fetchBsdMatch(fixture.bsd_event_id, true, false);
    return NextResponse.json({ fixture, live, pickedBy, refreshedAt: new Date().toISOString() });
  } catch (error: any) {
    return NextResponse.json({ error: error?.message || 'Unable to load match centre' }, { status: 500 });
  }
}
