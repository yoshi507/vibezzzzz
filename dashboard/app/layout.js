import Link from 'next/link';
import { getSession, isOwner } from '../lib/session';
import { avatarUrl } from '../lib/format';
import './globals.css';

export const metadata = {
  title: 'vibezzzzz dashboard',
  description: 'Stats, leaderboard and server settings for the vibezzzzz Discord bot.',
};

export default async function RootLayout({ children }) {
  const session = await getSession();
  const user = session?.user;
  const avatar = user ? avatarUrl(user.id, user.avatar, 64) : null;

  return (
    <html lang="en">
      <body>
        <header className="nav">
          <Link href="/" className="brand">
            vibe<span>zzzzz</span>
          </Link>
          <nav>
            <Link href="/">Home</Link>
            <Link href="/leaderboard">Leaderboard</Link>
            <Link href="/stats">Stats</Link>
            {user && <Link href="/servers">Servers</Link>}
            {user && isOwner(user.id) && <Link href="/admin">Admin</Link>}
          </nav>
          <div className="spacer" />
          {user ? (
            <div className="user">
              {avatar && <img src={avatar} alt="" />}
              <span>{user.username}</span>
              <Link href="/logout">Log out</Link>
            </div>
          ) : (
            <Link href="/login" className="button">
              Log in with Discord
            </Link>
          )}
        </header>
        <main>{children}</main>
        <footer>vibezzzzz — vibes, gambling and trivia for your Discord server.</footer>
      </body>
    </html>
  );
}
