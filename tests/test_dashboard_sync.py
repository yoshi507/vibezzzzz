"""Unit tests for dashboard_sync — temp SQLite DB + fake bot, no network.

Run:  python -m unittest discover -s tests -v
"""
import json
import os
import sqlite3
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import httpx  # noqa: E402

import dashboard_sync as ds  # noqa: E402


def fake_bot():
    cached_user = SimpleNamespace(
        id=111, name="alice", display_name="Alice ✨",
        display_avatar=SimpleNamespace(url="https://cdn.example/alice.png"),
    )
    guild = SimpleNamespace(
        id=999888777666555444,
        name="Vibe HQ",
        icon=SimpleNamespace(url="https://cdn.example/icon.png"),
        member_count=42,
        get_member=lambda uid: None,
    )
    guild_no_icon = SimpleNamespace(
        id=123456789012345678, name="Quiet Corner", icon=None,
        member_count=None, members=[object(), object()],
        get_member=lambda uid: None,
    )
    class FakeBotUser:
        id = 555444333222111000
        name = "Vibezzzzz"
        display_avatar = SimpleNamespace(url="https://cdn.example/bot.png")

        def __str__(self):
            return "Vibezzzzz"

    return SimpleNamespace(
        user=FakeBotUser(),
        guilds=[guild, guild_no_icon],
        latency=0.042,
        get_user=lambda uid: cached_user if uid == 111 else None,
    )


class DashboardSyncTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmp.name) / "vibezzzzz.db")
        self.bot = fake_bot()

    def tearDown(self):
        self.tmp.cleanup()

    def query(self, sql, params=()):
        with sqlite3.connect(self.db_path) as conn:
            return conn.execute(sql, params).fetchall()

    # ── give_money ────────────────────────────────────────────────────
    async def test_give_money_new_and_existing_user(self):
        ok, result = await ds.apply_command(self.bot, self.db_path, {
            "id": "c1", "type": "give_money",
            "payload": {"user_id": "111", "amount": 250},
        })
        self.assertTrue(ok)
        self.assertEqual(result["new_balance"], 350)  # 100 start + 250
        self.assertEqual(result["balance"], 350)
        self.assertEqual(result["user_id"], "111")

        ok, result = await ds.apply_command(self.bot, self.db_path, {
            "id": "c2", "type": "give_money",
            "payload": {"user_id": 111, "amount": "-50"},
        })
        self.assertTrue(ok)
        self.assertEqual(result["new_balance"], 300)
        self.assertEqual(
            self.query("SELECT balance FROM users WHERE user_id = 111"), [(300,)]
        )

    async def test_give_money_invalid_payload_fails_cleanly(self):
        for payload in ({"user_id": "nope", "amount": 5},
                        {"user_id": 111, "amount": "lots"},
                        {"amount": 5}):
            ok, result = await ds.apply_command(self.bot, self.db_path, {
                "id": "bad", "type": "give_money", "payload": payload,
            })
            self.assertFalse(ok)
            self.assertIn("error", result)

    async def test_redelivered_command_not_applied_twice(self):
        command = {"id": "dup-1", "type": "give_money",
                   "payload": {"user_id": 222, "amount": 100}}
        ok1, result1 = await ds.apply_command_once(self.bot, self.db_path, command)
        ok2, result2 = await ds.apply_command_once(self.bot, self.db_path, command)
        self.assertTrue(ok1 and ok2)
        self.assertEqual(result1, result2)
        self.assertEqual(result2["new_balance"], 200)  # paid once, not twice
        self.assertEqual(
            self.query("SELECT balance FROM users WHERE user_id = 222"), [(200,)]
        )

    # ── guild_settings ────────────────────────────────────────────────
    async def test_guild_settings_full_then_partial_then_clear_log(self):
        gid = "999888777666555444"
        ok, result = await ds.apply_command(self.bot, self.db_path, {
            "id": "g1", "type": "guild_settings",
            "payload": {"guild_id": gid, "prefix": "yo ",
                        "gambling_enabled": False, "trivia_enabled": True,
                        "log_channel_id": "777666555444333222"},
        })
        self.assertTrue(ok)
        self.assertEqual(result["settings"], {
            "prefix": "yo", "gambling_enabled": False, "trivia_enabled": True,
            "log_channel_id": "777666555444333222",
        })

        # Partial update leaves the rest alone.
        ok, result = await ds.apply_command(self.bot, self.db_path, {
            "id": "g2", "type": "guild_settings",
            "payload": {"guild_id": gid, "trivia_enabled": 0},
        })
        self.assertTrue(ok)
        self.assertEqual(result["settings"]["prefix"], "yo")
        self.assertEqual(result["settings"]["gambling_enabled"], False)
        self.assertEqual(result["settings"]["trivia_enabled"], False)
        self.assertEqual(result["settings"]["log_channel_id"], "777666555444333222")

        # Explicit null clears the log channel.
        ok, result = await ds.apply_command(self.bot, self.db_path, {
            "id": "g3", "type": "guild_settings",
            "payload": {"guild_id": gid, "log_channel_id": None},
        })
        self.assertTrue(ok)
        self.assertIsNone(result["settings"]["log_channel_id"])

    # ── personality ───────────────────────────────────────────────────
    async def test_personality_writes_bot_settings(self):
        ok, result = await ds.apply_command(self.bot, self.db_path, {
            "id": "p1", "type": "personality",
            "payload": {"text": "  You are a very chill bot.  "},
        })
        self.assertTrue(ok)
        self.assertEqual(result["personality"], "You are a very chill bot.")
        self.assertEqual(
            self.query("SELECT value FROM bot_settings WHERE key = 'ai_personality'"),
            [("You are a very chill bot.",)],
        )

    async def test_unknown_command_type(self):
        ok, result = await ds.apply_command(self.bot, self.db_path, {
            "id": "x", "type": "explode", "payload": {},
        })
        self.assertFalse(ok)
        self.assertIn("unknown command type", result["error"])

    # ── snapshot ──────────────────────────────────────────────────────
    async def test_snapshot_shape(self):
        await ds.apply_command(self.bot, self.db_path, {
            "id": "s1", "type": "give_money",
            "payload": {"user_id": 111, "amount": 900},
        })  # Alice: 1000, username from cache
        await ds.apply_command(self.bot, self.db_path, {
            "id": "s2", "type": "give_money",
            "payload": {"user_id": 333, "amount": 0},
        })  # uncached user: fallback name
        await ds.apply_command(self.bot, self.db_path, {
            "id": "s3", "type": "guild_settings",
            "payload": {"guild_id": "999888777666555444", "prefix": "!",
                        "gambling_enabled": True, "trivia_enabled": False,
                        "log_channel_id": "777666555444333222"},
        })
        await ds.apply_command(self.bot, self.db_path, {
            "id": "s4", "type": "personality",
            "payload": {"text": "Snapshot personality"},
        })

        snap = await ds.build_snapshot(
            self.bot, self.db_path, started_at=time.time() - 65
        )
        self.assertIsInstance(snap["updated_at"], int)
        self.assertEqual(snap["bot"]["id"], "555444333222111000")
        self.assertEqual(snap["bot"]["avatar"], "https://cdn.example/bot.png")
        self.assertEqual(snap["bot"]["guild_count"], 2)
        self.assertEqual(snap["bot"]["latency_ms"], 42)
        self.assertGreaterEqual(snap["bot"]["uptime_s"], 65)
        self.assertEqual(snap["stats"], {
            "total_users": 2, "total_vibes": 1100,
            "total_wins": 0, "total_losses": 0,
        })
        self.assertEqual(snap["leaderboard"][0], {
            "user_id": "111", "username": "Alice ✨",
            "balance": 1000, "wins": 0, "losses": 0,
        })
        self.assertEqual(snap["leaderboard"][1]["username"], "User 333")
        guilds = {g["id"]: g for g in snap["guilds"]}
        self.assertEqual(guilds["999888777666555444"]["icon"],
                         "https://cdn.example/icon.png")
        self.assertEqual(guilds["999888777666555444"]["member_count"], 42)
        self.assertEqual(guilds["999888777666555444"]["settings"], {
            "prefix": "!", "gambling_enabled": True, "trivia_enabled": False,
            "log_channel_id": "777666555444333222",
        })
        # Guild with no stored settings gets defaults.
        self.assertEqual(guilds["123456789012345678"]["settings"], {
            "prefix": "v!", "gambling_enabled": True, "trivia_enabled": True,
            "log_channel_id": None,
        })
        self.assertIsNone(guilds["123456789012345678"]["icon"])
        self.assertEqual(guilds["123456789012345678"]["member_count"], 2)
        self.assertEqual(snap["personality"], "Snapshot personality")
        json.dumps(snap)  # must be JSON-serialisable as-is

    # ── start / env handling ──────────────────────────────────────────
    async def test_start_without_env_returns_none(self):
        with mock.patch.dict(os.environ):
            os.environ.pop("DASHBOARD_URL", None)
            os.environ.pop("DASHBOARD_BOT_SECRET", None)
            self.assertIsNone(ds.start_dashboard_sync(self.bot, self.db_path))

    async def test_start_with_url_but_no_secret_returns_none(self):
        with mock.patch.dict(os.environ, {
            "DASHBOARD_URL": "https://vibezzzzz-dashboard.vercel.app",
        }):
            os.environ.pop("DASHBOARD_BOT_SECRET", None)
            self.assertIsNone(ds.start_dashboard_sync(self.bot, self.db_path))

    # ── full poll cycle over a mock transport ─────────────────────────
    async def test_run_cycle_queue_ack_status(self):
        requests = []

        def handler(request: httpx.Request) -> httpx.Response:
            requests.append(request)
            if request.url.path == "/api/bot/queue":
                return httpx.Response(200, json={"commands": [
                    {"id": "q1", "type": "give_money",
                     "payload": {"user_id": "444", "amount": 25}},
                    {"id": "q2", "type": "nope", "payload": {}},
                ]})
            return httpx.Response(200, json={"ok": True})

        client = ds._make_client("test-secret", transport=httpx.MockTransport(handler))
        async with client:
            ok = await ds._run_cycle(
                client, self.bot, self.db_path, "https://dash.example"
            )
        self.assertTrue(ok)
        self.assertEqual(
            [(r.method, r.url.path) for r in requests],
            [("GET", "/api/bot/queue"), ("POST", "/api/bot/ack"),
             ("POST", "/api/bot/ack"), ("POST", "/api/bot/status")],
        )
        self.assertTrue(all(
            r.headers.get("x-bot-secret") == "test-secret" for r in requests
        ))
        ack1 = json.loads(requests[1].content)
        self.assertEqual(ack1["id"], "q1")
        self.assertTrue(ack1["ok"])
        self.assertEqual(ack1["result"]["new_balance"], 125)
        ack2 = json.loads(requests[2].content)
        self.assertEqual(ack2["id"], "q2")
        self.assertFalse(ack2["ok"])
        status = json.loads(requests[3].content)
        self.assertEqual(status["stats"]["total_users"], 1)
        self.assertIn("leaderboard", status)

    async def test_run_cycle_queue_failure_still_posts_status(self):
        paths = []

        def handler(request: httpx.Request) -> httpx.Response:
            paths.append(request.url.path)
            if request.url.path == "/api/bot/queue":
                return httpx.Response(500, json={"error": "boom"})
            return httpx.Response(200, json={"ok": True})

        client = ds._make_client("test-secret", transport=httpx.MockTransport(handler))
        async with client:
            ok = await ds._run_cycle(
                client, self.bot, self.db_path, "https://dash.example"
            )
        self.assertFalse(ok)  # triggers backoff in the loop
        self.assertEqual(paths, ["/api/bot/queue", "/api/bot/status"])


if __name__ == "__main__":
    unittest.main()
