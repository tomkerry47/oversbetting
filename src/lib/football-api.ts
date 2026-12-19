import { APIFixture } from '@/types';
import { formatKickoffTimeLabel } from './utils';

// Using SofaScore unofficial API (free, no key needed)
const API_BASE = 'https://api.sofascore.com/api/v1';

// RapidAPI SofaScore host (requires RAPIDAPI_KEY)
const RAPIDAPI_HOST = 'sofascore.p.rapidapi.com';
const RAPIDAPI_BASE = `https://${RAPIDAPI_HOST}`;
const RAPIDAPI_FOOTBALL_CATEGORY_IDS = [1, 22]; // England, Scotland

// Rotating user agents to appear more human
const USER_AGENTS = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0',
];

function getRandomUserAgent() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

// SofaScore tournament IDs for our leagues
const SOFASCORE_TOURNAMENTS: Record<string, { id: number; name: string }> = {
  // Cups (priority)
  '19': { id: 19, name: 'FA Cup' },
  '347': { id: 347, name: 'Scottish Cup' },
  // England
  '17': { id: 17, name: 'Premier League' },
  '18': { id: 18, name: 'Championship' },
  '24': { id: 24, name: 'League One' },
  '25': { id: 25, name: 'League Two' },
  '173': { id: 173, name: 'National League' },
  // Scotland
  '36': { id: 36, name: 'Scottish Premiership' },
  '206': { id: 206, name: 'Scottish Championship' },
  '207': { id: 207, name: 'Scottish League One' },
  '209': { id: 209, name: 'Scottish League Two' },
};

async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// RapidAPI helpers
// ---------------------------------------------------------------------------

// In-memory cache for season IDs – valid for 24 hours per tournament.
const seasonIdCache = new Map<number, { id: number; cachedAt: number }>();
const SEASON_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

async function rapidApiRequest(endpoint: string, timeoutMs?: number) {
  const apiKey = process.env.RAPIDAPI_KEY;
  if (!apiKey) {
    throw new Error('RAPIDAPI_KEY environment variable is not set');
  }
  const url = `${RAPIDAPI_BASE}${endpoint}`;
  console.log(`RapidAPI request: ${url}`);

  const res = await fetch(url, {
    headers: {
      'x-rapidapi-host': RAPIDAPI_HOST,
      'x-rapidapi-key': apiKey,
    },
    next: { revalidate: 0 },
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`RapidAPI error ${res.status} for ${endpoint}: ${body.slice(0, 200)}`);
  }

  return res.json();
}

function shouldUseRapidApi(): boolean {
  return process.env.USE_RAPIDAPI !== 'false' && !!process.env.RAPIDAPI_KEY;
}

async function getSeasonId(tournamentId: number): Promise<number> {
  const cached = seasonIdCache.get(tournamentId);
  if (cached && Date.now() - cached.cachedAt < SEASON_CACHE_TTL_MS) {
    return cached.id;
  }

  const data = await rapidApiRequest(`/tournaments/seasons?tournamentId=${tournamentId}`);
  const seasons: Array<{ id: number }> = Array.isArray(data.seasons) ? data.seasons : [];

  if (seasons.length === 0) {
    throw new Error(`No seasons returned for tournamentId ${tournamentId}`);
  }

  // Seasons are returned newest-first; the first entry is the current season.
  const id = seasons[0].id;
  seasonIdCache.set(tournamentId, { id, cachedAt: Date.now() });
  return id;
}

/**
 * Fetch events for a single tournament via the RapidAPI `/tournaments/events`
 * endpoint and return only those matching the target date.  We check up to
 * MAX_PAGES consecutive pages so that we handle any offset from the season
 * start without an excessive number of API calls.
 */
const MAX_PAGES = 5;

async function fetchRapidApiTournamentEvents(
  tournamentId: number,
  seasonId: number,
  targetDate: string,
): Promise<any[]> {
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await rapidApiRequest(
      `/tournaments/events?tournamentId=${tournamentId}&seasonId=${seasonId}&page=${page}`,
    );
    const events: any[] = Array.isArray(data.events) ? data.events : [];

    if (events.length === 0) break;

    const dateMatches = events.filter((event) => {
      if (!event.startTimestamp) return false;
      const eventDate = new Date(event.startTimestamp * 1000).toLocaleDateString('en-CA', {
        timeZone: 'Europe/London',
      });
      return eventDate === targetDate;
    });

    if (dateMatches.length > 0) return dateMatches;

    // If the latest event on this page is still before the target date, keep
    // paginating forward; otherwise stop early.
    const latestTimestamp = Math.max(...events.map((e: any) => e.startTimestamp || 0));
    const latestDate = new Date(latestTimestamp * 1000).toLocaleDateString('en-CA', {
      timeZone: 'Europe/London',
    });
    if (latestDate > targetDate) break;
  }

  return [];
}

/**
 * Fetch all fixtures for `date` using RapidAPI's scheduled-events endpoint.
 * This keeps manual refreshes to one SofaScore data call before local filtering.
 */
function isKickoffWithinWindow(actualTime: string, targetTime: string, windowMinutes: number) {
  const toMinutes = (value: string) => {
    const [hours, minutes] = value.split(':').map(Number);
    return (hours * 60) + minutes;
  };
  return Math.abs(toMinutes(actualTime) - toMinutes(targetTime)) <= windowMinutes;
}

async function fetchRapidApiFixturesForSlot(date: string, kickoffTime: string, kickoffWindowMinutes = 0): Promise<APIFixture[]> {
  const targetKickoffTime = formatKickoffTimeLabel(kickoffTime);
  console.log(`[RapidAPI] Fetching fixtures for ${date} at ${targetKickoffTime}`);

  const eventGroups = await Promise.all(
    RAPIDAPI_FOOTBALL_CATEGORY_IDS.map(async (categoryId) => {
      const data = await rapidApiRequest(
        `/tournaments/get-scheduled-events?categoryId=${categoryId}&date=${date}`,
      );
      return Array.isArray(data.events) ? data.events : [];
    }),
  );
  const events: any[] = eventGroups.flat();
  const targetLeagueIds = Object.keys(SOFASCORE_TOURNAMENTS).map(Number);
  const allFixtures: APIFixture[] = [];

  for (const event of events) {
    const leagueId = event.tournament?.uniqueTournament?.id;

    if (!targetLeagueIds.includes(leagueId)) continue;
    if (event.status?.type === 'postponed') continue;

    const kickOff = new Date(event.startTimestamp * 1000);
    const ukTime = kickOff.toLocaleTimeString('en-GB', {
      timeZone: 'Europe/London',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    if (!isKickoffWithinWindow(ukTime, targetKickoffTime, kickoffWindowMinutes)) continue;

    const leagueName = SOFASCORE_TOURNAMENTS[String(leagueId)]?.name || event.tournament?.uniqueTournament?.name || 'Unknown';

    allFixtures.push({
      fixture: {
        id: event.id,
        date: kickOff.toISOString(),
        status: {
          short: event.status?.type === 'finished' ? 'FT' :
                 event.status?.type === 'inprogress' ? 'LIVE' : 'NS',
          long: event.status?.type === 'finished' ? 'Match Finished' :
                event.status?.type === 'inprogress' ? 'In Progress' : 'Not Started',
        },
      },
      league: {
        id: leagueId,
        name: leagueName,
      },
      teams: {
        home: {
          id: event.homeTeam?.id || 0,
          name: event.homeTeam?.name || '',
          logo: `https://api.sofascore.com/api/v1/team/${event.homeTeam?.id}/image`,
        },
        away: {
          id: event.awayTeam?.id || 0,
          name: event.awayTeam?.name || '',
          logo: `https://api.sofascore.com/api/v1/team/${event.awayTeam?.id}/image`,
        },
      },
      goals: {
        home: event.homeScore?.current ?? null,
        away: event.awayScore?.current ?? null,
      },
    });
  }

  console.log(`[RapidAPI] Total ${targetKickoffTime} fixtures for ${date}: ${allFixtures.length}`);
  return allFixtures;
}

async function apiRequest(endpoint: string, retries = 3) {
  if (shouldUseRapidApi()) {
    return rapidApiRequest(endpoint);
  }

  const url = `${API_BASE}${endpoint}`;
  const useBrowserApi = process.env.USE_BROWSER_API === 'true';

  if (useBrowserApi) {
    console.log(`SofaScore API request: ${url} (browser: true)`);
    const { browserApiRequest } = await import('./browser-api');
    return browserApiRequest(url, retries);
  }
  
  for (let i = 0; i < retries; i++) {
    try {
      // Add increasing delays between attempts (including first request)
      const baseDelay = i === 0 ? 1000 : Math.pow(2, i) * 1000; // Start with 1s, then exponential
      const jitter = Math.random() * 1000; // 0-1000ms jitter
      const delay = baseDelay + jitter;
      
      if (i === 0) {
        console.log(`SofaScore API request (waiting ${Math.round(delay)}ms first): ${url}`);
        await sleep(delay);
      } else {
        console.log(`Retrying in ${Math.round(delay)}ms... (attempt ${i + 1}/${retries})`);
        await sleep(delay);
      }

      const res = await fetch(url, {
        headers: {
          'Accept': '*/*',
          'Accept-Encoding': 'gzip, deflate, br',
          'Accept-Language': 'en-GB,en-US;q=0.9,en;q=0.8',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'DNT': '1',
          'Host': 'api.sofascore.com',
          'Origin': 'https://www.sofascore.com',
          'Pragma': 'no-cache',
          'Referer': 'https://www.sofascore.com/',
          'Sec-Ch-Ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
          'Sec-Ch-Ua-Mobile': '?0',
          'Sec-Ch-Ua-Platform': '"macOS"',
          'Sec-Fetch-Dest': 'empty',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Site': 'same-site',
          'User-Agent': getRandomUserAgent(), // Rotate user agents
        },
        next: { revalidate: 0 }, // Next.js specific: don't cache
      });

      if (!res.ok) {
        const errorBody = await res.text();
        console.error(`SofaScore API error: ${res.status} ${res.statusText}`, errorBody);
        
        // If 403 challenge and we have retries left, wait longer and try again
        if (res.status === 403 && i < retries - 1) {
          continue; // Retry loop will handle backoff
        }
        
        throw new Error(`SofaScore API error: ${res.status} ${res.statusText}`);
      }

      const data = await res.json();
      console.log(`SofaScore API response:`, { 
        endpoint,
        eventCount: data.events?.length || 0
      });
      
      return data;
    } catch (error) {
      // If network error and we have retries left, try again
      if (i < retries - 1) {
        continue; // Retry loop will handle backoff
      }
      throw error;
    }
  }
  
  throw new Error('Max retries exceeded');
}

/**
 * Fetch kick-offs for all tracked leagues on a given date/time (UK local time).
 * When USE_RAPIDAPI=true and RAPIDAPI_KEY is set, uses the RapidAPI
 * `/tournaments/events` endpoint instead of the unofficial SofaScore API.
 */
export async function fetchFixturesForSlot(date: string, kickoffTime: string = '15:00', kickoffWindowMinutes = 0): Promise<APIFixture[]> {
  if (shouldUseRapidApi()) {
    try {
      return await fetchRapidApiFixturesForSlot(date, kickoffTime, kickoffWindowMinutes);
    } catch (err) {
      console.error('[RapidAPI] fetchRapidApiFixturesForSlot failed, falling back to SofaScore:', err);
    }
  }

  const allFixtures: APIFixture[] = [];
  const targetKickoffTime = formatKickoffTimeLabel(kickoffTime);
  
  console.log(`Fetching fixtures for ${date} at ${targetKickoffTime}`);

  try {
    // Fetch all fixtures for the date (single API call)
    const data = await apiRequest(`/sport/football/scheduled-events/${date}`);
    const events = data.events || [];
    
    console.log(`Total events from API: ${events.length}`);

    // Filter for our target leagues
    const targetLeagueIds = Object.keys(SOFASCORE_TOURNAMENTS).map(Number);
    
    for (const event of events) {
      const leagueId = event.tournament?.uniqueTournament?.id;
      
      // Check if this is one of our target leagues
      if (!targetLeagueIds.includes(leagueId)) {
        continue;
      }

      // Skip postponed matches
      if (event.status?.type === 'postponed') {
        console.log(`Skipping postponed match: ${event.homeTeam?.name} vs ${event.awayTeam?.name}`);
        continue;
      }

      const kickOff = new Date(event.startTimestamp * 1000);
      const ukTime = kickOff.toLocaleTimeString('en-GB', {
        timeZone: 'Europe/London',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });

      // Only include matching UK kick-offs
      if (!isKickoffWithinWindow(ukTime, targetKickoffTime, kickoffWindowMinutes)) {
        continue;
      }

      const leagueName = SOFASCORE_TOURNAMENTS[String(leagueId)]?.name || event.tournament?.uniqueTournament?.name || 'Unknown';

      allFixtures.push({
        fixture: {
          id: event.id,
          date: kickOff.toISOString(),
          status: {
            short: event.status?.type === 'finished' ? 'FT' : 
                   event.status?.type === 'inprogress' ? 'LIVE' : 'NS',
            long: event.status?.type === 'finished' ? 'Match Finished' : 
                  event.status?.type === 'inprogress' ? 'In Progress' : 'Not Started',
          },
        },
        league: {
          id: leagueId,
          name: leagueName,
        },
        teams: {
          home: {
            id: event.homeTeam?.id || 0,
            name: event.homeTeam?.name || '',
            logo: `https://api.sofascore.com/api/v1/team/${event.homeTeam?.id}/image`,
          },
          away: {
            id: event.awayTeam?.id || 0,
            name: event.awayTeam?.name || '',
            logo: `https://api.sofascore.com/api/v1/team/${event.awayTeam?.id}/image`,
          },
        },
        goals: {
          home: event.homeScore?.current ?? null,
          away: event.awayScore?.current ?? null,
        },
      });
    }

    console.log(`Total ${targetKickoffTime} fixtures for ${date}: ${allFixtures.length}`);
    
    // Log league breakdown
    const leagueCounts = allFixtures.reduce((acc, f) => {
      acc[f.league.name] = (acc[f.league.name] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    console.log('League breakdown:', leagueCounts);

    return allFixtures;
  } catch (err) {
    console.error('Error fetching slot fixtures:', err);
    return [];
  }
}

export async function fetchSaturdayFixtures(date: string): Promise<APIFixture[]> {
  return fetchFixturesForSlot(date, '15:00');
}

/**
 * Fetch live/completed results for specific fixture IDs.
 */
export async function fetchFixtureResults(fixtureIds: number[], parallel = false): Promise<APIFixture[]> {
  if (fixtureIds.length === 0) return [];
  if (parallel && shouldUseRapidApi()) {
    const results: APIFixture[] = [];
    for (let i = 0; i < fixtureIds.length; i += 4) {
      const batch = await Promise.all(fixtureIds.slice(i, i + 4).map(id => fetchFixtureResults([id])));
      results.push(...batch.flat());
    }
    return results;
  }
  
  console.log(`[fetchFixtureResults] Fetching results for ${fixtureIds.length} fixtures`);
  
  const allFixtures: APIFixture[] = [];
  
  // Fetch each event individually with delays to avoid rate limiting
  for (let i = 0; i < fixtureIds.length; i++) {
    const fixtureId = fixtureIds[i];
    
    // Add longer delays between fixture requests (2-4 seconds)
    if (i > 0 && !shouldUseRapidApi()) {
      const delay = 2000 + Math.random() * 2000; // 2-4 seconds
      console.log(`[fetchFixtureResults] Waiting ${Math.round(delay)}ms before next request...`);
      await sleep(delay);
    }
    
    try {
      console.log(`[fetchFixtureResults] Fetching event ${fixtureId}`);
      const data = shouldUseRapidApi()
        ? await rapidApiRequest(`/matches/detail?matchId=${fixtureId}`, 15000)
        : await apiRequest(`/event/${fixtureId}`);
      const event = data.event;
      
      if (event) {
        const tournament = event.tournament?.uniqueTournament;
        const leagueName = SOFASCORE_TOURNAMENTS[String(tournament?.id)]?.name || tournament?.name || 'Unknown';
        
        console.log(`[fetchFixtureResults] Event ${fixtureId}: ${event.homeTeam?.name} ${event.homeScore?.current ?? 'N/A'} - ${event.awayScore?.current ?? 'N/A'} ${event.awayTeam?.name} (${event.status?.type})`);
        
        allFixtures.push({
          fixture: {
            id: event.id,
            date: new Date(event.startTimestamp * 1000).toISOString(),
            status: {
              short: event.status?.type === 'finished' ? 'FT' : 
                     event.status?.type === 'inprogress' ? 'LIVE' : 'NS',
              long: event.status?.type === 'finished' ? 'Match Finished' : 
                    event.status?.type === 'inprogress' ? (event.status?.description || 'In Progress') : 'Not Started',
            },
          },
          league: {
            id: tournament?.id || 0,
            name: leagueName,
          },
          teams: {
            home: {
              id: event.homeTeam?.id || 0,
              name: event.homeTeam?.name || '',
              logo: `https://api.sofascore.com/api/v1/team/${event.homeTeam?.id}/image`,
            },
            away: {
              id: event.awayTeam?.id || 0,
              name: event.awayTeam?.name || '',
              logo: `https://api.sofascore.com/api/v1/team/${event.awayTeam?.id}/image`,
            },
          },
          goals: {
            home: event.homeScore?.current ?? null,
            away: event.awayScore?.current ?? null,
          },
        });
      }
    } catch (err) {
      console.error(`Error fetching fixture ${fixtureId}:`, err);
    }
  }
  
  console.log(`[fetchFixtureResults] Successfully fetched ${allFixtures.length} results`);
  return allFixtures;
}

/**
 * Get the current season year string.
/**
 * Get the current season year string.
 */
export function getCurrentSeason(dateInput?: string | Date): string {
  const now = dateInput ? new Date(dateInput) : new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  // Football season starts in August
  if (month >= 8) {
    return `${year}-${String(year + 1).slice(-2)}`;
  }
  return `${year - 1}-${String(year).slice(-2)}`;
}

/**
 * Fetch team form (last 5 matches)
 */
export async function fetchTeamForm(teamId: number): Promise<any[]> {
  try {
    const data = shouldUseRapidApi()
      ? await rapidApiRequest(`/teams/get-last-matches?teamId=${teamId}&pageIndex=0`)
      : await apiRequest(`/team/${teamId}/events/last/0`);
    return (data.events || []).slice(0, 5);
  } catch (error) {
    console.error(`Error fetching form for team ${teamId}:`, error);
    return [];
  }
}

/**
 * Fetch betting odds for a fixture
 */
export async function fetchFixtureOdds(fixtureId: number): Promise<any> {
  try {
    const data = shouldUseRapidApi()
      ? await rapidApiRequest(`/matches/get-all-odds?matchId=${fixtureId}`)
      : await apiRequest(`/event/${fixtureId}/odds/1/all`);
    return data;
  } catch (error) {
    console.error(`Error fetching odds for fixture ${fixtureId}:`, error);
    return null;
  }
}
