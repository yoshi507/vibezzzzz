import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Verify the bot's shared secret. The `x-bot-secret` header must equal
 * DASHBOARD_BOT_SECRET. Both sides are hashed first so the timing-safe
 * comparison always runs on equal-length buffers.
 * Returns 'ok' | 'unauthorized' | 'unconfigured'.
 */
export function checkBotSecret(request) {
  const expected = process.env.DASHBOARD_BOT_SECRET || '';
  if (!expected) return 'unconfigured';
  const given = request.headers.get('x-bot-secret') || '';
  const givenHash = createHash('sha256').update(given).digest();
  const expectedHash = createHash('sha256').update(expected).digest();
  return timingSafeEqual(givenHash, expectedHash) ? 'ok' : 'unauthorized';
}

export function botAuthError(request) {
  const result = checkBotSecret(request);
  if (result === 'ok') return null;
  if (result === 'unconfigured') {
    return Response.json({ ok: false, error: 'DASHBOARD_BOT_SECRET is not set' }, { status: 503 });
  }
  return Response.json({ ok: false, error: 'Invalid bot secret' }, { status: 401 });
}
