# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-09

### Added
- **Core Kanban Platform:** FastAPI backend with SQLite (WAL) and React + TypeScript + Vite frontend in Linear/Plane style (dark & light themes).
- **Planka Migration:** Idempotent migration script (`migrate_planka.py`) preserving users (with bcrypt password hashes), projects, boards, columns, labels, cards, checklists, comments, and attachments.
- **Multiple Views:** Kanban (swimlanes, WIP limits, collapsible columns, focus strip), Table (sorting & bulk actions), Calendar, RPG Activity Map (collapsible branches, pan/zoom, mouse-wheel zoom, auto-fit, minimap, node inspector), Analytics, and Supervisor Portal.
- **Real-time Sync:** WebSocket (`/api/ws`) live updates across tabs, teammates, and Telegram bot actions with active-input protection.
- **AI Capabilities (OpenRouter Free + Fallback):** Task parsing from unstructured text, card decomposition & review, shift advisor, board Q&A chat, human-readable reports, and impact/pros-cons generation.
- **Telegram Integration:** Bidirectional bot (`backend/tg_bot.py`) with free-form AI intent routing (`create`, `update`, `comment`, `query`, `ignore`), scheduled digests (`backend/run_digest.py`), and 20%-deadline reminders (`backend/due_notifier.py`).
- **UX Polish:** Command Palette (`Ctrl+K`), Toast notifications, Slide-over card drawer with left-side inline image preview, and red pulse highlights for stagnant (>5d) or due-soon (<=2d) cards.
- **REST API & Docs:** `X-API-Key` and JWT auth, outgoing webhooks, OpenAPI `/docs`, and `docs/API.md`.
