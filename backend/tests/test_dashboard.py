from collections.abc import Callable
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from app.db import create_db_engine, create_session_factory
from app.models import Meal
from tests.conftest import SeededUser


def _insert_meal(
    db_url: str,
    user_id: UUID,
    *,
    captured_at: datetime,
    meal_type: str = "lunch",
    status: str = "done",
    foods: str | None = None,
    calories_kcal: Decimal | None = None,
    carbs_g: Decimal | None = None,
    protein_g: Decimal | None = None,
    fat_g: Decimal | None = None,
    fiber_g: Decimal | None = None,
) -> UUID:
    engine = create_db_engine(db_url)
    try:
        with create_session_factory(engine)() as db:
            meal = Meal(
                user_id=user_id,
                captured_at=captured_at,
                meal_type=meal_type,
                status=status,
                foods=foods,
                calories_kcal=calories_kcal,
                carbs_g=carbs_g,
                protein_g=protein_g,
                fat_g=fat_g,
                fiber_g=fiber_g,
            )
            db.add(meal)
            db.commit()
            return meal.id
    finally:
        engine.dispose()


def test_dashboard_timezone_boundaries_and_selected_date_30_day_window(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
) -> None:
    # Asia/Taipei is UTC+8.
    user = seed_user("alice", "Asia/Taipei")

    # Set goals
    r_goals = client.put(
        "/api/v1/goals",
        headers={"Authorization": f"Bearer {user.token}"},
        json={"caloriesKcal": 2000, "proteinG": 100},
    )
    assert r_goals.status_code == 200

    # 2026-12-18 15:59 UTC == 2026-12-18 23:59+08:00 (Dec 18 local)
    dec18_id = _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 18, 15, 59, tzinfo=UTC),
        meal_type="late_snack",
        foods="Midnight snack Dec 18",
        calories_kcal=Decimal("300.0"),
        carbs_g=Decimal("40.0"),
        protein_g=Decimal("10.0"),
        fat_g=Decimal("8.0"),
        fiber_g=Decimal("2.0"),
    )
    # 2026-12-18 16:05 UTC == 2026-12-19 00:05+08:00 (Dec 19 local)
    dec19_early_id = _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 18, 16, 5, tzinfo=UTC),
        meal_type="late_snack",
        foods="Early morning Dec 19",
        calories_kcal=Decimal("500.0"),
        carbs_g=Decimal("50.0"),
        protein_g=Decimal("30.0"),
        fat_g=Decimal("15.0"),
        fiber_g=Decimal("5.0"),
    )
    # 2026-12-19 15:50 UTC == 2026-12-19 23:50+08:00 (still Dec 19 local)
    dec19_late_id = _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 19, 15, 50, tzinfo=UTC),
        meal_type="dinner",
        foods="Dinner Dec 19",
        calories_kcal=Decimal("1800.0"),
        carbs_g=Decimal("150.0"),
        protein_g=Decimal("90.0"),
        fat_g=Decimal("60.0"),
        fiber_g=Decimal("15.0"),
    )
    # 30 days before Dec 19 (Nov 19) -> outside [Nov 20, Dec 19] window
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 11, 19, 4, 0, tzinfo=UTC),
        foods="Outside older bound",
        calories_kcal=Decimal("700.0"),
    )
    # Exact start of 30-day window (Nov 20) -> included in [Nov 20, Dec 19]
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 11, 20, 4, 0, tzinfo=UTC),
        foods="Start of 30-day window",
        calories_kcal=Decimal("450.0"),
    )
    # After Dec 19 (Dec 20) -> outside [Nov 20, Dec 19] window
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 20, 4, 0, tzinfo=UTC),
        foods="Future meal Dec 20",
        calories_kcal=Decimal("900.0"),
    )

    resp = client.get("/api/v1/users/alice/dashboard?date=2026-12-19")
    assert resp.status_code == 200
    data = resp.json()

    assert data["user"] == {"handle": "alice", "timezone": "Asia/Taipei"}
    assert isinstance(data["accessToken"], str)
    assert data["accessToken"].startswith("web.")
    assert data["date"] == "2026-12-19"
    assert [m["id"] for m in data["meals"]] == [str(dec19_early_id), str(dec19_late_id)]

    # Summary checks (including >100% progress!)
    summary = data["summary"]
    assert summary["mealCount"] == 2
    assert summary["analyzingCount"] == 0
    assert summary["failedCount"] == 0
    assert summary["caloriesKcal"] == {
        "total": 2300.0,
        "knownCount": 2,
        "missingCount": 0,
        "target": 2000.0,
        "percent": 115.0,
    }
    assert summary["proteinG"]["total"] == 120.0
    assert summary["proteinG"]["percent"] == 120.0
    assert summary["carbsG"]["target"] is None
    assert summary["carbsG"]["percent"] is None

    # 30-day trend window ALWAYS ends on selected date inclusive: [2026-11-20, 2026-12-19]
    trend = data["trend"]
    assert trend["startDate"] == "2026-11-20"
    assert trend["endDate"] == "2026-12-19"
    assert trend["targetCaloriesKcal"] == 2000.0
    assert len(trend["points"]) == 30
    assert trend["points"][0]["date"] == "2026-11-20"
    assert trend["points"][0]["caloriesKcal"] == 450.0
    assert trend["points"][-2] == {
        "date": "2026-12-18",
        "caloriesKcal": 300.0,
        "mealCount": 1,
        "missingCount": 0,
    }
    assert trend["points"][-1] == {
        "date": "2026-12-19",
        "caloriesKcal": 2300.0,
        "mealCount": 2,
        "missingCount": 0,
    }
    assert trend["recordedDays"] == 3  # Nov 20, Dec 18, Dec 19

    # Selecting Dec 18 shifts the 30-day window to [2026-11-19, 2026-12-18]
    r_prev = client.get("/api/v1/users/alice/dashboard?date=2026-12-18")
    assert r_prev.status_code == 200
    prev = r_prev.json()
    assert [m["id"] for m in prev["meals"]] == [str(dec18_id)]
    assert prev["trend"]["startDate"] == "2026-11-19"
    assert prev["trend"]["endDate"] == "2026-12-18"
    assert prev["trend"]["points"][0]["caloriesKcal"] == 700.0
    assert prev["trend"]["recordedDays"] == 3  # Nov 19, Nov 20, Dec 18


def test_dashboard_unknown_vs_zero_and_latest_body_bmi(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
) -> None:
    user = seed_user("alice", "UTC")
    headers = {"Authorization": f"Bearer {user.token}"}
    r_goal = client.put("/api/v1/goals", headers=headers, json={"caloriesKcal": 1800})
    assert r_goal.status_code == 200

    # Day 1 (Dec 10): completely empty -> null totals
    # Day 2 (Dec 11): only unknown/failed/analyzing meals -> total=None, missingCount=2
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 11, 8, 0, tzinfo=UTC),
        status="failed",
        calories_kcal=None,
    )
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 11, 12, 0, tzinfo=UTC),
        status="analyzing",
        calories_kcal=None,
    )
    # Day 3 (Dec 12): known zero-calorie drink -> total=0.0, percent=0.0, counted as recorded day
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 12, 9, 0, tzinfo=UTC),
        meal_type="drink",
        status="done",
        foods="Black coffee",
        calories_kcal=Decimal("0.0"),
        carbs_g=Decimal("0.0"),
        protein_g=Decimal("0.0"),
        fat_g=Decimal("0.0"),
        fiber_g=Decimal("0.0"),
    )

    # Record two body measurements -> latestBody returns newest with computed BMI
    assert (
        client.post(
            "/api/v1/body-measurements",
            headers=headers,
            json={"measuredAt": "2026-12-01T08:00:00Z", "weightKg": 75.0, "heightCm": 180.0},
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/v1/body-measurements",
            headers=headers,
            json={
                "measuredAt": "2026-12-12T08:00:00Z",
                "weightKg": 72.0,
                "heightCm": 180.0,
                "bodyFatPct": 15.0,
            },
        ).status_code
        == 201
    )

    # Empty day (Dec 10)
    d_empty = client.get("/api/v1/users/alice/dashboard?date=2026-12-10").json()
    assert d_empty["summary"]["mealCount"] == 0
    assert d_empty["summary"]["caloriesKcal"] == {
        "total": None,
        "knownCount": 0,
        "missingCount": 0,
        "target": 1800.0,
        "percent": None,
    }
    assert d_empty["latestBody"]["weightKg"] == 72.0
    assert d_empty["latestBody"]["heightCm"] == 180.0
    assert d_empty["latestBody"]["bmi"] == round(72.0 / (1.8**2), 1)

    # Unknown-only day (Dec 11)
    d_unknown = client.get("/api/v1/users/alice/dashboard?date=2026-12-11").json()
    assert d_unknown["summary"]["mealCount"] == 2
    assert d_unknown["summary"]["analyzingCount"] == 1
    assert d_unknown["summary"]["failedCount"] == 1
    assert d_unknown["summary"]["caloriesKcal"] == {
        "total": None,
        "knownCount": 0,
        "missingCount": 2,
        "target": 1800.0,
        "percent": None,
    }
    assert d_unknown["trend"]["recordedDays"] == 0
    assert d_unknown["trend"]["points"][-1] == {
        "date": "2026-12-11",
        "caloriesKcal": None,
        "mealCount": 2,
        "missingCount": 2,
    }

    # Known zero day (Dec 12)
    d_zero = client.get("/api/v1/users/alice/dashboard?date=2026-12-12").json()
    assert d_zero["summary"]["caloriesKcal"] == {
        "total": 0.0,
        "knownCount": 1,
        "missingCount": 0,
        "target": 1800.0,
        "percent": 0.0,
    }
    assert d_zero["trend"]["recordedDays"] == 1
    assert d_zero["trend"]["points"][-1] == {
        "date": "2026-12-12",
        "caloriesKcal": 0.0,
        "mealCount": 1,
        "missingCount": 0,
    }


def test_dashboard_defaults_and_errors(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    seed_user("alice", "UTC")

    # Omitting date defaults to user's local today and returns a valid web. accessToken
    r_default = client.get("/api/v1/users/alice/dashboard")
    assert r_default.status_code == 200
    body = r_default.json()
    assert body["date"] == body["today"]
    assert body["latestBody"] is None
    assert body["accessToken"].startswith("web.")

    # POST /users/{handle}/token issues a usable web. token and 404s for unknown handle
    r_tok = client.post("/api/v1/users/alice/token")
    assert r_tok.status_code == 200
    tok = r_tok.json()["accessToken"]
    assert tok.startswith("web.")
    assert (
        client.put(
            "/api/v1/goals",
            headers={"Authorization": f"Bearer {tok}"},
            json={"caloriesKcal": 2100},
        ).status_code
        == 200
    )

    r_tok_ghost = client.post("/api/v1/users/ghost/token")
    assert r_tok_ghost.status_code == 404
    assert r_tok_ghost.json()["error"]["code"] == "user_not_found"

    # Invalid date formats -> 422
    for bad in ("20261219", "not-a-date", "2026-13-01"):
        r_bad = client.get(f"/api/v1/users/alice/dashboard?date={bad}")
        assert r_bad.status_code == 422
        assert r_bad.json()["error"]["code"] == "invalid_date"

    # Unknown user -> 404
    r_ghost = client.get("/api/v1/users/ghost/dashboard")
    assert r_ghost.status_code == 404
    assert r_ghost.json()["error"]["code"] == "user_not_found"


def test_trend_endpoint_default_window_in_user_timezone(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
) -> None:
    tz_name = "Asia/Taipei"
    tz = ZoneInfo(tz_name)
    user = seed_user("alice", tz_name)

    today_before = datetime.now(tz).date()
    r_empty = client.get("/api/v1/users/alice/trend")
    today_after = datetime.now(tz).date()

    assert r_empty.status_code == 200
    data = r_empty.json()
    end_day = date.fromisoformat(data["endDate"])
    assert today_before <= end_day <= today_after
    assert data["startDate"] == (end_day - timedelta(days=29)).isoformat()
    assert data["recordedDays"] == 0
    assert data["targetCaloriesKcal"] is None
    assert len(data["points"]) == 30
    assert data["points"][0]["date"] == data["startDate"]
    assert data["points"][-1] == {
        "date": data["endDate"],
        "caloriesKcal": None,
        "mealCount": 0,
        "missingCount": 0,
    }

    # Add a meal on end_day in user's local timezone and set a calorie target
    r_goal = client.put(
        "/api/v1/goals",
        headers={"Authorization": f"Bearer {user.token}"},
        json={"caloriesKcal": 1950},
    )
    assert r_goal.status_code == 200

    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime.combine(end_day, time(12, 0), tzinfo=tz).astimezone(UTC),
        foods="Lunch today",
        calories_kcal=Decimal("640.5"),
    )

    r_populated = client.get("/api/v1/users/alice/trend")
    assert r_populated.status_code == 200
    pop = r_populated.json()
    assert pop["targetCaloriesKcal"] == 1950.0
    assert pop["recordedDays"] == 1
    by_date = {p["date"]: p for p in pop["points"]}
    assert by_date[end_day.isoformat()] == {
        "date": end_day.isoformat(),
        "caloriesKcal": 640.5,
        "mealCount": 1,
        "missingCount": 0,
    }


def test_trend_endpoint_explicit_end_date_bucketing_sums_missing_and_dst(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
) -> None:
    user = seed_user("alice", "Asia/Taipei")
    r_goal = client.put(
        "/api/v1/goals",
        headers={"Authorization": f"Bearer {user.token}"},
        json={"caloriesKcal": 2000},
    )
    assert r_goal.status_code == 200

    # Outside older bound of [Nov 20, Dec 19] -> Nov 19 local
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 11, 19, 4, 0, tzinfo=UTC),
        foods="Before window",
        calories_kcal=Decimal("700.0"),
    )
    # Exact start of window -> Nov 20 local
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 11, 20, 4, 0, tzinfo=UTC),
        foods="Start of window",
        calories_kcal=Decimal("450.0"),
    )
    # Multi-meal day with mixed known + missing -> Dec 10 local
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 10, 1, 0, tzinfo=UTC),
        meal_type="breakfast",
        foods="Oats",
        calories_kcal=Decimal("320.5"),
    )
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 10, 5, 0, tzinfo=UTC),
        meal_type="lunch",
        foods="Rice bowl",
        calories_kcal=Decimal("480.2"),
    )
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 10, 11, 0, tzinfo=UTC),
        meal_type="dinner",
        status="analyzing",
        calories_kcal=None,
    )
    # Unknown-only day -> Dec 11 local (not counted in recordedDays)
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 11, 2, 0, tzinfo=UTC),
        status="failed",
        calories_kcal=None,
    )
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 11, 6, 0, tzinfo=UTC),
        status="analyzing",
        calories_kcal=None,
    )
    # Known zero-calorie day -> Dec 12 local (counted in recordedDays)
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 12, 2, 0, tzinfo=UTC),
        meal_type="drink",
        foods="Black coffee",
        calories_kcal=Decimal("0.0"),
    )
    # Local midnight boundary (UTC+8):
    # 2026-12-18 15:59 UTC == 2026-12-18 23:59+08 (Dec 18 local)
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 18, 15, 59, tzinfo=UTC),
        foods="Late Dec 18",
        calories_kcal=Decimal("300.0"),
    )
    # 2026-12-18 16:05 UTC == 2026-12-19 00:05+08 (Dec 19 local)
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 18, 16, 5, tzinfo=UTC),
        foods="Early Dec 19",
        calories_kcal=Decimal("500.0"),
    )
    # 2026-12-19 15:50 UTC == 2026-12-19 23:50+08 (Dec 19 local)
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 19, 15, 50, tzinfo=UTC),
        foods="Dinner Dec 19",
        calories_kcal=Decimal("1800.0"),
    )
    # Outside newer bound -> Dec 20 local
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 20, 4, 0, tzinfo=UTC),
        foods="After window",
        calories_kcal=Decimal("900.0"),
    )

    resp = client.get("/api/v1/users/alice/trend?endDate=2026-12-19")
    assert resp.status_code == 200
    trend = resp.json()

    assert trend["startDate"] == "2026-11-20"
    assert trend["endDate"] == "2026-12-19"
    assert trend["targetCaloriesKcal"] == 2000.0
    assert trend["recordedDays"] == 5  # Nov 20, Dec 10, Dec 12, Dec 18, Dec 19
    assert len(trend["points"]) == 30

    by_date = {p["date"]: p for p in trend["points"]}
    assert trend["points"][0] == {
        "date": "2026-11-20",
        "caloriesKcal": 450.0,
        "mealCount": 1,
        "missingCount": 0,
    }
    assert by_date["2026-12-10"] == {
        "date": "2026-12-10",
        "caloriesKcal": 800.7,
        "mealCount": 3,
        "missingCount": 1,
    }
    assert by_date["2026-12-11"] == {
        "date": "2026-12-11",
        "caloriesKcal": None,
        "mealCount": 2,
        "missingCount": 2,
    }
    assert by_date["2026-12-12"] == {
        "date": "2026-12-12",
        "caloriesKcal": 0.0,
        "mealCount": 1,
        "missingCount": 0,
    }
    assert by_date["2026-12-15"] == {
        "date": "2026-12-15",
        "caloriesKcal": None,
        "mealCount": 0,
        "missingCount": 0,
    }
    assert trend["points"][-2] == {
        "date": "2026-12-18",
        "caloriesKcal": 300.0,
        "mealCount": 1,
        "missingCount": 0,
    }
    assert trend["points"][-1] == {
        "date": "2026-12-19",
        "caloriesKcal": 2300.0,
        "mealCount": 2,
        "missingCount": 0,
    }

    # Pan earlier by 1 day -> [2026-11-19, 2026-12-18]
    r_prev = client.get("/api/v1/users/alice/trend?endDate=2026-12-18")
    assert r_prev.status_code == 200
    prev = r_prev.json()
    assert prev["startDate"] == "2026-11-19"
    assert prev["endDate"] == "2026-12-18"
    assert prev["recordedDays"] == 5  # Nov 19, Nov 20, Dec 10, Dec 12, Dec 18
    assert prev["points"][0]["caloriesKcal"] == 700.0
    assert prev["points"][-1]["caloriesKcal"] == 300.0

    # DST transition boundary in America/New_York (2026-11-01 fall-back day)
    ny_user = seed_user("bob", "America/New_York")
    # 2026-11-02 04:30 UTC == 2026-11-01 23:30 EST (-05:00) -> Nov 1 local
    _insert_meal(
        db_url,
        ny_user.id,
        captured_at=datetime(2026, 11, 2, 4, 30, tzinfo=UTC),
        foods="Late fall-back snack",
        calories_kcal=Decimal("250.0"),
    )
    r_ny = client.get("/api/v1/users/bob/trend?endDate=2026-11-01")
    assert r_ny.status_code == 200
    ny_trend = r_ny.json()
    assert ny_trend["recordedDays"] == 1
    assert ny_trend["points"][-1] == {
        "date": "2026-11-01",
        "caloriesKcal": 250.0,
        "mealCount": 1,
        "missingCount": 0,
    }


def test_trend_endpoint_errors(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    seed_user("alice", "UTC")

    # Invalid endDate formats -> 422 invalid_date (matching _parse_iso_date / dashboard)
    for bad in ("20261219", "not-a-date", "2026-13-01", "2026-02-30"):
        r_bad = client.get(f"/api/v1/users/alice/trend?endDate={bad}")
        assert r_bad.status_code == 422
        assert r_bad.json()["error"]["code"] == "invalid_date"

    # Unknown user -> 404 user_not_found
    for url in (
        "/api/v1/users/ghost/trend",
        "/api/v1/users/ghost/trend?endDate=2026-12-19",
    ):
        r_ghost = client.get(url)
        assert r_ghost.status_code == 404
        assert r_ghost.json()["error"]["code"] == "user_not_found"


def test_dashboard_optional_trend_end_decouples_window_from_selected_date(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
) -> None:
    user = seed_user("alice", "Asia/Taipei")

    oct05_id = _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 10, 5, 4, 0, tzinfo=UTC),
        foods="Old Oct 5 meal",
        calories_kcal=Decimal("550.0"),
    )
    nov25_id = _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 11, 25, 4, 0, tzinfo=UTC),
        foods="Inside window meal",
        calories_kcal=Decimal("600.0"),
    )
    _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2026, 12, 19, 4, 0, tzinfo=UTC),
        foods="Trend end meal",
        calories_kcal=Decimal("1400.0"),
    )
    jan10_id = _insert_meal(
        db_url,
        user.id,
        captured_at=datetime(2027, 1, 10, 4, 0, tzinfo=UTC),
        foods="Later Jan 10 meal",
        calories_kcal=Decimal("750.0"),
    )

    # Selected day inside [trendStart, trendEnd]
    r_inside = client.get("/api/v1/users/alice/dashboard?date=2026-11-25&trendEnd=2026-12-19")
    assert r_inside.status_code == 200
    d_inside = r_inside.json()
    assert d_inside["date"] == "2026-11-25"
    assert [m["id"] for m in d_inside["meals"]] == [str(nov25_id)]
    assert d_inside["summary"]["caloriesKcal"]["total"] == 600.0
    assert d_inside["trend"]["startDate"] == "2026-11-20"
    assert d_inside["trend"]["endDate"] == "2026-12-19"
    assert d_inside["trend"]["recordedDays"] == 2

    # Selected day BEFORE trend window
    r_before = client.get("/api/v1/users/alice/dashboard?date=2026-10-05&trendEnd=2026-12-19")
    assert r_before.status_code == 200
    d_before = r_before.json()
    assert d_before["date"] == "2026-10-05"
    assert [m["id"] for m in d_before["meals"]] == [str(oct05_id)]
    assert d_before["summary"]["caloriesKcal"]["total"] == 550.0
    assert d_before["trend"]["startDate"] == "2026-11-20"
    assert d_before["trend"]["endDate"] == "2026-12-19"
    assert d_before["trend"]["recordedDays"] == 2

    # Selected day AFTER trend window
    r_after = client.get("/api/v1/users/alice/dashboard?date=2027-01-10&trendEnd=2026-12-19")
    assert r_after.status_code == 200
    d_after = r_after.json()
    assert d_after["date"] == "2027-01-10"
    assert [m["id"] for m in d_after["meals"]] == [str(jan10_id)]
    assert d_after["summary"]["caloriesKcal"]["total"] == 750.0
    assert d_after["trend"]["startDate"] == "2026-11-20"
    assert d_after["trend"]["endDate"] == "2026-12-19"
    assert d_after["trend"]["recordedDays"] == 2

    # Invalid trendEnd -> 422 invalid_date
    r_bad = client.get("/api/v1/users/alice/dashboard?date=2026-12-19&trendEnd=bad-date")
    assert r_bad.status_code == 422
    assert r_bad.json()["error"]["code"] == "invalid_date"
