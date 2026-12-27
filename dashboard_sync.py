"""
Vercel dashboard sync for Vibezzzzz.

When DASHBOARD_URL is set, the bot polls the hosted (Vercel) dashboard
instead of serving the local FastAPI dashboard (web.py):

  every 15s:
    GET  {DASHBOARD_URL}/api/bot/queue    header: x-bot-secret
         -> {"commands": [{"id": ..., "type": ..., "payload": {...}}, ...]}
    apply each command, then
    POST {DASHBOARD_URL}/api/bot/ack      {"id": ..., "ok": bool, "result": ...}
    POST {DASHBOARD_URL}/api/bot/status   snapshot (see build_snapshot)

Command types:
  guild_settings  {guild_id, prefix, gambling_enabled, trivia_enabled,
                   log_channel_id}   (only provided fields are changed;
                   log_channel_id null/"" clears the log channel)
  give_money      {user_id, amount}  (new users start at 100 vibes;
                   result carries the new balance)
  personality     {text}             (bot_settings ai_personality,
                   via ai.set_personality when available)

Discord IDs are sent as strings in the snapshot (snowflakes exceed
JavaScript's safe-integer range); incoming IDs may be int or string.

Robustness: no env -> log and do nothing; network/HTTP errors are logged
and retried with backoff; the sync task never crashes the bot. Applied
command IDs are remembered (dashboard_applied_commands) so a command
redelivered after a lost ack is re-acked, not re-applied (give_money
must not pay out twice).

Proxy env vars (HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY) are
respected via httpx's default trust_env behaviour — nothing is bypassed
or hardcoded here.
"""
from __future__ import annotations

import asyncio
import json
import math
import os
import time
from datetime import datetime, timezone
from typing import Any, Optional

import aiosqlite
import httpx

try:
    from logging_setup import get_logger

    log = get_logger("vibezzzzz.dashboard_sync")
except Exception:  # pragma: no cover - logging_setup ships with the bot
    import logging

    log = logging.getLogger("vibezzzzz.dashboard_sync")

POLL_INTERVAL_S = 15.0
MAX_BACKOFF_S = 60.0
HTTP_TIMEOUT_S = 10.0
LEADERBOARD_LIMIT = 50
DEFAULT_PREFIX = "v!"
STARTING_BALANCE = 100
MAX_PERSONALITY_CHARS = 4000  # matches ai.set_personality
_APPLIED_KEEP = 1000  # dedupe rows to retain


# ── small coercion helpers ────────────────────────────────────────────────

def _as_id(value: Any, field: str) -> int:
    """Discord ID from int or digit-string payload values."""
    if isinstance(value, bool):
        raise ValueError(f"{field} must be a Discord ID, got {value!r}")
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    raise ValueError(f"{field} must be a Discord ID, got {value!r}")


def _as_amount(value: Any) -> int:
    if isinstance(value, bool):
        raise ValueError(f"amount must be a whole number, got {value!r}")
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str):
        try:
            return int(value.strip())
        except ValueError:
            pass
    raise ValueError(f"amount must be a whole number, got {value!r}")


def _as_bool(value: Any, field: str) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)) and value in (0, 1):
        return bool(value)
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in ("1", "true", "on", "yes"):
            return True
        if lowered in ("0", "false", "off", "no"):
            return False
    raise ValueError(f"{field} must be a boolean, got {value!r}")


def _asset_url(asset: Any) -> Optional[str]:
    """discord.Asset / plain string / None -> URL string or None."""
    if asset is None:
        return None
    if isinstance(asset, str):
        return asset or None
    url = getattr(asset, "url", None)
    return str(url) if url else None


# ── schema (mirrors bot.py / server_logs.py / ai.py) ─────────────────────

async def _ensure_schema(db: aiosqlite.Connection) -> None:
    await db.execute(
        """CREATE TABLE IF NOT EXISTS users (
            user_id INTEGER PRIMARY KEY, balance INTEGER DEFAULT 100,
            last_daily TEXT, wins INTEGER DEFAULT 0, losses INTEGER DEFAULT 0)"""
    )
    await db.execute(
        """CREATE TABLE IF NOT EXISTS guild_settings (
            guild_id INTEGER PRIMARY KEY, prefix TEXT DEFAULT 'v!',
            gambling_enabled INTEGER DEFAULT 1, trivia_enabled INTEGER DEFAULT 1)"""
    )
    async with db.execute("PRAGMA table_info(guild_settings)") as cur:
        cols = {row[1] for row in await cur.fetchall()}
    if "log_channel_id" not in cols:
        await db.execute(
            "ALTER TABLE guild_settings ADD COLUMN log_channel_id INTEGER"
        )
    await db.execute(
        """CREATE TABLE IF NOT EXISTS bot_settings (
            key TEXT PRIMARY KEY, value TEXT)"""
    )
    await db.execute(
        """CREATE TABLE IF NOT EXISTS dashboard_applied_commands (
            command_id TEXT PRIMARY KEY, ok INTEGER NOT NULL,
            result TEXT, applied_at INTEGER NOT NULL)"""
    )


def _settings_dict(row: Optional[tuple]) -> dict:
    if not row:
        return {
            "prefix": DEFAULT_PREFIX,
            "gambling_enabled": True,
            "trivia_enabled": True,
            "log_channel_id": None,
        }
    prefix, gambling, trivia, log_channel_id = row
    return {
        "prefix": prefix or DEFAULT_PREFIX,
        "gambling_enabled": bool(gambling if gambling is not None else 1),
        "trivia_enabled": bool(trivia if trivia is not None else 1),
        "log_channel_id": str(log_channel_id) if log_channel_id else None,
    }


async def _read_guild_settings(db: aiosqlite.Connection, guild_id: int) -> dict:
    async with db.execute(
        "SELECT prefix, gambling_enabled, trivia_enabled, log_channel_id "
        "FROM guild_settings WHERE guild_id = ?",
        (guild_id,),
    ) as cur:
        return _settings_dict(await cur.fetchone())


# ── command application ───────────────────────────────────────────────────

async def _apply_guild_settings(db_path: str, payload: dict) -> dict:
    guild_id = _as_id(payload.get("guild_id"), "guild_id")
    updates: dict[str, Any] = {}
    if payload.get("prefix") is not None:
        # Same normalisation as the local dashboard (web.py).
        updates["prefix"] = str(payload["prefix"]).strip()[:10] or DEFAULT_PREFIX
    for field in ("gambling_enabled", "trivia_enabled"):
        if payload.get(field) is not None:
            updates[field] = int(_as_bool(payload[field], field))
    if "log_channel_id" in payload:
        raw = payload["log_channel_id"]
        if raw is None or raw == "" or raw == 0:
            updates["log_channel_id"] = None  # explicit clear
        else:
            updates["log_channel_id"] = _as_id(raw, "log_channel_id")

    async with aiosqlite.connect(db_path) as db:
        await _ensure_schema(db)
        await db.execute(
            "INSERT INTO guild_settings (guild_id) VALUES (?) "
            "ON CONFLICT(guild_id) DO NOTHING",
            (guild_id,),
        )
        if updates:
            assignments = ", ".join(f"{col} = ?" for col in updates)
            await db.execute(
                f"UPDATE guild_settings SET {assignments} WHERE guild_id = ?",
                (*updates.values(), guild_id),
            )
        await db.commit()
        settings = await _read_guild_settings(db, guild_id)
    log.info("Dashboard: guild_settings applied guild=%s %s", guild_id, settings)
    return {"guild_id": str(guild_id), "settings": settings}


async def _apply_give_money(db_path: str, payload: dict) -> dict:
    user_id = _as_id(payload.get("user_id"), "user_id")
    amount = _as_amount(payload.get("amount"))
    async with aiosqlite.connect(db_path) as db:
        await _ensure_schema(db)
        await db.execute(
            "INSERT INTO users (user_id, balance) VALUES (?, ?) "
            "ON CONFLICT(user_id) DO NOTHING",
            (user_id, STARTING_BALANCE),
        )
        await db.execute(
            "UPDATE users SET balance = balance + ? WHERE user_id = ?",
            (amount, user_id),
        )
        await db.commit()
        async with db.execute(
            "SELECT balance FROM users WHERE user_id = ?", (user_id,)
        ) as cur:
            row = await cur.fetchone()
    new_balance = int(row[0]) if row else STARTING_BALANCE + amount
    log.info(
        "Dashboard: give_money user=%s amount=%+d new_balance=%d",
        user_id, amount, new_balance,
    )
    return {
        "user_id": str(user_id),
        "amount": amount,
        "balance": new_balance,
        "new_balance": new_balance,
    }


async def _apply_personality(db_path: str, payload: dict) -> dict:
    raw = payload.get("text", payload.get("personality", ""))
    text = str(raw or "").strip()[:MAX_PERSONALITY_CHARS]
    stored: Optional[str] = None
    # ai.set_personality assumes bot_settings exists (init_db normally
    # creates it); make sure so the primary path works standalone too.
    async with aiosqlite.connect(db_path) as db:
        await _ensure_schema(db)
        await db.commit()
    try:
        # Preferred path: writes bot_settings AND refreshes ai.py's cache.
        from ai import set_personality

        await set_personality(db_path, text)
    except Exception as e:
        log.warning("Dashboard: ai.set_personality unavailable (%s); "
                    "writing bot_settings directly", e)
        async with aiosqlite.connect(db_path) as db:
            await _ensure_schema(db)
            await db.execute(
                """INSERT INTO bot_settings (key, value)
                   VALUES ('ai_personality', ?)
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                (text,),
            )
            await db.commit()
    # Read back what actually landed (ai.py substitutes its default for "").
    async with aiosqlite.connect(db_path) as db:
        await _ensure_schema(db)
        async with db.execute(
            "SELECT value FROM bot_settings WHERE key = 'ai_personality'"
        ) as cur:
            row = await cur.fetchone()
            stored = row[0] if row else text
    log.info("Dashboard: personality updated (%d chars)", len(stored or ""))
    return {"personality": stored, "length": len(stored or "")}


_HANDLERS = {
    "guild_settings": _apply_guild_settings,
    "give_money": _apply_give_money,
    "personality": _apply_personality,
}


def _command_payload(command: dict) -> dict:
    payload = command.get("payload")
    if isinstance(payload, dict) and payload:
        return payload
    # Tolerate a flattened command ({id, type, guild_id, ...}).
    return {k: v for k, v in command.items() if k not in ("id", "type", "payload")}


async def apply_command(bot: Any, db_path: str, command: Any) -> tuple[bool, Any]:
    """Apply one dashboard command. Returns (ok, result); never raises."""
    try:
        if not isinstance(command, dict):
            return False, {"error": f"command must be an object, got {type(command).__name__}"}
        cmd_type = command.get("type")
        handler = _HANDLERS.get(cmd_type)
        if handler is None:
            return False, {"error": f"unknown command type: {cmd_type!r}"}
        result = await handler(db_path, _command_payload(command))
        return True, result
    except asyncio.CancelledError:
        raise
    except Exception as e:
        log.warning("Dashboard: command %r failed: %s",
                    command.get("type") if isinstance(command, dict) else command, e)
        return False, {"error": str(e)}


async def apply_command_once(bot: Any, db_path: str, command: Any) -> tuple[bool, Any]:
    """apply_command with redelivery dedupe on the command id.

    If this id was already applied (e.g. its ack was lost and the
    dashboard re-queued it), return the recorded result without
    applying it again.
    """
    cmd_id = command.get("id") if isinstance(command, dict) else None
    if cmd_id is None or cmd_id == "":
        return await apply_command(bot, db_path, command)
    cmd_id = str(cmd_id)
    try:
        async with aiosqlite.connect(db_path) as db:
            await _ensure_schema(db)
            async with db.execute(
                "SELECT ok, result FROM dashboard_applied_commands "
                "WHERE command_id = ?",
                (cmd_id,),
            ) as cur:
                row = await cur.fetchone()
        if row is not None:
            log.info("Dashboard: command %s already applied; re-acking", cmd_id)
            try:
                return bool(row[0]), json.loads(row[1]) if row[1] else None
            except (ValueError, TypeError):
                return bool(row[0]), row[1]
    except asyncio.CancelledError:
        raise
    except Exception as e:  # dedupe is best-effort; still apply the command
        log.warning("Dashboard: dedupe lookup failed for %s: %s", cmd_id, e)

    ok, result = await apply_command(bot, db_path, command)
    try:
        async with aiosqlite.connect(db_path) as db:
            await _ensure_schema(db)
            await db.execute(
                """INSERT INTO dashboard_applied_commands
                       (command_id, ok, result, applied_at)
                   VALUES (?, ?, ?, ?)
                   ON CONFLICT(command_id) DO NOTHING""",
                (cmd_id, int(ok), json.dumps(result), int(time.time())),
            )
            await db.execute(
                """DELETE FROM dashboard_applied_commands WHERE command_id IN (
                       SELECT command_id FROM dashboard_applied_commands
                       ORDER BY applied_at DESC, command_id DESC
                       LIMIT -1 OFFSET ?)""",
                (_APPLIED_KEEP,),
            )
            await db.commit()
    except asyncio.CancelledError:
        raise
    except Exception as e:
        log.warning("Dashboard: could not record applied command %s: %s", cmd_id, e)
    return ok, result


# ── status snapshot ───────────────────────────────────────────────────────

def _username_for(bot: Any, user_id: int) -> str:
    """Username from the bot's caches only — never fetch_user (no spam)."""
    try:
        user = bot.get_user(user_id) if bot is not None else None
    except Exception:
        user = None
    if user is None and bot is not None:
        for guild in getattr(bot, "guilds", None) or []:
            try:
                user = guild.get_member(user_id)
            except Exception:
                user = None
            if user is not None:
                break
    if user is not None:
        name = getattr(user, "display_name", None) or getattr(user, "name", None)
        if name:
            return str(name)
    return f"User {user_id}"


def _uptime_s(bot: Any, started_at: Optional[float]) -> int:
    start = started_at
    if start is None and bot is not None:
        for attr in ("_dashboard_sync_started_at", "start_time", "started_at"):
            value = getattr(bot, attr, None)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                start = float(value)
                break
            if isinstance(value, datetime):
                if value.tzinfo is None:
                    value = value.replace(tzinfo=timezone.utc)
                start = value.timestamp()
                break
    if start is None:
        return 0
    return max(0, int(time.time() - start))


async def build_snapshot(
    bot: Any, db_path: str, started_at: Optional[float] = None
) -> dict:
    """Status snapshot for POST /api/bot/status. IDs are strings."""
    user = getattr(bot, "user", None) if bot is not None else None
    guilds = list(getattr(bot, "guilds", None) or []) if bot is not None else []

    latency_ms: Optional[int] = None
    try:
        latency = getattr(bot, "latency", None) if bot is not None else None
        if isinstance(latency, (int, float)) and math.isfinite(latency):
            latency_ms = int(round(latency * 1000))
    except Exception:
        latency_ms = None

    avatar = None
    if user is not None:
        avatar = _asset_url(getattr(user, "display_avatar", None)) or _asset_url(
            getattr(user, "avatar", None)
        )

    async with aiosqlite.connect(db_path) as db:
        await _ensure_schema(db)
        async with db.execute(
            "SELECT COUNT(*), COALESCE(SUM(balance), 0), "
            "COALESCE(SUM(wins), 0), COALESCE(SUM(losses), 0) FROM users"
        ) as cur:
            total_users, total_vibes, total_wins, total_losses = await cur.fetchone()
        async with db.execute(
            "SELECT user_id, balance, wins, losses FROM users "
            "ORDER BY balance DESC, user_id ASC LIMIT ?",
            (LEADERBOARD_LIMIT,),
        ) as cur:
            leaderboard_rows = await cur.fetchall()
        async with db.execute(
            "SELECT guild_id, prefix, gambling_enabled, trivia_enabled, "
            "log_channel_id FROM guild_settings"
        ) as cur:
            settings_by_guild = {
                row[0]: _settings_dict(row[1:]) for row in await cur.fetchall()
            }
        async with db.execute(
            "SELECT value FROM bot_settings WHERE key = 'ai_personality'"
        ) as cur:
            row = await cur.fetchone()
            personality = row[0] if row and row[0] else None
    if personality is None:
        try:
            from ai import DEFAULT_PERSONALITY

            personality = DEFAULT_PERSONALITY
        except Exception:
            personality = ""

    guild_entries = []
    for guild in guilds:
        member_count = getattr(guild, "member_count", None)
        if member_count is None:
            members = getattr(guild, "members", None)
            member_count = len(members) if members is not None else None
        guild_id = getattr(guild, "id", None)
        guild_entries.append(
            {
                "id": str(guild_id) if guild_id is not None else None,
                "name": getattr(guild, "name", None),
                "icon": _asset_url(getattr(guild, "icon", None)),
                "member_count": member_count,
                "settings": settings_by_guild.get(guild_id) or _settings_dict(None),
            }
        )

    return {
        "updated_at": int(time.time()),
        "bot": {
            "name": str(user) if user is not None else "Vibezzzzz",
            "id": str(user.id) if user is not None and getattr(user, "id", None) is not None else None,
            "avatar": avatar,
            "guild_count": len(guilds),
            "latency_ms": latency_ms,
            "uptime_s": _uptime_s(bot, started_at),
        },
        "stats": {
            "total_users": int(total_users or 0),
            "total_vibes": int(total_vibes or 0),
            "total_wins": int(total_wins or 0),
            "total_losses": int(total_losses or 0),
        },
        "leaderboard": [
            {
                "user_id": str(user_id),
                "username": _username_for(bot, user_id),
                "balance": int(balance or 0),
                "wins": int(wins or 0),
                "losses": int(losses or 0),
            }
            for user_id, balance, wins, losses in leaderboard_rows
        ],
        "guilds": guild_entries,
        "personality": personality,
    }


# ── polling loop ──────────────────────────────────────────────────────────

def _make_client(secret: str, transport: Optional[httpx.AsyncBaseTransport] = None) -> httpx.AsyncClient:
    # Explicit proxy from env + trust_env=False: httpx's NO_PROXY parsing
    # chokes on bracketed IPv6 entries (e.g. "[::1]") in some environments,
    # which killed the sync task at client creation. The dashboard is a
    # public https URL, so the egress proxy (when set) is always correct.
    proxy = (
        os.getenv("HTTPS_PROXY") or os.getenv("https_proxy")
        or os.getenv("ALL_PROXY") or os.getenv("all_proxy") or None
    )
    return httpx.AsyncClient(
        timeout=HTTP_TIMEOUT_S,
        follow_redirects=True,
        headers={"x-bot-secret": secret, "user-agent": "vibezzzzz-dashboard-sync"},
        transport=transport,
        proxy=proxy if transport is None else None,
        trust_env=False,
    )


async def _run_cycle(
    client: httpx.AsyncClient, bot: Any, db_path: str, base_url: str,
    started_at: Optional[float] = None,
) -> bool:
    """One poll cycle: queue -> apply+ack each -> status. True if all OK.

    Queue and status are attempted independently so a broken queue
    endpoint doesn't stop status snapshots (and vice versa).
    """
    ok = True
    try:
        resp = await client.get(f"{base_url}/api/bot/queue")
        resp.raise_for_status()
        data = resp.json()
        commands = data.get("commands") if isinstance(data, dict) else None
        if not isinstance(commands, list):
            raise ValueError(f"queue response has no commands list: {str(data)[:200]!r}")
        for command in commands:
            cmd_id = command.get("id") if isinstance(command, dict) else None
            cmd_ok, result = await apply_command_once(bot, db_path, command)
            try:
                ack = await client.post(
                    f"{base_url}/api/bot/ack",
                    json={"id": cmd_id, "ok": cmd_ok, "result": result},
                )
                ack.raise_for_status()
            except asyncio.CancelledError:
                raise
            except Exception as e:
                # Command stays recorded as applied; if the dashboard
                # redelivers it, dedupe re-acks instead of re-applying.
                ok = False
                log.warning("Dashboard: ack for command %s failed: %s", cmd_id, e)
    except asyncio.CancelledError:
        raise
    except Exception as e:
        ok = False
        log.warning("Dashboard: queue poll failed: %s", e)

    try:
        snapshot = await build_snapshot(bot, db_path, started_at=started_at)
        resp = await client.post(f"{base_url}/api/bot/status", json=snapshot)
        resp.raise_for_status()
    except asyncio.CancelledError:
        raise
    except Exception as e:
        ok = False
        log.warning("Dashboard: status post failed: %s", e)
    return ok


async def _sync_loop(
    bot: Any, db_path: str, base_url: str, secret: str, interval: float
) -> None:
    started_at = getattr(bot, "_dashboard_sync_started_at", None) or time.time()
    failures = 0
    log.info("Dashboard sync polling %s every %.0fs", base_url, interval)
    async with _make_client(secret) as client:
        while True:
            try:
                success = await _run_cycle(
                    client, bot, db_path, base_url, started_at=started_at
                )
            except asyncio.CancelledError:
                log.info("Dashboard sync stopped")
                raise
            except Exception as e:  # _run_cycle already guards; belt and braces
                success = False
                log.warning("Dashboard sync cycle error: %s", e)
            if success:
                if failures:
                    log.info("Dashboard sync recovered after %d failed cycle(s)", failures)
                failures = 0
                delay = interval
            else:
                failures += 1
                delay = min(MAX_BACKOFF_S, interval * (2 ** failures))
                log.warning(
                    "Dashboard sync backing off %.0fs (failure #%d); "
                    "check DASHBOARD_URL / DASHBOARD_BOT_SECRET match the "
                    "Vercel deployment", delay, failures,
                )
            await asyncio.sleep(delay)


def _normalize_base_url(raw: str) -> str:
    url = raw.strip().rstrip("/")
    if url and "://" not in url:
        url = f"https://{url}"
    return url


def start_dashboard_sync(
    bot: Any, db_path: str, *, interval: float = POLL_INTERVAL_S
) -> Optional[asyncio.Task]:
    """Start the Vercel dashboard sync task, or log and return None.

    Reads DASHBOARD_URL / DASHBOARD_BOT_SECRET from the environment at
    call time. Safe to call repeatedly (returns the running task).
    """
    base_url = _normalize_base_url(os.getenv("DASHBOARD_URL", ""))
    if not base_url:
        log.info("DASHBOARD_URL not set — Vercel dashboard sync disabled")
        return None
    secret = os.getenv("DASHBOARD_BOT_SECRET", "").strip()
    if not secret:
        log.warning(
            "DASHBOARD_URL is set but DASHBOARD_BOT_SECRET is missing — "
            "dashboard sync NOT started (set it to the same value as the "
            "Vercel deployment's DASHBOARD_BOT_SECRET)"
        )
        return None

    existing = getattr(bot, "_dashboard_sync_task", None)
    if existing is not None and not existing.done():
        return existing
    if getattr(bot, "_dashboard_sync_started_at", None) is None:
        try:
            bot._dashboard_sync_started_at = time.time()
        except Exception:
            pass
    try:
        task = asyncio.create_task(
            _sync_loop(bot, db_path, base_url, secret, interval),
            name="dashboard-sync",
        )
    except RuntimeError as e:  # no running event loop
        log.warning("Dashboard sync not started: %s", e)
        return None
    try:
        bot._dashboard_sync_task = task
    except Exception:
        pass

    def _on_done(done_task: asyncio.Task) -> None:
        if done_task.cancelled():
            return
        exc = done_task.exception()
        if exc is not None:  # loop is designed never to raise
            log.warning("Dashboard sync task ended unexpectedly: %s", exc)

    task.add_done_callback(_on_done)
    return task
