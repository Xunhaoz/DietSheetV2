import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text, update

from app.config import Settings, get_settings
from app.db import DbSession, create_db_engine, create_session_factory
from app.errors import register_error_handlers
from app.gemini import AnalyzerFn
from app.models import Meal
from app.routers.body import router as body_router
from app.routers.dashboard import router as dashboard_router
from app.routers.goals import router as goals_router
from app.routers.meals import router as meals_router

logger = logging.getLogger(__name__)


def _resolve_static_dir(settings: Settings) -> Path | None:
    if settings.static_dir is not None:
        return settings.static_dir if settings.static_dir.is_dir() else None
    repo_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    return repo_dist if repo_dist.is_dir() else None


def create_app(
    settings: Settings | None = None,
    analyzer: AnalyzerFn | None = None,
    *,
    sync_background: bool = False,
) -> FastAPI:
    cfg = settings or get_settings()
    logging.basicConfig(level=getattr(logging, cfg.log_level.upper(), logging.INFO))

    engine = create_db_engine(cfg.database_url)
    session_factory = create_session_factory(engine)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        cfg.photo_dir.mkdir(parents=True, exist_ok=True)
        # Mark any orphaned in-flight analyses from a prior process crash/restart as failed.
        try:
            with session_factory() as db:
                db.execute(
                    update(Meal).where(Meal.status == "analyzing").values(status="failed")
                )
                db.commit()
        except Exception as exc:
            logger.warning("Startup analyzing cleanup skipped: %s", type(exc).__name__)

        yield

        # Cancel any sleeping retry loops cleanly on shutdown.
        bg_tasks: set[asyncio.Task[None]] = app.state.bg_tasks
        for task in list(bg_tasks):
            task.cancel()
        if bg_tasks:
            await asyncio.gather(*bg_tasks, return_exceptions=True)
        app.state.meal_tasks.clear()
        engine.dispose()

    app = FastAPI(title="DietSheet", version="2.0.0", lifespan=lifespan)
    app.state.settings = cfg
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.analyzer = analyzer
    app.state.sync_background = sync_background
    app.state.bg_tasks = set()
    app.state.meal_tasks = {}
    app.state.analysis_generations = {}

    register_error_handlers(app)

    @app.get("/api/v1/health", tags=["system"])
    def health(db: DbSession) -> dict[str, str]:
        db.execute(text("SELECT 1"))
        return {"status": "ok"}

    app.include_router(meals_router)
    app.include_router(goals_router)
    app.include_router(body_router)
    app.include_router(dashboard_router)

    static_dir = _resolve_static_dir(cfg)
    if static_dir is not None and (static_dir / "index.html").is_file():
        assets_dir = static_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        index_file = static_dir / "index.html"

        @app.get("/", include_in_schema=False)
        @app.get("/dashboard", include_in_schema=False)
        def serve_spa() -> FileResponse:
            return FileResponse(index_file, headers={"Cache-Control": "no-cache"})

    return app


app = create_app()
