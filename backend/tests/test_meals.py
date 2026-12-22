import asyncio
import io
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.config import Settings
from app.db import create_db_engine, create_session_factory
from app.gemini import (
    SYSTEM_PROMPT,
    AnalysisError,
    NutritionResult,
    _parse_response,
    run_meal_analysis,
    validate_analysis,
)
from app.images import get_photo_path
from app.models import Meal
from tests.conftest import SeededUser


def make_test_image(
    width: int = 1200,
    height: int = 900,
    *,
    fmt: str = "JPEG",
    exif_orientation: int | None = None,
    include_gps: bool = False,
) -> bytes:
    img = Image.new("RGB", (width, height), color=(180, 120, 90))
    save_kwargs: dict[str, object] = {"format": fmt}
    if fmt == "JPEG":
        save_kwargs["quality"] = 90
        if exif_orientation is not None or include_gps:
            exif = img.getexif()
            if exif_orientation is not None:
                exif[0x0112] = exif_orientation
            if include_gps:
                exif[0x010F] = "TestCameraMake"
                exif[0x8825] = {1: "N", 3: "E"}  # GPSInfo sub-IFD
                save_kwargs["icc_profile"] = b"fake-icc-profile-bytes"
            save_kwargs["exif"] = exif.tobytes()
    buf = io.BytesIO()
    img.save(buf, **save_kwargs)
    return buf.getvalue()


def _load_meal(db_url: str, meal_id: str | UUID) -> Meal | None:
    uid = UUID(str(meal_id))
    engine = create_db_engine(db_url)
    try:
        with create_session_factory(engine)() as db:
            return db.scalar(select(Meal).where(Meal.id == uid))
    finally:
        engine.dispose()


def test_shortcut_and_web_upload_and_auth(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
    photo_dir: Path,
) -> None:
    user = seed_user("alice", "Asia/Taipei")
    app = app_factory(sync_background=True)
    img_bytes = make_test_image(1200, 900)  # 4:3

    with TestClient(app) as client:
        # Missing / invalid Bearer token -> 401
        r_missing = client.post(
            "/api/v1/meals",
            files={"photo": ("meal.jpg", img_bytes, "image/jpeg")},
            data={"capturedAt": "2026-12-19T08:00:00+08:00", "mealType": "breakfast"},
        )
        assert r_missing.status_code == 401
        assert r_missing.json()["error"]["code"] == "missing_token"

        r_bad = client.post(
            "/api/v1/meals",
            headers={"Authorization": "Bearer wrong-token"},
            files={"photo": ("meal.jpg", img_bytes, "image/jpeg")},
            data={"capturedAt": "2026-12-19T08:00:00+08:00", "mealType": "breakfast"},
        )
        assert r_bad.status_code == 401
        assert r_bad.json()["error"]["code"] == "invalid_token"

        # Valid Shortcut upload -> 202 {mealId}
        r_shortcut = client.post(
            "/api/v1/meals",
            headers={"Authorization": f"Bearer {user.token}"},
            files={"photo": ("meal.jpg", img_bytes, "image/jpeg")},
            data={
                "capturedAt": "2026-12-19T08:00:00+08:00",
                "mealType": "breakfast",
                "notes": "half rice",
            },
        )
        assert r_shortcut.status_code == 202
        shortcut_id = r_shortcut.json()["mealId"]

        meal = _load_meal(db_url, shortcut_id)
        assert meal is not None
        assert meal.status == "done"
        assert meal.meal_type == "breakfast"
        assert meal.notes == "half rice"
        assert meal.calories_kcal == Decimal("520.0")
        assert get_photo_path(photo_dir, meal.id).is_file()

        # Fetch photo -> 200 image/jpeg
        r_photo = client.get(f"/api/v1/meals/{shortcut_id}/photo")
        assert r_photo.status_code == 200
        assert r_photo.headers["content-type"] == "image/jpeg"

        # Web backfill upload with dashboard-issued web. token -> 202 {mealId}
        r_dash = client.get("/api/v1/users/alice/dashboard")
        assert r_dash.status_code == 200
        web_token = r_dash.json()["accessToken"]
        assert web_token.startswith("web.")

        r_web = client.post(
            "/api/v1/meals",
            headers={"Authorization": f"Bearer {web_token}"},
            files={"photo": ("dinner.jpg", img_bytes, "image/jpeg")},
            data={
                "capturedAt": "2026-12-15T19:30:00+08:00",
                "mealType": "dinner",
                "notes": "backfilled meal",
            },
        )
        assert r_web.status_code == 202
        web_id = r_web.json()["mealId"]
        web_meal = _load_meal(db_url, web_id)
        assert web_meal is not None
        assert web_meal.user_id == user.id
        assert web_meal.status == "done"
        assert web_meal.meal_type == "dinner"
        expected_utc = datetime(2026, 12, 15, 11, 30, tzinfo=UTC)
        assert web_meal.captured_at.replace(tzinfo=UTC) == expected_utc

        # Old unauthenticated /users/{handle}/meals upload endpoint is removed -> 404
        r_legacy = client.post(
            "/api/v1/users/alice/meals",
            files={"photo": ("dinner.jpg", img_bytes, "image/jpeg")},
            data={"capturedAt": "2026-12-15T19:30:00Z", "mealType": "dinner"},
        )
        assert r_legacy.status_code == 404


def test_aspect_ratios_allowed_and_rejected(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    user = seed_user("alice", "UTC")
    auth_headers = {"Authorization": f"Bearer {user.token}"}
    app = app_factory(sync_background=True)

    with TestClient(app) as client:
        # All 4 allowed aspect ratios: 3:4, 4:3, 16:9, 9:16
        for width, height in [(900, 1200), (1200, 900), (1600, 900), (900, 1600)]:
            resp = client.post(
                "/api/v1/meals",
                headers=auth_headers,
                files={"photo": ("ok.jpg", make_test_image(width, height), "image/jpeg")},
                data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
            )
            assert resp.status_code == 202, f"Expected 202 for {width}x{height}"

        # Disallowed aspect ratios: 1:1 and 3:2 -> 422 invalid_aspect_ratio
        for width, height in [(1000, 1000), (1500, 1000)]:
            resp = client.post(
                "/api/v1/meals",
                headers=auth_headers,
                files={"photo": ("bad.jpg", make_test_image(width, height), "image/jpeg")},
                data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
            )
            assert resp.status_code == 422
            assert resp.json()["error"]["code"] == "invalid_aspect_ratio"

        # Non-image file -> 415
        r_bad_fmt = client.post(
            "/api/v1/meals",
            headers=auth_headers,
            files={"photo": ("note.txt", b"not an image", "text/plain")},
            data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
        )
        assert r_bad_fmt.status_code == 415


def test_exif_transpose_strip_and_resize(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    photo_dir: Path,
) -> None:
    user = seed_user("alice", "UTC")
    app = app_factory(sync_background=True)
    # 2048x1536 landscape with EXIF Orientation=6 (rotate 90 CW -> 1536x2048 portrait 3:4)
    img_bytes = make_test_image(2048, 1536, exif_orientation=6, include_gps=True)

    with TestClient(app) as client:
        resp = client.post(
            "/api/v1/meals",
            headers={"Authorization": f"Bearer {user.token}"},
            files={"photo": ("exif.jpg", img_bytes, "image/jpeg")},
            data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
        )
        assert resp.status_code == 202
        meal_id = UUID(resp.json()["mealId"])

    saved = get_photo_path(photo_dir, meal_id)
    with Image.open(saved) as out:
        # Oriented to portrait 3:4 and resized to long edge <= 1024px
        assert out.format == "JPEG"
        assert out.width == 768
        assert out.height == 1024
        assert len(out.getexif()) == 0
        assert "icc_profile" not in out.info


def test_async_retry_succeeds_on_nth_attempt(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
    photo_dir: Path,
) -> None:
    assert Settings().gemini_max_retries == 10
    assert Settings().gemini_retry_delay_seconds == 60.0

    user = seed_user("alice", "UTC")
    calls = 0

    def flaky_analyzer(
        _img: bytes, _meal_type: str, _notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        nonlocal calls
        calls += 1
        if calls < 3:
            raise AnalysisError("gemini_http_503")
        return NutritionResult(
            foods="Salmon bento",
            calories_kcal=Decimal("640.0"),
            carbs_g=Decimal("62.0"),
            protein_g=Decimal("41.0"),
            fat_g=Decimal("22.0"),
            fiber_g=Decimal("5.0"),
        )

    settings = Settings(
        database_url=db_url,
        photo_dir=photo_dir,
        gemini_mode="live",
        gemini_retry_delay_seconds=0.0,
        gemini_max_retries=4,
    )
    app = app_factory(settings=settings, analyzer=flaky_analyzer, sync_background=True)

    with TestClient(app) as client:
        resp = client.post(
            "/api/v1/meals",
            headers={"Authorization": f"Bearer {user.token}"},
            files={"photo": ("meal.jpg", make_test_image(1200, 900), "image/jpeg")},
            data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
        )
        assert resp.status_code == 202
        meal_id = resp.json()["mealId"]

    assert calls == 3
    meal = _load_meal(db_url, meal_id)
    assert meal is not None
    assert meal.status == "done"
    assert meal.foods == "Salmon bento"
    assert meal.calories_kcal == Decimal("640.0")


def test_async_retry_fails_after_max_retries(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
    photo_dir: Path,
) -> None:
    user = seed_user("alice", "UTC")
    calls = 0

    def always_fail(
        _img: bytes, _meal_type: str, _notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        nonlocal calls
        calls += 1
        raise AnalysisError("gemini_network_error")

    settings = Settings(
        database_url=db_url,
        photo_dir=photo_dir,
        gemini_mode="live",
        gemini_retry_delay_seconds=0.0,
        gemini_max_retries=3,  # 1 initial + 3 retries = 4 total attempts
    )
    app = app_factory(settings=settings, analyzer=always_fail, sync_background=True)

    with TestClient(app) as client:
        resp = client.post(
            "/api/v1/meals",
            headers={"Authorization": f"Bearer {user.token}"},
            files={"photo": ("meal.jpg", make_test_image(1200, 900), "image/jpeg")},
            data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
        )
        assert resp.status_code == 202
        meal_id = resp.json()["mealId"]

    assert calls == 4
    meal = _load_meal(db_url, meal_id)
    assert meal is not None
    assert meal.status == "failed"
    assert meal.calories_kcal is None


def test_manual_edit_overrides_status_prevents_overwrite_and_validates_fiber(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
    photo_dir: Path,
) -> None:
    user = seed_user("alice", "UTC")
    bob = seed_user("bob", "UTC")

    # Insert an analyzing meal + photo directly so we can race manual edit vs background analysis.
    engine = create_db_engine(db_url)
    session_factory = create_session_factory(engine)
    with session_factory() as db:
        meal = Meal(
            user_id=user.id,
            captured_at=datetime(2026, 12, 19, 12, 0, tzinfo=UTC),
            meal_type="lunch",
            notes=None,
            status="analyzing",
        )
        db.add(meal)
        db.commit()
        meal_id = meal.id
    get_photo_path(photo_dir, meal_id).write_bytes(make_test_image(1200, 900))

    analyzer_calls = 0

    def slow_analyzer(
        _img: bytes, _meal_type: str, _notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        nonlocal analyzer_calls
        analyzer_calls += 1
        return NutritionResult(
            foods="AI guess that must NOT overwrite",
            calories_kcal=Decimal("999.0"),
            carbs_g=Decimal("99.0"),
            protein_g=Decimal("99.0"),
            fat_g=Decimal("99.0"),
            fiber_g=Decimal("9.0"),
        )

    settings = Settings(
        database_url=db_url,
        photo_dir=photo_dir,
        gemini_mode="live",
        gemini_retry_delay_seconds=0.0,
        gemini_max_retries=2,
    )
    app = app_factory(settings=settings, analyzer=slow_analyzer, sync_background=True)

    with TestClient(app) as client:
        alice_web_token = client.post("/api/v1/users/alice/token").json()["accessToken"]
        alice_headers = {"Authorization": f"Bearer {alice_web_token}"}
        bob_headers = {"Authorization": f"Bearer {bob.token}"}

        # Reset meal back to analyzing (lifespan startup marks analyzing->failed)
        with session_factory() as db:
            m = db.get(Meal, meal_id)
            assert m is not None
            assert m.status == "failed"  # Verify startup cleanup worked too!
            m.status = "analyzing"
            db.commit()

        # Unauthenticated PATCH -> 401
        r_unauth = client.patch(f"/api/v1/meals/{meal_id}", json={"notes": "no token"})
        assert r_unauth.status_code == 401

        # Metadata-only PATCH keeps status='analyzing' and never runs Gemini
        r_meta = client.patch(
            f"/api/v1/meals/{meal_id}",
            headers=alice_headers,
            json={"mealType": "dinner", "notes": "edited note"},
        )
        assert r_meta.status_code == 200
        assert r_meta.json()["status"] == "analyzing"
        assert r_meta.json()["mealType"] == "dinner"
        assert r_meta.json()["notes"] == "edited note"
        assert analyzer_calls == 0

        # Invalid fiber > carbs -> 422
        r_bad = client.patch(
            f"/api/v1/meals/{meal_id}",
            headers=alice_headers,
            json={"carbsG": 20.0, "fiberG": 25.0},
        )
        assert r_bad.status_code == 422
        assert r_bad.json()["error"]["code"] == "invalid_nutrients"

        # Manual nutrition PATCH marks status='done' and never runs Gemini
        r_edit = client.patch(
            f"/api/v1/meals/{meal_id}",
            headers=alice_headers,
            json={
                "foods": "Homemade oat bowl",
                "caloriesKcal": 410.0,
                "carbsG": 50.0,
                "proteinG": 20.0,
                "fatG": 12.0,
                "fiberG": 8.0,
            },
        )
        assert r_edit.status_code == 200
        body = r_edit.json()
        assert body["status"] == "done"
        assert body["foods"] == "Homemade oat bowl"
        assert body["caloriesKcal"] == 410.0
        assert analyzer_calls == 0

        # Subsequent PATCH reducing carbs below stored fiber -> 422 against merged DB values
        r_merged_bad = client.patch(
            f"/api/v1/meals/{meal_id}",
            headers=alice_headers,
            json={"carbsG": 5.0},
        )
        assert r_merged_bad.status_code == 422
        assert r_merged_bad.json()["error"]["code"] == "invalid_nutrients"

        # Cross-user PATCH -> 404
        r_cross = client.patch(
            f"/api/v1/meals/{meal_id}",
            headers=bob_headers,
            json={"notes": "hijack"},
        )
        assert r_cross.status_code == 404

        # Old /users/{handle}/meals/{id} PATCH and /retry endpoints do not exist -> 404
        assert client.patch(f"/api/v1/users/alice/meals/{meal_id}", json={}).status_code == 404
        assert (
            client.post(f"/api/v1/meals/{meal_id}/retry", headers=alice_headers).status_code == 404
        )
        assert client.post(f"/api/v1/users/alice/meals/{meal_id}/retry").status_code == 404

    # Running background analysis after manual edit stops immediately without calling Gemini
    asyncio.run(run_meal_analysis(meal_id, session_factory, settings, slow_analyzer))
    assert analyzer_calls == 0
    saved = _load_meal(db_url, meal_id)
    assert saved is not None
    assert saved.foods == "Homemade oat bowl"
    assert saved.calories_kcal == Decimal("410.0")

    # Even if manual edit happens *during* analyzer execution, background write MUST NOT overwrite!
    with session_factory() as db:
        m = db.get(Meal, meal_id)
        assert m is not None
        m.status = "analyzing"
        db.commit()

    def racing_analyzer(
        _img: bytes, _meal_type: str, _notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        with session_factory() as db_inner:
            m_inner = db_inner.get(Meal, meal_id)
            assert m_inner is not None
            m_inner.status = "done"
            m_inner.foods = "Manual mid-flight edit"
            m_inner.calories_kcal = Decimal("300.0")
            db_inner.commit()
        return NutritionResult(
            foods="Stale AI result",
            calories_kcal=Decimal("999.0"),
            carbs_g=Decimal("99.0"),
            protein_g=Decimal("99.0"),
            fat_g=Decimal("99.0"),
            fiber_g=Decimal("9.0"),
        )

    asyncio.run(run_meal_analysis(meal_id, session_factory, settings, racing_analyzer))
    final_meal = _load_meal(db_url, meal_id)
    assert final_meal is not None
    assert final_meal.foods == "Manual mid-flight edit"
    assert final_meal.calories_kcal == Decimal("300.0")
    engine.dispose()


def test_delete_meal_removes_row_and_photo(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
    photo_dir: Path,
) -> None:
    alice = seed_user("alice", "UTC")
    bob = seed_user("bob", "UTC")
    app = app_factory(sync_background=True)

    with TestClient(app) as client:
        alice_web_token = client.post("/api/v1/users/alice/token").json()["accessToken"]
        resp = client.post(
            "/api/v1/meals",
            headers={"Authorization": f"Bearer {alice_web_token}"},
            files={"photo": ("meal.jpg", make_test_image(1200, 900), "image/jpeg")},
            data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
        )
        assert resp.status_code == 202
        meal_id = resp.json()["mealId"]
        photo_file = get_photo_path(photo_dir, UUID(meal_id))
        assert photo_file.is_file()

        # Unauthenticated delete -> 401
        assert client.delete(f"/api/v1/meals/{meal_id}").status_code == 401
        assert photo_file.is_file()

        # Cross-user delete -> 404
        assert (
            client.delete(
                f"/api/v1/meals/{meal_id}",
                headers={"Authorization": f"Bearer {bob.token}"},
            ).status_code
            == 404
        )
        assert photo_file.is_file()

        # Legacy path removed -> 404
        assert client.delete(f"/api/v1/users/alice/meals/{meal_id}").status_code == 404

        # Owner delete (permanent shortcut token) -> 204, DB row & photo file removed
        r_del = client.delete(
            f"/api/v1/meals/{meal_id}",
            headers={"Authorization": f"Bearer {alice.token}"},
        )
        assert r_del.status_code == 204
        assert _load_meal(db_url, meal_id) is None
        assert not photo_file.exists()
        assert client.get(f"/api/v1/meals/{meal_id}/photo").status_code == 404


def test_startup_cleanup_marks_analyzing_as_failed_only(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
) -> None:
    user = seed_user("alice", "UTC")
    engine = create_db_engine(db_url)
    with create_session_factory(engine)() as db:
        m_analyzing = Meal(
            user_id=user.id,
            captured_at=datetime(2026, 12, 19, 8, 0, tzinfo=UTC),
            meal_type="breakfast",
            status="analyzing",
        )
        m_done = Meal(
            user_id=user.id,
            captured_at=datetime(2026, 12, 19, 12, 0, tzinfo=UTC),
            meal_type="lunch",
            status="done",
            foods="Salad",
            calories_kcal=Decimal("320.0"),
        )
        db.add_all([m_analyzing, m_done])
        db.commit()
        analyzing_id = m_analyzing.id
        done_id = m_done.id
    engine.dispose()

    app = app_factory()
    with TestClient(app):
        pass

    assert _load_meal(db_url, analyzing_id).status == "failed"  # type: ignore[union-attr]
    assert _load_meal(db_url, done_id).status == "done"  # type: ignore[union-attr]


def test_gemini_validation_and_response_parsing() -> None:
    # Unrecognized photo -> None nutrients
    res = validate_analysis({"recognized": False, "foods": "Empty table", "totals": None})
    assert res.foods == "Empty table"
    assert res.calories_kcal is None

    # Thought part ignored, JSON parsed cleanly
    parsed = _parse_response(
        {
            "candidates": [
                {
                    "finishReason": "STOP",
                    "content": {
                        "parts": [
                            {"text": "internal thought", "thought": True},
                            {
                                "text": (
                                    '{"recognized": true, "foods": "Ramen", "totals": '
                                    '{"calories_kcal": 650.24, "carbs_g": 70, "protein_g": 28.55, '
                                    '"fat_g": 22.1, "fiber_g": 4.2}}'
                                )
                            },
                        ]
                    },
                }
            ]
        }
    )
    assert parsed.foods == "Ramen"
    assert parsed.calories_kcal == Decimal("650.2")
    assert parsed.protein_g == Decimal("28.6")

    # Fiber > carbs rejected
    try:
        validate_analysis(
            {
                "recognized": True,
                "foods": "Bad",
                "totals": {
                    "calories_kcal": 100,
                    "carbs_g": 10,
                    "protein_g": 5,
                    "fat_g": 2,
                    "fiber_g": 12,
                },
            }
        )
    except AnalysisError as exc:
        assert exc.code == "gemini_schema_invalid"
    else:
        raise AssertionError("Expected AnalysisError when fiber > carbs")


def test_reanalyze_with_updated_notes_and_foods(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
    photo_dir: Path,
) -> None:
    user = seed_user("alice", "Asia/Taipei")
    seen_calls: list[tuple[str, str | None]] = []

    def recording_analyzer(
        _img: bytes, meal_type: str, notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        seen_calls.append((meal_type, notes))
        if notes and "tofu" in notes:
            return NutritionResult(
                foods="Steamed tofu and broccoli bowl (updated)",
                calories_kcal=Decimal("340.5"),
                carbs_g=Decimal("28.0"),
                protein_g=Decimal("26.5"),
                fat_g=Decimal("12.0"),
                fiber_g=Decimal("7.5"),
            )
        if notes and "boiled eggs" in notes:
            return NutritionResult(
                foods="Two boiled eggs and black coffee",
                calories_kcal=Decimal("160.0"),
                carbs_g=Decimal("1.5"),
                protein_g=Decimal("13.0"),
                fat_g=Decimal("11.0"),
                fiber_g=Decimal("0.0"),
            )
        if notes and "trigger_fail" in notes:
            raise AnalysisError("gemini_http_503")
        return NutritionResult(
            foods="Initial chicken bowl",
            calories_kcal=Decimal("610.0"),
            carbs_g=Decimal("68.0"),
            protein_g=Decimal("42.0"),
            fat_g=Decimal("18.0"),
            fiber_g=Decimal("4.0"),
        )

    settings = Settings(
        database_url=db_url,
        photo_dir=photo_dir,
        gemini_mode="live",
        gemini_retry_delay_seconds=0.0,
        gemini_max_retries=1,
    )
    app = app_factory(settings=settings, analyzer=recording_analyzer, sync_background=True)

    with TestClient(app) as client:
        web_token = client.post("/api/v1/users/alice/token").json()["accessToken"]
        headers = {"Authorization": f"Bearer {web_token}"}

        r_up = client.post(
            "/api/v1/meals",
            headers=headers,
            files={"photo": ("meal.jpg", make_test_image(1200, 900), "image/jpeg")},
            data={
                "capturedAt": "2026-12-19T12:00:00+08:00",
                "mealType": "lunch",
                "notes": "initial note",
            },
        )
        assert r_up.status_code == 202
        meal_id = r_up.json()["mealId"]

        # 1. Re-analyze with updated notes, mealType, and capturedAt
        r_notes = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=headers,
            json={
                "capturedAt": "2026-12-19T18:30:00+08:00",
                "mealType": "dinner",
                "notes": "  actually tofu, half sauce  ",
            },
        )
        assert r_notes.status_code == 202
        body = r_notes.json()
        assert body["status"] == "analyzing"
        assert body["mealType"] == "dinner"
        assert body["notes"] == "actually tofu, half sauce"
        # Existing nutrition numbers stay intact while analyzing
        assert body["caloriesKcal"] == 610.0
        assert body["carbsG"] == 68.0
        assert body["proteinG"] == 42.0
        assert body["fatG"] == 18.0
        assert body["fiberG"] == 4.0

        # Background task ran synchronously: verify analyzer args and updated DB row
        assert seen_calls[-1] == ("dinner", "actually tofu, half sauce")
        meal = _load_meal(db_url, meal_id)
        assert meal is not None
        assert meal.status == "done"
        assert meal.meal_type == "dinner"
        assert meal.notes == "actually tofu, half sauce"
        assert meal.captured_at.replace(tzinfo=UTC) == datetime(2026, 12, 19, 10, 30, tzinfo=UTC)
        assert meal.foods == "Steamed tofu and broccoli bowl (updated)"
        assert meal.calories_kcal == Decimal("340.5")
        assert meal.carbs_g == Decimal("28.0")
        assert meal.protein_g == Decimal("26.5")
        assert meal.fat_g == Decimal("12.0")
        assert meal.fiber_g == Decimal("7.5")

        # 2. Re-analyze with updated foods (preserving existing notes in DB cleanly)
        r_foods = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=headers,
            json={"notes": "light breakfast", "foods": "  2 boiled eggs and black coffee  "},
        )
        assert r_foods.status_code == 202
        body_foods = r_foods.json()
        assert body_foods["status"] == "analyzing"
        assert body_foods["notes"] == "light breakfast"
        assert body_foods["foods"] == "2 boiled eggs and black coffee"
        assert body_foods["caloriesKcal"] == 340.5

        assert seen_calls[-1] == (
            "dinner",
            "Notes: light breakfast\nUpdated foods description: 2 boiled eggs and black coffee",
        )
        meal_after_foods = _load_meal(db_url, meal_id)
        assert meal_after_foods is not None
        assert meal_after_foods.status == "done"
        assert meal_after_foods.notes == "light breakfast"
        assert meal_after_foods.foods == "Two boiled eggs and black coffee"
        assert meal_after_foods.calories_kcal == Decimal("160.0")
        assert meal_after_foods.carbs_g == Decimal("1.5")
        assert meal_after_foods.protein_g == Decimal("13.0")
        assert meal_after_foods.fat_g == Decimal("11.0")
        assert meal_after_foods.fiber_g == Decimal("0.0")

        # 3. Re-analyze with foods only and cleared notes -> notes becomes None, foods_hint passed
        r_foods_only = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=headers,
            json={"notes": "   ", "foods": "2 boiled eggs"},
        )
        assert r_foods_only.status_code == 202
        assert r_foods_only.json()["notes"] is None
        assert seen_calls[-1] == ("dinner", "Updated foods description: 2 boiled eggs")

        # 4. Failed re-analyze preserves prior nutrition numbers instead of wiping them
        r_fail = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=headers,
            json={"notes": "trigger_fail"},
        )
        assert r_fail.status_code == 202
        failed_meal = _load_meal(db_url, meal_id)
        assert failed_meal is not None
        assert failed_meal.status == "failed"
        assert failed_meal.calories_kcal == Decimal("160.0")
        assert failed_meal.protein_g == Decimal("13.0")

    # Fake mode also cleanly formats composed notes + foods hint
    fake_app = app_factory(sync_background=True)
    with TestClient(fake_app) as client:
        fake_headers = {"Authorization": f"Bearer {user.token}"}
        r_fake_re = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=fake_headers,
            json={"notes": "no sugar", "foods": "oat latte"},
        )
        assert r_fake_re.status_code == 202
        fake_meal = _load_meal(db_url, meal_id)
        assert fake_meal is not None
        assert fake_meal.status == "done"
        assert fake_meal.foods is not None
        assert "no sugar" in fake_meal.foods
        assert "oat latte" in fake_meal.foods
        assert "\n" not in fake_meal.foods


def test_reanalyze_empty_body_for_done_and_failed_meals(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
    photo_dir: Path,
) -> None:
    user = seed_user("alice", "UTC")
    should_fail = True
    seen_notes: list[str | None] = []

    def toggle_analyzer(
        _img: bytes, _meal_type: str, notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        seen_notes.append(notes)
        if should_fail:
            raise AnalysisError("gemini_network_error")
        return NutritionResult(
            foods=f"Recovered estimate ({len(seen_notes)})",
            calories_kcal=Decimal("450.0"),
            carbs_g=Decimal("40.0"),
            protein_g=Decimal("32.0"),
            fat_g=Decimal("16.0"),
            fiber_g=Decimal("5.5"),
        )

    settings = Settings(
        database_url=db_url,
        photo_dir=photo_dir,
        gemini_mode="live",
        gemini_retry_delay_seconds=0.0,
        gemini_max_retries=0,
    )
    app = app_factory(settings=settings, analyzer=toggle_analyzer, sync_background=True)
    headers = {"Authorization": f"Bearer {user.token}"}

    with TestClient(app) as client:
        # Initial upload fails -> status='failed'
        r_up = client.post(
            "/api/v1/meals",
            headers=headers,
            files={"photo": ("meal.jpg", make_test_image(1200, 900), "image/jpeg")},
            data={
                "capturedAt": "2026-12-19T12:00:00Z",
                "mealType": "lunch",
                "notes": "spicy broth",
            },
        )
        assert r_up.status_code == 202
        meal_id = r_up.json()["mealId"]
        meal_failed = _load_meal(db_url, meal_id)
        assert meal_failed is not None
        assert meal_failed.status == "failed"

        # Re-analyze failed meal with completely empty body (no JSON payload) -> succeeds
        should_fail = False
        r_retry_empty = client.post(f"/api/v1/meals/{meal_id}/reanalyze", headers=headers)
        assert r_retry_empty.status_code == 202
        assert r_retry_empty.json()["status"] == "analyzing"
        meal_done = _load_meal(db_url, meal_id)
        assert meal_done is not None
        assert meal_done.status == "done"
        assert meal_done.foods == "Recovered estimate (2)"
        assert meal_done.calories_kcal == Decimal("450.0")
        assert seen_notes[-1] == "spicy broth"

        # Re-analyze done meal with {} -> succeeds and does not inject prior AI foods as foods_hint
        r_done_obj = client.post(f"/api/v1/meals/{meal_id}/reanalyze", headers=headers, json={})
        assert r_done_obj.status_code == 202
        assert r_done_obj.json()["status"] == "analyzing"
        assert r_done_obj.json()["caloriesKcal"] == 450.0
        meal_re = _load_meal(db_url, meal_id)
        assert meal_re is not None
        assert meal_re.status == "done"
        assert meal_re.foods == "Recovered estimate (3)"
        assert seen_notes[-1] == "spicy broth"

        # Re-analyze with blank foods string clears foods and does not send foods_hint
        r_blank_foods = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=headers,
            json={"foods": "   "},
        )
        assert r_blank_foods.status_code == 202
        assert r_blank_foods.json()["foods"] is None
        assert seen_notes[-1] == "spicy broth"


def test_reanalyze_auth_not_found_and_validation_errors(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    photo_dir: Path,
) -> None:
    alice = seed_user("alice", "UTC")
    bob = seed_user("bob", "UTC")
    app = app_factory(sync_background=True)

    with TestClient(app) as client:
        alice_headers = {"Authorization": f"Bearer {alice.token}"}
        bob_headers = {"Authorization": f"Bearer {bob.token}"}

        r_up = client.post(
            "/api/v1/meals",
            headers=alice_headers,
            files={"photo": ("meal.jpg", make_test_image(1200, 900), "image/jpeg")},
            data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
        )
        assert r_up.status_code == 202
        meal_id = r_up.json()["mealId"]

        # Auth failures -> 401
        r_missing = client.post(f"/api/v1/meals/{meal_id}/reanalyze", json={})
        assert r_missing.status_code == 401
        assert r_missing.json()["error"]["code"] == "missing_token"

        r_bad_tok = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers={"Authorization": "Bearer not-a-token"},
            json={},
        )
        assert r_bad_tok.status_code == 401
        assert r_bad_tok.json()["error"]["code"] == "invalid_token"

        # Missing meal & cross-user meal -> 404 meal_not_found
        r_unknown = client.post(f"/api/v1/meals/{uuid4()}/reanalyze", headers=alice_headers)
        assert r_unknown.status_code == 404
        assert r_unknown.json()["error"]["code"] == "meal_not_found"

        r_cross = client.post(f"/api/v1/meals/{meal_id}/reanalyze", headers=bob_headers)
        assert r_cross.status_code == 404
        assert r_cross.json()["error"]["code"] == "meal_not_found"

        # Null validation errors -> 422
        r_null_dt = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=alice_headers,
            json={"capturedAt": None},
        )
        assert r_null_dt.status_code == 422
        assert r_null_dt.json()["error"]["code"] == "invalid_datetime"

        r_null_mt = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=alice_headers,
            json={"mealType": None},
        )
        assert r_null_mt.status_code == 422
        assert r_null_mt.json()["error"]["code"] == "invalid_meal_type"

        # Missing photo file on disk -> 404 photo_not_found
        get_photo_path(photo_dir, UUID(meal_id)).unlink()
        r_no_photo = client.post(f"/api/v1/meals/{meal_id}/reanalyze", headers=alice_headers)
        assert r_no_photo.status_code == 404
        assert r_no_photo.json()["error"]["code"] == "photo_not_found"


def test_reanalyze_stale_task_and_manual_edit_overwrite_protection(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
    photo_dir: Path,
) -> None:
    assert "authoritative" in SYSTEM_PROMPT.lower()
    user = seed_user("alice", "UTC")
    headers = {"Authorization": f"Bearer {user.token}"}

    # 1. Real async task concurrency: gen 1 is in flight when reanalyze starts gen 2.
    # Even if gen 1 completes while gen 2 is still analyzing, gen 1 must not overwrite DB.
    gen1_started = threading.Event()
    gen1_release = threading.Event()
    gen1_done = threading.Event()
    gen2_started = threading.Event()
    gen2_release = threading.Event()
    gen2_done = threading.Event()

    def racing_async_analyzer(
        _img: bytes, _meal_type: str, notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        if notes == "gen1":
            gen1_started.set()
            assert gen1_release.wait(timeout=5)
            gen1_done.set()
            return NutritionResult(
                foods="Stale gen1 result",
                calories_kcal=Decimal("999.0"),
                carbs_g=Decimal("99.0"),
                protein_g=Decimal("99.0"),
                fat_g=Decimal("99.0"),
                fiber_g=Decimal("9.0"),
            )
        gen2_started.set()
        assert gen2_release.wait(timeout=5)
        gen2_done.set()
        return NutritionResult(
            foods="Fresh gen2 tofu result",
            calories_kcal=Decimal("320.0"),
            carbs_g=Decimal("25.0"),
            protein_g=Decimal("28.0"),
            fat_g=Decimal("11.0"),
            fiber_g=Decimal("6.0"),
        )

    settings = Settings(
        database_url=db_url,
        photo_dir=photo_dir,
        gemini_mode="live",
        gemini_retry_delay_seconds=0.0,
        gemini_max_retries=0,
    )
    app = app_factory(settings=settings, analyzer=racing_async_analyzer, sync_background=False)

    with TestClient(app) as client:
        r_up = client.post(
            "/api/v1/meals",
            headers=headers,
            files={"photo": ("meal.jpg", make_test_image(1200, 900), "image/jpeg")},
            data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch", "notes": "gen1"},
        )
        assert r_up.status_code == 202
        meal_id = r_up.json()["mealId"]
        assert gen1_started.wait(timeout=5)

        # Trigger re-analyze while gen 1 is in flight -> cancels gen 1 & bumps generation
        r_re = client.post(
            f"/api/v1/meals/{meal_id}/reanalyze",
            headers=headers,
            json={"notes": "gen2 tofu"},
        )
        assert r_re.status_code == 202
        assert r_re.json()["status"] == "analyzing"
        assert gen2_started.wait(timeout=5)

        # Let gen 1 finish while gen 2 is still running (meal.status == 'analyzing')
        gen1_release.set()
        assert gen1_done.wait(timeout=5)
        time.sleep(0.05)

        mid_meal = _load_meal(db_url, meal_id)
        assert mid_meal is not None
        assert mid_meal.status == "analyzing"
        assert mid_meal.foods != "Stale gen1 result"

        # Now let gen 2 finish
        gen2_release.set()
        assert gen2_done.wait(timeout=5)
        for _ in range(50):
            final_meal = _load_meal(db_url, meal_id)
            if final_meal is not None and final_meal.status == "done":
                break
            time.sleep(0.02)

        final_meal = _load_meal(db_url, meal_id)
        assert final_meal is not None
        assert final_meal.status == "done"
        assert final_meal.foods == "Fresh gen2 tofu result"
        assert final_meal.calories_kcal == Decimal("320.0")

    # 2. Stale generation check directly in run_meal_analysis prevents both 'done' and 'failed'
    engine = create_db_engine(db_url)
    session_factory = create_session_factory(engine)
    uid = UUID(meal_id)
    with session_factory() as db:
        m = db.get(Meal, uid)
        assert m is not None
        m.status = "analyzing"
        db.commit()

    generations: dict[UUID, int] = {uid: 1}

    def stale_success_analyzer(
        _img: bytes, _meal_type: str, _notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        generations[uid] = 2  # Superseded mid-flight
        return NutritionResult(
            foods="Must not overwrite",
            calories_kcal=Decimal("888.0"),
            carbs_g=Decimal("88.0"),
            protein_g=Decimal("88.0"),
            fat_g=Decimal("88.0"),
            fiber_g=Decimal("8.0"),
        )

    asyncio.run(
        run_meal_analysis(
            uid,
            session_factory,
            settings,
            stale_success_analyzer,
            generation=1,
            generations=generations,
        )
    )
    m_after_stale_ok = _load_meal(db_url, uid)
    assert m_after_stale_ok is not None
    assert m_after_stale_ok.status == "analyzing"
    assert m_after_stale_ok.foods == "Fresh gen2 tofu result"

    def stale_fail_analyzer(
        _img: bytes, _meal_type: str, _notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        generations[uid] = 3  # Superseded mid-flight before failure is recorded
        raise AnalysisError("gemini_http_500")

    asyncio.run(
        run_meal_analysis(
            uid,
            session_factory,
            settings,
            stale_fail_analyzer,
            generation=2,
            generations=generations,
        )
    )
    m_after_stale_fail = _load_meal(db_url, uid)
    assert m_after_stale_fail is not None
    assert m_after_stale_fail.status == "analyzing"

    # 3. Manual PATCH during re-analyze still wins and is never overwritten
    def manual_race_analyzer(
        _img: bytes, _meal_type: str, _notes: str | None, _cfg: Settings
    ) -> NutritionResult:
        with session_factory() as db_inner:
            m_inner = db_inner.get(Meal, uid)
            assert m_inner is not None
            m_inner.status = "done"
            m_inner.foods = "Manual override during reanalyze"
            m_inner.calories_kcal = Decimal("250.0")
            db_inner.commit()
        return NutritionResult(
            foods="Late reanalyze result",
            calories_kcal=Decimal("777.0"),
            carbs_g=Decimal("77.0"),
            protein_g=Decimal("77.0"),
            fat_g=Decimal("77.0"),
            fiber_g=Decimal("7.0"),
        )

    asyncio.run(
        run_meal_analysis(
            uid,
            session_factory,
            settings,
            manual_race_analyzer,
            foods_hint="hint",
            generation=3,
            generations=generations,
        )
    )
    m_manual = _load_meal(db_url, uid)
    assert m_manual is not None
    assert m_manual.status == "done"
    assert m_manual.foods == "Manual override during reanalyze"
    assert m_manual.calories_kcal == Decimal("250.0")
    engine.dispose()
