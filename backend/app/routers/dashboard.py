from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Query, Request
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.db import DbSession
from app.errors import InvalidInputError
from app.models import BodyMeasurement, Meal
from app.routers.helpers import (
    body_to_out,
    create_web_token,
    ensure_utc,
    get_user_by_handle,
    goals_to_out,
    meal_to_out,
)
from app.schemas import (
    DailySummary,
    DashboardOut,
    NutrientSummary,
    TokenOut,
    TrendOut,
    TrendPoint,
    UserOut,
)

router = APIRouter(prefix="/api/v1", tags=["dashboard"])


def _parse_iso_date(raw: str) -> date:
    if len(raw) != 10 or raw[4] != "-" or raw[7] != "-":
        raise InvalidInputError("invalid_date", "date must be YYYY-MM-DD")
    try:
        return date.fromisoformat(raw)
    except ValueError as exc:
        raise InvalidInputError("invalid_date", "date must be YYYY-MM-DD") from exc


def _summarize_nutrient(
    meals: list[Meal],
    attr: str,
    target: Decimal | None,
) -> NutrientSummary:
    known_values: list[Decimal] = []
    missing_count = 0
    for meal in meals:
        val: Decimal | None = getattr(meal, attr)
        if val is None:
            missing_count += 1
        else:
            known_values.append(val)

    known_count = len(known_values)
    total_dec = sum(known_values, Decimal("0.0")) if known_count > 0 else None
    total_float = round(float(total_dec), 1) if total_dec is not None else None
    target_float = float(target) if target is not None else None

    percent: float | None = None
    if total_float is not None and target_float is not None and target_float > 0:
        percent = round((total_float / target_float) * 100.0, 1)

    return NutrientSummary(
        total=total_float,
        known_count=known_count,
        missing_count=missing_count,
        target=target_float,
        percent=percent,
    )


def _load_meals_by_local_day(
    db: Session,
    user_id: UUID,
    tz: ZoneInfo,
    start_day: date,
    end_day: date,
) -> dict[date, list[Meal]]:
    # Pad DB bounds slightly to stay immune to midnight DST transitions, then bucket by local day.
    window_start_utc = (
        datetime.combine(start_day, time.min, tzinfo=tz).astimezone(UTC) - timedelta(hours=2)
    )
    window_end_utc = (
        datetime.combine(end_day + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
        + timedelta(hours=2)
    )

    window_meals = list(
        db.scalars(
            select(Meal)
            .where(
                Meal.user_id == user_id,
                Meal.captured_at >= window_start_utc,
                Meal.captured_at < window_end_utc,
            )
            .order_by(Meal.captured_at.asc(), Meal.id.asc())
        ).all()
    )

    meals_by_day: dict[date, list[Meal]] = {}
    for meal in window_meals:
        local_day = ensure_utc(meal.captured_at).astimezone(tz).date()
        if start_day <= local_day <= end_day:
            meals_by_day.setdefault(local_day, []).append(meal)
    return meals_by_day


def _build_trend(
    *,
    meals_by_day: dict[date, list[Meal]],
    trend_start: date,
    trend_end: date,
    goal_calories_kcal: Decimal | None,
) -> TrendOut:
    points: list[TrendPoint] = []
    recorded_days = 0
    for offset in range(30):
        day = trend_start + timedelta(days=offset)
        items = meals_by_day.get(day, [])
        known_kcal = [m.calories_kcal for m in items if m.calories_kcal is not None]
        missing_kcal = len(items) - len(known_kcal)
        day_total = round(float(sum(known_kcal, Decimal("0.0"))), 1) if known_kcal else None
        if day_total is not None:
            recorded_days += 1
        points.append(
            TrendPoint(
                date=day,
                calories_kcal=day_total,
                meal_count=len(items),
                missing_count=missing_kcal,
            )
        )

    return TrendOut(
        start_date=trend_start,
        end_date=trend_end,
        recorded_days=recorded_days,
        target_calories_kcal=(
            float(goal_calories_kcal) if goal_calories_kcal is not None else None
        ),
        points=points,
    )


@router.get("/users/{handle}/trend", response_model=TrendOut)
def get_trend(
    handle: str,
    db: DbSession,
    end_date: Annotated[str | None, Query(alias="endDate")] = None,
) -> TrendOut:
    user = get_user_by_handle(db, handle)
    tz = ZoneInfo(user.timezone)
    today_local = datetime.now(tz).date()

    trend_end = today_local if end_date is None else _parse_iso_date(end_date)
    trend_start = trend_end - timedelta(days=29)
    meals_by_day = _load_meals_by_local_day(db, user.id, tz, trend_start, trend_end)
    return _build_trend(
        meals_by_day=meals_by_day,
        trend_start=trend_start,
        trend_end=trend_end,
        goal_calories_kcal=user.goal_calories_kcal,
    )


@router.get("/users/{handle}/dashboard", response_model=DashboardOut)
def get_dashboard(
    handle: str,
    request: Request,
    db: DbSession,
    selected_date: Annotated[str | None, Query(alias="date")] = None,
    trend_end: Annotated[str | None, Query(alias="trendEnd")] = None,
) -> DashboardOut:
    user = get_user_by_handle(db, handle)
    tz = ZoneInfo(user.timezone)
    today_local = datetime.now(tz).date()

    target_date = today_local if selected_date is None else _parse_iso_date(selected_date)

    # 30-day window ending on trendEnd when provided, or on the selected date (inclusive).
    trend_end_date = target_date if trend_end is None else _parse_iso_date(trend_end)
    trend_start = trend_end_date - timedelta(days=29)

    meals_by_day = _load_meals_by_local_day(db, user.id, tz, trend_start, trend_end_date)
    if trend_start <= target_date <= trend_end_date:
        day_meals = meals_by_day.get(target_date, [])
    else:
        day_meals = _load_meals_by_local_day(db, user.id, tz, target_date, target_date).get(
            target_date, []
        )

    analyzing_count = sum(1 for m in day_meals if m.status == "analyzing")
    failed_count = sum(1 for m in day_meals if m.status == "failed")

    summary = DailySummary(
        meal_count=len(day_meals),
        analyzing_count=analyzing_count,
        failed_count=failed_count,
        calories_kcal=_summarize_nutrient(day_meals, "calories_kcal", user.goal_calories_kcal),
        carbs_g=_summarize_nutrient(day_meals, "carbs_g", user.goal_carbs_g),
        protein_g=_summarize_nutrient(day_meals, "protein_g", user.goal_protein_g),
        fat_g=_summarize_nutrient(day_meals, "fat_g", user.goal_fat_g),
        fiber_g=_summarize_nutrient(day_meals, "fiber_g", user.goal_fiber_g),
    )

    trend = _build_trend(
        meals_by_day=meals_by_day,
        trend_start=trend_start,
        trend_end=trend_end_date,
        goal_calories_kcal=user.goal_calories_kcal,
    )

    latest_body = db.scalar(
        select(BodyMeasurement)
        .where(BodyMeasurement.user_id == user.id)
        .order_by(desc(BodyMeasurement.measured_at), desc(BodyMeasurement.id))
        .limit(1)
    )

    secret: str = request.app.state.settings.auth_secret.get_secret_value()
    return DashboardOut(
        user=UserOut(handle=user.handle, timezone=user.timezone),
        access_token=create_web_token(user.id, secret),
        today=today_local,
        date=target_date,
        goals=goals_to_out(user),
        summary=summary,
        meals=[meal_to_out(m) for m in day_meals],
        trend=trend,
        latest_body=body_to_out(latest_body) if latest_body is not None else None,
    )


@router.post("/users/{handle}/token", response_model=TokenOut)
def issue_web_token(
    handle: str,
    request: Request,
    db: DbSession,
) -> TokenOut:
    user = get_user_by_handle(db, handle)
    secret: str = request.app.state.settings.auth_secret.get_secret_value()
    return TokenOut(access_token=create_web_token(user.id, secret))
