import { getQueue } from '../../../../lib/blob';
import { botAuthError } from '../../../../lib/bot-auth';

export const dynamic = 'force-dynamic';

/** Pending commands only, oldest first, for the bot to execute. */
export async function GET(request) {
  const authError = botAuthError(request);
  if (authError) return authError;

  const queue = await getQueue();
  const commands = queue.commands.filter((command) => command.status === 'pending');
  return Response.json({ commands });
}
