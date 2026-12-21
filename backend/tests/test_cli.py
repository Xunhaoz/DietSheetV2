from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select

from app import cli
from app.config import Settings
from app.db import create_db_engine, create_session_factory
from app.main import create_app
from app.models import User
from app.routers.helpers import hash_token


def test_cli_create_list_and_rotate(
    db_url: str,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("DATABASE_URL", db_url)

    assert cli.main(["list-users"]) == 0
    assert "No users found." in capsys.readouterr().out

    assert cli.main(["create-user", "--handle", "alice", "--timezone", "Asia/Taipei"]) == 0
    create_out = capsys.readouterr().out
    assert "Created user: alice (Asia/Taipei)" in create_out
    first_token = create_out.strip().splitlines()[-1].split(": ", 1)[1]
    assert len(first_token) == 64

    engine = create_db_engine(db_url)
    try:
        with create_session_factory(engine)() as db:
            user = db.scalar(select(User).where(User.handle == "alice"))
            assert user is not None
            assert user.token_hash == hash_token(first_token)
            assert user.token_hash != first_token
    finally:
        engine.dispose()

    assert cli.main(["create-user", "--handle", "bob_1", "--timezone", "America/New_York"]) == 0
    capsys.readouterr()

    assert cli.main(["list-users"]) == 0
    list_out = capsys.readouterr().out.strip().splitlines()
    assert list_out == ["alice\tAsia/Taipei", "bob_1\tAmerica/New_York"]

    assert cli.main(["rotate-token", "--handle", "alice"]) == 0
    rotate_out = capsys.readouterr().out
    second_token = rotate_out.strip().splitlines()[-1].split(": ", 1)[1]
    assert len(second_token) == 64
    assert second_token != first_token

    engine = create_db_engine(db_url)
    try:
        with create_session_factory(engine)() as db:
            user = db.scalar(select(User).where(User.handle == "alice"))
            assert user is not None
            assert user.token_hash == hash_token(second_token)
            assert user.token_hash != hash_token(first_token)
    finally:
        engine.dispose()


def test_cli_validation_errors(
    db_url: str,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("DATABASE_URL", db_url)

    # Invalid handle (uppercase / leading dash / leading underscore)
    assert cli.main(["create-user", "--handle", "Alice", "--timezone", "UTC"]) == 1
    assert "Handle must start" in capsys.readouterr().err

    assert cli.main(["create-user", "--handle=-bad", "--timezone", "UTC"]) == 1
    assert "Handle must start" in capsys.readouterr().err

    assert cli.main(["create-user", "--handle", "_bad", "--timezone", "UTC"]) == 1
    assert "Handle must start" in capsys.readouterr().err

    # Invalid IANA timezone
    assert cli.main(["create-user", "--handle", "alice", "--timezone", "Mars/Phobos"]) == 1
    assert "Invalid IANA timezone" in capsys.readouterr().err

    # Duplicate handle
    assert cli.main(["create-user", "--handle", "alice", "--timezone", "UTC"]) == 0
    capsys.readouterr()
    assert cli.main(["create-user", "--handle", "alice", "--timezone", "UTC"]) == 1
    assert "User already exists" in capsys.readouterr().err

    # Rotate unknown user
    assert cli.main(["rotate-token", "--handle", "nobody"]) == 1
    assert "User not found" in capsys.readouterr().err


def test_health_endpoint(client: TestClient) -> None:
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


def test_spa_static_serving(tmp_path: Path, db_url: str, photo_dir: Path) -> None:
    cli.create_user(handle="alice", timezone="Asia/Taipei", database_url=db_url)

    static_dir = tmp_path / "static"
    assets_dir = static_dir / "assets"
    assets_dir.mkdir(parents=True)
    (static_dir / "index.html").write_text("<html><body>DietSheet SPA</body></html>")
    (assets_dir / "bundle.js").write_text("console.log('ok');")

    settings = Settings(database_url=db_url, photo_dir=photo_dir, static_dir=static_dir)
    app = create_app(settings=settings)
    with TestClient(app) as c:
        root_plain = c.get("/")
        assert root_plain.status_code == 200
        assert root_plain.headers["content-type"].startswith("text/html")
        assert "no-cache" in root_plain.headers.get("cache-control", "")
        assert "DietSheet SPA" in root_plain.text

        dash_plain = c.get("/dashboard")
        assert dash_plain.status_code == 200
        assert dash_plain.headers["content-type"].startswith("text/html")
        assert "no-cache" in dash_plain.headers.get("cache-control", "")
        assert "DietSheet SPA" in dash_plain.text

        root_resp = c.get("/?user=alice")
        assert root_resp.status_code == 200
        assert "DietSheet SPA" in root_resp.text

        dash_resp = c.get("/dashboard?user=alice")
        assert dash_resp.status_code == 200
        assert "DietSheet SPA" in dash_resp.text

        missing_api = c.get("/api/v1/users/nonexistent/dashboard")
        assert missing_api.status_code == 404
        assert missing_api.headers["content-type"].startswith("application/json")
        assert missing_api.json()["error"]["code"] == "user_not_found"

        asset_resp = c.get("/assets/bundle.js")
        assert asset_resp.status_code == 200
        assert "console.log('ok');" in asset_resp.text


def test_alembic_upgrade_and_downgrade(tmp_path: Path) -> None:
    mig_db = tmp_path / "alembic_test.db"
    mig_url = f"sqlite:///{mig_db}"
    backend_root = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_root / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_root / "migrations"))
    alembic_cfg.set_main_option("sqlalchemy.url", mig_url)

    command.upgrade(alembic_cfg, "head")
    engine = create_db_engine(mig_url)
    try:
        tables = set(inspect(engine).get_table_names())
        assert {"users", "meals", "body_measurements", "alembic_version"}.issubset(tables)
    finally:
        engine.dispose()

    command.downgrade(alembic_cfg, "base")
    engine = create_db_engine(mig_url)
    try:
        tables = set(inspect(engine).get_table_names())
        assert "users" not in tables
        assert "meals" not in tables
        assert "body_measurements" not in tables
    finally:
        engine.dispose()
