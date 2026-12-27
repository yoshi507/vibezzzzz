import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  createSessionToken,
  getOrigin,
  getRedirectUri,
} from '../../lib/session';

export const dynamic = 'force-dynamic';

// Discord permission bits: ADMINISTRATOR (0x8) | MANAGE_GUILD (0x20)
const MANAGEABLE = 0x8n | 0x20n;

function isManageable(guild) {
  if (guild.owner) return true;
  try {
    return (BigInt(guild.permissions ?? '0') & MANAGEABLE) !== 0n;
  } catch {
    return false;
  }
}

export async function GET(request) {
  const { origin, proto } = await getOrigin();
  const fail = () => NextResponse.redirect(new URL('/?error=login_failed', origin));

  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookieStore = await cookies();
  const expectedState = cookieStore.get('vz_oauth_state')?.value;
  if (!code || !state || !expectedState || state !== expectedState) return fail();

  const clientId = process.env.DISCORD_CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return fail();

  try {
    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: await getRedirectUri(),
      }),
    });
    if (!tokenRes.ok) return fail();
    const token = await tokenRes.json();
    if (!token.access_token) return fail();

    const authHeaders = { Authorization: `Bearer ${token.access_token}` };
    const [userRes, guildsRes] = await Promise.all([
      fetch('https://discord.com/api/users/@me', { headers: authHeaders }),
      fetch('https://discord.com/api/users/@me/guilds', { headers: authHeaders }),
    ]);
    if (!userRes.ok || !guildsRes.ok) return fail();

    const discordUser = await userRes.json();
    const discordGuilds = await guildsRes.json();

    const user = {
      id: discordUser.id,
      username: discordUser.username,
      avatar: discordUser.avatar ?? null,
      guilds: (Array.isArray(discordGuilds) ? discordGuilds : [])
        .filter(isManageable)
        .map((guild) => ({ id: guild.id, name: guild.name, icon: guild.icon ?? null })),
    };

    const response = NextResponse.redirect(new URL('/servers', origin));
    response.cookies.set(SESSION_COOKIE, createSessionToken(user), {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE,
      secure: proto === 'https',
    });
    response.cookies.delete('vz_oauth_state');
    return response;
  } catch {
    return fail();
  }
}
