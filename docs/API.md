# Kanban L1 — REST API Documentation

**Base URL:** `https://kanban-l1.duckdns.org`  
**OpenAPI / Swagger UI:** `https://kanban-l1.duckdns.org/docs`  
**ReDoc:** `https://kanban-l1.duckdns.org/redoc`

---

## 1. Аутентификация

Все эндпоинты (кроме `/api/auth/login` и `/api/auth/logout`) требуют авторизации.

### Способ 1: API-ключ (рекомендуется для скриптов и интеграций)
Создайте ключ в интерфейсе: **Настройки → API-ключи**. Ключ имеет префикс `kb_` и показывается один раз при создании.

Передавайте его в одном из заголовков:
```http
X-API-Key: kb_ваш_секретный_ключ
```
или:
```http
Authorization: ApiKey kb_ваш_секретный_ключ
```

### Способ 2: JWT Token (для пользовательских сессий)
Получите токен через `POST /api/auth/login` и передавайте его в cookie `kanban_token` или заголовке:
```http
Authorization: Bearer <jwt_token>
```

---

## 2. Коды ответов и ошибки

| Код | Значение |
|---|---|
| `200` | Успешный запрос |
| `400` | Некорректные данные или бизнес-ограничение |
| `401` | Отсутствует или недействителен токен / API-ключ |
| `403` | Недостаточно прав (например, требуется роль `admin`) |
| `404` | Ресурс не найден |
| `422` | Ошибка валидации схемы Pydantic |

Формат ошибки:
```json
{
  "detail": "Карточка не найдена"
}
```

---

## 3. Проекты, доски и колонки

### `GET /api/projects`
Возвращает список активных проектов и вложенных в них досок.

**Пример запроса:**
```bash
curl -s -H "X-API-Key: kb_ваш_ключ" \
  https://kanban-l1.duckdns.org/api/projects
```

**Пример ответа:**
```json
[
  {
    "id": "1901454862646772742",
    "name": "1 линия",
    "description": "",
    "color": "#3b82f6",
    "is_archived": 0,
    "position": 1000.0,
    "created_at": "2026-11-05 07:11:23.287",
    "boards": [
      {
        "id": "1901454866463589384",
        "project_id": "1901454862646772742",
        "name": "Текущие задачи",
        "description": "",
        "position": 65536.0
      }
    ]
  }
]
```

### `GET /api/boards/{board_id}`
Возвращает полный снимок доски: саму доску, колонки, метки, кастомные поля, карточки и правила автоматизаций.

| Query-параметр | Тип | По умолчанию | Описание |
|---|---|---|---|
| `include_archived` | `bool` | `false` | Включать ли архивные карточки |

### `POST /api/boards/{board_id}/columns`
Создаёт новую колонку на доске.

**Body (JSON):**
```json
{
  "name": "Тестирование",
  "color": "#f59e0b",
  "wip_limit": 5,
  "is_done_column": false
}
```

### `PATCH /api/columns/{col_id}`
Обновляет колонку (`name`, `color`, `wip_limit`, `is_collapsed`, `is_done_column`, `position`).

---

## 4. Задачи (Карточки)

### `POST /api/cards`
Создаёт новую карточку.

| Поле | Тип | Обязательно | Значения / Описание |
|---|---|---|---|
| `board_id` | `string` | Да | ID доски |
| `column_id` | `string` | Да | ID колонки |
| `title` | `string` | Да | Заголовок задачи |
| `description` | `string` | Нет | Описание (по умолчанию `""`) |
| `priority` | `string` | Нет | `urgent`, `high`, `medium`, `low`, `none` |
| `task_type` | `string` | Нет | `task`, `bug`, `feature`, `idea`, `incident` |
| `scale` | `string` | Нет | `ops` (оперативная) или `epic` (эпик) |
| `is_focus` | `bool` | Нет | Добавить в «Фокус дня» |
| `estimate_hours` | `float \| null` | Нет | Оценка в часах |
| `due_date` | `string \| null` | Нет | Дата/время в ISO-8601 (`2026-12-09T18:00:00Z`) |
| `parent_card_id` | `string \| null` | Нет | ID родительской карточки (для подзадач) |
| `assignee_ids` | `string[]` | Нет | Массив ID пользователей |
| `label_ids` | `string[]` | Нет | Массив ID меток |
| `custom_values` | `object` | Нет | Словарь `{field_id: "значение"}` |

**Пример запроса:**
```bash
curl -s -X POST https://kanban-l1.duckdns.org/api/cards \
  -H "X-API-Key: kb_ваш_ключ" \
  -H "Content-Type: application/json" \
  -d '{
    "board_id": "1901454866463589384",
    "column_id": "1901454960457942028",
    "title": "Проверить POS-терминал в магазине №12",
    "priority": "urgent",
    "scale": "ops",
    "is_focus": true,
    "due_date": "2026-12-09T18:00:00Z"
  }'
```
**Ответ:** `{"id": "a1b2c3d4e5f60011"}`

### `GET /api/cards/{card_id}`
Возвращает карточку со всеми связями: `subtasks`, `parent_card`, `dependencies`, `checklists` (с пунктами), `comments`, `attachments`, `custom_values`, `activity`.

### `PATCH /api/cards/{card_id}`
Частично обновляет карточку (перемещение по колонкам, смена приоритета, дедлайна, фокуса, масштаба, исполнителей, меток, архивация).

**Пример переноса карточки в другую колонку и смены приоритета:**
```bash
curl -s -X PATCH https://kanban-l1.duckdns.org/api/cards/a1b2c3d4e5f60011 \
  -H "X-API-Key: kb_ваш_ключ" \
  -H "Content-Type: application/json" \
  -d '{
    "column_id": "1901454970448774159",
    "priority": "high",
    "is_due_completed": true
  }'
```

### `POST /api/cards/bulk`
Массовое обновление списка карточек.

```json
{
  "card_ids": ["id1", "id2"],
  "column_id": "1901454963914048525",
  "priority": "medium",
  "assign_user_id": "1901465503805735960",
  "add_label_id": "1901478071249142829",
  "is_archived": false
}
```

### `DELETE /api/cards/{card_id}`
Удаляет карточку безвозвратно.

---

## 5. Чеклисты, комментарии, вложения и зависимости

- `POST /api/cards/{card_id}/checklists` — `{"title": "Чеклист"}`
- `POST /api/checklists/{checklist_id}/items` — `{"title": "Шаг 1", "due_date": null, "assignee_id": null}`
- `PATCH /api/checklist-items/{item_id}` — `{"is_completed": true}`
- `POST /api/cards/{card_id}/comments` — `{"text": "Ждём ответ от подрядчика"}`
- `POST /api/cards/{card_id}/attachments` — `multipart/form-data` с полем `file`
- `GET /api/attachments/{att_id}/file` — скачивание файла вложения
- `POST /api/cards/{card_id}/dependencies` — `{"depends_on_card_id": "...", "relation_type": "blocks"}`

---

## 6. Аналитика и AI-эндпоинты

### `GET /api/boards/{board_id}/analytics`
Возвращает KPI доски (`total_active`, `done_count`, `overdue_count`, `stagnant_count`, `focus_count`, `closed_last_7_days`, `avg_cycle_hours`), загрузку по сотрудникам (`by_assignee`) и список застрявших задач (`stagnant_cards`).

### `POST /api/ai/parse-task`
Разбирает произвольный текст в структурированную задачу (и при `create: true` сразу создаёт её на доске).

```json
{
  "text": "Срочно до завтра проверить кассу 12 магазина, Шернияз проверь:\n- пинг\n- роутер",
  "board_id": "1901454866463589384",
  "column_id": "1901454960457942028",
  "create": true
}
```

### `POST /api/cards/{card_id}/ai-decompose`
Анализирует карточку и возвращает рекомендуемый приоритет, оценку часов, риски/пробелы и список шагов.

### `POST /api/cards/{card_id}/ai-apply`
Применяет результат декомпозиции (`mode: "checklist"` или `"subtasks"`).

### `POST /api/boards/{board_id}/ai-shift-plan`
Генерирует AI-план смены, список дублей, узких мест и советы по балансировке нагрузки.

### `POST /api/boards/{board_id}/ai-chat`
Отвечает на вопрос по текущему состоянию доски:
```json
{ "question": "Какие задачи по POS-терминалам сейчас в работе?" }
```

### `POST /api/boards/{board_id}/ai-report`
Генерирует человекочитаемый отчёт (`period: "daily"` или `"weekly"`). При `send_to_tg: true` сразу отправляет его в настроенный Telegram-чат.

---

## 7. Исходящие вебхуки

При добавлении интеграции типа `webhook` (**Настройки → Telegram / Webhook** или `POST /api/integrations`), доска отправляет `POST`-запрос с `Content-Type: application/json` (и опциональным заголовком `X-Kanban-Secret`) на указанный URL.

**События (`events`):**
- `card_created`: `{"event": "card_created", "card_id": "...", "title": "...", "creator": "..."}`
- `card_moved`: `{"event": "card_moved", "card_id": "...", "title": "...", "column": "...", "actor": "..."}`
- `comment_added`: `{"event": "comment_added", "card_id": "...", "title": "...", "author": "...", "text": "..."}`
- `due_overdue`: `{"event": "due_overdue", "count": 3, "cards": [...]}`

---

## 8. Пример интеграции на Python

```python
import httpx

BASE_URL = "https://kanban-l1.duckdns.org"
HEADERS = {"X-API-Key": "kb_ваш_ключ"}

with httpx.Client(base_url=BASE_URL, headers=HEADERS, timeout=15.0) as client:
    projects = client.get("/api/projects").json()
    board_id = projects[0]["boards"][0]["id"]

    bundle = client.get(f"/api/boards/{board_id}").json()
    backlog_id = bundle["columns"][0]["id"]

    created = client.post(
        "/api/cards",
        json={
            "board_id": board_id,
            "column_id": backlog_id,
            "title": "Инцидент с роутером в точке №7",
            "priority": "high",
            "task_type": "incident",
        },
    ).json()
    print("Created card:", created["id"])
```
