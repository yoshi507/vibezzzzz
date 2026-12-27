import { randomUUID } from 'node:crypto';
import { getQueue, saveQueue } from '../../../lib/blob';
import { canManageGuild, getSession, isOwner } from '../../../lib/session';

export const dynamic = 'force-dynamic';

const ID_RE = /^\d+$/;

function badRequest(error) {
  return Response.json({ ok: false, error }, { status: 400 });
}

function forbidden(error = 'You do not have permission to do that') {
  return Response.json({ ok: false, error }, { status: 403 });
}

function isId(value) {
  return typeof value === 'string' && ID_RE.test(value.trim());
}

/**
 * Queue a command for the bot. Body: { type, payload }
 *  - guild_settings { guild_id, prefix, gambling_enabled, trivia_enabled, log_channel_id }
 *  - give_money     { guild_id, user_id, amount }
 *  - personality    { text }                       (owner only)
 * guild_settings / give_money for a guild require managing that guild
 * (or being an owner); give_money without a guild is owner-only.
 */
export async function POST(request) {
  const session = await getSession();
  if (!session) {
    return Response.json({ ok: false, error: 'Log in first' }, { status: 401 });
  }
  const owner = isOwner(session.user.id);

  let body;
  try {
    body = await request.json();
  } catch {
    return badRequest('Body must be JSON');
  }
  const { type } = body ?? {};
  const payload = body?.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return badRequest('Missing payload');
  }

  let cleanPayload;

  if (type === 'guild_settings') {
    if (!isId(payload.guild_id)) return badRequest('guild_id must be a Discord ID');
    if (!canManageGuild(session, payload.guild_id)) return forbidden();
    const prefix = typeof payload.prefix === 'string' ? payload.prefix.trim() : '';
    if (!prefix || prefix.length > 10) return badRequest('prefix must be 1–10 characters');
    const logChannelId =
      payload.log_channel_id == null || payload.log_channel_id === ''
        ? null
        : String(payload.log_channel_id).trim();
    if (logChannelId !== null && !ID_RE.test(logChannelId)) {
      return badRequest('log_channel_id must be a Discord ID or empty');
    }
    cleanPayload = {
      guild_id: payload.guild_id.trim(),
      prefix,
      gambling_enabled: Boolean(payload.gambling_enabled),
      trivia_enabled: Boolean(payload.trivia_enabled),
      log_channel_id: logChannelId,
    };
  } else if (type === 'give_money') {
    if (!isId(payload.user_id)) return badRequest('user_id must be a Discord ID');
    const amount = Number(payload.amount);
    if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000) {
      return badRequest('amount must be a positive whole number');
    }
    const guildId =
      payload.guild_id == null || payload.guild_id === '' ? null : String(payload.guild_id).trim();
    if (guildId === null) {
      // Global/admin give — owner only.
      if (!owner) return forbidden();
    } else {
      if (!ID_RE.test(guildId)) return badRequest('guild_id must be a Discord ID');
      if (!canManageGuild(session, guildId)) return forbidden();
    }
    cleanPayload = { guild_id: guildId, user_id: payload.user_id.trim(), amount };
  } else if (type === 'personality') {
    if (!owner) return forbidden('Only the bot owner can change the personality');
    const text = typeof payload.text === 'string' ? payload.text.trim() : '';
    if (!text || text.length > 2000) return badRequest('text must be 1–2000 characters');
    cleanPayload = { text };
  } else {
    return badRequest(`Unknown command type: ${String(type)}`);
  }

  const command = {
    id: randomUUID(),
    type,
    payload: cleanPayload,
    created_at: new Date().toISOString(),
    status: 'pending',
    result: null,
  };

  try {
    const queue = await getQueue();
    queue.commands.push(command);
    await saveQueue(queue);
  } catch {
    return Response.json(
      { ok: false, error: 'Could not queue the command — storage is unavailable' },
      { status: 500 }
    );
  }

  return Response.json({ ok: true, id: command.id });
}
