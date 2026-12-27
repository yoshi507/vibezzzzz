import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getOrigin, getRedirectUri } from '../../lib/session';

export const dynamic = 'force-dynamic';

export async function GET() {
  const clientId = process.env.DISCORD_CLIENT_ID;
  if (!clientId) {
    return new Response('DISCORD_CLIENT_ID is not set', { status: 503 });
  }

  const { proto } = await getOrigin();
  const redirectUri = await getRedirectUri();
  const state = randomBytes(16).toString('base64url');

  const authorizeUrl = new URL('https://discord.com/oauth2/authorize');
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('scope', 'identify guilds');
  authorizeUrl.searchParams.set('state', state);

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set('vz_oauth_state', state, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 10,
    secure: proto === 'https',
  });
  return response;
}
