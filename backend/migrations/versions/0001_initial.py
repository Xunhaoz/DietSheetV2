"""Initial 3-table schema: users, meals, body_measurements.

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0001_initial"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("handle", sa.String(length=64), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("goal_calories_kcal", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("goal_carbs_g", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("goal_protein_g", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("goal_fat_g", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("goal_fiber_g", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "goal_calories_kcal IS NULL OR goal_calories_kcal > 0",
            name="ck_users_goal_cal_pos",
        ),
        sa.CheckConstraint(
            "goal_carbs_g IS NULL OR goal_carbs_g > 0",
            name="ck_users_goal_carbs_pos",
        ),
        sa.CheckConstraint(
            "goal_protein_g IS NULL OR goal_protein_g > 0",
            name="ck_users_goal_protein_pos",
        ),
        sa.CheckConstraint(
            "goal_fat_g IS NULL OR goal_fat_g > 0",
            name="ck_users_goal_fat_pos",
        ),
        sa.CheckConstraint(
            "goal_fiber_g IS NULL OR goal_fiber_g > 0",
            name="ck_users_goal_fiber_pos",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_users"),
        sa.UniqueConstraint("handle", name="uq_users_handle"),
        sa.UniqueConstraint("token_hash", name="uq_users_token_hash"),
    )

    op.create_table(
        "meals",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("meal_type", sa.String(length=20), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("foods", sa.Text(), nullable=True),
        sa.Column("calories_kcal", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("carbs_g", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("protein_g", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("fat_g", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("fiber_g", sa.Numeric(precision=10, scale=1), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "meal_type IN ('breakfast', 'lunch', 'dinner', 'snack', 'late_snack', 'drink')",
            name="ck_meals_meal_type_valid",
        ),
        sa.CheckConstraint(
            "status IN ('analyzing', 'done', 'failed')",
            name="ck_meals_status_valid",
        ),
        sa.CheckConstraint(
            "calories_kcal IS NULL OR calories_kcal >= 0",
            name="ck_meals_cal_nonneg",
        ),
        sa.CheckConstraint("carbs_g IS NULL OR carbs_g >= 0", name="ck_meals_carbs_nonneg"),
        sa.CheckConstraint("protein_g IS NULL OR protein_g >= 0", name="ck_meals_protein_nonneg"),
        sa.CheckConstraint("fat_g IS NULL OR fat_g >= 0", name="ck_meals_fat_nonneg"),
        sa.CheckConstraint("fiber_g IS NULL OR fiber_g >= 0", name="ck_meals_fiber_nonneg"),
        sa.CheckConstraint(
            "fiber_g IS NULL OR carbs_g IS NULL OR fiber_g <= carbs_g",
            name="ck_meals_fiber_le_carbs",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_meals_user_id_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_meals"),
    )
    op.create_index("ix_meals_user_captured", "meals", ["user_id", "captured_at", "id"])

    op.create_table(
        "body_measurements",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("measured_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("weight_kg", sa.Numeric(precision=6, scale=2), nullable=False),
        sa.Column("height_cm", sa.Numeric(precision=5, scale=1), nullable=True),
        sa.Column("body_fat_pct", sa.Numeric(precision=5, scale=2), nullable=True),
        sa.Column("skeletal_muscle_kg", sa.Numeric(precision=6, scale=2), nullable=True),
        sa.Column("bmr_kcal", sa.Numeric(precision=7, scale=1), nullable=True),
        sa.CheckConstraint("weight_kg > 0", name="ck_body_measurements_weight_pos"),
        sa.CheckConstraint(
            "height_cm IS NULL OR height_cm > 0",
            name="ck_body_measurements_height_pos",
        ),
        sa.CheckConstraint(
            "body_fat_pct IS NULL OR (body_fat_pct >= 0 AND body_fat_pct <= 100)",
            name="ck_body_measurements_body_fat_range",
        ),
        sa.CheckConstraint(
            "skeletal_muscle_kg IS NULL OR skeletal_muscle_kg >= 0",
            name="ck_body_measurements_muscle_nonneg",
        ),
        sa.CheckConstraint(
            "bmr_kcal IS NULL OR bmr_kcal > 0",
            name="ck_body_measurements_bmr_pos",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_body_measurements_user_id_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_body_measurements"),
    )
    op.create_index(
        "ix_body_measurements_user_measured",
        "body_measurements",
        ["user_id", "measured_at", "id"],
    )


def downgrade() -> None:
    op.drop_index("ix_body_measurements_user_measured", table_name="body_measurements")
    op.drop_table("body_measurements")
    op.drop_index("ix_meals_user_captured", table_name="meals")
    op.drop_table("meals")
    op.drop_table("users")
