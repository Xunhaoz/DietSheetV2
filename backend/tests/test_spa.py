from collections.abc import Callable, Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.conftest import SeededUser

DUMMY_INDEX_HTML = (
    "<!doctype html><html><head><title></title></head>"
    '<body><div id="root"></div><script src="/assets/app.js"></script></body></html>'
)


@pytest.fixture
def spa_client(
    tmp_path: Path,
    db_url: str,
    photo_dir: Path,
) -> Generator[TestClient, None, None]:
    static_dir = tmp_path / "static"
    static_dir.mkdir(parents=True)
    (static_dir / "index.html").write_text(DUMMY_INDEX_HTML, encoding="utf-8")

    settings = Settings(
        database_url=db_url,
        photo_dir=photo_dir,
        gemini_mode="fake",
        static_dir=static_dir,
    )
    app = create_app(settings=settings)
    with TestClient(app) as client:
        yield client


@pytest.mark.parametrize(
    "path",
    [
        "/",
        "/dashboard",
        "/?user=",
        "/dashboard?user=",
        "/?user=nonexistent",
        "/dashboard?user=nonexistent",
        "/?user=alice",
        "/dashboard?user=alice",
    ],
)
def test_spa_routes_always_return_index_html_with_no_cache(
    spa_client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
    path: str,
) -> None:
    seed_user("alice", "Asia/Taipei")

    resp = spa_client.get(path)
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/html")
    assert "no-cache" in resp.headers.get("cache-control", "")
    assert resp.text == DUMMY_INDEX_HTML


def test_dashboard_api_returns_404_json_for_nonexistent_user(
    spa_client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    seed_user("alice", "Asia/Taipei")

    resp = spa_client.get("/api/v1/users/nonexistent/dashboard")
    assert resp.status_code == 404
    assert resp.headers["content-type"].startswith("application/json")
    body = resp.json()
    assert body["error"]["code"] == "user_not_found"
    assert "alice" not in resp.text.lower()


def test_dashboard_api_returns_200_for_existing_user(
    spa_client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    seeded = seed_user("alice", "Asia/Taipei")

    resp = spa_client.get(f"/api/v1/users/{seeded.handle}/dashboard")
    assert resp.status_code == 200
    assert resp.json()["user"]["handle"] == seeded.handle
