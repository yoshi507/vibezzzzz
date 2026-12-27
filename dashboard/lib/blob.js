import { get, put } from '@vercel/blob';

export const STATUS_PATH = 'vibezzzzz/status.json';
export const QUEUE_PATH = 'vibezzzzz/queue.json';

/**
 * Read and parse a private JSON blob.
 * Returns `fallback` when the blob is missing, unreadable, or not valid
 * JSON — e.g. before the bot has ever written a status snapshot. That is
 * the normal "bot offline / not seen yet" state, not an error page.
 */
export async function readJson(pathname, fallback = null) {
  try {
    const result = await get(pathname, { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return fallback;
    const text = await new Response(result.stream).text();
    if (!text.trim()) return fallback;
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/** Write a private JSON blob, overwriting any previous version. Throws on failure. */
export async function writeJson(pathname, data) {
  return put(pathname, JSON.stringify(data), {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    cacheControlMaxAge: 60,
    contentType: 'application/json',
  });
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * Normalised status snapshot, or null when the bot has not written one
 * (or it is unreadable). Shape:
 * { updated_at, bot:{name,id,avatar,guild_count,latency_ms,uptime_s},
 *   stats:{total_users,total_vibes,total_wins,total_losses},
 *   leaderboard:[{user_id,username,balance,wins,losses}],
 *   guilds:[{id,name,icon,member_count,settings:{...}}], personality }
 */
export async function getStatus() {
  const raw = await readJson(STATUS_PATH, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return {
    updated_at: raw.updated_at ?? null,
    bot: asObject(raw.bot),
    stats: asObject(raw.stats),
    leaderboard: asArray(raw.leaderboard),
    guilds: asArray(raw.guilds),
    personality: typeof raw.personality === 'string' ? raw.personality : '',
  };
}

/** Command queue: { commands: [{id,type,payload,created_at,status,result}] } */
export async function getQueue() {
  const raw = await readJson(QUEUE_PATH, null);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.commands)) {
    return { commands: [] };
  }
  return { commands: raw.commands };
}

export async function saveQueue(queue) {
  await writeJson(QUEUE_PATH, { commands: queue.commands });
}
