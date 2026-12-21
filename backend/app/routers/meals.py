import asyncio
import uuid
from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    BackgroundTasks,
    File,
    Form,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import FileResponse
from sqlalchemy import select

from app.config import Settings
from app.db import DbSession
from app.errors import InvalidInputError, NotFoundError
from app.gemini import run_meal_analysis
from app.images import delete_photo, get_photo_path, process_and_save_photo
from app.models import MEAL_TYPES, Meal
from app.routers.helpers import (
    CurrentUser,
    ensure_utc,
    meal_to_out,
    parse_iso_datetime,
    to_decimal,
)
from app.schemas import MealOut, MealPatch, MealReceipt

router = APIRouter(prefix="/api/v1", tags=["meals"])

MANUAL_NUTRITION_FIELDS = frozenset(
    {"foods", "calories_kcal", "carbs_g", "protein_g", "fat_g", "fiber_g"}
)


def _schedule_analysis(request: Request, background_tasks: BackgroundTasks, meal_id: UUID) -> None:
    settings: Settings = request.app.state.settings
    session_factory = request.app.state.session_factory
    analyzer = request.app.state.analyzer

    if getattr(request.app.state, "sync_background", False):
        background_tasks.add_task(run_meal_analysis, meal_id, session_factory, settings, analyzer)
        return

    task = asyncio.create_task(run_meal_analysis(meal_id, session_factory, settings, analyzer))
    bg_tasks: set[asyncio.Task[None]] = request.app.state.bg_tasks
    bg_tasks.add(task)
    task.add_done_callback(bg_tasks.discard)


@router.post("/meals", status_code=202, response_model=MealReceipt)
async def upload_meal(
    request: Request,
    background_tasks: BackgroundTasks,
    user: CurrentUser,
    db: DbSession,
    photo: Annotated[UploadFile, File(...)],
    captured_at: Annotated[str, Form(alias="capturedAt")],
    meal_type: Annotated[str, Form(alias="mealType")],
    notes: Annotated[str | None, Form()] = None,
) -> MealReceipt:
    if meal_type not in MEAL_TYPES:
        allowed = ", ".join(MEAL_TYPES)
        raise InvalidInputError("invalid_meal_type", f"mealType must be one of: {allowed}")

    captured_dt = parse_iso_datetime(captured_at, "capturedAt")
    cleaned_notes = notes.strip() if notes is not None else None
    if cleaned_notes == "":
        cleaned_notes = None
    if cleaned_notes is not None and len(cleaned_notes) > 2000:
        raise InvalidInputError("notes_too_long", "notes must be at most 2000 characters")

    settings: Settings = request.app.state.settings
    raw_bytes = await photo.read(settings.max_upload_bytes + 1)
    meal_id = uuid.uuid4()

    await asyncio.to_thread(
        process_and_save_photo,
        raw_bytes,
        settings.photo_dir,
        meal_id,
        settings.max_upload_bytes,
    )

    meal = Meal(
        id=meal_id,
        user_id=user.id,
        captured_at=captured_dt,
        meal_type=meal_type,
        notes=cleaned_notes,
        status="analyzing",
    )
    try:
        db.add(meal)
        db.commit()
    except Exception:
        db.rollback()
        delete_photo(settings.photo_dir, meal_id)
        raise

    _schedule_analysis(request, background_tasks, meal_id)
    return MealReceipt(meal_id=meal_id)


@router.get("/meals/{meal_id}/photo")
def get_meal_photo(
    meal_id: UUID,
    request: Request,
) -> FileResponse:
    settings: Settings = request.app.state.settings
    path = get_photo_path(settings.photo_dir, meal_id)
    if not path.is_file():
        raise NotFoundError("photo_not_found", "Photo not found")
    return FileResponse(
        path=path,
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@router.patch("/meals/{meal_id}", response_model=MealOut)
def patch_meal(
    meal_id: UUID,
    body: MealPatch,
    user: CurrentUser,
    db: DbSession,
) -> MealOut:
    meal = db.scalar(select(Meal).where(Meal.id == meal_id, Meal.user_id == user.id))
    if meal is None:
        raise NotFoundError("meal_not_found", "Meal not found")

    fields = body.model_fields_set
    if "captured_at" in fields:
        if body.captured_at is None:
            raise InvalidInputError("invalid_datetime", "capturedAt cannot be null")
        meal.captured_at = ensure_utc(body.captured_at)
    if "meal_type" in fields:
        if body.meal_type is None:
            raise InvalidInputError("invalid_meal_type", "mealType cannot be null")
        meal.meal_type = body.meal_type
    if "notes" in fields:
        cleaned = body.notes.strip() if body.notes is not None else None
        meal.notes = cleaned if cleaned else None
    if "foods" in fields:
        cleaned_foods = body.foods.strip() if body.foods is not None else None
        meal.foods = cleaned_foods if cleaned_foods else None

    for attr in ("calories_kcal", "carbs_g", "protein_g", "fat_g", "fiber_g"):
        if attr in fields:
            setattr(meal, attr, to_decimal(getattr(body, attr), places=1))

    if meal.fiber_g is not None and meal.carbs_g is not None and meal.fiber_g > meal.carbs_g:
        raise InvalidInputError("invalid_nutrients", "Fiber cannot exceed total carbohydrates")

    # Manual nutrition/foods edits complete the meal and stop background overwrites.
    if fields & MANUAL_NUTRITION_FIELDS:
        meal.status = "done"

    db.commit()
    db.refresh(meal)
    return meal_to_out(meal)


@router.delete("/meals/{meal_id}", status_code=204)
def delete_meal(
    meal_id: UUID,
    request: Request,
    user: CurrentUser,
    db: DbSession,
) -> Response:
    meal = db.scalar(select(Meal).where(Meal.id == meal_id, Meal.user_id == user.id))
    if meal is None:
        raise NotFoundError("meal_not_found", "Meal not found")

    db.delete(meal)
    db.commit()
    settings: Settings = request.app.state.settings
    delete_photo(settings.photo_dir, meal_id)
    return Response(status_code=204)
