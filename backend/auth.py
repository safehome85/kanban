import hashlib
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path

import bcrypt
import jwt
from fastapi import Cookie, Depends, Header, HTTPException, status

from backend.db import DATA_DIR, db_session, ensure_dirs

SECRET_FILE = DATA_DIR / ".jwt_secret"
COOKIE_NAME = "kanban_token"
ALGORITHM = "HS256"
TOKEN_TTL_HOURS = 24 * 14


def get_jwt_secret() -> str:
    env_secret = os.environ.get("KANBAN_JWT_SECRET")
    if env_secret:
        return env_secret
    ensure_dirs()
    if SECRET_FILE.exists():
        return SECRET_FILE.read_text(encoding="utf-8").strip()
    secret = secrets.token_urlsafe(48)
    SECRET_FILE.write_text(secret, encoding="utf-8")
    os.chmod(SECRET_FILE, 0o600)
    return secret


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    if not password_hash:
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def create_access_token(user_id: str, role: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=TOKEN_TTL_HOURS)).timestamp()),
    }
    return jwt.encode(payload, get_jwt_secret(), algorithm=ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, get_jwt_secret(), algorithms=[ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Недействительная или просроченная сессия",
        ) from exc


def get_current_user(
    kanban_token: str | None = Cookie(default=None),
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
) -> dict:
    # 1. API key auth
    raw_key = x_api_key
    if not raw_key and authorization and authorization.lower().startswith("apikey "):
        raw_key = authorization.split(" ", 1)[1].strip()

    if raw_key:
        key_hash = hash_api_key(raw_key)
        with db_session() as conn:
            row = conn.execute(
                """
                SELECT u.id, u.username, u.email, u.name, u.role, u.avatar_color, u.telegram_chat_id, u.is_active, ak.id AS api_key_id
                FROM api_keys ak
                JOIN users u ON u.id = ak.user_id
                WHERE ak.key_hash = ? AND u.is_active = 1
                """,
                (key_hash,),
            ).fetchone()
            if row:
                conn.execute(
                    "UPDATE api_keys SET last_used_at = ? WHERE id = ?",
                    (datetime.now(timezone.utc).isoformat(), row["api_key_id"]),
                )
                return dict(row)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Неверный API-ключ")

    # 2. Bearer or Cookie JWT auth
    token = kanban_token
    if not token and authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()

    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Требуется авторизация")

    payload = decode_token(token)
    user_id = payload.get("sub")
    with db_session() as conn:
        row = conn.execute(
            "SELECT id, username, email, name, role, avatar_color, telegram_chat_id, is_active FROM users WHERE id = ? AND is_active = 1",
            (user_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Пользователь не найден")
        return dict(row)


def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if user.get("role") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Требуются права администратора")
    return user
