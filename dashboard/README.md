# vibezzzzz dashboard

Next.js (App Router, plain JS) dashboard for the **vibezzzzz** Discord bot:
public stats / leaderboard, Discord login, per-server settings, and an
owner-only admin page.

The bot does not run here. It runs elsewhere (Muse VM) and **polls this
dashboard** — the dashboard never connects to the bot directly. All shared
state lives in two private Vercel Blob files, so the dashboard works on
serverless hosting with no database and no always-on server.

## Architecture

```
Browser ──► Next.js dashboard (Vercel)
              │  reads/writes private blobs
              ▼
        Vercel Blob (private store)
          vibezzzzz/status.json   bot-written snapshot (read by pages)
          vibezzzzz/queue.json    commands waiting for the bot
              ▲
              │  polls over HTTPS with x-bot-secret header
        vibezzzzz bot (Muse VM)
```

- **status.json** — the bot POSTs a full snapshot to `/api/bot/status`; it is
  stored verbatim. Pages render from it. If it is missing or old, pages show
  an honest bot-offline / stale state instead of made-up numbers.
- **queue.json** — `{ commands: [{ id, type, payload, created_at, status, result }] }`.
  Dashboard forms append `pending` commands via `POST /api/command`. The bot
  fetches pending commands from `GET /api/bot/queue`, executes them, and
  acknowledges each with `POST /api/bot/ack` (`done`/`failed` + result).
  Old `done` commands are pruned to the most recent 50 on ack.

Both blobs are read/written with `@vercel/blob` using `access: 'private'`,
`allowOverwrite: true`, `cacheControlMaxAge: 0`, and reads bypass the CDN
cache (`useCache: false`) so pages and the bot see the latest write.

> Note: queue updates are read-modify-write on a single JSON blob. That is
> fine for this dashboard's traffic (a human clicking save, one bot acking),
> but two writes in the same instant could race. If that ever matters, the
> queue is the piece to move to a real database.

### Status snapshot shape (bot → dashboard)

```json
{
  "updated_at": "2026-12-27T09:00:00.000Z",
  "bot": { "name": "vibezzzzz", "id": "…", "avatar": "hash-or-url",
           "guild_count": 3, "latency_ms": 42, "uptime_s": 86400 },
  "stats": { "total_users": 120, "total_vibes": 50000,
             "total_wins": 300, "total_losses": 280 },
  "leaderboard": [{ "user_id": "…", "username": "…", "balance": 9000,
                    "wins": 40, "losses": 12 }],
  "guilds": [{ "id": "…", "name": "…", "icon": "hash-or-null",
               "member_count": 50,
               "settings": { "prefix": "!", "gambling_enabled": true,
                             "trivia_enabled": true, "log_channel_id": null } }],
  "personality": "current AI personality text"
}
```

Bot presence on the site comes from `updated_at`: ≤ 3 minutes old = online,
older = stale, no snapshot = offline.

### Commands (dashboard → bot)

`POST /api/command` with a logged-in session, body `{ type, payload }`,
returns `{ ok: true, id }`:

| type             | payload                                                        | who                     |
| ---------------- | -------------------------------------------------------------- | ----------------------- |
| `guild_settings` | `{ guild_id, prefix, gambling_enabled, trivia_enabled, log_channel_id }` | manages that guild, or owner |
| `give_money`     | `{ guild_id, user_id, amount }`                                | manages that guild, or owner (no `guild_id` = owner only) |
| `personality`    | `{ text }`                                                     | owner only              |

### Bot API (all require header `x-bot-secret: <DASHBOARD_BOT_SECRET>`)

| route               | description                                            |
| ------------------- | ------------------------------------------------------ |
| `POST /api/bot/status` | store the status snapshot (body = snapshot JSON)    |
| `GET /api/bot/queue`   | `{ commands: [...] }` — pending commands only       |
| `POST /api/bot/ack`    | `{ id, ok, result }` — mark done/failed, prune done |

The secret comparison is timing-safe.

### Auth

Discord OAuth2, scopes `identify guilds`. `/login` redirects to Discord,
`/callback` exchanges the code, fetches the user and their guilds, keeps the
guilds where the user is owner or has Administrator (`0x8`) / Manage Guild
(`0x20`), and sets a signed HMAC session cookie (`vz_session`, httpOnly,
7 days) containing `{ user: { id, username, avatar, guilds: [{id,name,icon}] } }`.

The OAuth `redirect_uri` is derived from the request host
(`x-forwarded-host` / `x-forwarded-proto`), i.e. `https://<host>/callback`
in production — so **add that exact URL to the Discord application's OAuth2
redirects** for every domain you deploy to. No public-URL env var needed.

Owners (`BOT_OWNER_IDS`) can manage every server the bot is in and get the
`/admin` page (AI personality + give vibes).

## Routes

| route               | description                                          |
| ------------------- | ---------------------------------------------------- |
| `/`                 | bot status, headline stats, top 5                    |
| `/leaderboard`      | full leaderboard                                     |
| `/stats`            | totals, win rate, bot latency/uptime                 |
| `/login`, `/callback`, `/logout` | Discord OAuth flow                      |
| `/servers`          | your manageable servers ∩ servers the bot is in      |
| `/servers/[guildId]`| settings form + give-vibes form                      |
| `/admin`            | owner only: personality + give vibes                 |

## Environment variables

| name                    | description                                                        |
| ----------------------- | ------------------------------------------------------------------ |
| `DISCORD_CLIENT_ID`     | Discord application client ID                                      |
| `DISCORD_CLIENT_SECRET` | Discord application client secret                                  |
| `DASHBOARD_SECRET_KEY`  | long random string; signs the session cookie (HMAC)                |
| `DASHBOARD_BOT_SECRET`  | shared secret the bot sends as `x-bot-secret`                      |
| `BOT_OWNER_IDS`         | comma-separated Discord user IDs with owner/admin access           |
| `BLOB_READ_WRITE_TOKEN` | set automatically by Vercel when a **private** Blob store is connected to the project; only set manually for local dev against a real store |

See `.env.example`. Never commit real values.

## Local development

```bash
npm install
cp .env.example .env.local   # fill in real values
npm run dev
```

For local OAuth, add `http://localhost:3000/callback` to the Discord app's
redirects. Without a Blob token the site still runs and shows the
bot-offline state; queueing commands and bot API writes need a real
(private) Blob store.

```bash
npm run build   # production build
npm start
```

## Deploying (Vercel)

1. Import this folder as a Vercel project (framework preset: Next.js).
2. Storage → create a **Blob** store with **private** access and connect it
   to the project (this sets `BLOB_READ_WRITE_TOKEN`).
3. Set the environment variables above.
4. Add `https://<your-domain>/callback` to the Discord application's OAuth2
   redirects.
5. Point the bot at `https://<your-domain>` with the matching
   `DASHBOARD_BOT_SECRET`.
