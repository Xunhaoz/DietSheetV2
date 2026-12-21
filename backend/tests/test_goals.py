from collections.abc import Callable

from fastapi.testclient import TestClient

from tests.conftest import SeededUser


def test_put_goals_set_update_and_clear(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    user = seed_user("alice", "Asia/Taipei")
    web_token = client.post("/api/v1/users/alice/token").json()["accessToken"]
    web_headers = {"Authorization": f"Bearer {web_token}"}
    shortcut_headers = {"Authorization": f"Bearer {user.token}"}

    # Set all 5 goals using web. token
    r_set = client.put(
        "/api/v1/goals",
        headers=web_headers,
        json={
            "caloriesKcal": 2100.5,
            "carbsG": 220,
            "proteinG": 140.25,
            "fatG": 65,
            "fiberG": 30,
        },
    )
    assert r_set.status_code == 200
    assert r_set.json() == {
        "caloriesKcal": 2100.5,
        "carbsG": 220.0,
        "proteinG": 140.3,
        "fatG": 65.0,
        "fiberG": 30.0,
    }

    # Replace with partial goals using permanent shortcut token
    r_partial = client.put(
        "/api/v1/goals",
        headers=shortcut_headers,
        json={
            "caloriesKcal": 1950,
            "carbsG": None,
            "proteinG": 150,
            "fatG": None,
            "fiberG": None,
        },
    )
    assert r_partial.status_code == 200
    assert r_partial.json() == {
        "caloriesKcal": 1950.0,
        "carbsG": None,
        "proteinG": 150.0,
        "fatG": None,
        "fiberG": None,
    }

    # Clear all goals
    r_clear = client.put("/api/v1/goals", headers=web_headers, json={})
    assert r_clear.status_code == 200
    assert r_clear.json() == {
        "caloriesKcal": None,
        "carbsG": None,
        "proteinG": None,
        "fatG": None,
        "fiberG": None,
    }


def test_put_goals_validation_and_auth(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    user = seed_user("alice", "UTC")
    headers = {"Authorization": f"Bearer {user.token}"}

    # Missing / invalid token -> 401
    r_missing = client.put("/api/v1/goals", json={"caloriesKcal": 2000})
    assert r_missing.status_code == 401
    assert r_missing.json()["error"]["code"] == "missing_token"

    r_invalid = client.put(
        "/api/v1/goals",
        headers={"Authorization": "Bearer not-a-real-token"},
        json={"caloriesKcal": 2000},
    )
    assert r_invalid.status_code == 401
    assert r_invalid.json()["error"]["code"] == "invalid_token"

    # Zero or negative rejected -> 422
    assert client.put("/api/v1/goals", headers=headers, json={"caloriesKcal": 0}).status_code == 422
    assert client.put("/api/v1/goals", headers=headers, json={"proteinG": -10}).status_code == 422
    # Value that rounds down to 0.0 -> 422 (never 500 DB constraint error)
    assert client.put("/api/v1/goals", headers=headers, json={"fiberG": 0.01}).status_code == 422

    # Old unauthenticated /users/{handle}/goals endpoint removed -> 404
    assert client.put("/api/v1/users/alice/goals", json={"caloriesKcal": 2000}).status_code == 404
    assert client.put("/api/v1/users/ghost/goals", json={"caloriesKcal": 2000}).status_code == 404
