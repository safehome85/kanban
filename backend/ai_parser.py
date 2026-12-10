import json
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

logger = logging.getLogger("kanban.ai")

DEFAULT_FREE_MODELS = [
    "nvidia/nemotron-3.5-lightning:free",
    "nvidia/nemotron-3.5-super-vl:free",
    "nvidia/nemotron-3-ultra-550b-a55b:free",
    "google/gemma-4-26b-a4b-it:free",
    "google/gemma-4-31b-it:free",
]


def _extract_json_block(text: str) -> dict[str, Any] | None:
    text = re.sub(r"<think>.*?</think>", "", text.strip(), flags=re.DOTALL).strip()
    m = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except json.JSONDecodeError:
        return None


def _strip_think(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"<think>.*?</think>", "", text.strip(), flags=re.DOTALL).strip()


async def call_openrouter_text(
    system_prompt: str,
    user_prompt: str,
    api_key: str,
    models: list[str] | None = None,
    temperature: float = 0.25,
) -> tuple[str | None, str]:
    """Call OpenRouter free models with automatic fallback. Returns (content_or_none, model_used)."""
    key = (api_key or os.environ.get("OPENROUTER_API_KEY") or "").strip()
    if not key:
        return None, "deterministic-fallback"

    model_list = [m.strip() for m in (models or DEFAULT_FREE_MODELS) if m.strip()]
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://kanban-l1.duckdns.org",
        "X-Title": "Kanban L1",
    }

    async with httpx.AsyncClient(timeout=10.0) as client:
        for model in model_list:
            try:
                resp = await client.post(
                    "https://openrouter.ai/api/v1/chat/completions",
                    headers=headers,
                    json={
                        "model": model,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                        "temperature": temperature,
                        "reasoning": {"effort": "none"},
                    },
                )
                if resp.status_code != 200:
                    logger.warning("OpenRouter model %s returned %s", model, resp.status_code)
                    continue
                data = resp.json()
                content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
                cleaned = _strip_think(content)
                if cleaned:
                    return cleaned, model
            except Exception as exc:
                logger.warning("OpenRouter model %s error: %s", model, exc)
                continue
    return None, "deterministic-fallback"


def fallback_parse(raw_text: str, users: list[dict[str, Any]]) -> dict[str, Any]:
    """Deterministic parser used when OpenRouter key is absent or all free models fail."""
    lines = [ln.strip() for ln in raw_text.strip().splitlines() if ln.strip()]
    first_line = lines[0] if lines else "Новая задача"
    title = first_line[:120] + ("..." if len(first_line) > 120 else "")
    lower = raw_text.lower()

    priority = "none"
    if any(w in lower for w in ("срочно", "горит", "критично", "немедленно", "asap", "urgent")):
        priority = "urgent"
    elif any(w in lower for w in ("важно", "высокий", "приоритет")):
        priority = "high"
    elif any(w in lower for w in ("средн",)):
        priority = "medium"
    elif any(w in lower for w in ("не срочно", "низкий", "потом", "когда будет время")):
        priority = "low"

    task_type = "task"
    if any(w in lower for w in ("инцидент", "упал", "не работает", "авария")):
        task_type = "incident"
    elif any(w in lower for w in ("баг", "ошибка", "глюк", "некорректно")):
        task_type = "bug"
    elif any(w in lower for w in ("идея", "предлагаю", "можно сделать")):
        task_type = "idea"

    scale = "epic" if (len(raw_text) > 350 or any(w in lower for w in ("эпик", "проект", "дашборд", "система"))) else "ops"

    due_date = None
    now = datetime.now(timezone.utc)
    if "сегодня" in lower:
        due_date = now.replace(hour=18, minute=0, second=0, microsecond=0).isoformat()
    elif "завтра" in lower:
        due_date = (now + timedelta(days=1)).replace(hour=18, minute=0, second=0, microsecond=0).isoformat()
    else:
        dm = re.search(r"\b(\d{2})\.(\d{2})(?:\.(\d{4}))?\b", raw_text)
        if dm:
            day, month = int(dm.group(1)), int(dm.group(2))
            year = int(dm.group(3)) if dm.group(3) else now.year
            try:
                due_date = datetime(year, month, day, 18, 0, tzinfo=timezone.utc).isoformat()
            except ValueError:
                pass

    checklist_items = []
    for ln in lines[1:]:
        m = re.match(r"^(?:[-*•]|\d+[.)])\s+(.+)$", ln)
        if m:
            checklist_items.append(m.group(1).strip())

    assignee_ids = []
    for u in users:
        uname = (u.get("name") or "").lower()
        ulogin = (u.get("username") or "").lower()
        if (uname and uname.split()[0] in lower) or (ulogin and ulogin in lower):
            assignee_ids.append(u["id"])

    return {
        "title": title,
        "description": raw_text.strip(),
        "priority": priority,
        "task_type": task_type,
        "scale": scale,
        "due_date": due_date,
        "assignee_ids": assignee_ids,
        "checklist_items": checklist_items,
        "model_used": "deterministic-fallback",
    }


async def parse_task_with_ai(
    raw_text: str,
    users: list[dict[str, Any]],
    api_key: str,
    models: list[str] | None = None,
) -> dict[str, Any]:
    user_names = ", ".join(f"{u['name']} (@{u['username']})" for u in users)
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    system_prompt = (
        "Ты помощник руководителя IT-поддержки. Преобразуй входящее сообщение в структурированную задачу для канбан-доски.\n"
        f"Сегодняшняя дата: {today_str}.\n"
        f"Доступные исполнители: {user_names}.\n"
        "ВАЖНО: все текстовые поля (title, description, checklist_items) пиши СТРОГО на русском языке! Никогда не переводи на английский.\n"
        "Верни ТОЛЬКО валидный JSON без пояснений со следующими полями:\n"
        "{\n"
        '  "title": "Короткий чёткий заголовок до 100 символов",\n'
        '  "description": "Подробное описание задачи",\n'
        '  "priority": "urgent" | "high" | "medium" | "low" | "none",\n'
        '  "task_type": "task" | "bug" | "feature" | "idea" | "incident",\n'
        '  "scale": "ops" | "epic",\n'
        '  "due_date": "ISO-8601 строка (например 2026-12-09T18:00:00Z) или null",\n'
        '  "assignee_usernames": ["username1"],\n'
        '  "checklist_items": ["шаг 1", "шаг 2"]\n'
        "}"
    )

    content, model_used = await call_openrouter_text(system_prompt, raw_text, api_key, models, temperature=0.2)
    if content:
        parsed = _extract_json_block(content)
        if parsed and parsed.get("title"):
            usernames_lower = {u.lower() for u in (parsed.get("assignee_usernames") or [])}
            assignee_ids = [
                u["id"]
                for u in users
                if (u.get("username") or "").lower() in usernames_lower
                or (u.get("name") or "").lower() in usernames_lower
            ]
            prio = parsed.get("priority", "none")
            if prio not in ("urgent", "high", "medium", "low", "none"):
                prio = "none"
            ttype = parsed.get("task_type", "task")
            if ttype not in ("task", "bug", "feature", "idea", "incident"):
                ttype = "task"
            scale = parsed.get("scale", "ops")
            if scale not in ("ops", "epic"):
                scale = "ops"
            return {
                "title": str(parsed["title"])[:140],
                "description": str(parsed.get("description") or raw_text),
                "priority": prio,
                "task_type": ttype,
                "scale": scale,
                "due_date": parsed.get("due_date") or None,
                "assignee_ids": assignee_ids,
                "checklist_items": [str(x) for x in (parsed.get("checklist_items") or []) if str(x).strip()],
                "model_used": model_used,
            }

    return fallback_parse(raw_text, users)


async def decompose_and_review_card(
    card: dict[str, Any],
    api_key: str,
    models: list[str] | None = None,
) -> dict[str, Any]:
    """Analyze a card: estimate hours, suggest priority, highlight gaps/risks, and break down into steps."""
    system_prompt = (
        "Ты опытный тимлид 1-й линии IT-поддержки и автоматизации.\n"
        "Проанализируй задачу и верни ТОЛЬКО валидный JSON. Все текстовые поля пиши строго на русском языке:\n"
        "{\n"
        '  "suggested_priority": "urgent" | "high" | "medium" | "low",\n'
        '  "estimate_hours": 2.5,\n'
        '  "summary": "Краткое резюме что нужно сделать (1-2 предложения)",\n'
        '  "gaps_and_risks": ["Что не уточнено или какие риски есть"],\n'
        '  "steps": ["Конкретный шаг 1", "Конкретный шаг 2", "Конкретный шаг 3"]\n'
        "}"
    )
    user_prompt = (
        f"Заголовок: {card.get('title')}\n"
        f"Масштаб: {card.get('scale', 'ops')}\n"
        f"Текущий приоритет: {card.get('priority', 'none')}\n"
        f"Описание: {card.get('description') or 'Пусто'}"
    )
    content, model_used = await call_openrouter_text(system_prompt, user_prompt, api_key, models, temperature=0.25)
    if content:
        parsed = _extract_json_block(content)
        if parsed and parsed.get("steps"):
            prio = parsed.get("suggested_priority", "medium")
            if prio not in ("urgent", "high", "medium", "low"):
                prio = "medium"
            return {
                "suggested_priority": prio,
                "estimate_hours": float(parsed.get("estimate_hours") or 2.0),
                "summary": str(parsed.get("summary") or ""),
                "gaps_and_risks": [str(x) for x in (parsed.get("gaps_and_risks") or [])],
                "steps": [str(x) for x in (parsed.get("steps") or [])],
                "model_used": model_used,
            }

    # Deterministic fallback
    gaps = []
    if not (card.get("description") or "").strip():
        gaps.append("Отсутствует подробное описание и критерии приёмки.")
    if not card.get("due_date"):
        gaps.append("Не указан дедлайн.")
    return {
        "suggested_priority": card.get("priority") if card.get("priority") != "none" else "medium",
        "estimate_hours": 2.0 if card.get("scale") == "ops" else 8.0,
        "summary": f"Разбивка задачи «{card.get('title')}» на этапы выполнения.",
        "gaps_and_risks": gaps,
        "steps": [
            "Уточнить детали и проверить текущее состояние",
            "Выполнить основную настройку / исправление",
            "Протестировать результат и отписаться супервайзеру",
        ],
        "model_used": "deterministic-fallback",
    }


async def advise_shift_plan(
    snapshot: dict[str, Any],
    api_key: str,
    models: list[str] | None = None,
) -> dict[str, Any]:
    """Analyze the whole board and recommend shift focus, duplicates, bottlenecks, and workload balancing."""
    system_prompt = (
        "Ты операционный директор 1-й линии IT-поддержки.\n"
        "На основе снимка канбан-доски дай чёткий план на смену и аудит.\n"
        "Верни ТОЛЬКО валидный JSON. Все пояснения, причины, дубли, узкие места и советы пиши строго на русском языке (не на английском!).\n"
        "ВАЖНО: в текстовых строках (reason, duplicates_or_overlaps, bottlenecks, workload_advice) НИКОГДА не пиши длинные ID карточек — указывай только понятные названия задач в кавычках! Поле card_id нужно только в объектах top_focus:\n"
        "{\n"
        '  "top_focus": [{"card_id": "id", "title": "название", "reason": "почему важно сейчас"}],\n'
        '  "duplicates_or_overlaps": ["Описание возможных дублей или связанных задач"],\n'
        '  "bottlenecks": ["Узкие места и зависшие задачи"],\n'
        '  "workload_advice": "Краткая рекомендация по балансировке нагрузки между сотрудниками"\n'
        "}"
    )
    user_prompt = json.dumps(snapshot, ensure_ascii=False)
    content, model_used = await call_openrouter_text(system_prompt, user_prompt, api_key, models, temperature=0.25)
    if content:
        parsed = _extract_json_block(content)
        if parsed and "top_focus" in parsed:
            return {
                "top_focus": parsed.get("top_focus") or [],
                "duplicates_or_overlaps": parsed.get("duplicates_or_overlaps") or [],
                "bottlenecks": parsed.get("bottlenecks") or [],
                "workload_advice": str(parsed.get("workload_advice") or ""),
                "model_used": model_used,
            }

    # Fallback
    cards = snapshot.get("active_cards", [])
    top = sorted(cards, key=lambda c: (0 if c.get("priority") == "urgent" else 1, -c.get("days_in_column", 0)))[:5]
    return {
        "top_focus": [{"card_id": c["id"], "title": c["title"], "reason": f"Колонка: {c['column']}, {c['days_in_column']} дн."} for c in top],
        "duplicates_or_overlaps": [],
        "bottlenecks": [f"В работе / бэклоге {len(cards)} активных задач — рекомендуется ограничить WIP."],
        "workload_advice": "Проверьте задачи без исполнителей и с наибольшим сроком без движения.",
        "model_used": "deterministic-fallback",
    }


async def chat_with_board(
    question: str,
    snapshot: dict[str, Any],
    api_key: str,
    models: list[str] | None = None,
) -> dict[str, str]:
    """Answer natural-language questions about the board using its live snapshot."""
    system_prompt = (
        "Ты AI-ассистент канбан-доски команды 1-й линии IT-поддержки.\n"
        "Отвечай на вопрос руководителя или супервайзера ТОЛЬКО на основе переданного JSON-снимка доски.\n"
        "Будь конкретным, упоминай реальные названия задач, исполнителей, колонки и сроки. Отвечай по-русски, кратко и структурированно."
    )
    user_prompt = f"Вопрос: {question}\n\nСнимок доски:\n{json.dumps(snapshot, ensure_ascii=False)}"
    content, model_used = await call_openrouter_text(system_prompt, user_prompt, api_key, models, temperature=0.2)
    if content:
        return {"answer": content, "model_used": model_used}

    # Deterministic keyword fallback
    q_words = [w.lower() for w in question.split() if len(w) > 2]
    matches = []
    for c in snapshot.get("active_cards", []):
        blob = f"{c['title']} {c['column']} {' '.join(c['assignees'])}".lower()
        if any(w in blob for w in q_words):
            matches.append(f"• {c['title']} [{c['column']}] ({', '.join(c['assignees']) or 'без исп.'})")
    ans = "\n".join(matches[:10]) if matches else f"Активных задач: {len(snapshot.get('active_cards', []))}. Уточните запрос (например, имя сотрудника или тему)."
    return {"answer": ans, "model_used": "deterministic-fallback"}


async def generate_ai_report(
    period: str,
    snapshot: dict[str, Any],
    api_key: str,
    models: list[str] | None = None,
) -> dict[str, str]:
    """Generate a human-readable report for supervisors and management."""
    period_ru = "за неделю" if period == "weekly" else "за день (смену)"
    system_prompt = (
        f"Ты руководитель 1-й линии IT-поддержки. Составь живой, понятный отчёт {period_ru} для супервайзеров и руководства.\n"
        "Структура:\n"
        "1) Главные результаты / что сделано\n"
        "2) Что сейчас в фокусе и в работе\n"
        "3) Проблемные места / просрочки / где нужна помощь супервайзеров\n"
        "Пиши чётко, без воды, используя HTML-теги только <b> и <i> (для Telegram)."
    )
    user_prompt = json.dumps(snapshot, ensure_ascii=False)
    content, model_used = await call_openrouter_text(system_prompt, user_prompt, api_key, models, temperature=0.3)
    if content:
        return {"report": content, "model_used": model_used}

    s = snapshot.get("summary", {})
    fallback = (
        f"<b>Отчёт {period_ru}</b>\n"
        f"• Активных задач: {s.get('total_active', 0)}\n"
        f"• Закрыто за 7 дн.: {s.get('closed_last_7_days', 0)}\n"
        f"• Просрочено: {s.get('overdue_count', 0)}\n"
        f"• Застряло: {s.get('stagnant_count', 0)}"
    )
    return {"report": fallback, "model_used": "deterministic-fallback"}


async def interpret_tg_message(
    raw_text: str,
    snapshot: dict[str, Any],
    users: list[dict[str, Any]],
    is_group: bool,
    api_key: str,
    models: list[str] | None = None,
) -> dict[str, Any]:
    """Classify and parse a free-form Telegram message into create / update / comment / query / ignore."""
    user_names = ", ".join(f"{u['name']} (@{u['username']})" for u in users)
    col_names = ", ".join(c["name"] for c in snapshot.get("columns", []))
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    group_rule = (
        "Это ОБЩИЙ ГРУППОВОЙ ЧАТ. Если сообщение — обычная болтовня, приветствие, благодарность, обсуждение без чёткой просьбы создать/изменить/прокомментировать задачу или спросить статус доски — ОБЯЗАТЕЛЬНО верни intent: \"ignore\".\n"
        if is_group
        else "Это ЛИЧНЫЙ ЧАТ с ботом. Если человек описывает проблему или поручение — это \"create\". Если просит изменить существующую задачу — \"update\". Если спрашивает про доску — \"query\".\n"
    )

    system_prompt = (
        "Ты умный AI-роутер канбан-доски в Telegram.\n"
        f"Сегодня: {today_str}. Колонки доски: {col_names}.\n"
        f"Исполнители: {user_names}.\n"
        f"{group_rule}"
        "ВАЖНО: все текстовые поля (title, description, checklist_items, comment_text, answer) пиши СТРОГО на русском языке!\n"
        "Верни ТОЛЬКО валидный JSON:\n"
        "{\n"
        '  "intent": "create" | "update" | "comment" | "query" | "ignore",\n'
        '  "target_card_id": "id карточки из active_cards (для update/comment) или null",\n'
        '  "column_name": "точное название колонки из списка или null",\n'
        '  "title": "заголовок новой задачи (для create) или новый заголовок (для update) или null",\n'
        '  "description": "описание (для create) или null",\n'
        '  "priority": "urgent" | "high" | "medium" | "low" | "none" | null,\n'
        '  "scale": "ops" | "epic" | null,\n'
        '  "is_focus": true | false | null,\n'
        '  "due_date": "ISO-8601 строка или null",\n'
        '  "assignee_usernames": ["username"],\n'
        '  "checklist_items": ["шаг 1"],\n'
        '  "comment_text": "текст комментария (для comment) или null",\n'
        '  "answer": "краткий ответ по-русски (для query) или null"\n'
        "}"
    )
    compact_cards = [
        {"id": c["id"], "title": c["title"], "column": c["column"], "priority": c["priority"], "assignees": c["assignees"]}
        for c in snapshot.get("active_cards", [])[:55]
    ]
    user_prompt = f"Сообщение:\n{raw_text}\n\nАктивные карточки доски:\n{json.dumps(compact_cards, ensure_ascii=False)}"

    content, model_used = await call_openrouter_text(system_prompt, user_prompt, api_key, models, temperature=0.15)
    if content:
        parsed = _extract_json_block(content)
        if parsed and parsed.get("intent") in ("create", "update", "comment", "query", "ignore"):
            parsed["model_used"] = model_used
            return parsed

    # Deterministic fallback
    lower = raw_text.lower()
    if is_group and not any(w in lower for w in ("создай", "добавь задач", "новая задач", "перенеси", "поставь приоритет", "в готово", "в работу", "коммент", "kanban_l1_bot")):
        return {"intent": "ignore", "model_used": "deterministic-fallback"}
    fb = fallback_parse(raw_text, users)
    return {
        "intent": "create",
        "title": fb["title"],
        "description": fb["description"],
        "priority": fb["priority"],
        "scale": fb["scale"],
        "due_date": fb["due_date"],
        "assignee_ids": fb["assignee_ids"],
        "checklist_items": fb["checklist_items"],
        "model_used": "deterministic-fallback",
    }


async def generate_card_impact(card: dict[str, Any], api_key: str, models: list[str] | None = None) -> dict[str, str]:
    """Generate concise 'Influence / Pros & Cons' note in Russian for RPG Map inspector."""
    system_prompt = (
        "Ты тимлид 1-й линии IT-поддержки. Кратко (3-5 строк, строго на русском) опиши:\n"
        "• На что влияет эта задача (бизнес/команда/системы)\n"
        "• Плюсы выполнения\n"
        "• Минусы / риски (если не сделать или сделать неправильно)"
    )
    user_prompt = f"Задача: {card.get('title')}\nОписание: {card.get('description') or 'Нет описания'}\nПриоритет: {card.get('priority')}"
    content, model_used = await call_openrouter_text(system_prompt, user_prompt, api_key, models, temperature=0.25)
    if content:
        return {"impact_notes": content, "model_used": model_used}
    return {
        "impact_notes": f"• Влияние: ускоряет работу по направлению «{card.get('title')}».\n• Плюсы: снижение ручной рутины и рисков простоев.\n• Риски: при задержке возможен застой связанных задач.",
        "model_used": "deterministic-fallback",
    }
