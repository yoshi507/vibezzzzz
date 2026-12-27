import { STATUS_PATH, writeJson } from '../../../../lib/blob';
import { botAuthError } from '../../../../lib/bot-auth';

export const dynamic = 'force-dynamic';

/**
 * The bot POSTs its full status snapshot here; it is stored verbatim as
 * the private blob vibezzzzz/status.json for the pages to render.
 * Shape: { updated_at, bot:{...}, stats:{...}, leaderboard:[...],
 *          guilds:[...], personality }
 */
export async function POST(request) {
  const authError = botAuthError(request);
  if (authError) return authError;

  let snapshot;
  try {
    snapshot = await request.json();
  } catch {
    return Response.json({ ok: false, error: 'Body must be JSON' }, { status: 400 });
  }
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return Response.json({ ok: false, error: 'Snapshot must be a JSON object' }, { status: 400 });
  }
  if (snapshot.updated_at == null) {
    snapshot.updated_at = new Date().toISOString();
  }

  try {
    await writeJson(STATUS_PATH, snapshot);
  } catch {
    return Response.json({ ok: false, error: 'Could not store the snapshot' }, { status: 500 });
  }
  return Response.json({ ok: true });
}
