#!/usr/bin/env python3
"""Bidirectional Telegram bot (long-polling) with free-form AI intent routing (create, update, comment, query, ignore)."""
import asyncio
import json
import logging
import uuid
from datetime import datetime, timezone

import httpx

from backend.ai_context import build_board_snapshot
from backend.ai_parser import chat_with_board, generate_ai_report, interpret_tg_message
from backend.db import db_session, get_all_settings, init_db

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("kanban.tgbot")


def new_id() -> str:
    return uuid.uuid4().hex[:16]


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


async def tg_call(client: httpx.AsyncClient, token: str, method: str, payload: dict) -> dict | None:
    try:
        r = await client.post(f"https://api.telegram.org/bot{token}/{method}", json=payload, timeout=35.0)
        if r.status_code == 200:
            return r.json()
    except Exception as exc:
        logger.warning("TG %s error: %s", method, exc)
    return None


async def handle_message(client: httpx.AsyncClient, token: str, msg: dict) -> None:
    chat_id = str(msg["chat"]["id"])
    chat_type = msg["chat"].get("type", "private")
    is_group = chat_type in ("group", "supergroup")
    text = (msg.get("text") or msg.get("caption") or "").strip()
    if not text:
        return

    if text.startswith("/start") or text.startswith("/help"):
        help_txt = (
            "🤖 <b>Kanban L1 Бот</b>\n\n"
            "Пишите в свободной форме — AI сам поймёт, что нужно сделать:\n"
            "• <i>«Создай задачу для Шернияза: проверить кассы, срочно»</i> — создаст карточку\n"
            "• <i>«Перенеси задачу про бот-фильтр в Готово»</i> — обновит колонку/приоритет/исполнителя\n"
            "• <i>«Добавь коммент к задаче про MDM: ждём ответ»</i> — допишет комментарий\n"
            "• <i>«Что сейчас висит у Шернияза?»</i> — ответит по доске\n\n"
            "Команды: /my • /focus • /summary • /ask &lt;вопрос&gt; • /ai_report"
        )
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": help_txt, "parse_mode": "HTML"})
        return

    if text.startswith("/my"):
        with db_session() as conn:
            rows = conn.execute(
                """
                SELECT c.title, col.name AS col_name
                FROM cards c
                JOIN columns col ON col.id = c.column_id
                WHERE c.requester_tg_chat_id = ? AND c.is_archived = 0
                ORDER BY c.updated_at DESC LIMIT 15
                """,
                (chat_id,),
            ).fetchall()
        reply = (
            "📋 <b>Ваши задачи:</b>\n" + "\n".join(f"• <b>{r['title']}</b> — <i>{r['col_name']}</i>" for r in rows)
            if rows
            else "У вас пока нет активных задач, поставленных из этого чата."
        )
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": reply, "parse_mode": "HTML"})
        return

    if text.startswith("/focus"):
        with db_session() as conn:
            rows = conn.execute(
                """
                SELECT c.title, col.name AS col_name
                FROM cards c
                JOIN columns col ON col.id = c.column_id
                WHERE c.is_focus = 1 AND c.is_archived = 0
                ORDER BY c.updated_at DESC LIMIT 10
                """
            ).fetchall()
        reply = (
            "🎯 <b>Фокус дня:</b>\n" + "\n".join(f"• {r['title']} ({r['col_name']})" for r in rows)
            if rows
            else "В фокусе дня пока нет задач."
        )
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": reply, "parse_mode": "HTML"})
        return

    if text.startswith("/summary"):
        with db_session() as conn:
            rows = conn.execute(
                """
                SELECT col.name, COUNT(c.id) AS cnt
                FROM columns col
                LEFT JOIN cards c ON c.column_id = col.id AND c.is_archived = 0
                GROUP BY col.id
                ORDER BY col.position
                """
            ).fetchall()
        reply = "📊 <b>Сводка по доске:</b>\n" + "\n".join(f"• {r['name']}: <b>{r['cnt']}</b>" for r in rows)
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": reply, "parse_mode": "HTML"})
        return

    if text.startswith("/ask"):
        question = text.split(maxsplit=1)[1].strip() if len(text.split(maxsplit=1)) > 1 else ""
        if not question:
            await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": "Напишите вопрос после /ask"})
            return
        with db_session() as conn:
            settings = get_all_settings(conn)
            board = conn.execute("SELECT id FROM boards ORDER BY position LIMIT 1").fetchone()
            snap = build_board_snapshot(conn, board["id"]) if board else {}
        models = json.loads(settings.get("openrouter_models") or "[]")
        res = await chat_with_board(question, snap, settings.get("openrouter_api_key", ""), models)
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": res["answer"]})
        return

    if text.startswith("/ai_report"):
        with db_session() as conn:
            settings = get_all_settings(conn)
            board = conn.execute("SELECT id FROM boards ORDER BY position LIMIT 1").fetchone()
            snap = build_board_snapshot(conn, board["id"]) if board else {}
        models = json.loads(settings.get("openrouter_models") or "[]")
        res = await generate_ai_report("daily", snap, settings.get("openrouter_api_key", ""), models)
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": res["report"], "parse_mode": "HTML"})
        return

    if text.startswith("/task "):
        text = text[6:].strip()
    elif text.startswith("/"):
        return

    # Free-form AI intent routing
    with db_session() as conn:
        settings = get_all_settings(conn)
        users = [dict(r) for r in conn.execute("SELECT id, username, name FROM users WHERE is_active = 1").fetchall()]
        board = conn.execute("SELECT id FROM boards ORDER BY position LIMIT 1").fetchone()
        if not board:
            return
        board_id = board["id"]
        cols = [dict(r) for r in conn.execute("SELECT id, name FROM columns WHERE board_id = ? ORDER BY position", (board_id,)).fetchall()]
        if not cols:
            return
        snap = build_board_snapshot(conn, board_id)

    models = json.loads(settings.get("openrouter_models") or "[]")
    res = await interpret_tg_message(text, snap, users, is_group, settings.get("openrouter_api_key", ""), models)
    intent = res.get("intent", "ignore")

    if intent == "ignore":
        return

    if intent == "query":
        ans = res.get("answer")
        if not ans:
            ans_res = await chat_with_board(text, snap, settings.get("openrouter_api_key", ""), models)
            ans = ans_res["answer"]
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": ans})
        return

    # Map assignees & target column
    usernames_lower = {u.lower() for u in (res.get("assignee_usernames") or [])}
    assignee_ids = res.get("assignee_ids") or [
        u["id"]
        for u in users
        if (u.get("username") or "").lower() in usernames_lower
        or (u.get("name") or "").lower() in usernames_lower
    ]
    col_by_name = {c["name"].lower(): c for c in cols}
    target_col = col_by_name.get((res.get("column_name") or "").lower(), cols[0])

    if intent == "create":
        cid = new_id()
        ts = now_iso()
        title = (res.get("title") or text[:100]).strip()
        prio = res.get("priority") if res.get("priority") in ("urgent", "high", "medium", "low", "none") else "none"
        scale = res.get("scale") if res.get("scale") in ("ops", "epic") else "ops"
        with db_session() as conn:
            max_pos = conn.execute("SELECT COALESCE(MAX(position), 0) FROM cards WHERE column_id = ?", (target_col["id"],)).fetchone()[0]
            conn.execute(
                """
                INSERT INTO cards (
                    id, board_id, column_id, parent_card_id, title, description,
                    priority, task_type, scale, is_focus, requester_tg_chat_id,
                    estimate_hours, due_date, is_due_completed, is_archived,
                    position, creator_id, created_at, updated_at, column_changed_at
                ) VALUES (?, ?, ?, NULL, ?, ?, ?, 'task', ?, ?, ?, NULL, ?, 0, 0, ?, NULL, ?, ?, ?)
                """,
                (
                    cid,
                    board_id,
                    target_col["id"],
                    title,
                    res.get("description") or text,
                    prio,
                    scale,
                    1 if res.get("is_focus") else 0,
                    chat_id,
                    res.get("due_date"),
                    max_pos + 1000,
                    ts,
                    ts,
                    ts,
                ),
            )
            for uid in assignee_ids:
                conn.execute("INSERT OR IGNORE INTO card_assignees (card_id, user_id) VALUES (?, ?)", (cid, uid))
            items = [str(x).strip() for x in (res.get("checklist_items") or []) if str(x).strip()]
            if items:
                chid = new_id()
                conn.execute("INSERT INTO checklists (id, card_id, title, position) VALUES (?, ?, 'Чеклист', 1000)", (chid, cid))
                for idx, it in enumerate(items):
                    conn.execute(
                        "INSERT INTO checklist_items (id, checklist_id, title, is_completed, position) VALUES (?, ?, ?, 0, ?)",
                        (new_id(), chid, it, (idx + 1) * 1000),
                    )

        reply = (
            f"✅ <b>Задача создана в «{target_col['name']}»</b>\n"
            f"<b>{title}</b>\n"
            f"Приоритет: <code>{prio}</code> • Модель: <i>{res.get('model_used')}</i>"
        )
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": reply, "parse_mode": "HTML"})
        return

    # Update or Comment on existing card
    card_id = res.get("target_card_id")
    if not card_id:
        await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": "Не удалось точно определить, какую задачу нужно изменить. Уточните название."})
        return

    with db_session() as conn:
        card = conn.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not card:
            await tg_call(client, token, "sendMessage", {"chat_id": chat_id, "text": "Задача не найдена на доске."})
            return
        ts = now_iso()
        changes = []

        if intent == "comment":
            ctext = (res.get("comment_text") or text).strip()
            conn.execute("INSERT INTO comments (id, card_id, user_id, text, created_at) VALUES (?, ?, NULL, ?, ?)", (new_id(), card_id, ctext, ts))
            changes.append("добавлен комментарий")
        else:
            updates = ["updated_at = ?"]
            vals: list = [ts]
            if res.get("column_name") and res["column_name"].lower() in col_by_name:
                new_col = col_by_name[res["column_name"].lower()]
                if new_col["id"] != card["column_id"]:
                    updates.extend(["column_id = ?", "column_changed_at = ?"])
                    vals.extend([new_col["id"], ts])
                    changes.append(f"колонка → «{new_col['name']}»")
            if res.get("priority") in ("urgent", "high", "medium", "low", "none"):
                updates.append("priority = ?")
                vals.append(res["priority"])
                changes.append(f"приоритет → {res['priority']}")
            if res.get("due_date"):
                updates.append("due_date = ?")
                vals.append(res["due_date"])
                changes.append(f"срок → {res['due_date'][:10]}")
            if res.get("is_focus") is not None:
                updates.append("is_focus = ?")
                vals.append(1 if res["is_focus"] else 0)
                changes.append("фокус обновлён")
            vals.append(card_id)
            conn.execute(f"UPDATE cards SET {', '.join(updates)} WHERE id = ?", vals)
            if assignee_ids:
                for uid in assignee_ids:
                    conn.execute("INSERT OR IGNORE INTO card_assignees (card_id, user_id) VALUES (?, ?)", (card_id, uid))
                changes.append("назначены исполнители")
            if res.get("comment_text"):
                conn.execute("INSERT INTO comments (id, card_id, user_id, text, created_at) VALUES (?, ?, NULL, ?, ?)", (new_id(), card_id, res["comment_text"], ts))
                changes.append("добавлен комментарий")

    summary = ", ".join(changes) if changes else "обновлена"
    await tg_call(
        client,
        token,
        "sendMessage",
        {"chat_id": chat_id, "text": f"✏️ Задача <b>«{card['title']}»</b>: {summary}.", "parse_mode": "HTML"},
    )


async def run_bot() -> None:
    init_db()
    offset = 0
    async with httpx.AsyncClient() as client:
        while True:
            with db_session() as conn:
                token = get_all_settings(conn).get("tg_bot_token", "").strip()
            if not token:
                await asyncio.sleep(15)
                continue
            res = await tg_call(client, token, "getUpdates", {"offset": offset, "timeout": 25})
            if not res or not res.get("ok"):
                await asyncio.sleep(5)
                continue
            for upd in res.get("result", []):
                offset = max(offset, upd["update_id"] + 1)
                msg = upd.get("message")
                if msg:
                    await handle_message(client, token, msg)


if __name__ == "__main__":
    asyncio.run(run_bot())
