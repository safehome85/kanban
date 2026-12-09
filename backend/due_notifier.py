#!/usr/bin/env python3
"""Daily 20%-deadline Telegram notifier: max 1 message per card per day, final notice on due date."""
import asyncio
import math
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from backend.automations import send_telegram_message
from backend.db import db_session, get_all_settings, init_db

ALMATY_TZ = ZoneInfo("Asia/Almaty")


def _parse_dt(iso_str: str | None) -> datetime | None:
    if not iso_str:
        return None
    try:
        s = iso_str.replace("Z", "+00:00").replace(" ", "T")
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return None


async def run_due_20_check(dry_run: bool = False) -> dict:
    init_db()
    today = datetime.now(ALMATY_TZ).date()
    today_str = today.isoformat()

    with db_session() as conn:
        s = get_all_settings(conn)
        bot_token = s.get("tg_bot_token", "").strip()
        chat_id = s.get("tg_digest_chat_id", "").strip()
        rows = conn.execute(
            """
            SELECT c.id, c.title, c.created_at, c.due_date, c.last_due_notified_date
            FROM cards c
            JOIN columns col ON col.id = c.column_id
            WHERE c.is_archived = 0
              AND c.is_due_completed = 0
              AND col.is_done_column = 0
              AND c.due_date IS NOT NULL
            ORDER BY c.due_date ASC
            """
        ).fetchall()

        assignees_map: dict[str, list[str]] = {}
        if rows:
            cids = [r["id"] for r in rows]
            ph = ",".join("?" * len(cids))
            for ar in conn.execute(
                f"""
                SELECT ca.card_id, u.name
                FROM card_assignees ca
                JOIN users u ON u.id = ca.user_id
                WHERE ca.card_id IN ({ph})
                """,
                cids,
            ).fetchall():
                assignees_map.setdefault(ar["card_id"], []).append(ar["name"])

    notifications = []
    for r in rows:
        if r["last_due_notified_date"] == today_str:
            continue
        created_dt = _parse_dt(r["created_at"])
        due_dt = _parse_dt(r["due_date"])
        if not created_dt or not due_dt:
            continue

        created_day = created_dt.astimezone(ALMATY_TZ).date()
        due_day = due_dt.astimezone(ALMATY_TZ).date()
        total_days = max(1, (due_day - created_day).days)
        threshold_days = max(1, math.ceil(total_days * 0.2))
        remaining_days = (due_day - today).days

        if 0 <= remaining_days <= threshold_days:
            assignees = ", ".join(assignees_map.get(r["id"], [])) or "Не назначен"
            if remaining_days == 0:
                text = (
                    "🚨 <b>Последний день дедлайна!</b>\n"
                    f"Задача: <b>{r['title']}</b>\n"
                    f"Исполнитель: {assignees}\n"
                    "Осталось: <b>0 дн. (сегодня последний день)</b>"
                )
            else:
                text = (
                    "⏳ <b>Напоминание о дедлайне</b>\n"
                    f"Задача: <b>{r['title']}</b>\n"
                    f"Исполнитель: {assignees}\n"
                    f"Осталось дней: <b>{remaining_days}</b>"
                )
            notifications.append({"card_id": r["id"], "remaining_days": remaining_days, "text": text})

    sent = 0
    if not dry_run and bot_token and chat_id:
        for item in notifications:
            ok = await send_telegram_message(bot_token, chat_id, item["text"])
            if ok:
                sent += 1
                with db_session() as conn:
                    conn.execute(
                        "UPDATE cards SET last_due_notified_date = ? WHERE id = ?",
                        (today_str, item["card_id"]),
                    )

    return {"matched": len(notifications), "sent": sent, "notifications": notifications}


if __name__ == "__main__":
    res = asyncio.run(run_due_20_check(dry_run=False))
    print(f"Due-20 check: matched={res['matched']} sent={res['sent']}")
