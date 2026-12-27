export function fmtNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('en-GB') : '—';
}

export function fmtUptime(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 0) return '—';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${Math.floor(s)}s`;
}

/** Parse an updated_at that may be an ISO string or epoch seconds/milliseconds. */
export function parseTimestamp(value) {
  if (value == null) return null;
  if (typeof value === 'number') {
    // Epoch seconds are ~1e9, milliseconds ~1e12.
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function timeAgo(date) {
  if (!date) return 'never';
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Bot presence from the snapshot age. The bot rewrites status.json on its
 * poll cycle, so a fresh snapshot means online; an old one means the bot
 * has stopped reporting (stale), and no snapshot at all means offline /
 * never seen. Nothing here is guessed beyond that.
 */
export function botPresence(status) {
  if (!status) return { state: 'offline', label: 'Bot offline — no status snapshot yet', updated: null };
  const updated = parseTimestamp(status.updated_at);
  if (!updated) return { state: 'stale', label: 'Bot status unknown — snapshot has no timestamp', updated: null };
  const ageSeconds = (Date.now() - updated.getTime()) / 1000;
  if (ageSeconds <= 180) {
    return { state: 'online', label: `Bot online · updated ${timeAgo(updated)}`, updated };
  }
  return { state: 'stale', label: `Bot stale · last update ${timeAgo(updated)}`, updated };
}

/** Discord CDN avatar URL from a user/bot id + avatar hash (or a ready-made URL). */
export function avatarUrl(id, avatar, size = 128) {
  if (!avatar) return null;
  if (typeof avatar === 'string' && avatar.startsWith('http')) return avatar;
  if (!id) return null;
  return `https://cdn.discordapp.com/avatars/${id}/${avatar}.png?size=${size}`;
}

export function guildIconUrl(guild, size = 128) {
  if (!guild?.icon) return null;
  if (typeof guild.icon === 'string' && guild.icon.startsWith('http')) return guild.icon;
  return `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=${size}`;
}
