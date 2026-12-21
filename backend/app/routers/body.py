from uuid import UUID

from fastapi import APIRouter, Response
from sqlalchemy import desc, select

from app.db import DbSession
from app.errors import InvalidInputError, NotFoundError
from app.models import BodyMeasurement
from app.routers.helpers import (
    CurrentUser,
    body_to_out,
    ensure_utc,
    get_user_by_handle,
    to_decimal,
    to_positive_decimal,
)
from app.schemas import BodyMeasurementCreate, BodyMeasurementOut, BodyMeasurementPatch

router = APIRouter(prefix="/api/v1", tags=["body"])


@router.get("/users/{handle}/body-measurements", response_model=list[BodyMeasurementOut])
def list_body_measurements(
    handle: str,
    db: DbSession,
) -> list[BodyMeasurementOut]:
    user = get_user_by_handle(db, handle)
    rows = db.scalars(
        select(BodyMeasurement)
        .where(BodyMeasurement.user_id == user.id)
        .order_by(desc(BodyMeasurement.measured_at), desc(BodyMeasurement.id))
    ).all()
    return [body_to_out(r) for r in rows]


@router.post(
    "/body-measurements",
    status_code=201,
    response_model=BodyMeasurementOut,
)
def create_body_measurement(
    body: BodyMeasurementCreate,
    user: CurrentUser,
    db: DbSession,
) -> BodyMeasurementOut:
    weight_dec = to_positive_decimal(body.weight_kg, 2, "weightKg")
    assert weight_dec is not None
    row = BodyMeasurement(
        user_id=user.id,
        measured_at=ensure_utc(body.measured_at),
        weight_kg=weight_dec,
        height_cm=to_positive_decimal(body.height_cm, 1, "heightCm"),
        body_fat_pct=to_decimal(body.body_fat_pct, places=2),
        skeletal_muscle_kg=to_decimal(body.skeletal_muscle_kg, places=2),
        bmr_kcal=to_positive_decimal(body.bmr_kcal, 1, "bmrKcal"),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return body_to_out(row)


@router.patch(
    "/body-measurements/{measurement_id}",
    response_model=BodyMeasurementOut,
)
def patch_body_measurement(
    measurement_id: UUID,
    body: BodyMeasurementPatch,
    user: CurrentUser,
    db: DbSession,
) -> BodyMeasurementOut:
    row = db.scalar(
        select(BodyMeasurement).where(
            BodyMeasurement.id == measurement_id,
            BodyMeasurement.user_id == user.id,
        )
    )
    if row is None:
        raise NotFoundError("measurement_not_found", "Body measurement not found")

    fields = body.model_fields_set
    if "measured_at" in fields:
        if body.measured_at is None:
            raise InvalidInputError("invalid_datetime", "measuredAt cannot be null")
        row.measured_at = ensure_utc(body.measured_at)
    if "weight_kg" in fields:
        if body.weight_kg is None:
            raise InvalidInputError("invalid_weight", "weightKg cannot be null")
        weight_dec = to_positive_decimal(body.weight_kg, 2, "weightKg")
        assert weight_dec is not None
        row.weight_kg = weight_dec
    if "height_cm" in fields:
        row.height_cm = to_positive_decimal(body.height_cm, 1, "heightCm")
    if "body_fat_pct" in fields:
        row.body_fat_pct = to_decimal(body.body_fat_pct, places=2)
    if "skeletal_muscle_kg" in fields:
        row.skeletal_muscle_kg = to_decimal(body.skeletal_muscle_kg, places=2)
    if "bmr_kcal" in fields:
        row.bmr_kcal = to_positive_decimal(body.bmr_kcal, 1, "bmrKcal")

    db.commit()
    db.refresh(row)
    return body_to_out(row)


@router.delete("/body-measurements/{measurement_id}", status_code=204)
def delete_body_measurement(
    measurement_id: UUID,
    user: CurrentUser,
    db: DbSession,
) -> Response:
    row = db.scalar(
        select(BodyMeasurement).where(
            BodyMeasurement.id == measurement_id,
            BodyMeasurement.user_id == user.id,
        )
    )
    if row is None:
        raise NotFoundError("measurement_not_found", "Body measurement not found")

    db.delete(row)
    db.commit()
    return Response(status_code=204)
