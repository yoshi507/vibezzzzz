import { getStatus } from '../../lib/blob';
import { botPresence, fmtNumber, fmtUptime } from '../../lib/format';

export const dynamic = 'force-dynamic';

export default async function StatsPage() {
  const status = await getStatus();
  const presence = botPresence(status);
  const stats = status?.stats ?? {};
  const bot = status?.bot ?? {};

  const wins = Number(stats.total_wins) || 0;
  const losses = Number(stats.total_losses) || 0;
  const games = wins + losses;
  const winRate = games > 0 ? `${((wins / games) * 100).toFixed(1)}%` : '—';

  return (
    <>
      <h1>Stats</h1>
      <p className="subtitle">Everything the bot last reported.</p>
      <span className={`pill ${presence.state}`}>
        <span className="dot" />
        {presence.label}
      </span>

      {!status ? (
        <div className="panel empty">
          No stats yet — the bot has not sent a status snapshot. Nothing to show until it does.
        </div>
      ) : (
        <>
          <div className="grid">
            <div className="card">
              <div className="label">Total users</div>
              <div className="value">{fmtNumber(stats.total_users)}</div>
            </div>
            <div className="card">
              <div className="label">Total vibes</div>
              <div className="value">{fmtNumber(stats.total_vibes)}</div>
            </div>
            <div className="card">
              <div className="label">Total wins</div>
              <div className="value">{fmtNumber(stats.total_wins)}</div>
            </div>
            <div className="card">
              <div className="label">Total losses</div>
              <div className="value">{fmtNumber(stats.total_losses)}</div>
            </div>
            <div className="card">
              <div className="label">Overall win rate</div>
              <div className="value">{winRate}</div>
            </div>
            <div className="card">
              <div className="label">Servers</div>
              <div className="value">{fmtNumber(bot.guild_count ?? status.guilds.length)}</div>
            </div>
          </div>

          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Bot</h2>
            <table>
              <tbody>
                <tr>
                  <th>Name</th>
                  <td>{bot.name || '—'}</td>
                </tr>
                <tr>
                  <th>Latency</th>
                  <td>{bot.latency_ms != null ? `${fmtNumber(bot.latency_ms)} ms` : '—'}</td>
                </tr>
                <tr>
                  <th>Uptime</th>
                  <td>{fmtUptime(bot.uptime_s)}</td>
                </tr>
                <tr>
                  <th>Last update</th>
                  <td>{presence.updated ? presence.updated.toLocaleString('en-GB') : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
