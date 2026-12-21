import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Numeric, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

MEAL_TYPES = ("breakfast", "lunch", "dinner", "snack", "late_snack", "drink")
MEAL_STATUSES = ("analyzing", "done", "failed")


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _in_clause(column: str, values: tuple[str, ...]) -> str:
    quoted = ", ".join(f"'{v}'" for v in values)
    return f"{column} IN ({quoted})"


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("goal_calories_kcal IS NULL OR goal_calories_kcal > 0", "goal_cal_pos"),
        CheckConstraint("goal_carbs_g IS NULL OR goal_carbs_g > 0", "goal_carbs_pos"),
        CheckConstraint("goal_protein_g IS NULL OR goal_protein_g > 0", "goal_protein_pos"),
        CheckConstraint("goal_fat_g IS NULL OR goal_fat_g > 0", "goal_fat_pos"),
        CheckConstraint("goal_fiber_g IS NULL OR goal_fiber_g > 0", "goal_fiber_pos"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    handle: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)

    goal_calories_kcal: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)
    goal_carbs_g: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)
    goal_protein_g: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)
    goal_fat_g: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)
    goal_fiber_g: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow
    )

    meals: Mapped[list["Meal"]] = relationship(
        back_populates="user", cascade="all, delete-orphan", passive_deletes=True
    )
    body_measurements: Mapped[list["BodyMeasurement"]] = relationship(
        back_populates="user", cascade="all, delete-orphan", passive_deletes=True
    )


class Meal(Base):
    __tablename__ = "meals"
    __table_args__ = (
        CheckConstraint(_in_clause("meal_type", MEAL_TYPES), "meal_type_valid"),
        CheckConstraint(_in_clause("status", MEAL_STATUSES), "status_valid"),
        CheckConstraint("calories_kcal IS NULL OR calories_kcal >= 0", "cal_nonneg"),
        CheckConstraint("carbs_g IS NULL OR carbs_g >= 0", "carbs_nonneg"),
        CheckConstraint("protein_g IS NULL OR protein_g >= 0", "protein_nonneg"),
        CheckConstraint("fat_g IS NULL OR fat_g >= 0", "fat_nonneg"),
        CheckConstraint("fiber_g IS NULL OR fiber_g >= 0", "fiber_nonneg"),
        CheckConstraint(
            "fiber_g IS NULL OR carbs_g IS NULL OR fiber_g <= carbs_g",
            "fiber_le_carbs",
        ),
        Index("ix_meals_user_captured", "user_id", "captured_at", "id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    meal_type: Mapped[str] = mapped_column(String(20), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="analyzing")

    foods: Mapped[str | None] = mapped_column(Text, nullable=True)
    calories_kcal: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)
    carbs_g: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)
    protein_g: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)
    fat_g: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)
    fiber_g: Mapped[Decimal | None] = mapped_column(Numeric(10, 1), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow
    )

    user: Mapped[User] = relationship(back_populates="meals")


class BodyMeasurement(Base):
    __tablename__ = "body_measurements"
    __table_args__ = (
        CheckConstraint("weight_kg > 0", "weight_pos"),
        CheckConstraint("height_cm IS NULL OR height_cm > 0", "height_pos"),
        CheckConstraint(
            "body_fat_pct IS NULL OR (body_fat_pct >= 0 AND body_fat_pct <= 100)",
            "body_fat_range",
        ),
        CheckConstraint(
            "skeletal_muscle_kg IS NULL OR skeletal_muscle_kg >= 0",
            "muscle_nonneg",
        ),
        CheckConstraint("bmr_kcal IS NULL OR bmr_kcal > 0", "bmr_pos"),
        Index("ix_body_measurements_user_measured", "user_id", "measured_at", "id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    measured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    weight_kg: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False)
    height_cm: Mapped[Decimal | None] = mapped_column(Numeric(5, 1), nullable=True)
    body_fat_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    skeletal_muscle_kg: Mapped[Decimal | None] = mapped_column(Numeric(6, 2), nullable=True)
    bmr_kcal: Mapped[Decimal | None] = mapped_column(Numeric(7, 1), nullable=True)

    user: Mapped[User] = relationship(back_populates="body_measurements")
