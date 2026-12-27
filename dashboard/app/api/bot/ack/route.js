import { getQueue, saveQueue } from '../../../../lib/blob';
import { botAuthError } from '../../../../lib/bot-auth';

export const dynamic = 'force-dynamic';

const MAX_DONE_KEPT = 50;

/**
 * The bot acknowledges a command: { id, ok, result }.
 * Marks it done (ok) or failed, stores the result, and prunes old done
 * commands so at most the 50 most recent are kept. Pending and failed
 * commands are never pruned here.
 */
export async function POST(request) {
  const authError = botAuthError(request);
  if (authError) return authError;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: 'Body must be JSON' }, { status: 400 });
  }
  const { id, ok, result } = body ?? {};
  if (!id || typeof id !== 'string') {
    return Response.json({ ok: false, error: 'Missing command id' }, { status: 400 });
  }

  const queue = await getQueue();
  const command = queue.commands.find((c) => c.id === id);
  if (!command) {
    return Response.json({ ok: false, error: 'Unknown command id' }, { status: 404 });
  }

  command.status = ok ? 'done' : 'failed';
  command.result = result ?? null;
  command.completed_at = new Date().toISOString();

  const done = queue.commands.filter((c) => c.status === 'done');
  if (done.length > MAX_DONE_KEPT) {
    const pruneIds = new Set(done.slice(0, done.length - MAX_DONE_KEPT).map((c) => c.id));
    queue.commands = queue.commands.filter((c) => !pruneIds.has(c.id));
  }

  try {
    await saveQueue(queue);
  } catch {
    return Response.json({ ok: false, error: 'Could not store the acknowledgement' }, { status: 500 });
  }
  return Response.json({ ok: true });
}
