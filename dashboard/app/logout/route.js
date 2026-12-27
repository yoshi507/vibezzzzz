import { NextResponse } from 'next/server';
import { SESSION_COOKIE, getOrigin } from '../../lib/session';

export const dynamic = 'force-dynamic';

async function logout() {
  const { origin } = await getOrigin();
  const response = NextResponse.redirect(new URL('/', origin));
  response.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}

export const GET = logout;
export const POST = logout;
