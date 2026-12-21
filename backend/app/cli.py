import argparse
import re
import secrets
import sys
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select

from app.config import Settings
from app.db import create_db_engine, create_session_factory
from app.models import User
from app.routers.helpers import hash_token

HANDLE_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


def _validate_handle(handle: str) -> None:
    if not HANDLE_RE.match(handle):
        raise ValueError(
            "Handle must start with a lowercase letter or digit and use only a-z, 0-9, -, _ "
            "(max 64 chars)"
        )


def _validate_timezone(tz_name: str) -> None:
    try:
        ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError(f"Invalid IANA timezone: {tz_name}") from exc


def _resolve_db_url(database_url: str | None) -> str:
    return database_url or Settings().database_url


def create_user(handle: str, timezone: str, database_url: str | None = None) -> str:
    _validate_handle(handle)
    _validate_timezone(timezone)
    url = _resolve_db_url(database_url)
    engine = create_db_engine(url)
    session_factory = create_session_factory(engine)
    token = secrets.token_hex(32)
    try:
        with session_factory() as db:
            existing = db.scalar(select(User).where(User.handle == handle))
            if existing is not None:
                raise ValueError(f"User already exists: {handle}")
            user = User(handle=handle, timezone=timezone, token_hash=hash_token(token))
            db.add(user)
            db.commit()
    finally:
        engine.dispose()
    return token


def rotate_token(handle: str, database_url: str | None = None) -> str:
    url = _resolve_db_url(database_url)
    engine = create_db_engine(url)
    session_factory = create_session_factory(engine)
    token = secrets.token_hex(32)
    try:
        with session_factory() as db:
            user = db.scalar(select(User).where(User.handle == handle))
            if user is None:
                raise ValueError(f"User not found: {handle}")
            user.token_hash = hash_token(token)
            db.commit()
    finally:
        engine.dispose()
    return token


def list_users(database_url: str | None = None) -> list[tuple[str, str]]:
    url = _resolve_db_url(database_url)
    engine = create_db_engine(url)
    session_factory = create_session_factory(engine)
    try:
        with session_factory() as db:
            users = db.scalars(select(User).order_by(User.handle)).all()
            return [(u.handle, u.timezone) for u in users]
    finally:
        engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="DietSheet user management CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_create = sub.add_parser("create-user", help="Create a new user and print an upload token")
    p_create.add_argument("--handle", required=True, help="URL handle (e.g. alice)")
    p_create.add_argument("--timezone", required=True, help="IANA timezone (e.g. Asia/Taipei)")

    p_rotate = sub.add_parser("rotate-token", help="Rotate upload token for an existing user")
    p_rotate.add_argument("--handle", required=True, help="Existing user handle")

    sub.add_parser("list-users", help="List all users")

    args = parser.parse_args(argv)
    try:
        if args.command == "create-user":
            token = create_user(args.handle, args.timezone)
            print(f"Created user: {args.handle} ({args.timezone})")
            print(f"Upload token (save now, shown once): {token}")
        elif args.command == "rotate-token":
            token = rotate_token(args.handle)
            print(f"Rotated token for user: {args.handle}")
            print(f"New upload token (save now, shown once): {token}")
        elif args.command == "list-users":
            rows = list_users()
            if not rows:
                print("No users found.")
            for handle, tz_name in rows:
                print(f"{handle}\t{tz_name}")
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
