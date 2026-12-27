import Link from 'next/link';
import { getStatus } from '../lib/blob';
import { avatarUrl, botPresence, fmtNumber } from '../lib/format';
import LeaderboardTable from '../components/leaderboard-table';

export const dynamic = 'force-dynamic';

export default async function HomePage({ searchParams }) {
  const params = await searchParams;
  const status = await getStatus();
  const presence = botPresence(status);
  const stats = status?.stats ?? {};
  const bot = status?.bot ?? {};
  const avatar = avatarUrl(bot.id, bot.avatar, 256);
  const top5 = (status?.leaderboard ?? []).slice(0, 5);

  return (
    <>
      <div className="hero">
        {avatar && <img className="avatar" src={avatar} alt="" />}
        <div>
          <h1>{bot.name || 'vibezzzzz'}</h1>
          <p className="subtitle">Vibes, gambling and trivia for your Discord server.</p>
          <span className={`pill ${presence.state}`}>
            <span className="dot" />
            {presence.label}
          </span>
        </div>
      </div>

      {params?.error === 'login_failed' && (
        <div className="notice error">Discord login failed. Please try again.</div>
      )}

      {!status && (
        <div className="notice warn">
          The bot has not reported in yet, so there are no live stats to show. Check back once it is running.
        </div>
      )}

      <div className="grid">
        <div className="card">
          <div className="label">Total users</div>
          <div className="value">{status ? fmtNumber(stats.total_users) : '—'}</div>
        </div>
        <div className="card">
          <div className="label">Total vibes</div>
          <div className="value">{status ? fmtNumber(stats.total_vibes) : '—'}</div>
        </div>
        <div className="card">
          <div className="label">Total wins</div>
          <div className="value">{status ? fmtNumber(stats.total_wins) : '—'}</div>
        </div>
        <div className="card">
          <div className="label">Total losses</div>
          <div className="value">{status ? fmtNumber(stats.total_losses) : '—'}</div>
        </div>
      </div>

      <h2>Top 5</h2>
      <LeaderboardTable rows={top5} />
      <p>
        <Link href="/leaderboard">See the full leaderboard →</Link>
      </p>
    </>
  );
}
