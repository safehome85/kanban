# Kanban Custom

Кастомная канбан-доска (FastAPI + SQLite WAL + React/TypeScript/Vite) с миграцией из Planka, RPG-картой деятельности специалистов, AI-ассистентом (OpenRouter Free + fallback), двусторонним Telegram-ботом и уведомлениями о дедлайнах.

## Возможности
- **5 представлений доски:** Канбан-колонки (свимлайны, WIP-лимиты, фокус дня), Таблица (массовые действия), Календарь, Карта (RPG) с ветками специалистов и связями, Аналитика, Портал супервайзера.
- **Real-time WebSocket (`/api/ws`):** мгновенная синхронизация всех открытых вкладок и изменений от Telegram-бота.
- **AI-инструменты:** разбор текста в задачу, декомпозиция и ревью карточки, план смены, чат с доской, генерация отчётов и оценки влияния.
- **Telegram-интеграция:** двусторонний бот (свободный текст → создание/изменение/комментарий/вопрос), утренний/вечерний дайджест, уведомления за 20% дней до дедлайна.
- **REST API:** аутентификация по `X-API-Key` или JWT; полная документация в [docs/API.md](docs/API.md) и `/docs` (Swagger UI).

## Локальный запуск

### Backend
```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m uvicorn backend.main:app --host 0.0.0.0 --port 8790
```

### Frontend
```bash
cd frontend
npm install
npm run build
```

### Миграция из Planka (опционально)
```bash
.venv/bin/python migrate_planka.py /path/to/planka_db.sql.gz /path/to/planka_files.tar.gz
```
