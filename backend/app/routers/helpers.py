import base64
import hashlib
import hmac
import time
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, cast
from uuid import UUID

from fastapi import Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import DbSession
from app.errors import InvalidInputError, NotFoundError, UnauthorizedError
from app.models import BodyMeasurement, Meal, User
from app.schemas import BodyMeasurementOut, GoalsOut, MealOut, MealStatus, MealType


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_web_token(user_id: UUID, secret: str, ttl_seconds: int = 86400) -> str:
    exp_ts = int(time.time()) + ttl_seconds
    payload_bytes = f"{user_id.hex}:{exp_ts}".encode()
    payload_b64 = base64.urlsafe_b64encode(payload_bytes).rstrip(b"=").decode("ascii")
    sig_hex = hmac.new(secret.encode(), payload_b64.encode(), hashlib.sha256).hexdigest()
    return f"web.{payload_b64}.{sig_hex}"


def verify_web_token(token: str, secret: str) -> UUID | None:
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != "web" or not parts[1] or not parts[2]:
        return None
    payload_b64, sig_hex = parts[1], parts[2]
    expected_sig = hmac.new(secret.encode(), payload_b64.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig_hex, expected_sig):
        return None

    padding = "=" * (-len(payload_b64) % 4)
    try:
        payload_str = base64.urlsafe_b64decode(payload_b64 + padding).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        return None

    payload_parts = payload_str.split(":")
    if len(payload_parts) != 2:
        return None
    user_hex, exp_raw = payload_parts
    try:
        exp_ts = int(exp_raw)
    except ValueError:
        return None
    if exp_ts <= int(time.time()):
        return None
    try:
        return UUID(hex=user_hex)
    except ValueError:
        return None


def ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def parse_iso_datetime(raw: str, field_name: str = "capturedAt") -> datetime:
    value = raw.strip()
    if not value:
        raise InvalidInputError("invalid_datetime", f"{field_name} is required")
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise InvalidInputError(
            "invalid_datetime",
            f"{field_name} must be a valid ISO-8601 datetime",
        ) from exc
    return ensure_utc(dt)


def get_user_by_handle(db: Session, handle: str) -> User:
    user = db.scalar(select(User).where(User.handle == handle))
    if user is None:
        raise NotFoundError("user_not_found", f"User '{handle}' not found")
    return user


def get_user_by_bearer_token(db: Session, authorization: str | None, secret: str) -> User:
    if not authorization:
        raise UnauthorizedError("missing_token", "Authorization header is required")
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise UnauthorizedError("invalid_token", "Authorization header must be 'Bearer <token>'")
    raw = parts[1].strip()
    if raw.startswith("web."):
        user_id = verify_web_token(raw, secret)
        if user_id is None:
            raise UnauthorizedError("invalid_token", "Access token is invalid or expired")
        user = db.get(User, user_id)
        if user is None:
            raise UnauthorizedError("invalid_token", "Access token is invalid")
        return user
    digest = hash_token(raw)
    user = db.scalar(select(User).where(User.token_hash == digest))
    if user is None:
        raise UnauthorizedError("invalid_token", "Access token is invalid")
    return user


def get_current_user(
    request: Request,
    db: DbSession,
    authorization: Annotated[str | None, Header()] = None,
) -> User:
    secret: str = request.app.state.settings.auth_secret.get_secret_value()
    return get_user_by_bearer_token(db, authorization, secret)


CurrentUser = Annotated[User, Depends(get_current_user)]


def _to_float(val: Decimal | None) -> float | None:
    return float(val) if val is not None else None


def to_decimal(val: float | None, places: int = 1) -> Decimal | None:
    if val is None:
        return None
    quantum = Decimal("1").scaleb(-places)
    return Decimal(str(val)).quantize(quantum, rounding=ROUND_HALF_UP)


def to_positive_decimal(
    val: float | None, places: int = 1, field_name: str = "value"
) -> Decimal | None:
    dec = to_decimal(val, places=places)
    if dec is not None and dec <= 0:
        raise InvalidInputError("invalid_input", f"{field_name} must be greater than 0")
    return dec


def compute_bmi(weight_kg: Decimal, height_cm: Decimal | None) -> float | None:
    if height_cm is None or height_cm <= 0:
        return None
    height_m = float(height_cm) / 100.0
    return round(float(weight_kg) / (height_m * height_m), 1)


def meal_to_out(meal: Meal) -> MealOut:
    return MealOut(
        id=meal.id,
        captured_at=ensure_utc(meal.captured_at),
        meal_type=cast(MealType, meal.meal_type),
        notes=meal.notes,
        status=cast(MealStatus, meal.status),
        photo_url=f"/api/v1/meals/{meal.id}/photo",
        foods=meal.foods,
        calories_kcal=_to_float(meal.calories_kcal),
        carbs_g=_to_float(meal.carbs_g),
        protein_g=_to_float(meal.protein_g),
        fat_g=_to_float(meal.fat_g),
        fiber_g=_to_float(meal.fiber_g),
        created_at=ensure_utc(meal.created_at),
    )


def goals_to_out(user: User) -> GoalsOut:
    return GoalsOut(
        calories_kcal=_to_float(user.goal_calories_kcal),
        carbs_g=_to_float(user.goal_carbs_g),
        protein_g=_to_float(user.goal_protein_g),
        fat_g=_to_float(user.goal_fat_g),
        fiber_g=_to_float(user.goal_fiber_g),
    )


def body_to_out(item: BodyMeasurement) -> BodyMeasurementOut:
    return BodyMeasurementOut(
        id=item.id,
        measured_at=ensure_utc(item.measured_at),
        weight_kg=float(item.weight_kg),
        height_cm=_to_float(item.height_cm),
        bmi=compute_bmi(item.weight_kg, item.height_cm),
        body_fat_pct=_to_float(item.body_fat_pct),
        skeletal_muscle_kg=_to_float(item.skeletal_muscle_kg),
        bmr_kcal=_to_float(item.bmr_kcal),
    )
