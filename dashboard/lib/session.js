import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies, headers } from 'next/headers';

export const SESSION_COOKIE = 'vz_session';
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7; // 7 days, in seconds

function secret() {
  return process.env.DASHBOARD_SECRET_KEY || '';
}

function sign(payloadB64) {
  return createHmac('sha256', secret()).update(payloadB64).digest('base64url');
}

/**
 * Session payload: { user: { id, username, avatar, guilds: [{id,name,icon}] }, exp }
 * `guilds` holds only the guilds the user can manage (admin / manage-guild).
 * The cookie value is `<base64url payload>.<base64url HMAC-SHA256>`.
 */
export function createSessionToken(user) {
  if (!secret()) throw new Error('DASHBOARD_SECRET_KEY is not set');
  const payload = {
    user,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${payloadB64}.${sign(payloadB64)}`;
}

export function parseSessionToken(token) {
  if (!token || !secret()) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), 'utf8');
  const expected = Buffer.from(sign(payloadB64), 'utf8');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload?.user?.id) return null;
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (!Array.isArray(payload.user.guilds)) payload.user.guilds = [];
    return payload;
  } catch {
    return null;
  }
}

/** Current session ({ user, exp }) or null. Server components / route handlers only. */
export async function getSession() {
  const store = await cookies();
  return parseSessionToken(store.get(SESSION_COOKIE)?.value);
}

export function ownerIds() {
  return (process.env.BOT_OWNER_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

export function isOwner(userId) {
  return Boolean(userId) && ownerIds().includes(String(userId));
}

/** True when the session user manages this guild, or is a bot owner. */
export function canManageGuild(session, guildId) {
  if (!session?.user) return false;
  if (isOwner(session.user.id)) return true;
  return session.user.guilds.some((guild) => String(guild.id) === String(guildId));
}

/**
 * Public origin of this deployment, derived from the request host so the
 * same build works on any Vercel domain: https://<host> in production
 * (x-forwarded-proto is honoured when present, e.g. http in local dev).
 */
export async function getOrigin() {
  const h = await headers();
  const host = h.get('x-forwarded-host') || h.get('host') || 'localhost:3000';
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const proto = (h.get('x-forwarded-proto') || (isLocal ? 'http' : 'https')).split(',')[0].trim();
  return { host, proto, origin: `${proto}://${host}` };
}

export async function getRedirectUri() {
  const { origin } = await getOrigin();
  return `${origin}/callback`;
}
