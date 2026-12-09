from datetime import datetime, timezone
from typing import Any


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


def build_board_snapshot(conn, board_id: str) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    cols = [dict(r) for r in conn.execute("SELECT * FROM columns WHERE board_id = ? ORDER BY position", (board_id,)).fetchall()]
    col_map = {c["id"]: c for c in cols}
    users = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM users").fetchall()}
    cards = [dict(r) for r in conn.execute("SELECT * FROM cards WHERE board_id = ? AND is_archived = 0", (board_id,)).fetchall()]

    assignees_map: dict[str, list[str]] = {}
    for r in conn.execute(
        "SELECT ca.card_id, ca.user_id FROM card_assignees ca JOIN cards c ON c.id = ca.card_id WHERE c.board_id = ? AND c.is_archived = 0",
        (board_id,),
    ).fetchall():
        assignees_map.setdefault(r["card_id"], []).append(users.get(r["user_id"], ""))

    active_cards = []
    recent_done = []
    overdue_count = 0

    for c in cards:
        col = col_map.get(c["column_id"])
        is_done = bool(col and col["is_done_column"])
        changed_dt = _parse_dt(c.get("column_changed_at")) or _parse_dt(c.get("updated_at"))
        days_in_col = round((now - changed_dt).total_seconds() / 86400.0, 1) if changed_dt else 0.0
        due_dt = _parse_dt(c.get("due_date"))
        is_overdue = bool(not is_done and not c["is_due_completed"] and due_dt and due_dt < now)
        if is_overdue:
            overdue_count += 1

        item = {
            "id": c["id"],
            "title": c["title"],
            "column": col["name"] if col else "",
            "priority": c["priority"],
            "scale": c.get("scale", "ops"),
            "is_focus": bool(c.get("is_focus")),
            "assignees": [a for a in assignees_map.get(c["id"], []) if a],
            "due_date": c["due_date"][:10] if c["due_date"] else None,
            "is_overdue": is_overdue,
            "days_in_column": days_in_col,
        }
        if is_done:
            recent_done.append(item)
        else:
            active_cards.append(item)

    recent_done.sort(key=lambda x: x["days_in_column"])
    return {
        "columns": [{"name": c["name"], "wip_limit": c["wip_limit"]} for c in cols],
        "summary": {
            "total_active": len(active_cards),
            "done_count": len(recent_done),
            "overdue_count": overdue_count,
        },
        "active_cards": active_cards[:60],
        "recent_done": recent_done[:10],
    }
