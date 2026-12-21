import asyncio
import io
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from uuid import UUID

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from app.config import Settings
from app.db import create_db_engine, create_session_factory
from app.gemini import (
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
