#!/usr/bin/env python3
"""Scheduled AI digest sender for cron (09:00 and 19:00 Asia/Almaty)."""
import asyncio
import json
import sys

from backend.ai_context import build_board_snapshot
from backend.ai_parser import generate_ai_report
from backend.automations import send_telegram_message
from backend.db import db_session, get_all_settings, init_db


async def main(period: str = "daily") -> None:
    init_db()
    with db_session() as conn:
        s = get_all_settings(conn)
        bot_token = s.get("tg_bot_token", "").strip()
        chat_id = s.get("tg_digest_chat_id", "").strip()
        if not bot_token or not chat_id:
            return
        board = conn.execute("SELECT id FROM boards ORDER BY position LIMIT 1").fetchone()
        if not board:
            return
        snap = build_board_snapshot(conn, board["id"])
        api_key = s.get("openrouter_api_key", "")
        models = json.loads(s.get("openrouter_models") or "[]")

    res = await generate_ai_report(period, snap, api_key, models)
    await send_telegram_message(bot_token, chat_id, res["report"])


if __name__ == "__main__":
    p = sys.argv[1] if len(sys.argv) > 1 else "daily"
    asyncio.run(main(p))
