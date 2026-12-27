import { getStatus } from '../../lib/blob';
import { botPresence } from '../../lib/format';
import LeaderboardTable from '../../components/leaderboard-table';

export const dynamic = 'force-dynamic';

export default async function LeaderboardPage() {
  const status = await getStatus();
  const presence = botPresence(status);

  return (
    <>
      <h1>Leaderboard</h1>
      <p className="subtitle">The richest vibe holders, as last reported by the bot.</p>
      <span className={`pill ${presence.state}`}>
        <span className="dot" />
        {presence.label}
      </span>
      <LeaderboardTable rows={status?.leaderboard ?? []} />
    </>
  );
}
