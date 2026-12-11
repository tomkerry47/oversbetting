import { supabase } from './supabase';
import { Week } from '@/types';
import { overs } from './specials';
export async function withSpecials(w: Week, rows: any[]) {
  if (!w?.special_bets?.length) return rows;
  const bets = [overs(rows), ...w.special_bets];
  const ids = Array.from(new Set(bets.flatMap((b) => b.picks.map((p) => p.id))));
  const missing = ids.filter((id) => !rows.some((s) => s.fixture_id === id));
  if (missing.length) {
    const { data, error } = await supabase.from('fixtures').select('*').eq('week_id', w.id).in('id', missing);
    if (error) throw error;
    rows = [
      ...rows,
      ...data.map((fixture) => ({ id: -fixture.id, fixture_id: fixture.id, fixture, week_id: w.id })),
    ];
  }
  return rows.map((row) => {
    const legs = bets.flatMap((b) =>
      b.picks.filter((p) => p.id === row.fixture_id).map((p) => ({ ...p, market: b.market })),
    );
    return { ...row, legs, player_name: legs.map((p) => p.player).join(', ') };
  });
}
