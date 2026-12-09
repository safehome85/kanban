import asyncio
import importlib
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def app_env(tmp_path, monkeypatch):
    monkeypatch.setenv("KANBAN_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("KANBAN_JWT_SECRET", "test-secret-for-ci-only")

    import backend.auth as auth_mod
    import backend.db as db_mod
    import backend.due_notifier as due_mod
    import backend.main as main_mod

    importlib.reload(db_mod)
    importlib.reload(auth_mod)
    importlib.reload(due_mod)
    importlib.reload(main_mod)

    db_mod.init_db()
    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO users (id, username, email, name, password_hash, role, avatar_color, is_active, created_at)
            VALUES ('u_admin', 'admin', 'admin@example.com', 'Admin User', ?, 'admin', '#6366f1', 1, '2026-01-01T00:00:00Z')
            """,
            (auth_mod.hash_password("secret123"),),
        )

    return TestClient(main_mod.app), db_mod, auth_mod, due_mod


def test_unauthenticated_blocked(app_env):
    client, _, _, _ = app_env
    r = client.get("/api/projects")
    assert r.status_code == 401


def test_login_create_project_and_card_flow(app_env):
    client, _, _, _ = app_env
    r_login = client.post("/api/auth/login", json={"username": "admin", "password": "secret123"})
    assert r_login.status_code == 200
    token = r_login.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    proj = client.post("/api/projects", headers=headers, json={"name": "Ops"}).json()
    board_id = proj["default_board_id"]
    bundle = client.get(f"/api/boards/{board_id}", headers=headers).json()
    col_id = bundle["columns"][0]["id"]

    card = client.post(
        "/api/cards",
        headers=headers,
        json={"board_id": board_id, "column_id": col_id, "title": "Test task", "priority": "urgent", "is_focus": True},
    ).json()
    detail = client.get(f"/api/cards/{card['id']}", headers=headers).json()
    assert detail["title"] == "Test task"
    assert detail["priority"] == "urgent"
    assert detail["is_focus"] == 1


def test_due_20_percent_notifier_dry_run(app_env):
    client, db_mod, auth_mod, due_mod = app_env
    headers = {"Authorization": f"Bearer {auth_mod.create_access_token('u_admin', 'admin')}"}
    proj = client.post("/api/projects", headers=headers, json={"name": "DueTest"}).json()
    board_id = proj["default_board_id"]
    bundle = client.get(f"/api/boards/{board_id}", headers=headers).json()
    col_id = bundle["columns"][0]["id"]

    now = datetime.now(timezone.utc)
    created_10d_ago = (now - timedelta(days=9)).isoformat()
    due_tomorrow = (now + timedelta(days=1)).isoformat()

    with db_mod.db_session() as conn:
        conn.execute(
            """
            INSERT INTO cards (
                id, board_id, column_id, title, description, priority, task_type, scale, is_focus,
                is_due_completed, is_archived, position, creator_id, created_at, updated_at, column_changed_at, due_date
            ) VALUES ('c_due', ?, ?, 'Due soon task', '', 'high', 'task', 'ops', 0, 0, 0, 1000, 'u_admin', ?, ?, ?, ?)
            """,
            (board_id, col_id, created_10d_ago, created_10d_ago, created_10d_ago, due_tomorrow),
        )

    res = asyncio.run(due_mod.run_due_20_check(dry_run=True))
    assert res["matched"] == 1
    assert res["notifications"][0]["card_id"] == "c_due"
