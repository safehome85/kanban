import asyncio
import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import BackgroundTasks, Depends, FastAPI, File, HTTPException, Request, Response, UploadFile, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.ai_context import build_board_snapshot
from backend.ai_parser import (
    advise_shift_plan,
    chat_with_board,
    decompose_and_review_card,
    generate_ai_report,
    generate_card_impact,
    parse_task_with_ai,
)
from backend.auth import (
    COOKIE_NAME,
    create_access_token,
    get_current_user,
    hash_api_key,
    hash_password,
    require_admin,
    verify_password,
)
from backend.automations import dispatch_integrations, execute_async_rule_actions, run_sync_rules, send_telegram_message
from backend.db import ATTACHMENTS_DIR, BASE_DIR, db_session, ensure_dirs, get_all_settings, get_connection, init_db
from backend.due_notifier import run_due_20_check

app = FastAPI(title="Kanban Custom API", version="1.0.0")


class ConnectionManager:
    def __init__(self) -> None:
        self.active: set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.active.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.active.discard(ws)

    async def broadcast(self, payload: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.active):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.active.discard(ws)


ws_manager = ConnectionManager()


async def _db_change_watcher() -> None:
    """Detect commits from external processes (e.g. tg_bot.py) via SQLite data_version."""
    conn = get_connection()
    last_ver = conn.execute("PRAGMA data_version").fetchone()[0]
    try:
        while True:
            await asyncio.sleep(1.2)
            try:
                cur_ver = conn.execute("PRAGMA data_version").fetchone()[0]
                if cur_ver != last_ver:
                    last_ver = cur_ver
                    await ws_manager.broadcast({"type": "sync", "source": "external"})
            except Exception:
                pass
    finally:
        conn.close()


@app.middleware("http")
async def broadcast_on_mutation(request: Request, call_next):
    response = await call_next(request)
    if (
        request.method in ("POST", "PATCH", "PUT", "DELETE")
        and response.status_code < 400
        and request.url.path.startswith("/api/")
        and not request.url.path.startswith("/api/auth/")
    ):
        asyncio.create_task(ws_manager.broadcast({"type": "sync", "path": request.url.path}))
    return response

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return uuid.uuid4().hex[:16]


def log_activity(conn, board_id: str, card_id: str | None, user_id: str | None, action_type: str, details: dict) -> None:
    conn.execute(
        """
        INSERT INTO activity_log (id, board_id, card_id, user_id, action_type, details_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (new_id(), board_id, card_id, user_id, action_type, json.dumps(details, ensure_ascii=False), now_iso()),
    )


async def notify_tg_card_created(
    title: str, column_id: str, priority: str, assignee_ids: list[str], creator_name: str
) -> None:
    with db_session() as conn:
        s = get_all_settings(conn)
        bot_token = s.get("tg_bot_token", "").strip()
        chat_id = s.get("tg_digest_chat_id", "").strip()
        if not bot_token or not chat_id:
            return
        col = conn.execute("SELECT name FROM columns WHERE id = ?", (column_id,)).fetchone()
        col_name = col["name"] if col else "Бэклог"
        names = []
        if assignee_ids:
            ph = ",".join("?" * len(assignee_ids))
            names = [r["name"] for r in conn.execute(f"SELECT name FROM users WHERE id IN ({ph})", assignee_ids).fetchall()]

    prio_map = {"urgent": "🔴 Срочно", "high": "🟠 Высокий", "medium": "🟡 Средний", "low": "⚪ Низкий", "none": "Без приоритета"}
    lines = [
        f"🆕 <b>Новая задача:</b> {title}",
        f"Колонка: <i>{col_name}</i> • Приоритет: {prio_map.get(priority, priority)}",
    ]
    if names:
        lines.append(f"Исполнители: {', '.join(names)}")
    lines.append(f"Автор: {creator_name}")
    await send_telegram_message(bot_token, chat_id, "\n".join(lines))


@app.on_event("startup")
async def on_startup() -> None:
    ensure_dirs()
    init_db()
    asyncio.create_task(_db_change_watcher())


@app.websocket("/api/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws_manager.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)
    except Exception:
        ws_manager.disconnect(ws)


# ---------- Schemas ----------
class LoginIn(BaseModel):
    username: str
    password: str


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=4)


class UserCreateIn(BaseModel):
    username: str
    name: str
    email: str | None = None
    password: str = Field(min_length=4)
    role: str = "member"
    avatar_color: str = "#6366f1"
    telegram_chat_id: str | None = None


class UserUpdateIn(BaseModel):
    name: str | None = None
    email: str | None = None
    role: str | None = None
    avatar_color: str | None = None
    telegram_chat_id: str | None = None
    is_active: bool | None = None
    password: str | None = None


class ApiKeyCreateIn(BaseModel):
    name: str


class ProjectIn(BaseModel):
    name: str
    description: str = ""
    color: str = "#3b82f6"


class BoardIn(BaseModel):
    project_id: str
    name: str
    description: str = ""


class ColumnIn(BaseModel):
    name: str
    color: str = "#64748b"
    wip_limit: int | None = None
    is_done_column: bool = False
    position: float | None = None


class ColumnPatchIn(BaseModel):
    name: str | None = None
    color: str | None = None
    wip_limit: int | None = None
    is_collapsed: bool | None = None
    is_done_column: bool | None = None
    position: float | None = None


class LabelIn(BaseModel):
    name: str
    color: str = "#6366f1"


class CustomFieldIn(BaseModel):
    name: str
    field_type: str  # text, number, date, select, checkbox, url
    options: list[str] = []
    show_on_card: bool = True


class CustomFieldPatchIn(BaseModel):
    name: str | None = None
    options: list[str] | None = None
    show_on_card: bool | None = None
    position: float | None = None


class CardCreateIn(BaseModel):
    board_id: str
    column_id: str
    parent_card_id: str | None = None
    title: str
    description: str = ""
    priority: str = "none"
    task_type: str = "task"
    scale: str = "ops"
    is_focus: bool = False
    requester_tg_chat_id: str | None = None
    estimate_hours: float | None = None
    due_date: str | None = None
    assignee_ids: list[str] = []
    label_ids: list[str] = []
    custom_values: dict[str, str] = {}
    position: float | None = None


class CardPatchIn(BaseModel):
    column_id: str | None = None
    parent_card_id: str | None = None
    title: str | None = None
    description: str | None = None
    priority: str | None = None
    task_type: str | None = None
    scale: str | None = None
    is_focus: bool | None = None
    estimate_hours: float | None = None
    due_date: str | None = None
    is_due_completed: bool | None = None
    is_archived: bool | None = None
    impact_notes: str | None = None
    position: float | None = None
    assignee_ids: list[str] | None = None
    label_ids: list[str] | None = None
    custom_values: dict[str, str] | None = None


class CardBulkIn(BaseModel):
    card_ids: list[str]
    column_id: str | None = None
    priority: str | None = None
    add_label_id: str | None = None
    assign_user_id: str | None = None
    is_archived: bool | None = None


class DependencyIn(BaseModel):
    depends_on_card_id: str
    relation_type: str = "blocks"


class ChecklistIn(BaseModel):
    title: str


class ChecklistItemIn(BaseModel):
    title: str
    due_date: str | None = None
    assignee_id: str | None = None


class ChecklistItemPatchIn(BaseModel):
    title: str | None = None
    is_completed: bool | None = None
    due_date: str | None = None
    assignee_id: str | None = None


class CommentIn(BaseModel):
    text: str


class AutomationRuleIn(BaseModel):
    board_id: str
    name: str
    is_enabled: bool = True
    trigger_type: str
    trigger_config: dict[str, Any] = {}
    action_type: str
    action_config: dict[str, Any] = {}


class IntegrationIn(BaseModel):
    board_id: str | None = None
    type: str  # telegram | webhook
    name: str
    config: dict[str, Any] = {}
    is_enabled: bool = True


class TestTelegramIn(BaseModel):
    bot_token: str
    chat_id: str


# ---------- Auth ----------
@app.post("/api/auth/login")
def login(body: LoginIn, response: Response):
    with db_session() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE (username = ? OR email = ?) AND is_active = 1",
            (body.username.strip(), body.username.strip()),
        ).fetchone()
    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Неверный логин или пароль")

    token = create_access_token(user["id"], user["role"])
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=60 * 60 * 24 * 14,
    )
    return {
        "token": token,
        "user": {
            "id": user["id"],
            "username": user["username"],
            "email": user["email"],
            "name": user["name"],
            "role": user["role"],
            "avatar_color": user["avatar_color"],
            "telegram_chat_id": user["telegram_chat_id"],
        },
    }


@app.post("/api/auth/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE_NAME)
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: dict = Depends(get_current_user)):
    return user


@app.post("/api/auth/change-password")
def change_password(body: ChangePasswordIn, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not row or not verify_password(body.current_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Текущий пароль неверен")
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (hash_password(body.new_password), user["id"]),
        )
    return {"ok": True}


# ---------- Users & API Keys ----------
@app.get("/api/users")
def list_users(user: dict = Depends(get_current_user)):
    with db_session() as conn:
        rows = conn.execute(
            "SELECT id, username, email, name, role, avatar_color, telegram_chat_id, is_active, created_at FROM users ORDER BY name"
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/users")
def create_user(body: UserCreateIn, admin: dict = Depends(require_admin)):
    uid = new_id()
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM users WHERE username = ?", (body.username.strip(),)).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail="Пользователь с таким логином уже существует")
        conn.execute(
            """
            INSERT INTO users (id, username, email, name, password_hash, role, avatar_color, telegram_chat_id, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                uid,
                body.username.strip(),
                body.email,
                body.name.strip(),
                hash_password(body.password),
                body.role,
                body.avatar_color,
                body.telegram_chat_id,
                now_iso(),
            ),
        )
    return {"id": uid}


@app.patch("/api/users/{uid}")
def update_user(uid: str, body: UserUpdateIn, user: dict = Depends(get_current_user)):
    if user["role"] != "admin" and user["id"] != uid:
        raise HTTPException(status_code=403, detail="Недостаточно прав")
    with db_session() as conn:
        updates = []
        vals: list[Any] = []
        for field in ("name", "email", "avatar_color", "telegram_chat_id"):
            val = getattr(body, field)
            if val is not None:
                updates.append(f"{field} = ?")
                vals.append(val)
        if user["role"] == "admin":
            if body.role is not None:
                updates.append("role = ?")
                vals.append(body.role)
            if body.is_active is not None:
                updates.append("is_active = ?")
                vals.append(1 if body.is_active else 0)
        if body.password:
            updates.append("password_hash = ?")
            vals.append(hash_password(body.password))
        if updates:
            vals.append(uid)
            conn.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", vals)
    return {"ok": True}


@app.get("/api/api-keys")
def list_api_keys(user: dict = Depends(get_current_user)):
    with db_session() as conn:
        rows = conn.execute(
            "SELECT id, name, key_prefix, created_at, last_used_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC",
            (user["id"],),
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/api-keys")
def create_api_key(body: ApiKeyCreateIn, user: dict = Depends(get_current_user)):
    raw = f"kb_{secrets.token_urlsafe(32)}"
    kid = new_id()
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (kid, user["id"], body.name.strip(), raw[:10], hash_api_key(raw), now_iso()),
        )
    return {"id": kid, "name": body.name, "key": raw}


@app.delete("/api/api-keys/{kid}")
def delete_api_key(kid: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM api_keys WHERE id = ? AND user_id = ?", (kid, user["id"]))
    return {"ok": True}


# ---------- Projects & Boards ----------
@app.get("/api/projects")
def list_projects(user: dict = Depends(get_current_user)):
    with db_session() as conn:
        projects = [
            dict(r)
            for r in conn.execute("SELECT * FROM projects WHERE is_archived = 0 ORDER BY position, created_at").fetchall()
        ]
        boards = [dict(r) for r in conn.execute("SELECT * FROM boards ORDER BY position, created_at").fetchall()]
    by_proj: dict[str, list[dict]] = {}
    for b in boards:
        by_proj.setdefault(b["project_id"], []).append(b)
    for p in projects:
        p["boards"] = by_proj.get(p["id"], [])
    return projects


@app.post("/api/projects")
def create_project(body: ProjectIn, user: dict = Depends(get_current_user)):
    pid = new_id()
    bid = new_id()
    ts = now_iso()
    with db_session() as conn:
        conn.execute(
            "INSERT INTO projects (id, name, description, color, is_archived, position, created_at) VALUES (?, ?, ?, ?, 0, 1000, ?)",
            (pid, body.name.strip(), body.description, body.color, ts),
        )
        conn.execute(
            "INSERT INTO boards (id, project_id, name, description, position, created_at) VALUES (?, ?, ?, '', 1000, ?)",
            (bid, pid, "Основная доска", ts),
        )
        for idx, (cname, ccolor, is_done) in enumerate(
            [("Бэклог", "#64748b", 0), ("В работе", "#3b82f6", 0), ("На проверке", "#f59e0b", 0), ("Готово", "#10b981", 1)]
        ):
            conn.execute(
                "INSERT INTO columns (id, board_id, name, color, position, is_done_column, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (new_id(), bid, cname, ccolor, (idx + 1) * 1000, is_done, ts),
            )
    return {"id": pid, "default_board_id": bid}


@app.post("/api/boards")
def create_board(body: BoardIn, user: dict = Depends(get_current_user)):
    bid = new_id()
    ts = now_iso()
    with db_session() as conn:
        conn.execute(
            "INSERT INTO boards (id, project_id, name, description, position, created_at) VALUES (?, ?, ?, ?, 1000, ?)",
            (bid, body.project_id, body.name.strip(), body.description, ts),
        )
        for idx, (cname, ccolor, is_done) in enumerate(
            [("Бэклог", "#64748b", 0), ("В работе", "#3b82f6", 0), ("Готово", "#10b981", 1)]
        ):
            conn.execute(
                "INSERT INTO columns (id, board_id, name, color, position, is_done_column, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (new_id(), bid, cname, ccolor, (idx + 1) * 1000, is_done, ts),
            )
    return {"id": bid}


@app.get("/api/boards/{board_id}")
def get_board_bundle(board_id: str, include_archived: bool = False, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        board = conn.execute("SELECT * FROM boards WHERE id = ?", (board_id,)).fetchone()
        if not board:
            raise HTTPException(status_code=404, detail="Доска не найдена")

        columns = [
            dict(r)
            for r in conn.execute("SELECT * FROM columns WHERE board_id = ? ORDER BY position, created_at", (board_id,)).fetchall()
        ]
        labels = [
            dict(r)
            for r in conn.execute("SELECT * FROM labels WHERE board_id = ? ORDER BY position, name", (board_id,)).fetchall()
        ]
        custom_fields = []
        for r in conn.execute("SELECT * FROM custom_fields WHERE board_id = ? ORDER BY position, name", (board_id,)).fetchall():
            cf = dict(r)
            cf["options"] = json.loads(cf.pop("options_json") or "[]")
            custom_fields.append(cf)

        arch_clause = "" if include_archived else "AND c.is_archived = 0"
        cards_rows = conn.execute(
            f"""
            SELECT c.*
            FROM cards c
            WHERE c.board_id = ? {arch_clause}
            ORDER BY c.position, c.created_at
            """,
            (board_id,),
        ).fetchall()
        cards = [dict(r) for r in cards_rows]
        card_ids = [c["id"] for c in cards]

        assignees_map: dict[str, list[str]] = {}
        labels_map: dict[str, list[str]] = {}
        custom_vals_map: dict[str, dict[str, str]] = {}
        subtasks_map: dict[str, list[int]] = {}
        checklist_stats_map: dict[str, list[int]] = {}
        comments_count_map: dict[str, int] = {}
        attachments_count_map: dict[str, int] = {}

        if card_ids:
            placeholders = ",".join("?" * len(card_ids))
            for r in conn.execute(f"SELECT card_id, user_id FROM card_assignees WHERE card_id IN ({placeholders})", card_ids):
                assignees_map.setdefault(r["card_id"], []).append(r["user_id"])
            for r in conn.execute(f"SELECT card_id, label_id FROM card_labels WHERE card_id IN ({placeholders})", card_ids):
                labels_map.setdefault(r["card_id"], []).append(r["label_id"])
            for r in conn.execute(f"SELECT card_id, field_id, value_text FROM card_custom_values WHERE card_id IN ({placeholders})", card_ids):
                custom_vals_map.setdefault(r["card_id"], {})[r["field_id"]] = r["value_text"] or ""
            for r in conn.execute(
                f"SELECT parent_card_id, COUNT(*) AS total, SUM(CASE WHEN is_due_completed=1 THEN 1 ELSE 0 END) AS done FROM cards WHERE parent_card_id IN ({placeholders}) AND is_archived = 0 GROUP BY parent_card_id",
                card_ids,
            ):
                subtasks_map[r["parent_card_id"]] = [r["done"] or 0, r["total"]]
            for r in conn.execute(
                f"""
                SELECT ch.card_id, COUNT(ci.id) AS total, SUM(CASE WHEN ci.is_completed=1 THEN 1 ELSE 0 END) AS done
                FROM checklists ch
                JOIN checklist_items ci ON ci.checklist_id = ch.id
                WHERE ch.card_id IN ({placeholders})
                GROUP BY ch.card_id
                """,
                card_ids,
            ):
                checklist_stats_map[r["card_id"]] = [r["done"] or 0, r["total"]]
            for r in conn.execute(f"SELECT card_id, COUNT(*) AS cnt FROM comments WHERE card_id IN ({placeholders}) GROUP BY card_id", card_ids):
                comments_count_map[r["card_id"]] = r["cnt"]
            for r in conn.execute(f"SELECT card_id, COUNT(*) AS cnt FROM attachments WHERE card_id IN ({placeholders}) GROUP BY card_id", card_ids):
                attachments_count_map[r["card_id"]] = r["cnt"]

        for c in cards:
            cid = c["id"]
            c["assignee_ids"] = assignees_map.get(cid, [])
            c["label_ids"] = labels_map.get(cid, [])
            c["custom_values"] = custom_vals_map.get(cid, {})
            st = subtasks_map.get(cid, [0, 0])
            c["subtasks_done"] = st[0]
            c["subtasks_total"] = st[1]
            cs = checklist_stats_map.get(cid, [0, 0])
            c["checklist_done"] = cs[0]
            c["checklist_total"] = cs[1]
            c["comments_count"] = comments_count_map.get(cid, 0)
            c["attachments_count"] = attachments_count_map.get(cid, 0)

        rules = []
        for r in conn.execute("SELECT * FROM automation_rules WHERE board_id = ? ORDER BY created_at", (board_id,)).fetchall():
            rd = dict(r)
            rd["trigger_config"] = json.loads(rd.pop("trigger_config_json") or "{}")
            rd["action_config"] = json.loads(rd.pop("action_config_json") or "{}")
            rules.append(rd)

    return {
        "board": dict(board),
        "columns": columns,
        "labels": labels,
        "custom_fields": custom_fields,
        "cards": cards,
        "automation_rules": rules,
    }


# ---------- Columns ----------
@app.post("/api/boards/{board_id}/columns")
def create_column(board_id: str, body: ColumnIn, user: dict = Depends(get_current_user)):
    cid = new_id()
    with db_session() as conn:
        max_pos = conn.execute("SELECT COALESCE(MAX(position), 0) FROM columns WHERE board_id = ?", (board_id,)).fetchone()[0]
        pos = body.position if body.position is not None else max_pos + 1000
        conn.execute(
            """
            INSERT INTO columns (id, board_id, name, color, position, wip_limit, is_collapsed, is_done_column, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
            """,
            (cid, board_id, body.name.strip(), body.color, pos, body.wip_limit, 1 if body.is_done_column else 0, now_iso()),
        )
    return {"id": cid}


@app.patch("/api/columns/{col_id}")
def patch_column(col_id: str, body: ColumnPatchIn, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        updates = []
        vals: list[Any] = []
        for field in ("name", "color", "wip_limit", "position"):
            val = getattr(body, field)
            if val is not None or (field == "wip_limit" and "wip_limit" in body.model_fields_set):
                updates.append(f"{field} = ?")
                vals.append(val)
        if body.is_collapsed is not None:
            updates.append("is_collapsed = ?")
            vals.append(1 if body.is_collapsed else 0)
        if body.is_done_column is not None:
            updates.append("is_done_column = ?")
            vals.append(1 if body.is_done_column else 0)
        if updates:
            vals.append(col_id)
            conn.execute(f"UPDATE columns SET {', '.join(updates)} WHERE id = ?", vals)
    return {"ok": True}


@app.delete("/api/columns/{col_id}")
def delete_column(col_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        cnt = conn.execute("SELECT COUNT(*) FROM cards WHERE column_id = ? AND is_archived = 0", (col_id,)).fetchone()[0]
        if cnt > 0:
            raise HTTPException(status_code=400, detail="Сначала перенесите или архивируйте задачи из этой колонки")
        conn.execute("DELETE FROM columns WHERE id = ?", (col_id,))
    return {"ok": True}


# ---------- Labels & Custom Fields ----------
@app.post("/api/boards/{board_id}/labels")
def create_label(board_id: str, body: LabelIn, user: dict = Depends(get_current_user)):
    lid = new_id()
    with db_session() as conn:
        max_pos = conn.execute("SELECT COALESCE(MAX(position), 0) FROM labels WHERE board_id = ?", (board_id,)).fetchone()[0]
        conn.execute(
            "INSERT INTO labels (id, board_id, name, color, position) VALUES (?, ?, ?, ?, ?)",
            (lid, board_id, body.name.strip(), body.color, max_pos + 1000),
        )
    return {"id": lid}


@app.delete("/api/labels/{label_id}")
def delete_label(label_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM labels WHERE id = ?", (label_id,))
    return {"ok": True}


@app.post("/api/boards/{board_id}/custom-fields")
def create_custom_field(board_id: str, body: CustomFieldIn, user: dict = Depends(get_current_user)):
    fid = new_id()
    with db_session() as conn:
        max_pos = conn.execute("SELECT COALESCE(MAX(position), 0) FROM custom_fields WHERE board_id = ?", (board_id,)).fetchone()[0]
        conn.execute(
            """
            INSERT INTO custom_fields (id, board_id, name, field_type, options_json, show_on_card, position)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (fid, board_id, body.name.strip(), body.field_type, json.dumps(body.options, ensure_ascii=False), 1 if body.show_on_card else 0, max_pos + 1000),
        )
    return {"id": fid}


@app.patch("/api/custom-fields/{field_id}")
def patch_custom_field(field_id: str, body: CustomFieldPatchIn, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        updates = []
        vals: list[Any] = []
        if body.name is not None:
            updates.append("name = ?")
            vals.append(body.name.strip())
        if body.options is not None:
            updates.append("options_json = ?")
            vals.append(json.dumps(body.options, ensure_ascii=False))
        if body.show_on_card is not None:
            updates.append("show_on_card = ?")
            vals.append(1 if body.show_on_card else 0)
        if body.position is not None:
            updates.append("position = ?")
            vals.append(body.position)
        if updates:
            vals.append(field_id)
            conn.execute(f"UPDATE custom_fields SET {', '.join(updates)} WHERE id = ?", vals)
    return {"ok": True}


@app.delete("/api/custom-fields/{field_id}")
def delete_custom_field(field_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM custom_fields WHERE id = ?", (field_id,))
    return {"ok": True}


# ---------- Cards ----------
@app.post("/api/cards")
def create_card(body: CardCreateIn, bg: BackgroundTasks, user: dict = Depends(get_current_user)):
    cid = new_id()
    ts = now_iso()
    async_tasks: list[dict] = []
    with db_session() as conn:
        max_pos = conn.execute(
            "SELECT COALESCE(MAX(position), 0) FROM cards WHERE column_id = ?", (body.column_id,)
        ).fetchone()[0]
        pos = body.position if body.position is not None else max_pos + 1000
        conn.execute(
            """
            INSERT INTO cards (
                id, board_id, column_id, parent_card_id, title, description,
                priority, task_type, scale, is_focus, requester_tg_chat_id,
                estimate_hours, due_date, is_due_completed,
                is_archived, position, creator_id, created_at, updated_at, column_changed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)
            """,
            (
                cid,
                body.board_id,
                body.column_id,
                body.parent_card_id,
                body.title.strip(),
                body.description,
                body.priority,
                body.task_type,
                body.scale,
                1 if body.is_focus else 0,
                body.requester_tg_chat_id,
                body.estimate_hours,
                body.due_date,
                pos,
                user["id"],
                ts,
                ts,
                ts,
            ),
        )
        for uid in body.assignee_ids:
            conn.execute("INSERT OR IGNORE INTO card_assignees (card_id, user_id) VALUES (?, ?)", (cid, uid))
        for lid in body.label_ids:
            conn.execute("INSERT OR IGNORE INTO card_labels (card_id, label_id) VALUES (?, ?)", (cid, lid))
        for fid, val in body.custom_values.items():
            conn.execute(
                "INSERT OR REPLACE INTO card_custom_values (card_id, field_id, value_text) VALUES (?, ?, ?)",
                (cid, fid, str(val)),
            )
        log_activity(conn, body.board_id, cid, user["id"], "card_created", {"title": body.title.strip()})
        async_tasks = run_sync_rules(conn, body.board_id, cid, "card_created", {"column_id": body.column_id})

    bg.add_task(
        notify_tg_card_created,
        body.title.strip(),
        body.column_id,
        body.priority,
        body.assignee_ids,
        user["name"],
    )
    bg.add_task(
        dispatch_integrations,
        body.board_id,
        "card_created",
        f"🆕 <b>Новая задача:</b> {body.title.strip()}\nАвтор: {user['name']}",
        {"card_id": cid, "title": body.title.strip(), "creator": user["name"]},
    )
    if async_tasks:
        bg.add_task(execute_async_rule_actions, async_tasks, body.title.strip(), body.board_id, "Создана новая задача")
    return {"id": cid}


@app.get("/api/cards/{card_id}")
def get_card_detail(card_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        card = conn.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not card:
            raise HTTPException(status_code=404, detail="Карточка не найдена")
        cd = dict(card)
        cd["assignee_ids"] = [
            r["user_id"] for r in conn.execute("SELECT user_id FROM card_assignees WHERE card_id = ?", (card_id,))
        ]
        cd["label_ids"] = [
            r["label_id"] for r in conn.execute("SELECT label_id FROM card_labels WHERE card_id = ?", (card_id,))
        ]
        cd["custom_values"] = {
            r["field_id"]: r["value_text"] or ""
            for r in conn.execute("SELECT field_id, value_text FROM card_custom_values WHERE card_id = ?", (card_id,))
        }
        cd["subtasks"] = [
            dict(r)
            for r in conn.execute(
                "SELECT id, title, column_id, priority, is_due_completed, due_date FROM cards WHERE parent_card_id = ? AND is_archived = 0 ORDER BY position",
                (card_id,),
            )
        ]
        if cd["parent_card_id"]:
            p = conn.execute("SELECT id, title FROM cards WHERE id = ?", (cd["parent_card_id"],)).fetchone()
            cd["parent_card"] = dict(p) if p else None
        else:
            cd["parent_card"] = None

        cd["dependencies"] = [
            dict(r)
            for r in conn.execute(
                """
                SELECT d.depends_on_card_id, d.relation_type, c.title, c.is_due_completed
                FROM card_dependencies d
                JOIN cards c ON c.id = d.depends_on_card_id
                WHERE d.card_id = ?
                """,
                (card_id,),
            )
        ]

        checklists = []
        for ch in conn.execute("SELECT * FROM checklists WHERE card_id = ? ORDER BY position", (card_id,)).fetchall():
            chd = dict(ch)
            chd["items"] = [
                dict(it)
                for it in conn.execute(
                    "SELECT * FROM checklist_items WHERE checklist_id = ? ORDER BY position", (ch["id"],)
                ).fetchall()
            ]
            checklists.append(chd)
        cd["checklists"] = checklists

        cd["comments"] = [
            dict(r)
            for r in conn.execute(
                """
                SELECT cm.*, u.name AS user_name, u.avatar_color
                FROM comments cm
                LEFT JOIN users u ON u.id = cm.user_id
                WHERE cm.card_id = ?
                ORDER BY cm.created_at ASC
                """,
                (card_id,),
            )
        ]
        cd["attachments"] = [
            dict(r)
            for r in conn.execute(
                "SELECT id, card_id, user_id, filename, mime_type, size, created_at FROM attachments WHERE card_id = ? ORDER BY created_at DESC",
                (card_id,),
            )
        ]
        cd["activity"] = [
            dict(r)
            for r in conn.execute(
                """
                SELECT a.*, u.name AS user_name
                FROM activity_log a
                LEFT JOIN users u ON u.id = a.user_id
                WHERE a.card_id = ?
                ORDER BY a.created_at DESC
                LIMIT 30
                """,
                (card_id,),
            )
        ]
    return cd


@app.patch("/api/cards/{card_id}")
def patch_card(card_id: str, body: CardPatchIn, bg: BackgroundTasks, user: dict = Depends(get_current_user)):
    ts = now_iso()
    moved_col_name: str | None = None
    async_tasks: list[dict] = []
    with db_session() as conn:
        old = conn.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not old:
            raise HTTPException(status_code=404, detail="Карточка не найдена")

        updates = ["updated_at = ?"]
        vals: list[Any] = [ts]

        for field in ("title", "description", "priority", "task_type", "scale", "estimate_hours", "due_date", "position", "parent_card_id", "impact_notes"):
            if field in body.model_fields_set:
                updates.append(f"{field} = ?")
                vals.append(getattr(body, field))
        if body.is_focus is not None:
            updates.append("is_focus = ?")
            vals.append(1 if body.is_focus else 0)
        if body.is_due_completed is not None:
            updates.append("is_due_completed = ?")
            vals.append(1 if body.is_due_completed else 0)
        if body.is_archived is not None:
            updates.append("is_archived = ?")
            vals.append(1 if body.is_archived else 0)

        col_changed = body.column_id is not None and body.column_id != old["column_id"]
        if body.column_id is not None:
            updates.append("column_id = ?")
            vals.append(body.column_id)
            if col_changed:
                updates.append("column_changed_at = ?")
                vals.append(ts)

        vals.append(card_id)
        conn.execute(f"UPDATE cards SET {', '.join(updates)} WHERE id = ?", vals)

        if body.assignee_ids is not None:
            conn.execute("DELETE FROM card_assignees WHERE card_id = ?", (card_id,))
            for uid in body.assignee_ids:
                conn.execute("INSERT OR IGNORE INTO card_assignees (card_id, user_id) VALUES (?, ?)", (card_id, uid))
        if body.label_ids is not None:
            conn.execute("DELETE FROM card_labels WHERE card_id = ?", (card_id,))
            for lid in body.label_ids:
                conn.execute("INSERT OR IGNORE INTO card_labels (card_id, label_id) VALUES (?, ?)", (card_id, lid))
        if body.custom_values is not None:
            for fid, val in body.custom_values.items():
                conn.execute(
                    "INSERT OR REPLACE INTO card_custom_values (card_id, field_id, value_text) VALUES (?, ?, ?)",
                    (card_id, fid, str(val)),
                )

        if col_changed and body.column_id:
            col_row = conn.execute("SELECT name FROM columns WHERE id = ?", (body.column_id,)).fetchone()
            moved_col_name = col_row["name"] if col_row else body.column_id
            log_activity(conn, old["board_id"], card_id, user["id"], "card_moved", {"to": moved_col_name})
            async_tasks = run_sync_rules(
                conn, old["board_id"], card_id, "card_moved_to_column", {"column_id": body.column_id}
            )

        title_now = body.title if body.title is not None else old["title"]
        board_id = old["board_id"]
        requester_tg = old["requester_tg_chat_id"] if "requester_tg_chat_id" in old.keys() else None
        bot_token = get_all_settings(conn).get("tg_bot_token", "") if requester_tg else ""

    if col_changed and moved_col_name:
        if requester_tg and bot_token:
            bg.add_task(
                send_telegram_message,
                bot_token,
                requester_tg,
                f"📌 Статус вашей задачи <b>«{title_now}»</b> изменён на: <b>{moved_col_name}</b>",
            )
        bg.add_task(
            dispatch_integrations,
            board_id,
            "card_moved",
            f"➡️ <b>{title_now}</b> → <i>{moved_col_name}</i>\nИзм.: {user['name']}",
            {"card_id": card_id, "title": title_now, "column": moved_col_name, "actor": user["name"]},
        )
        if async_tasks:
            bg.add_task(execute_async_rule_actions, async_tasks, title_now, board_id, f"Перемещена в «{moved_col_name}»")
    return {"ok": True}


@app.post("/api/cards/bulk")
def bulk_update_cards(body: CardBulkIn, user: dict = Depends(get_current_user)):
    if not body.card_ids:
        return {"updated": 0}
    ts = now_iso()
    with db_session() as conn:
        for cid in body.card_ids:
            if body.column_id is not None:
                conn.execute(
                    "UPDATE cards SET column_id = ?, column_changed_at = ?, updated_at = ? WHERE id = ?",
                    (body.column_id, ts, ts, cid),
                )
            if body.priority is not None:
                conn.execute("UPDATE cards SET priority = ?, updated_at = ? WHERE id = ?", (body.priority, ts, cid))
            if body.is_archived is not None:
                conn.execute(
                    "UPDATE cards SET is_archived = ?, updated_at = ? WHERE id = ?",
                    (1 if body.is_archived else 0, ts, cid),
                )
            if body.add_label_id is not None:
                conn.execute(
                    "INSERT OR IGNORE INTO card_labels (card_id, label_id) VALUES (?, ?)", (cid, body.add_label_id)
                )
            if body.assign_user_id is not None:
                conn.execute(
                    "INSERT OR IGNORE INTO card_assignees (card_id, user_id) VALUES (?, ?)", (cid, body.assign_user_id)
                )
    return {"updated": len(body.card_ids)}


@app.delete("/api/cards/{card_id}")
def delete_card(card_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM cards WHERE id = ?", (card_id,))
    return {"ok": True}


# ---------- Dependencies ----------
@app.post("/api/cards/{card_id}/dependencies")
def add_dependency(card_id: str, body: DependencyIn, user: dict = Depends(get_current_user)):
    if card_id == body.depends_on_card_id:
        raise HTTPException(status_code=400, detail="Задача не может зависеть сама от себя")
    with db_session() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO card_dependencies (card_id, depends_on_card_id, relation_type) VALUES (?, ?, ?)",
            (card_id, body.depends_on_card_id, body.relation_type),
        )
    return {"ok": True}


@app.delete("/api/cards/{card_id}/dependencies/{dep_id}")
def remove_dependency(card_id: str, dep_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM card_dependencies WHERE card_id = ? AND depends_on_card_id = ?", (card_id, dep_id))
    return {"ok": True}


# ---------- Checklists ----------
@app.post("/api/cards/{card_id}/checklists")
def create_checklist(card_id: str, body: ChecklistIn, user: dict = Depends(get_current_user)):
    chid = new_id()
    with db_session() as conn:
        max_pos = conn.execute("SELECT COALESCE(MAX(position), 0) FROM checklists WHERE card_id = ?", (card_id,)).fetchone()[0]
        conn.execute(
            "INSERT INTO checklists (id, card_id, title, position) VALUES (?, ?, ?, ?)",
            (chid, card_id, body.title.strip(), max_pos + 1000),
        )
    return {"id": chid}


@app.delete("/api/checklists/{checklist_id}")
def delete_checklist(checklist_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM checklists WHERE id = ?", (checklist_id,))
    return {"ok": True}


@app.post("/api/checklists/{checklist_id}/items")
def create_checklist_item(checklist_id: str, body: ChecklistItemIn, user: dict = Depends(get_current_user)):
    itid = new_id()
    with db_session() as conn:
        max_pos = conn.execute(
            "SELECT COALESCE(MAX(position), 0) FROM checklist_items WHERE checklist_id = ?", (checklist_id,)
        ).fetchone()[0]
        conn.execute(
            """
            INSERT INTO checklist_items (id, checklist_id, title, is_completed, due_date, assignee_id, position)
            VALUES (?, ?, ?, 0, ?, ?, ?)
            """,
            (itid, checklist_id, body.title.strip(), body.due_date, body.assignee_id, max_pos + 1000),
        )
    return {"id": itid}


@app.patch("/api/checklist-items/{item_id}")
def patch_checklist_item(item_id: str, body: ChecklistItemPatchIn, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        updates = []
        vals: list[Any] = []
        if body.title is not None:
            updates.append("title = ?")
            vals.append(body.title.strip())
        if body.is_completed is not None:
            updates.append("is_completed = ?")
            vals.append(1 if body.is_completed else 0)
        if "due_date" in body.model_fields_set:
            updates.append("due_date = ?")
            vals.append(body.due_date)
        if "assignee_id" in body.model_fields_set:
            updates.append("assignee_id = ?")
            vals.append(body.assignee_id)
        if updates:
            vals.append(item_id)
            conn.execute(f"UPDATE checklist_items SET {', '.join(updates)} WHERE id = ?", vals)
    return {"ok": True}


@app.delete("/api/checklist-items/{item_id}")
def delete_checklist_item(item_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM checklist_items WHERE id = ?", (item_id,))
    return {"ok": True}


# ---------- Comments ----------
@app.post("/api/cards/{card_id}/comments")
def create_comment(card_id: str, body: CommentIn, bg: BackgroundTasks, user: dict = Depends(get_current_user)):
    cmid = new_id()
    ts = now_iso()
    with db_session() as conn:
        card = conn.execute("SELECT board_id, title FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not card:
            raise HTTPException(status_code=404, detail="Карточка не найдена")
        conn.execute(
            "INSERT INTO comments (id, card_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)",
            (cmid, card_id, user["id"], body.text.strip(), ts),
        )
        board_id, title = card["board_id"], card["title"]
    bg.add_task(
        dispatch_integrations,
        board_id,
        "comment_added",
        f"💬 <b>{user['name']}</b> к задаче «{title}»:\n{body.text.strip()[:300]}",
        {"card_id": card_id, "title": title, "author": user["name"], "text": body.text.strip()},
    )
    return {"id": cmid}


@app.delete("/api/comments/{comment_id}")
def delete_comment(comment_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        if user["role"] == "admin":
            conn.execute("DELETE FROM comments WHERE id = ?", (comment_id,))
        else:
            conn.execute("DELETE FROM comments WHERE id = ? AND user_id = ?", (comment_id, user["id"]))
    return {"ok": True}


# ---------- Attachments ----------
@app.post("/api/cards/{card_id}/attachments")
async def upload_attachment(card_id: str, file: UploadFile = File(...), user: dict = Depends(get_current_user)):
    aid = new_id()
    safe_name = Path(file.filename or "file").name
    rel_name = f"{aid}_{safe_name}"
    dest = ATTACHMENTS_DIR / rel_name
    content = await file.read()
    dest.write_bytes(content)
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO attachments (id, card_id, user_id, filename, mime_type, size, storage_path, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (aid, card_id, user["id"], safe_name, file.content_type or "application/octet-stream", len(content), rel_name, now_iso()),
        )
    return {"id": aid, "filename": safe_name, "size": len(content)}


@app.get("/api/attachments/{att_id}/file")
def download_attachment(att_id: str, inline: bool = False, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        att = conn.execute("SELECT * FROM attachments WHERE id = ?", (att_id,)).fetchone()
    if not att:
        raise HTTPException(status_code=404, detail="Вложение не найдено")
    fpath = ATTACHMENTS_DIR / att["storage_path"]
    if not fpath.exists():
        raise HTTPException(status_code=404, detail="Файл отсутствует на диске")
    if inline:
        return FileResponse(fpath, media_type=att["mime_type"])
    return FileResponse(fpath, media_type=att["mime_type"], filename=att["filename"])


@app.delete("/api/attachments/{att_id}")
def delete_attachment(att_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        att = conn.execute("SELECT storage_path FROM attachments WHERE id = ?", (att_id,)).fetchone()
        if att:
            fpath = ATTACHMENTS_DIR / att["storage_path"]
            if fpath.exists():
                fpath.unlink()
            conn.execute("DELETE FROM attachments WHERE id = ?", (att_id,))
    return {"ok": True}


# ---------- Automations & Integrations ----------
@app.post("/api/automations")
def create_automation(body: AutomationRuleIn, user: dict = Depends(get_current_user)):
    rid = new_id()
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO automation_rules (id, board_id, name, is_enabled, trigger_type, trigger_config_json, action_type, action_config_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rid,
                body.board_id,
                body.name.strip(),
                1 if body.is_enabled else 0,
                body.trigger_type,
                json.dumps(body.trigger_config, ensure_ascii=False),
                body.action_type,
                json.dumps(body.action_config, ensure_ascii=False),
                now_iso(),
            ),
        )
    return {"id": rid}


@app.patch("/api/automations/{rule_id}")
def toggle_automation(rule_id: str, is_enabled: bool, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("UPDATE automation_rules SET is_enabled = ? WHERE id = ?", (1 if is_enabled else 0, rule_id))
    return {"ok": True}


@app.delete("/api/automations/{rule_id}")
def delete_automation(rule_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM automation_rules WHERE id = ?", (rule_id,))
    return {"ok": True}


@app.get("/api/integrations")
def list_integrations(user: dict = Depends(get_current_user)):
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM integrations ORDER BY created_at DESC").fetchall()
    res = []
    for r in rows:
        d = dict(r)
        d["config"] = json.loads(d.pop("config_json") or "{}")
        res.append(d)
    return res


@app.get("/api/boards/{board_id}/rpg-map")
def get_rpg_map(board_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        cols = [dict(r) for r in conn.execute("SELECT * FROM columns WHERE board_id = ? ORDER BY position", (board_id,)).fetchall()]
        col_map = {c["id"]: c for c in cols}
        labels = [dict(r) for r in conn.execute("SELECT * FROM labels WHERE board_id = ? ORDER BY position", (board_id,)).fetchall()]
        users = [
            dict(r)
            for r in conn.execute(
                "SELECT id, username, name, role, avatar_color FROM users WHERE is_active = 1 ORDER BY name"
            ).fetchall()
        ]
        cards = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM cards WHERE board_id = ? AND is_archived = 0 ORDER BY position, updated_at DESC",
                (board_id,),
            ).fetchall()
        ]
        card_ids = [c["id"] for c in cards]
        assignees_map: dict[str, list[str]] = {}
        labels_map: dict[str, list[str]] = {}
        deps_map: dict[str, list[dict]] = {}
        subtasks_map: dict[str, list[str]] = {}
        activity_map: dict[str, list[dict]] = {}

        if card_ids:
            ph = ",".join("?" * len(card_ids))
            for r in conn.execute(f"SELECT card_id, user_id FROM card_assignees WHERE card_id IN ({ph})", card_ids):
                assignees_map.setdefault(r["card_id"], []).append(r["user_id"])
            for r in conn.execute(f"SELECT card_id, label_id FROM card_labels WHERE card_id IN ({ph})", card_ids):
                labels_map.setdefault(r["card_id"], []).append(r["label_id"])
            for r in conn.execute(f"SELECT card_id, depends_on_card_id, relation_type FROM card_dependencies WHERE card_id IN ({ph})", card_ids):
                deps_map.setdefault(r["card_id"], []).append({"depends_on_card_id": r["depends_on_card_id"], "relation_type": r["relation_type"]})
            for r in conn.execute(f"SELECT id, parent_card_id FROM cards WHERE parent_card_id IN ({ph}) AND is_archived = 0", card_ids):
                subtasks_map.setdefault(r["parent_card_id"], []).append(r["id"])
            for r in conn.execute(
                f"""
                SELECT a.card_id, a.action_type, a.details_json, a.created_at, u.name AS user_name
                FROM activity_log a
                LEFT JOIN users u ON u.id = a.user_id
                WHERE a.card_id IN ({ph})
                ORDER BY a.created_at DESC
                """,
                card_ids,
            ):
                lst = activity_map.setdefault(r["card_id"], [])
                if len(lst) < 8:
                    lst.append(dict(r))

    for c in cards:
        col = col_map.get(c["column_id"])
        cname = col["name"] if col else ""
        is_done = bool(col and col["is_done_column"])
        is_planned = bool(not is_done and ("бэклог" in cname.lower() or "backlog" in cname.lower() or "план" in cname.lower()))
        c["column_name"] = cname
        c["column_color"] = col["color"] if col else "#64748b"
        c["branch"] = "done" if is_done else ("planned" if is_planned else "now")
        c["assignee_ids"] = assignees_map.get(c["id"], [])
        c["label_ids"] = labels_map.get(c["id"], [])
        c["dependencies"] = deps_map.get(c["id"], [])
        c["subtask_ids"] = subtasks_map.get(c["id"], [])
        c["activity"] = activity_map.get(c["id"], [])
        c["impact_notes"] = c.get("impact_notes") or ""

    return {"users": users, "columns": cols, "labels": labels, "cards": cards}


@app.post("/api/cards/{card_id}/ai-impact")
async def ai_card_impact(card_id: str, save: bool = True, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        card = conn.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not card:
            raise HTTPException(status_code=404, detail="Карточка не найдена")
        api_key, models = _ai_cfg(conn)
        card_dict = dict(card)
    res = await generate_card_impact(card_dict, api_key, models)
    if save:
        with db_session() as conn:
            conn.execute("UPDATE cards SET impact_notes = ?, updated_at = ? WHERE id = ?", (res["impact_notes"], now_iso(), card_id))
    return res


@app.post("/api/integrations")
def create_integration(body: IntegrationIn, user: dict = Depends(get_current_user)):
    iid = new_id()
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO integrations (id, board_id, type, name, config_json, is_enabled, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (iid, body.board_id, body.type, body.name.strip(), json.dumps(body.config, ensure_ascii=False), 1 if body.is_enabled else 0, now_iso()),
        )
    return {"id": iid}


@app.delete("/api/integrations/{iid}")
def delete_integration(iid: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        conn.execute("DELETE FROM integrations WHERE id = ?", (iid,))
    return {"ok": True}


@app.post("/api/integrations/test-telegram")
async def test_telegram(body: TestTelegramIn, user: dict = Depends(get_current_user)):
    ok = await send_telegram_message(body.bot_token, body.chat_id, "✅ Тестовое уведомление от вашей кастомной канбан-доски!")
    if not ok:
        raise HTTPException(status_code=400, detail="Не удалось отправить сообщение в Telegram. Проверьте токен и Chat ID.")
    return {"ok": True}


@app.post("/api/automations/check-overdue")
async def check_overdue(user: dict = Depends(get_current_user)):
    now = now_iso()
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT c.id, c.board_id, c.title, c.due_date, col.name AS column_name
            FROM cards c
            JOIN columns col ON col.id = c.column_id
            WHERE c.is_archived = 0 AND c.is_due_completed = 0 AND col.is_done_column = 0
              AND c.due_date IS NOT NULL AND c.due_date < ?
            ORDER BY c.due_date ASC
            """,
            (now,),
        ).fetchall()
    overdue = [dict(r) for r in rows]
    if overdue:
        by_board: dict[str, list[dict]] = {}
        for item in overdue:
            by_board.setdefault(item["board_id"], []).append(item)
        for bid, items in by_board.items():
            lines = "\n".join(f"• {x['title']} (до {x['due_date'][:16].replace('T', ' ')})" for x in items[:15])
            await dispatch_integrations(
                bid,
                "due_overdue",
                f"⏰ <b>Просроченные задачи ({len(items)}):</b>\n{lines}",
                {"count": len(items), "cards": items},
            )
    return {"overdue_count": len(overdue)}


@app.post("/api/automations/check-due-20")
async def check_due_20_api(user: dict = Depends(get_current_user)):
    res = await run_due_20_check(dry_run=False)
    return {"matched": res["matched"], "sent": res["sent"]}


# ---------- Analytics, AI, Settings & Digest ----------
class AiParseIn(BaseModel):
    text: str
    board_id: str | None = None
    column_id: str | None = None
    create: bool = False
    requester_tg_chat_id: str | None = None


class SettingsPatchIn(BaseModel):
    openrouter_api_key: str | None = None
    openrouter_models: list[str] | None = None
    tg_bot_token: str | None = None
    tg_digest_chat_id: str | None = None
    stagnation_days: int | None = None


class DigestIn(BaseModel):
    board_id: str
    mode: str = "morning"  # morning | evening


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


@app.get("/api/boards/{board_id}/analytics")
def get_board_analytics(board_id: str, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    with db_session() as conn:
        settings = get_all_settings(conn)
        stagnation_days = max(1, int(settings.get("stagnation_days") or 3))
        cols = [dict(r) for r in conn.execute("SELECT * FROM columns WHERE board_id = ? ORDER BY position", (board_id,)).fetchall()]
        col_map = {c["id"]: c for c in cols}
        cards = [dict(r) for r in conn.execute("SELECT * FROM cards WHERE board_id = ? AND is_archived = 0", (board_id,)).fetchall()]
        users = [dict(r) for r in conn.execute("SELECT id, name, avatar_color, role FROM users WHERE is_active = 1").fetchall()]
        assignees_rows = conn.execute(
            "SELECT ca.card_id, ca.user_id FROM card_assignees ca JOIN cards c ON c.id = ca.card_id WHERE c.board_id = ? AND c.is_archived = 0",
            (board_id,),
        ).fetchall()

    card_assignees: dict[str, list[str]] = {}
    for r in assignees_rows:
        card_assignees.setdefault(r["card_id"], []).append(r["user_id"])

    by_col_counts: dict[str, int] = {c["id"]: 0 for c in cols}
    done_count = 0
    overdue_count = 0
    focus_count = 0
    closed_last_7_days = 0
    cycle_hours: list[float] = []
    stagnant_cards: list[dict] = []

    user_stats: dict[str, dict] = {
        u["id"]: {"user_id": u["id"], "name": u["name"], "avatar_color": u["avatar_color"], "active_count": 0, "done_count": 0, "overdue_count": 0}
        for u in users
    }

    for c in cards:
        col = col_map.get(c["column_id"])
        is_done = bool(col and col["is_done_column"])
        by_col_counts[c["column_id"]] = by_col_counts.get(c["column_id"], 0) + 1
        if c.get("is_focus"):
            focus_count += 1

        due_dt = _parse_dt(c.get("due_date"))
        is_overdue = bool(not is_done and not c["is_due_completed"] and due_dt and due_dt < now)
        if is_overdue:
            overdue_count += 1

        if is_done:
            done_count += 1
            created_dt = _parse_dt(c.get("created_at"))
            changed_dt = _parse_dt(c.get("column_changed_at"))
            if created_dt and changed_dt and changed_dt >= created_dt:
                cycle_hours.append((changed_dt - created_dt).total_seconds() / 3600.0)
            if changed_dt and (now - changed_dt) <= timedelta(days=7):
                closed_last_7_days += 1
        else:
            changed_dt = _parse_dt(c.get("column_changed_at")) or _parse_dt(c.get("updated_at"))
            if changed_dt:
                days_in_col = (now - changed_dt).total_seconds() / 86400.0
                if days_in_col >= stagnation_days and col and col["name"].lower() not in ("бэклог", "backlog"):
                    stagnant_cards.append(
                        {
                            "id": c["id"],
                            "title": c["title"],
                            "column_name": col["name"],
                            "days_in_column": round(days_in_col, 1),
                            "priority": c["priority"],
                        }
                    )

        for uid in card_assignees.get(c["id"], []):
            if uid in user_stats:
                if is_done:
                    user_stats[uid]["done_count"] += 1
                else:
                    user_stats[uid]["active_count"] += 1
                if is_overdue:
                    user_stats[uid]["overdue_count"] += 1

    stagnant_cards.sort(key=lambda x: x["days_in_column"], reverse=True)
    return {
        "total_active": len(cards) - done_count,
        "done_count": done_count,
        "overdue_count": overdue_count,
        "stagnant_count": len(stagnant_cards),
        "stagnation_days": stagnation_days,
        "focus_count": focus_count,
        "closed_last_7_days": closed_last_7_days,
        "avg_cycle_hours": round(sum(cycle_hours) / len(cycle_hours), 1) if cycle_hours else 0,
        "by_column": [
            {"id": c["id"], "name": c["name"], "color": c["color"], "count": by_col_counts.get(c["id"], 0), "wip_limit": c["wip_limit"]}
            for c in cols
        ],
        "by_assignee": list(user_stats.values()),
        "stagnant_cards": stagnant_cards[:15],
    }


@app.post("/api/ai/parse-task")
async def ai_parse_task(body: AiParseIn, bg: BackgroundTasks, user: dict = Depends(get_current_user)):
    if not body.text.strip():
        raise HTTPException(status_code=400, detail="Пустой текст")
    with db_session() as conn:
        settings = get_all_settings(conn)
        users = [dict(r) for r in conn.execute("SELECT id, username, name FROM users WHERE is_active = 1").fetchall()]
    models = json.loads(settings.get("openrouter_models") or "[]")
    parsed = await parse_task_with_ai(body.text, users, settings.get("openrouter_api_key", ""), models)

    if body.create and body.board_id and body.column_id:
        cid = new_id()
        ts = now_iso()
        with db_session() as conn:
            max_pos = conn.execute("SELECT COALESCE(MAX(position), 0) FROM cards WHERE column_id = ?", (body.column_id,)).fetchone()[0]
            conn.execute(
                """
                INSERT INTO cards (
                    id, board_id, column_id, parent_card_id, title, description,
                    priority, task_type, scale, is_focus, requester_tg_chat_id,
                    estimate_hours, due_date, is_due_completed, is_archived,
                    position, creator_id, created_at, updated_at, column_changed_at
                ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, NULL, ?, 0, 0, ?, ?, ?, ?, ?)
                """,
                (
                    cid,
                    body.board_id,
                    body.column_id,
                    parsed["title"],
                    parsed["description"],
                    parsed["priority"],
                    parsed["task_type"],
                    parsed["scale"],
                    body.requester_tg_chat_id,
                    parsed["due_date"],
                    max_pos + 1000,
                    user["id"],
                    ts,
                    ts,
                    ts,
                ),
            )
            for uid in parsed["assignee_ids"]:
                conn.execute("INSERT OR IGNORE INTO card_assignees (card_id, user_id) VALUES (?, ?)", (cid, uid))
            if parsed["checklist_items"]:
                chid = new_id()
                conn.execute("INSERT INTO checklists (id, card_id, title, position) VALUES (?, ?, 'Чеклист', 1000)", (chid, cid))
                for idx, item_title in enumerate(parsed["checklist_items"]):
                    conn.execute(
                        "INSERT INTO checklist_items (id, checklist_id, title, is_completed, position) VALUES (?, ?, ?, 0, ?)",
                        (new_id(), chid, item_title, (idx + 1) * 1000),
                    )
        parsed["created_card_id"] = cid
        bg.add_task(
            notify_tg_card_created,
            parsed["title"],
            body.column_id,
            parsed["priority"],
            parsed["assignee_ids"],
            user["name"],
        )
    return parsed


@app.get("/api/settings")
def get_settings_api(user: dict = Depends(get_current_user)):
    with db_session() as conn:
        s = get_all_settings(conn)
    return {
        "has_openrouter_key": bool(s.get("openrouter_api_key")),
        "openrouter_models": json.loads(s.get("openrouter_models") or "[]"),
        "has_tg_bot_token": bool(s.get("tg_bot_token")),
        "tg_digest_chat_id": s.get("tg_digest_chat_id", ""),
        "stagnation_days": int(s.get("stagnation_days") or 3),
    }


@app.patch("/api/settings")
def update_settings_api(body: SettingsPatchIn, admin: dict = Depends(require_admin)):
    with db_session() as conn:
        if body.openrouter_api_key is not None:
            conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('openrouter_api_key', ?)", (body.openrouter_api_key.strip(),))
        if body.openrouter_models is not None:
            conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('openrouter_models', ?)", (json.dumps(body.openrouter_models),))
        if body.tg_bot_token is not None:
            conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('tg_bot_token', ?)", (body.tg_bot_token.strip(),))
        if body.tg_digest_chat_id is not None:
            conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('tg_digest_chat_id', ?)", (body.tg_digest_chat_id.strip(),))
        if body.stagnation_days is not None:
            conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('stagnation_days', ?)", (str(max(1, body.stagnation_days)),))
    return {"ok": True}


@app.post("/api/digest/send")
async def send_digest_api(body: DigestIn, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        s = get_all_settings(conn)
    bot_token = s.get("tg_bot_token", "")
    chat_id = s.get("tg_digest_chat_id", "")
    if not bot_token or not chat_id:
        raise HTTPException(status_code=400, detail="Сначала укажите Telegram Bot Token и Chat ID дайджеста в настройках")
    analytics = get_board_analytics(body.board_id, user)
    if body.mode == "morning":
        text = (
            "☀️ <b>Утренний дайджест Канбан L1</b>\n"
            f"• В работе / активных: <b>{analytics['total_active']}</b>\n"
            f"• В фокусе дня: <b>{analytics['focus_count']}</b>\n"
            f"• Просрочено: <b>{analytics['overdue_count']}</b>\n"
            f"• Застряло (&gt;{analytics['stagnation_days']} дн.): <b>{analytics['stagnant_count']}</b>"
        )
    else:
        text = (
            "🌙 <b>Вечерний итог Канбан L1</b>\n"
            f"• Закрыто за 7 дней: <b>{analytics['closed_last_7_days']}</b>\n"
            f"• Всего готово: <b>{analytics['done_count']}</b>\n"
            f"• Осталось активных: <b>{analytics['total_active']}</b>\n"
            f"• Просрочено: <b>{analytics['overdue_count']}</b>"
        )
    ok = await send_telegram_message(bot_token, chat_id, text)
    if not ok:
        raise HTTPException(status_code=500, detail="Ошибка отправки в Telegram")
    return {"ok": True}


class AiApplyIn(BaseModel):
    mode: str = "checklist"  # checklist | subtasks
    steps: list[str] = []
    priority: str | None = None
    estimate_hours: float | None = None


class AiChatIn(BaseModel):
    question: str


class AiReportIn(BaseModel):
    period: str = "daily"  # daily | weekly
    send_to_tg: bool = False


def _ai_cfg(conn) -> tuple[str, list[str]]:
    s = get_all_settings(conn)
    return s.get("openrouter_api_key", ""), json.loads(s.get("openrouter_models") or "[]")


@app.post("/api/cards/{card_id}/ai-decompose")
async def ai_decompose_card(card_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        card = conn.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not card:
            raise HTTPException(status_code=404, detail="Карточка не найдена")
        api_key, models = _ai_cfg(conn)
        card_dict = dict(card)
    return await decompose_and_review_card(card_dict, api_key, models)


@app.post("/api/cards/{card_id}/ai-apply")
def ai_apply_card(card_id: str, body: AiApplyIn, user: dict = Depends(get_current_user)):
    ts = now_iso()
    with db_session() as conn:
        card = conn.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not card:
            raise HTTPException(status_code=404, detail="Карточка не найдена")
        updates = ["updated_at = ?"]
        vals: list[Any] = [ts]
        if body.priority:
            updates.append("priority = ?")
            vals.append(body.priority)
        if body.estimate_hours is not None:
            updates.append("estimate_hours = ?")
            vals.append(body.estimate_hours)
        vals.append(card_id)
        conn.execute(f"UPDATE cards SET {', '.join(updates)} WHERE id = ?", vals)

        if body.steps:
            if body.mode == "subtasks":
                max_pos = conn.execute("SELECT COALESCE(MAX(position), 0) FROM cards WHERE column_id = ?", (card["column_id"],)).fetchone()[0]
                for idx, step in enumerate(body.steps):
                    conn.execute(
                        """
                        INSERT INTO cards (
                            id, board_id, column_id, parent_card_id, title, description,
                            priority, task_type, scale, is_focus, position, creator_id,
                            created_at, updated_at, column_changed_at
                        ) VALUES (?, ?, ?, ?, ?, '', ?, 'task', 'ops', 0, ?, ?, ?, ?, ?)
                        """,
                        (new_id(), card["board_id"], card["column_id"], card_id, step.strip(), body.priority or card["priority"], max_pos + (idx + 1) * 1000, user["id"], ts, ts, ts),
                    )
            else:
                chid = new_id()
                conn.execute("INSERT INTO checklists (id, card_id, title, position) VALUES (?, ?, 'AI-план шагов', 1000)", (chid, card_id))
                for idx, step in enumerate(body.steps):
                    conn.execute(
                        "INSERT INTO checklist_items (id, checklist_id, title, is_completed, position) VALUES (?, ?, ?, 0, ?)",
                        (new_id(), chid, step.strip(), (idx + 1) * 1000),
                    )
    return {"ok": True}


@app.post("/api/boards/{board_id}/ai-shift-plan")
async def ai_shift_plan(board_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        snap = build_board_snapshot(conn, board_id)
        api_key, models = _ai_cfg(conn)
    return await advise_shift_plan(snap, api_key, models)


@app.post("/api/boards/{board_id}/ai-chat")
async def ai_board_chat(board_id: str, body: AiChatIn, user: dict = Depends(get_current_user)):
    if not body.question.strip():
        raise HTTPException(status_code=400, detail="Введите вопрос")
    with db_session() as conn:
        snap = build_board_snapshot(conn, board_id)
        api_key, models = _ai_cfg(conn)
    return await chat_with_board(body.question.strip(), snap, api_key, models)


@app.post("/api/boards/{board_id}/ai-report")
async def ai_board_report(board_id: str, body: AiReportIn, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        snap = build_board_snapshot(conn, board_id)
        s = get_all_settings(conn)
        api_key = s.get("openrouter_api_key", "")
        models = json.loads(s.get("openrouter_models") or "[]")
        bot_token = s.get("tg_bot_token", "")
        chat_id = s.get("tg_digest_chat_id", "")

    res = await generate_ai_report(body.period, snap, api_key, models)
    if body.send_to_tg:
        if not bot_token or not chat_id:
            raise HTTPException(status_code=400, detail="Telegram не настроен")
        ok = await send_telegram_message(bot_token, chat_id, res["report"])
        if not ok:
            raise HTTPException(status_code=500, detail="Ошибка отправки отчёта в Telegram")
    return res


@app.get("/api/boards/{board_id}/rpg-map")
def get_rpg_map(board_id: str, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        cols = [dict(r) for r in conn.execute("SELECT * FROM columns WHERE board_id = ? ORDER BY position", (board_id,)).fetchall()]
        col_map = {c["id"]: c for c in cols}
        labels = [dict(r) for r in conn.execute("SELECT * FROM labels WHERE board_id = ? ORDER BY position", (board_id,)).fetchall()]
        users = [
            dict(r)
            for r in conn.execute(
                "SELECT id, username, name, role, avatar_color FROM users WHERE is_active = 1 ORDER BY name"
            ).fetchall()
        ]
        cards = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM cards WHERE board_id = ? AND is_archived = 0 ORDER BY position, updated_at DESC",
                (board_id,),
            ).fetchall()
        ]
        card_ids = [c["id"] for c in cards]
        assignees_map: dict[str, list[str]] = {}
        labels_map: dict[str, list[str]] = {}
        deps_map: dict[str, list[dict]] = {}
        subtasks_map: dict[str, list[str]] = {}
        activity_map: dict[str, list[dict]] = {}

        if card_ids:
            ph = ",".join("?" * len(card_ids))
            for r in conn.execute(f"SELECT card_id, user_id FROM card_assignees WHERE card_id IN ({ph})", card_ids):
                assignees_map.setdefault(r["card_id"], []).append(r["user_id"])
            for r in conn.execute(f"SELECT card_id, label_id FROM card_labels WHERE card_id IN ({ph})", card_ids):
                labels_map.setdefault(r["card_id"], []).append(r["label_id"])
            for r in conn.execute(f"SELECT card_id, depends_on_card_id, relation_type FROM card_dependencies WHERE card_id IN ({ph})", card_ids):
                deps_map.setdefault(r["card_id"], []).append({"depends_on_card_id": r["depends_on_card_id"], "relation_type": r["relation_type"]})
            for r in conn.execute(f"SELECT id, parent_card_id FROM cards WHERE parent_card_id IN ({ph}) AND is_archived = 0", card_ids):
                subtasks_map.setdefault(r["parent_card_id"], []).append(r["id"])
            for r in conn.execute(
                f"""
                SELECT a.card_id, a.action_type, a.details_json, a.created_at, u.name AS user_name
                FROM activity_log a
                LEFT JOIN users u ON u.id = a.user_id
                WHERE a.card_id IN ({ph})
                ORDER BY a.created_at DESC
                """,
                card_ids,
            ):
                lst = activity_map.setdefault(r["card_id"], [])
                if len(lst) < 8:
                    lst.append(dict(r))

    for c in cards:
        col = col_map.get(c["column_id"])
        cname = col["name"] if col else ""
        is_done = bool(col and col["is_done_column"])
        is_planned = bool(not is_done and ("бэклог" in cname.lower() or "backlog" in cname.lower() or "план" in cname.lower()))
        c["column_name"] = cname
        c["column_color"] = col["color"] if col else "#64748b"
        c["branch"] = "done" if is_done else ("planned" if is_planned else "now")
        c["assignee_ids"] = assignees_map.get(c["id"], [])
        c["label_ids"] = labels_map.get(c["id"], [])
        c["dependencies"] = deps_map.get(c["id"], [])
        c["subtask_ids"] = subtasks_map.get(c["id"], [])
        c["activity"] = activity_map.get(c["id"], [])
        c["impact_notes"] = c.get("impact_notes") or ""

    return {"users": users, "columns": cols, "labels": labels, "cards": cards}


@app.post("/api/cards/{card_id}/ai-impact")
async def ai_card_impact(card_id: str, save: bool = True, user: dict = Depends(get_current_user)):
    with db_session() as conn:
        card = conn.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
        if not card:
            raise HTTPException(status_code=404, detail="Карточка не найдена")
        api_key, models = _ai_cfg(conn)
        card_dict = dict(card)
    res = await generate_card_impact(card_dict, api_key, models)
    if save:
        with db_session() as conn:
            conn.execute("UPDATE cards SET impact_notes = ?, updated_at = ? WHERE id = ?", (res["impact_notes"], now_iso(), card_id))
    return res


# ---------- Static Frontend SPA ----------
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        target = FRONTEND_DIST / full_path
        if full_path and target.exists() and target.is_file():
            return FileResponse(target)
        return FileResponse(FRONTEND_DIST / "index.html")
