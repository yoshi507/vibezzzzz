import { redirect } from 'next/navigation';
import { getStatus } from '../../lib/blob';
import { getSession, isOwner } from '../../lib/session';
import { botPresence } from '../../lib/format';
import { GiveMoneyForm, PersonalityForm } from '../../components/forms';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const session = await getSession();
  if (!session) redirect('/login');

  if (!isOwner(session.user.id)) {
    return (
      <>
        <h1>Admin</h1>
        <div className="panel empty">This page is for the bot owner only.</div>
      </>
    );
  }

  const status = await getStatus();
  const presence = botPresence(status);

  return (
    <>
      <h1>Admin</h1>
      <p className="subtitle">Owner-only controls. Changes are queued for the bot&apos;s next poll.</p>
      <span className={`pill ${presence.state}`}>
        <span className="dot" />
        {presence.label}
      </span>

      {!status && (
        <div className="notice warn">
          The bot has not reported in yet, so the current personality is unknown.
          Saving below still queues the new one.
        </div>
      )}

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>AI personality</h2>
        <PersonalityForm personality={status?.personality ?? ''} />
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Give vibes</h2>
        <GiveMoneyForm />
      </div>
    </>
  );
}
