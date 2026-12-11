function numberValue(value: any): number | null {
  if (value && typeof value === 'object') value = value.actual;
  return value !== null && value !== undefined && Number.isFinite(Number(value)) ? Number(value) : null;
}

export function mergeBsdLiveEvent(current: any, payload: any) {
  const event = payload?.event || payload?.data || payload || {};
  const stats = event.stats || {};
  const home = stats.home || stats.home_team || {};
  const away = stats.away || stats.away_team || {};
  const choose = (next: any, previous: any) => next !== null && next !== undefined ? next : previous;
  const minute = numberValue(event.current_minute ?? event.time?.minute ?? event.minute);
  const second = numberValue(event.current_second ?? event.time?.second ?? event.second);
  const hasClock = minute !== null || second !== null;
  const sameWholeMinute = minute !== null && minute === numberValue(current?.minute) && second === null;
  return {
    ...(current || {}),
    liveWebsocket: choose(event.live_websocket, current?.liveWebsocket),
    websocketPlus: choose(event.websocket_plus, current?.websocketPlus),
    homeScore: choose(numberValue(event.homeScore ?? event.score?.home ?? event.home_score), current?.homeScore),
    awayScore: choose(numberValue(event.awayScore ?? event.score?.away ?? event.away_score), current?.awayScore),
    minute: choose(minute, current?.minute),
    second: choose(second, current?.second),
    clockDisplay: choose(event.clockDisplay ?? event.time?.display ?? event.clock?.display, current?.clockDisplay),
    period: choose(numberValue(event.time?.period ?? event.period), current?.period),
    injuryTime: choose(numberValue(event.injuryTime ?? event.time?.injury_time ?? event.injury_time), current?.injuryTime),
    clockUpdatedAt: hasClock && !sameWholeMinute ? Date.now() : current?.clockUpdatedAt,
    status: event.time?.status || event.status || current?.status,
    homeShotsOnTarget: choose(numberValue(event.homeShotsOnTarget ?? home.shots_on_target), current?.homeShotsOnTarget),
    awayShotsOnTarget: choose(numberValue(event.awayShotsOnTarget ?? away.shots_on_target), current?.awayShotsOnTarget),
    homeShots: choose(numberValue(event.homeShots ?? home.shots_total ?? home.total_shots), current?.homeShots),
    awayShots: choose(numberValue(event.awayShots ?? away.shots_total ?? away.total_shots), current?.awayShots),
    homeBigChances: choose(numberValue(event.homeBigChances ?? home.big_chances), current?.homeBigChances),
    awayBigChances: choose(numberValue(event.awayBigChances ?? away.big_chances), current?.awayBigChances),
    homeXg: choose(numberValue(event.homeXg ?? home.xg ?? home.expected_goals), current?.homeXg),
    awayXg: choose(numberValue(event.awayXg ?? away.xg ?? away.expected_goals), current?.awayXg),
    homePossession: choose(numberValue(event.homePossession ?? home.possession ?? home.ball_possession), current?.homePossession),
    awayPossession: choose(numberValue(event.awayPossession ?? away.possession ?? away.ball_possession), current?.awayPossession),
    homeCorners: choose(numberValue(event.homeCorners ?? home.corners ?? home.corner_kicks), current?.homeCorners),
    awayCorners: choose(numberValue(event.awayCorners ?? away.corners ?? away.corner_kicks), current?.awayCorners),
    homePassAccuracy: choose(numberValue(event.homePassAccuracy ?? home.pass_accuracy_pct), current?.homePassAccuracy),
    awayPassAccuracy: choose(numberValue(event.awayPassAccuracy ?? away.pass_accuracy_pct), current?.awayPassAccuracy),
    homeFouls: choose(numberValue(event.homeFouls ?? home.fouls), current?.homeFouls),
    awayFouls: choose(numberValue(event.awayFouls ?? away.fouls), current?.awayFouls),
    homeHitWoodwork: choose(numberValue(event.homeHitWoodwork ?? home.hit_woodwork), current?.homeHitWoodwork),
    awayHitWoodwork: choose(numberValue(event.awayHitWoodwork ?? away.hit_woodwork), current?.awayHitWoodwork),
  };
}

export function applyScoreFrame(board: any, fixtureId: number, score: any, receivedAt: number) {
  if (!Number.isInteger(score?.homeScore) || !Number.isInteger(score?.awayScore) ||
    score.homeScore < 0 || score.awayScore < 0) return board;
  let changed = false;
  const matches = board.matches.map((row: any) => {
    if (row.fixture.id !== fixtureId || row.fixture.data_provider !== 'bsd') return row;
    changed = true;
    return {
      ...row, pushedAt: receivedAt,
      live: mergeBsdLiveEvent(row.live, score),
      fixture: {...row.fixture, home_score: score.homeScore, away_score: score.awayScore},
    };
  });
  if (!changed) return board;
  const goals = matches.reduce((sum: number, row: any) =>
    sum + Math.min(3, Number(row.fixture.home_score || 0) + Number(row.fixture.away_score || 0)), 0);
  return {...board, matches, goals, refreshedAt: new Date(receivedAt).toISOString()};
}

export function scoreStreamIds(matches: any[], now: number) {
  return Array.from(new Set(matches.filter(row => {
    const f = row.fixture;
    const elapsed = now - Date.parse(f.kick_off);
    return f.data_provider === 'bsd' && f.bsd_event_id && elapsed >= -900000 && elapsed <= 14400000 &&
      !['FT','PST','CANC','ABD'].includes(f.match_status);
  }).map(row => Number(row.fixture.id)))).sort((a,b) => a-b).join(',');
}
