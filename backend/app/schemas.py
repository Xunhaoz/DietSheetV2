from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

MealType = Literal["breakfast", "lunch", "dinner", "snack", "late_snack", "drink"]
MealStatus = Literal["analyzing", "done", "failed"]


class CamelModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        from_attributes=True,
    )


class MealReceipt(CamelModel):
    meal_id: UUID


class MealOut(CamelModel):
    id: UUID
    captured_at: datetime
    meal_type: MealType
    notes: str | None
    status: MealStatus
    photo_url: str
    foods: str | None
    calories_kcal: float | None
    carbs_g: float | None
    protein_g: float | None
    fat_g: float | None
    fiber_g: float | None
    created_at: datetime


class MealPatch(CamelModel):
    captured_at: datetime | None = None
    meal_type: MealType | None = None
    notes: str | None = Field(default=None, max_length=2000)
    foods: str | None = Field(default=None, max_length=6000)
    calories_kcal: float | None = Field(default=None, ge=0, le=50000)
    carbs_g: float | None = Field(default=None, ge=0, le=5000)
    protein_g: float | None = Field(default=None, ge=0, le=2000)
    fat_g: float | None = Field(default=None, ge=0, le=2000)
    fiber_g: float | None = Field(default=None, ge=0, le=1000)


class MealReanalyze(CamelModel):
    captured_at: datetime | None = None
    meal_type: MealType | None = None
    notes: str | None = Field(default=None, max_length=2000)
    foods: str | None = Field(default=None, max_length=6000)


class GoalsIn(CamelModel):
    calories_kcal: float | None = Field(default=None, gt=0, le=20000)
    carbs_g: float | None = Field(default=None, gt=0, le=5000)
    protein_g: float | None = Field(default=None, gt=0, le=2000)
    fat_g: float | None = Field(default=None, gt=0, le=2000)
    fiber_g: float | None = Field(default=None, gt=0, le=500)


class GoalsOut(CamelModel):
    calories_kcal: float | None
    carbs_g: float | None
    protein_g: float | None
    fat_g: float | None
    fiber_g: float | None


class BodyMeasurementCreate(CamelModel):
    measured_at: datetime
    weight_kg: float = Field(gt=0, le=500)
    height_cm: float | None = Field(default=None, gt=0, le=300)
    body_fat_pct: float | None = Field(default=None, ge=0, le=100)
    skeletal_muscle_kg: float | None = Field(default=None, ge=0, le=300)
    bmr_kcal: float | None = Field(default=None, gt=0, le=10000)


class BodyMeasurementPatch(CamelModel):
    measured_at: datetime | None = None
    weight_kg: float | None = Field(default=None, gt=0, le=500)
    height_cm: float | None = Field(default=None, gt=0, le=300)
    body_fat_pct: float | None = Field(default=None, ge=0, le=100)
    skeletal_muscle_kg: float | None = Field(default=None, ge=0, le=300)
    bmr_kcal: float | None = Field(default=None, gt=0, le=10000)


class BodyMeasurementOut(CamelModel):
    id: UUID
    measured_at: datetime
    weight_kg: float
    height_cm: float | None
    bmi: float | None
    body_fat_pct: float | None
    skeletal_muscle_kg: float | None
    bmr_kcal: float | None


class NutrientSummary(CamelModel):
    total: float | None
    known_count: int
    missing_count: int
    target: float | None
    percent: float | None


class DailySummary(CamelModel):
    meal_count: int
    analyzing_count: int
    failed_count: int
    calories_kcal: NutrientSummary
    carbs_g: NutrientSummary
    protein_g: NutrientSummary
    fat_g: NutrientSummary
    fiber_g: NutrientSummary


class TrendPoint(CamelModel):
    date: date
    calories_kcal: float | None
    meal_count: int
    missing_count: int


class TrendOut(CamelModel):
    start_date: date
    end_date: date
    recorded_days: int
    target_calories_kcal: float | None
    points: list[TrendPoint]


class TokenOut(CamelModel):
    access_token: str


class UserOut(CamelModel):
    handle: str
    timezone: str


class DashboardOut(CamelModel):
    user: UserOut
    access_token: str
    today: date
    date: date
    goals: GoalsOut
    summary: DailySummary
    meals: list[MealOut]
    trend: TrendOut
    latest_body: BodyMeasurementOut | None
