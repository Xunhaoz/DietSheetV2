from collections.abc import Callable, Generator
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.cli import create_user
from app.config import Settings
from app.db import Base, create_db_engine, create_session_factory
from app.main import create_app
from app.models import User


@dataclass(frozen=True)
class SeededUser:
    id: UUID
    handle: str
    timezone: str
    token: str


@pytest.fixture
def db_url(tmp_path: Path) -> str:
    url = f"sqlite:///{tmp_path / 'test.db'}"
    engine = create_db_engine(url)
    Base.metadata.create_all(engine)
    engine.dispose()
    return url


@pytest.fixture
def photo_dir(tmp_path: Path) -> Path:
    path = tmp_path / "photos"
    path.mkdir(parents=True, exist_ok=True)
    return path


@pytest.fixture
def test_settings(db_url: str, photo_dir: Path) -> Settings:
    return Settings(
        database_url=db_url,
        photo_dir=photo_dir,
        gemini_mode="fake",
        gemini_retry_delay_seconds=0.0,
        gemini_max_retries=2,
        static_dir=None,
    )


@pytest.fixture
def app_factory(test_settings: Settings) -> Callable[..., FastAPI]:
    def _build(settings: Settings | None = None, **kwargs: Any) -> FastAPI:
        return create_app(settings=settings or test_settings, **kwargs)

    return _build


@pytest.fixture
def client(app_factory: Callable[..., FastAPI]) -> Generator[TestClient, None, None]:
    app = app_factory()
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def seed_user(db_url: str) -> Callable[[str, str], SeededUser]:
    def _seed(handle: str = "alice", timezone: str = "Asia/Taipei") -> SeededUser:
        token = create_user(handle=handle, timezone=timezone, database_url=db_url)
        engine = create_db_engine(db_url)
        try:
            with create_session_factory(engine)() as db:
                user = db.scalar(select(User).where(User.handle == handle))
                assert user is not None
                return SeededUser(
                    id=user.id,
                    handle=user.handle,
                    timezone=user.timezone,
                    token=token,
                )
        finally:
            engine.dispose()

    return _seed
