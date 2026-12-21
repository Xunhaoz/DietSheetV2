from fastapi import APIRouter

from app.db import DbSession
from app.routers.helpers import CurrentUser, goals_to_out, to_positive_decimal
from app.schemas import GoalsIn, GoalsOut

router = APIRouter(prefix="/api/v1", tags=["goals"])


@router.put("/goals", response_model=GoalsOut)
def put_goals(
    body: GoalsIn,
    user: CurrentUser,
    db: DbSession,
) -> GoalsOut:
    user.goal_calories_kcal = to_positive_decimal(body.calories_kcal, 1, "caloriesKcal")
    user.goal_carbs_g = to_positive_decimal(body.carbs_g, 1, "carbsG")
    user.goal_protein_g = to_positive_decimal(body.protein_g, 1, "proteinG")
    user.goal_fat_g = to_positive_decimal(body.fat_g, 1, "fatG")
    user.goal_fiber_g = to_positive_decimal(body.fiber_g, 1, "fiberG")
    db.commit()
    db.refresh(user)
    return goals_to_out(user)
