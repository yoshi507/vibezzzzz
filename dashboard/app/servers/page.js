import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getStatus } from '../../lib/blob';
import { getSession, isOwner } from '../../lib/session';
import { botPresence, fmtNumber, guildIconUrl } from '../../lib/format';

export const dynamic = 'force-dynamic';

export default async function ServersPage() {
  const session = await getSession();
  if (!session) redirect('/login');

  const status = await getStatus();
  const presence = botPresence(status);
  const manageableIds = new Set(session.user.guilds.map((guild) => String(guild.id)));

  // Servers the user can manage AND the bot is in. Owners see every server
  // the bot is in, since they can manage any of them from here.
  const servers = (status?.guilds ?? []).filter(
    (guild) => isOwner(session.user.id) || manageableIds.has(String(guild.id))
  );

  return (
    <>
      <h1>Your servers</h1>
      <p className="subtitle">Servers you manage where vibezzzzz is a member.</p>
      <span className={`pill ${presence.state}`}>
        <span className="dot" />
        {presence.label}
      </span>

      {!status ? (
        <div className="panel empty">
          The bot has not reported in yet, so we cannot tell which of your servers it is in.
          Once it sends a status snapshot, your servers will appear here.
        </div>
      ) : servers.length === 0 ? (
        <div className="panel empty">
          No matching servers. You need Administrator or Manage Server permission in a server
          that vibezzzzz has joined — and if you just got those permissions, log out and back
          in so Discord refreshes your server list.
        </div>
      ) : (
        <div className="server-list" style={{ marginTop: '1.5rem' }}>
          {servers.map((guild) => {
            const icon = guildIconUrl(guild);
            return (
              <Link key={guild.id} href={`/servers/${guild.id}`} className="server-card">
                {icon ? (
                  <img src={icon} alt="" />
                ) : (
                  <span className="icon-fallback">{(guild.name || '?').charAt(0).toUpperCase()}</span>
                )}
                <span>
                  <span className="name">{guild.name || guild.id}</span>
                  <br />
                  <span className="meta">
                    {guild.member_count != null
                      ? `${fmtNumber(guild.member_count)} members`
                      : 'Member count unknown'}
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
