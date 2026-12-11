import { supabase } from '@/lib/supabase';
import { subscribeBsdScores } from '@/lib/bsd-api';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request) {
  const ids = Array.from(
    new Set((new URL(request.url).searchParams.get('fixtures') || '').split(',').map(Number)),
  );
  if (ids.length > 24 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0))
    return new Response('Invalid fixtures', { status: 400 });
  const now = Date.now();
  const { data, error } = await supabase
    .from('fixtures')
    .select('id,bsd_event_id')
    .in('id', ids)
    .eq('data_provider', 'bsd')
    .neq('match_status', 'FT')
    .gte('kick_off', new Date(now - 4 * 3600000).toISOString())
    .lte('kick_off', new Date(now + 900000).toISOString());
  if (error) return new Response('Unable to load fixtures', { status: 503 });
  const fixtures = new Map(data.filter((f) => f.bsd_event_id).map((f) => [Number(f.bsd_event_id), f.id]));
  if (!fixtures.size) return new Response(null, { status: 204 });
  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const write = (message: string) => {
        if (!closed) controller.enqueue(encoder.encode(message + '\n\n'));
      };
      const heartbeat = setInterval(() => write(': alive'), 12000);
      const deadline = setTimeout(() => stop(), 270000);
      let release = () => {};
      stop = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        clearTimeout(deadline);
        request.signal.removeEventListener('abort', stop);
        release();
        try {
          controller.close();
        } catch {
          /* Reader cancelled */
        }
      };
      if (request.signal.aborted) return stop();
      request.signal.addEventListener('abort', stop, { once: true });
      write('retry: 2000');
      try {
        release = subscribeBsdScores(
          Array.from(fixtures.keys()),
          (eventId, score) => {
            write('data: ' + JSON.stringify({ id: fixtures.get(eventId), score }));
          },
          stop,
        );
      } catch {
        stop();
      }
    },
    cancel() {
      stop();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'private, no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
