import { fmtNumber } from '../lib/format';

export default function LeaderboardTable({ rows }) {
  if (!rows?.length) {
    return <div className="panel empty">No leaderboard data yet — nobody has earned any vibes, or the bot has not reported in.</div>;
  }
  return (
    <div className="panel">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>User</th>
            <th>Vibes</th>
            <th>Wins</th>
            <th>Losses</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.user_id ?? i}>
              <td className="rank">{i + 1}</td>
              <td>{row.username || row.user_id || 'Unknown user'}</td>
              <td>{fmtNumber(row.balance)}</td>
              <td>{fmtNumber(row.wins)}</td>
              <td>{fmtNumber(row.losses)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
