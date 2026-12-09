import json
import logging
from datetime import datetime, timezone

import httpx

from backend.db import db_session

logger = logging.getLogger("kanban.automations")


async def send_telegram_message(bot_token: str, chat_id: str, text: str) -> bool:
    if not bot_token or not chat_id:
        return False
    url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                url,
                json={"chat_id": chat_id, "text": text, "parse_mode": "HTML", "disable_web_page_preview": True},
            )
            return resp.status_code == 200
    except Exception as exc:
        logger.warning("Telegram send error: %s", exc)
        return False


async def send_webhook(url: str, payload: dict, secret: str | None = None) -> bool:
    if not url:
        return False
    headers = {"Content-Type": "application/json"}
    if secret:
        headers["X-Kanban-Secret"] = secret
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
            return 200 <= resp.status_code < 300
    except Exception as exc:
        logger.warning("Webhook send error: %s", exc)
        return False


async def dispatch_integrations(board_id: str, event_type: str, summary_html: str, payload: dict) -> None:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT * FROM integrations
            WHERE is_enabled = 1 AND (board_id IS NULL OR board_id = ?)
            """,
            (board_id,),
        ).fetchall()

    for row in rows:
        cfg = json.loads(row["config_json"] or "{}")
        events = cfg.get("events") or []
        if events and event_type not in events:
            continue
        if row["type"] == "telegram":
            await send_telegram_message(cfg.get("bot_token", ""), str(cfg.get("chat_id", "")), summary_html)
        elif row["type"] == "webhook":
            await send_webhook(cfg.get("url", ""), {"event": event_type, **payload}, cfg.get("secret"))


def run_sync_rules(conn, board_id: str, card_id: str, trigger_type: str, context: dict) -> list[dict]:
    """Execute synchronous DB mutations from matching automation rules and collect async notifications."""
    rules = conn.execute(
        """
        SELECT * FROM automation_rules
        WHERE board_id = ? AND is_enabled = 1 AND trigger_type = ?
        """,
        (board_id, trigger_type),
    ).fetchall()

    async_tasks: list[dict] = []
    now = datetime.now(timezone.utc).isoformat()

    for rule in rules:
        tcfg = json.loads(rule["trigger_config_json"] or "{}")
        acfg = json.loads(rule["action_config_json"] or "{}")

        if trigger_type == "card_moved_to_column":
            target_col = tcfg.get("column_id")
            if target_col and target_col != context.get("column_id"):
                continue

        action = rule["action_type"]
        if action == "mark_due_completed":
            conn.execute(
                "UPDATE cards SET is_due_completed = 1, updated_at = ? WHERE id = ?",
                (now, card_id),
            )
        elif action == "set_priority":
            prio = acfg.get("priority", "medium")
            conn.execute(
                "UPDATE cards SET priority = ?, updated_at = ? WHERE id = ?",
                (prio, now, card_id),
            )
        elif action == "add_label":
            lid = acfg.get("label_id")
            if lid:
                conn.execute(
                    "INSERT OR IGNORE INTO card_labels (card_id, label_id) VALUES (?, ?)",
                    (card_id, lid),
                )
        elif action in ("send_telegram", "send_webhook"):
            async_tasks.append({"action": action, "config": acfg, "rule_name": rule["name"]})

    return async_tasks


async def execute_async_rule_actions(tasks: list[dict], card_title: str, board_id: str, details: str) -> None:
    for t in tasks:
        cfg = t["config"]
        if t["action"] == "send_telegram":
            text = f"⚡ <b>{t['rule_name']}</b>\nЗадача: <b>{card_title}</b>\n{details}"
            await send_telegram_message(cfg.get("bot_token", ""), str(cfg.get("chat_id", "")), text)
        elif t["action"] == "send_webhook":
            await send_webhook(
                cfg.get("url", ""),
                {"rule": t["rule_name"], "board_id": board_id, "card_title": card_title, "details": details},
                cfg.get("secret"),
            )
