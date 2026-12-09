# Kanban Custom

[![CI](https://github.com/safehome85/kanban/actions/workflows/ci.yml/badge.svg)](https://github.com/safehome85/kanban/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A fast, self-hosted, extensible Kanban and operations management platform built with **FastAPI**, **SQLite (WAL)**, and **React + TypeScript**. Designed for IT support & engineering teams with a Linear/Plane-inspired UI, an interactive **RPG Activity Map**, **OpenRouter Free AI** workflows, **WebSocket** real-time sync, and a **bidirectional Telegram bot**.

---

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Quick Start](#quick-start)
- [Migration from Planka](#migration-from-planka)
- [Configuration & Automation](#configuration--automation)
- [REST API](#rest-api)
- [Project Structure](#project-structure)
- [Contributing & Security](#contributing--security)
- [License](#license)

---

## Features

### Multi-View Workspace
- **Kanban Board:** Drag-and-drop columns, WIP limits, collapsible columns, swimlanes (by priority, assignee, or label), **Focus of the Day** bar, and red pulse highlights for tasks stagnant >5 days or due within 2 days.
- **Table View:** Sortable data table with multi-select checkboxes and bulk actions (move column, set priority, assign, archive).
- **Calendar View:** Monthly deadline grid with urgency indicators.
- **RPG Activity Map:** Interactive pan-and-zoom node graph per specialist showing **Now**, **Done** (collapsed by default), and **Planned** branches, real dependencies/subtasks, collaborator badges (solo vs. team), minimap, fit-to-screen, and a collapsible node inspector with timeline & impact notes.
- **Analytics & Supervisor Portal:** Team workload metrics, cycle time, stagnant task detector, and a simplified Supervisor Portal for quick task submission and tracking.

### Modern UX
- Linear/Plane-inspired **Dark & Light** themes, `Ctrl+K` / `Cmd+K` **Command Palette**, toast notifications, and mobile bottom navigation.
- **Slide-over Card Drawer:** Subtasks, task dependencies, checklists with per-item due dates & assignees, comments, activity log, custom board fields (`text`, `number`, `date`, `select`, `checkbox`, `url`), and **left-side inline image preview** without downloading.
- **Real-Time Sync (`/api/ws`):** Instant WebSocket updates across all open tabs, teammates, and Telegram bot actions without overwriting active input fields.

### AI & Telegram Integration
- **OpenRouter Free + Automatic Fallback:** Resilient chain of free OpenRouter models with deterministic fallback when offline or rate-limited.
- **AI Workflows:** Free-text-to-task parsing, card decomposition & gap review, shift advisor (*"What should we do now?"*), natural-language board Q&A chat, human-readable reports, and impact/pros-cons generation.
- **Bidirectional Telegram Bot (`backend/tg_bot.py`):** Free-form AI intent routing (`create`, `update`, `comment`, `query`, `ignore` in group chats), status change notifications to task requesters, plus `/my`, `/focus`, `/summary`, `/ask`, and `/ai_report`.
- **Proactive Deadline Alerts (`backend/due_notifier.py`):** Daily reminders starting at **20% remaining time** before due date (1 message/day per card, final alert on the due date).

---

## Architecture

```mermaid
flowchart LR
    UI["React + TypeScript SPA<br/>(Kanban / Table / Calendar / RPG Map)"] <-- "REST + WebSocket (/api/ws)" --> API["FastAPI Backend<br/>(uvicorn)"]
    API <--> DB[("SQLite WAL<br/>+ Attachments")]
    TGBot["Telegram Bot Worker<br/>(backend/tg_bot.py)"] <--> DB
    Cron["Scheduled Jobs<br/>(Digests & 20% Due Notifier)"] --> DB
    API --> OR["OpenRouter Free Models<br/>(+ Deterministic Fallback)"]
    TGBot --> OR
    TGBot <--> TG["Telegram Bot API"]
    Cron --> TG
```

---

## Tech Stack

- **Backend:** Python 3.12, FastAPI, Uvicorn, SQLite3 (WAL mode), PyJWT, bcrypt, httpx
- **Frontend:** React 18, TypeScript 5.6, Vite 6, Lucide Icons
- **Integrations:** OpenRouter API, Telegram Bot API, Outgoing Webhooks

---

## Quick Start

### 1. Backend
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env
uvicorn backend.main:app --host 0.0.0.0 --port 8790
```

### 2. Frontend
```bash
cd frontend
npm install
npm run build
```
When `frontend/dist` is built, FastAPI automatically serves the SPA at `/` alongside `/api/*`.

For local frontend development with hot reload:
```bash
cd frontend
npm run dev
```

---

## Migration from Planka

Migrate an existing Planka PostgreSQL dump (`*.sql.gz`) and attachments archive (`*.tar.gz`) cleanly, preserving bcrypt password hashes, projects, boards, columns, labels, cards, checklists, comments, and files:

```bash
.venv/bin/python migrate_planka.py /path/to/planka_db.sql.gz /path/to/planka_files.tar.gz
```

---

## Configuration & Automation

Runtime settings can be configured in the UI under **Settings → AI & Bot / Digests**:
- **OpenRouter API Key** & ordered list of `:free` fallback models
- **Telegram Bot Token** & **Digest Chat ID**
- **Stagnation threshold** (days without column movement)

### Optional Background Workers
- **Bidirectional Telegram Bot:**
  ```bash
  .venv/bin/python -m backend.tg_bot
  ```
- **Scheduled AI Digests & 20% Deadline Reminders (cron):**
  ```cron
  0 9,19 * * * /path/to/.venv/bin/python -m backend.run_digest daily
  0 9 * * * /path/to/.venv/bin/python -m backend.due_notifier
  ```

---

## REST API

Full endpoint reference with `curl` and Python examples is available in [docs/API.md](docs/API.md).  
Interactive OpenAPI documentation is served at `/docs` (Swagger UI) and `/redoc`.

---

## Project Structure

```text
.
├── .github/                  # CI workflow, Issue & PR templates
├── backend/
│   ├── ai_context.py         # Compact live board snapshot builder
│   ├── ai_parser.py          # OpenRouter Free client, fallback & AI workflows
│   ├── auth.py               # JWT cookies, bcrypt, and X-API-Key auth
│   ├── automations.py        # Board rules, Telegram & webhook dispatchers
│   ├── db.py                 # SQLite WAL schema & safe migrations
│   ├── due_notifier.py       # 20%-deadline daily Telegram notifier
│   ├── main.py               # FastAPI app, REST endpoints & WebSocket /api/ws
│   ├── run_digest.py         # Scheduled AI report sender
│   └── tg_bot.py             # Bidirectional Telegram bot worker
├── docs/
│   └── API.md                # REST API reference
├── frontend/
│   └── src/
│       ├── components/       # Views, modals, RPG Map, Command Palette, Toasts
│       ├── App.tsx           # Shell, sidebar, WebSocket live sync
│       ├── api.ts            # Typed API client
│       ├── styles.css        # Design tokens & responsive layout
│       ├── types.ts          # TypeScript domain models
│       └── utils.ts          # Urgency, date & formatting helpers
├── tests/                    # Automated pytest suite
├── migrate_planka.py         # Planka backup migration script
├── pyproject.toml            # Project & pytest configuration
└── requirements.txt          # Python dependencies
```

---

## Contributing & Security

- Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting a Pull Request.
- Review [CHANGELOG.md](CHANGELOG.md) for release history.
- For security vulnerabilities, see [SECURITY.md](SECURITY.md).

## License

Licensed under the [MIT License](LICENSE).
