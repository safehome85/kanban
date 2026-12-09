#!/usr/bin/env python3
"""Idempotent migration from Planka SQL.gz backup and files tar.gz to kanban-custom SQLite."""
import gzip
import json
import os
import shutil
import sys
import tarfile
from pathlib import Path

from backend.db import ATTACHMENTS_DIR, DB_PATH, db_session, ensure_dirs, init_db

PLANKA_COLORS = {
    "berry-red": "#ef4444",
    "pumpkin-orange": "#f97316",
    "lagoon-blue": "#0ea5e9",
    "pink-tulip": "#ec4899",
    "light-mud": "#a16207",
    "orange-peel": "#f59e0b",
    "bright-moss": "#22c55e",
    "antique-blue": "#3b82f6",
    "dark-granite": "#64748b",
    "turquoise-sea": "#14b8a6",
    "egg-yellow": "#eab308",
    "lilac-eyes": "#a855f7",
    "grey-stone": "#94a3b8",
    "green-field": "#10b981",
}

AVATAR_COLORS = ["#6366f1", "#ec4899", "#14b8a6", "#f59e0b", "#3b82f6", "#10b981"]


def unescape_pg(val: str) -> str | None:
    if val == r"\N":
        return None
    out = []
    i = 0
    while i < len(val):
        ch = val[i]
        if ch == "\\" and i + 1 < len(val):
            nxt = val[i + 1]
            if nxt == "n":
                out.append("\n")
            elif nxt == "r":
                out.append("\r")
            elif nxt == "t":
                out.append("\t")
            elif nxt == "\\":
                out.append("\\")
            else:
                out.append(nxt)
            i += 2
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def parse_pg_dump(sql_gz_path: Path) -> dict[str, list[dict[str, str | None]]]:
    tables: dict[str, list[dict[str, str | None]]] = {}
    current_table: str | None = None
    current_cols: list[str] = []

    with gzip.open(sql_gz_path, "rt", encoding="utf-8") as f:
        for line in f:
            if line.startswith("COPY public."):
                # Example: COPY public.card (id, board_id, ...) FROM stdin;
                header = line[len("COPY public.") :].strip()
                tname, rest = header.split(" (", 1)
                cols_str = rest.split(") FROM stdin;", 1)[0]
                current_cols = [c.strip().strip('"') for c in cols_str.split(",")]
                current_table = tname
                tables.setdefault(current_table, [])
            elif current_table is not None:
                stripped = line.rstrip("\r\n")
                if stripped == r"\.":
                    current_table = None
                    current_cols = []
                else:
                    parts = stripped.split("\t")
                    row = {
                        col: unescape_pg(parts[idx]) if idx < len(parts) else None
                        for idx, col in enumerate(current_cols)
                    }
                    tables[current_table].append(row)
    return tables


def migrate(sql_gz: Path, files_tar_gz: Path, reset_db: bool = True) -> dict[str, int]:
    ensure_dirs()
    if reset_db and DB_PATH.exists():
        DB_PATH.unlink()
        for ext in ("-wal", "-shm"):
            p = Path(str(DB_PATH) + ext)
            if p.exists():
                p.unlink()

    init_db()
    data = parse_pg_dump(sql_gz)

    # Extract attachment files to a temp map from tar.gz
    extracted_files: dict[str, bytes] = {}
    if files_tar_gz.exists():
        with tarfile.open(files_tar_gz, "r:gz") as tf:
            for member in tf.getmembers():
                if not member.isfile():
                    continue
                if "/thumbnails/" in member.name:
                    continue
                # data/private/attachments/<uploadedFileId>/<filename>
                parts = Path(member.name).parts
                if "attachments" in parts:
                    idx = parts.index("attachments")
                    if idx + 2 < len(parts):
                        file_id = parts[idx + 1]
                        fobj = tf.extractfile(member)
                        if fobj:
                            extracted_files[file_id] = fobj.read()

    stats: dict[str, int] = {}

    with db_session() as conn:
        # 1. Users
        users = data.get("user_account", [])
        for i, u in enumerate(users):
            role = "admin" if u.get("role") == "admin" else "member"
            is_active = 0 if u.get("is_deactivated") == "t" else 1
            conn.execute(
                """
                INSERT OR REPLACE INTO users (id, username, email, name, password_hash, role, avatar_color, is_active, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    u["id"],
                    u["username"] or u["email"],
                    u["email"],
                    u["name"] or u["username"] or "User",
                    u["password"] or "",
                    role,
                    AVATAR_COLORS[i % len(AVATAR_COLORS)],
                    is_active,
                    u["created_at"] or "2026-11-05T00:00:00Z",
                ),
            )
        stats["users"] = len(users)

        # 2. Projects
        projects = data.get("project", [])
        for idx, p in enumerate(projects):
            conn.execute(
                """
                INSERT OR REPLACE INTO projects (id, name, description, color, is_archived, position, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    p["id"],
                    p["name"] or "Проект",
                    p["description"] or "",
                    "#3b82f6",
                    1 if p.get("is_hidden") == "t" else 0,
                    float((idx + 1) * 1000),
                    p["created_at"] or "2026-11-05T00:00:00Z",
                ),
            )
        stats["projects"] = len(projects)

        # 3. Boards
        boards = data.get("board", [])
        for b in boards:
            conn.execute(
                """
                INSERT OR REPLACE INTO boards (id, project_id, name, description, position, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    b["id"],
                    b["project_id"],
                    b["name"] or "Доска",
                    "",
                    float(b["position"] or 65536),
                    b["created_at"] or "2026-11-05T00:00:00Z",
                ),
            )
        stats["boards"] = len(boards)

        # 4. Columns (active lists) & map archive/trash lists
        lists = data.get("list", [])
        active_cols_by_board: dict[str, str] = {}
        archived_list_ids: set[str] = set()
        col_colors = {
            "Бэклог": "#64748b",
            "В работе": "#3b82f6",
            "На проверке": "#f59e0b",
            "Готово": "#10b981",
        }
        col_count = 0
        # Sort so active lists come in position order
        active_lists = [l for l in lists if l.get("type") == "active"]
        active_lists.sort(key=lambda l: float(l.get("position") or 0))
        for l in active_lists:
            bid = l["board_id"]
            if bid not in active_cols_by_board:
                active_cols_by_board[bid] = l["id"]
            name = l["name"] or "Колонка"
            is_done = 1 if name.strip().lower() in ("готово", "done") else 0
            color = PLANKA_COLORS.get(l.get("color") or "", col_colors.get(name, "#64748b"))
            conn.execute(
                """
                INSERT OR REPLACE INTO columns (id, board_id, name, color, position, wip_limit, is_collapsed, is_done_column, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
                """,
                (
                    l["id"],
                    bid,
                    name,
                    color,
                    float(l["position"] or 65536),
                    None,
                    is_done,
                    l["created_at"] or "2026-11-05T00:00:00Z",
                ),
            )
            col_count += 1

        for l in lists:
            if l.get("type") != "active":
                archived_list_ids.add(l["id"])
        stats["columns"] = col_count

        # 5. Labels
        labels = data.get("label", [])
        label_name_by_id: dict[str, str] = {}
        for lb in labels:
            hex_color = PLANKA_COLORS.get(lb.get("color") or "", "#6366f1")
            label_name_by_id[lb["id"]] = lb["name"] or ""
            conn.execute(
                """
                INSERT OR REPLACE INTO labels (id, board_id, name, color, position)
                VALUES (?, ?, ?, ?, ?)
                """,
                (lb["id"], lb["board_id"], lb["name"] or "Метка", hex_color, float(lb["position"] or 65536)),
            )
        stats["labels"] = len(labels)

        # Precompute card labels for priority/task_type inference
        card_labels = data.get("card_label", [])
        labels_for_card: dict[str, list[str]] = {}
        for cl in card_labels:
            labels_for_card.setdefault(cl["card_id"], []).append(label_name_by_id.get(cl["label_id"], ""))

        # 6. Cards
        cards = data.get("card", [])
        for c in cards:
            cid = c["id"]
            bid = c["board_id"]
            lid = c["list_id"]
            is_arch = 0
            if lid in archived_list_ids or c.get("is_closed") == "t":
                is_arch = 1
            if lid in archived_list_ids:
                lid = active_cols_by_board.get(bid, lid)

            lnames = [x.lower() for x in labels_for_card.get(cid, [])]
            priority = "none"
            if any("срочно" in x for x in lnames):
                priority = "urgent"
            elif any("средн" in x for x in lnames):
                priority = "medium"
            elif any("низк" in x for x in lnames):
                priority = "low"

            task_type = "idea" if any("идея" in x for x in lnames) else "task"

            conn.execute(
                """
                INSERT OR REPLACE INTO cards (
                    id, board_id, column_id, parent_card_id, title, description,
                    priority, task_type, estimate_hours, due_date, is_due_completed,
                    is_archived, position, creator_id, created_at, updated_at, column_changed_at
                ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cid,
                    bid,
                    lid,
                    c["name"] or "Без названия",
                    c["description"] or "",
                    priority,
                    task_type,
                    c["due_date"],
                    1 if c.get("is_due_completed") == "t" else 0,
                    is_arch,
                    float(c["position"] or 65536),
                    c["creator_user_id"],
                    c["created_at"] or "2026-11-05T00:00:00Z",
                    c["updated_at"] or c["created_at"] or "2026-11-05T00:00:00Z",
                    c["list_changed_at"] or c["created_at"] or "2026-11-05T00:00:00Z",
                ),
            )
        stats["cards"] = len(cards)

        # 7. Card Assignees
        memberships = data.get("card_membership", [])
        for cm in memberships:
            conn.execute(
                "INSERT OR IGNORE INTO card_assignees (card_id, user_id) VALUES (?, ?)",
                (cm["card_id"], cm["user_id"]),
            )
        stats["assignees"] = len(memberships)

        # 8. Card Labels
        for cl in card_labels:
            conn.execute(
                "INSERT OR IGNORE INTO card_labels (card_id, label_id) VALUES (?, ?)",
                (cl["card_id"], cl["label_id"]),
            )
        stats["card_labels"] = len(card_labels)

        # 9. Checklists & Items
        task_lists = data.get("task_list", [])
        for tl in task_lists:
            conn.execute(
                "INSERT OR REPLACE INTO checklists (id, card_id, title, position) VALUES (?, ?, ?, ?)",
                (tl["id"], tl["card_id"], tl["name"] or "Чеклист", float(tl["position"] or 65536)),
            )
        tasks = data.get("task", [])
        for t in tasks:
            conn.execute(
                """
                INSERT OR REPLACE INTO checklist_items (id, checklist_id, title, is_completed, due_date, assignee_id, position)
                VALUES (?, ?, ?, ?, NULL, ?, ?)
                """,
                (
                    t["id"],
                    t["task_list_id"],
                    t["name"] or "",
                    1 if t.get("is_completed") == "t" else 0,
                    t.get("assignee_user_id"),
                    float(t["position"] or 65536),
                ),
            )
        stats["checklists"] = len(task_lists)
        stats["checklist_items"] = len(tasks)

        # 10. Comments
        comments = data.get("comment", [])
        for cm in comments:
            conn.execute(
                """
                INSERT OR REPLACE INTO comments (id, card_id, user_id, text, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    cm["id"],
                    cm["card_id"],
                    cm["user_id"],
                    cm["text"] or "",
                    cm["created_at"] or "2026-11-05T00:00:00Z",
                    cm["updated_at"],
                ),
            )
        stats["comments"] = len(comments)

        # 11. Attachments
        attachments = data.get("attachment", [])
        att_count = 0
        for att in attachments:
            meta = {}
            if att.get("data"):
                try:
                    meta = json.loads(att["data"])
                except json.JSONDecodeError:
                    meta = {}
            up_id = str(meta.get("uploadedFileId") or "")
            filename = att.get("name") or meta.get("filename") or "file"
            mime = meta.get("mimeType") or "application/octet-stream"
            size = int(meta.get("size") or 0)
            rel_name = f"{att['id']}_{filename}"
            dest_path = ATTACHMENTS_DIR / rel_name
            if up_id in extracted_files:
                dest_path.write_bytes(extracted_files[up_id])
                size = len(extracted_files[up_id])
            conn.execute(
                """
                INSERT OR REPLACE INTO attachments (id, card_id, user_id, filename, mime_type, size, storage_path, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    att["id"],
                    att["card_id"],
                    att["creator_user_id"],
                    filename,
                    mime,
                    size,
                    rel_name,
                    att["created_at"] or "2026-11-05T00:00:00Z",
                ),
            )
            att_count += 1
        stats["attachments"] = att_count

        # 12. Default automation rule for "Готово" column
        for l in active_lists:
            if (l.get("name") or "").strip().lower() in ("готово", "done"):
                conn.execute(
                    """
                    INSERT OR IGNORE INTO automation_rules (
                        id, board_id, name, is_enabled, trigger_type, trigger_config_json,
                        action_type, action_config_json, created_at
                    ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
                    """,
                    (
                        "rule_done_due",
                        l["board_id"],
                        "При переносе в «Готово» — отметить дедлайн выполненным",
                        "card_moved_to_column",
                        json.dumps({"column_id": l["id"]}),
                        "mark_due_completed",
                        "{}",
                        "2026-12-07T00:00:00Z",
                    ),
                )

    return stats


if __name__ == "__main__":
    home = Path.home()
    sql_path = Path(sys.argv[1]) if len(sys.argv) > 1 else home / "backups/kanban/planka_db_2026-12-07_0300.sql.gz"
    tar_path = Path(sys.argv[2]) if len(sys.argv) > 2 else home / "backups/kanban/planka_files_2026-12-07_0300.tar.gz"
    res = migrate(sql_path, tar_path, reset_db=True)
    print("Migration complete:", json.dumps(res, ensure_ascii=False))
