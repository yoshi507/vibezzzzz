import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getStatus } from '../../../lib/blob';
import { canManageGuild, getSession } from '../../../lib/session';
import { botPresence, fmtNumber, guildIconUrl } from '../../../lib/format';
import { GiveMoneyForm, SettingsForm } from '../../../components/forms';

export const dynamic = 'force-dynamic';

export default async function ServerPage({ params }) {
  const { guildId } = await params;
  const session = await getSession();
  if (!session) redirect('/login');

  if (!canManageGuild(session, guildId)) {
    return (
      <>
        <h1>No access</h1>
        <div className="panel empty">
          You do not manage this server (Administrator or Manage Server permission required),
          so its settings are off limits. If your permissions changed recently, log out and
          back in to refresh them.
        </div>
        <p>
          <Link href="/servers">← Back to your servers</Link>
        </p>
      </>
    );
  }

  const status = await getStatus();
  const presence = botPresence(status);
  const guild = status?.guilds.find((g) => String(g.id) === String(guildId));
  const sessionGuild = session.user.guilds.find((g) => String(g.id) === String(guildId));
  const name = guild?.name || sessionGuild?.name || guildId;
  const icon = guildIconUrl(guild || sessionGuild);

  // A fresh snapshot that does not list this guild means the bot is not in it.
  if (status && !guild) {
    return (
      <>
        <h1>{name}</h1>
        <div className="panel empty">
          vibezzzzz is not in this server (or has not reported it yet), so there is nothing
          to configure here. Invite the bot first, then check back.
        </div>
        <p>
          <Link href="/servers">← Back to your servers</Link>
        </p>
      </>
    );
  }

  return (
    <>
      <div className="hero">
        {icon && <img className="avatar" src={icon} alt="" />}
        <div>
          <h1>{name}</h1>
          <p className="subtitle">
            {guild?.member_count != null ? `${fmtNumber(guild.member_count)} members · ` : ''}
            Server ID {guildId}
          </p>
          <span className={`pill ${presence.state}`}>
            <span className="dot" />
            {presence.label}
          </span>
        </div>
      </div>

      {!status && (
        <div className="notice warn">
          The bot has not reported in yet, so current settings are unknown and the form below
          starts from defaults. Changes are still queued and will apply when the bot next polls.
        </div>
      )}

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Server settings</h2>
        <SettingsForm guildId={guildId} settings={guild?.settings} />
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Give vibes</h2>
        <GiveMoneyForm guildId={guildId} />
      </div>

      <p>
        <Link href="/servers">← Back to your servers</Link>
      </p>
    </>
  );
}
