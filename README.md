# Vibezzzzz

Discord bot (OwO-style economy + moderation + cats + music + dashboard).

## Run

1. Copy `.env.example` and set tokens
2. `pip install -r requirements.txt`
3. `python bot.py`

## Layout

- `bot.py` — main bot
- `dashboard_sync.py` — Vercel dashboard sync (polls for commands, posts status)
- `web.py` — local dashboard (FastAPI, fallback when no `DASHBOARD_URL`)
- `ai.py` — Groq AI
- `cats.py` — cat collection
- `extras.py` — counting, tickets, giveaways, AFK, summary, messages, say
- `moderation.py` — jail, ban, lock, etc.
- `security.py` — antinuke, antiraid, verify, autorole
- `music.py` — play / SoundCloud fallback
- `server_logs.py` — Circle-style event logs
- `logging_setup.py` — advanced logging
- `templates/` — dashboard HTML

Optional: `SYNC_GUILD_ID`, `YTDLP_COOKIES`, `GROQ_API_KEY`, `BOT_OWNER_IDS`

## Dashboard

Two modes, picked by env at startup:

- **Vercel dashboard (recommended):** set `DASHBOARD_URL`
  (e.g. `https://vibezzzzz-dashboard.vercel.app`) and
  `DASHBOARD_BOT_SECRET` (same value as in the Vercel deployment).
  Every 15s the bot polls `GET /api/bot/queue` (header `x-bot-secret`),
  applies queued commands (`guild_settings`, `give_money`, `personality`),
  acks each via `POST /api/bot/ack`, and posts a status snapshot
  (bot info, economy stats, top-50 leaderboard, guilds + settings,
  AI personality) to `POST /api/bot/status`. Discord IDs are sent as
  strings. The local dashboard is skipped in this mode. Sync errors are
  logged and retried with backoff — they never crash the bot, and
  standard proxy env vars (`HTTPS_PROXY`, etc.) are respected.
- **Local dashboard:** leave `DASHBOARD_URL` unset and the built-in
  FastAPI dashboard (`web.py`) runs as before, using the
  `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` / `DASHBOARD_*` OAuth
  settings in `.env.example`.
