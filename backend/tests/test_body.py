from collections.abc import Callable

from fastapi.testclient import TestClient

from tests.conftest import SeededUser


def test_body_measurements_crud_and_bmi(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    alice = seed_user("alice", "Asia/Taipei")
    bob = seed_user("bob", "UTC")

    alice_web_token = client.get("/api/v1/users/alice/dashboard").json()["accessToken"]
    bob_web_token = client.post("/api/v1/users/bob/token").json()["accessToken"]
    alice_web_headers = {"Authorization": f"Bearer {alice_web_token}"}
    alice_shortcut_headers = {"Authorization": f"Bearer {alice.token}"}
    bob_web_headers = {"Authorization": f"Bearer {bob_web_token}"}
    bob_shortcut_headers = {"Authorization": f"Bearer {bob.token}"}

    # Initially empty (public read endpoint kept under /users/{handle})
    r_empty = client.get("/api/v1/users/alice/body-measurements")
    assert r_empty.status_code == 200
    assert r_empty.json() == []

    # Unauthenticated POST -> 401
    assert (
        client.post(
            "/api/v1/body-measurements",
            json={"measuredAt": "2026-12-10T08:00:00+08:00", "weightKg": 72.5},
        ).status_code
        == 401
    )

    # Create entry without height using web. token -> bmi is null
    r_first = client.post(
        "/api/v1/body-measurements",
        headers=alice_web_headers,
        json={
            "measuredAt": "2026-12-10T08:00:00+08:00",
            "weightKg": 72.5,
            "bodyFatPct": 19.2,
            "skeletalMuscleKg": 32.1,
            "bmrKcal": 1680,
        },
    )
    assert r_first.status_code == 201
    first = r_first.json()
    assert first["weightKg"] == 72.5
    assert first["heightCm"] is None
    assert first["bmi"] is None
    assert first["bodyFatPct"] == 19.2
    assert first["skeletalMuscleKg"] == 32.1
    assert first["bmrKcal"] == 1680.0

    # Create newer entry with height using permanent shortcut token -> BMI = 22.9
    r_second = client.post(
        "/api/v1/body-measurements",
        headers=alice_shortcut_headers,
        json={
            "measuredAt": "2026-12-19T08:00:00+08:00",
            "weightKg": 70.0,
            "heightCm": 175.0,
        },
    )
    assert r_second.status_code == 201
    second = r_second.json()
    assert second["heightCm"] == 175.0
    assert second["bmi"] == 22.9

    # List returns newest first
    r_list = client.get("/api/v1/users/alice/body-measurements")
    assert r_list.status_code == 200
    items = r_list.json()
    assert [i["id"] for i in items] == [second["id"], first["id"]]

    # PATCH updates weight & height and recomputes BMI
    r_patch = client.patch(
        f"/api/v1/body-measurements/{second['id']}",
        headers=alice_web_headers,
        json={"weightKg": 68.0, "heightCm": 176.0, "bodyFatPct": 16.5},
    )
    assert r_patch.status_code == 200
    patched = r_patch.json()
    assert patched["weightKg"] == 68.0
    assert patched["heightCm"] == 176.0
    assert patched["bmi"] == round(68.0 / (1.76**2), 1)
    assert patched["bodyFatPct"] == 16.5

    # PATCH clearing heightCm sets bmi to null
    r_clear_h = client.patch(
        f"/api/v1/body-measurements/{second['id']}",
        headers=alice_shortcut_headers,
        json={"heightCm": None},
    )
    assert r_clear_h.status_code == 200
    assert r_clear_h.json()["heightCm"] is None
    assert r_clear_h.json()["bmi"] is None

    # Cross-user PATCH / DELETE (with both web. and permanent tokens) -> 404
    for headers in (bob_web_headers, bob_shortcut_headers):
        assert (
            client.patch(
                f"/api/v1/body-measurements/{second['id']}",
                headers=headers,
                json={"weightKg": 99.0},
            ).status_code
            == 404
        )
        assert (
            client.delete(
                f"/api/v1/body-measurements/{second['id']}",
                headers=headers,
            ).status_code
            == 404
        )

    # Legacy /users/{handle}/body-measurements write endpoints removed -> 405 / 404
    assert (
        client.post(
            "/api/v1/users/alice/body-measurements",
            json={"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 70.0},
        ).status_code
        == 405
    )
    assert (
        client.patch(
            f"/api/v1/users/alice/body-measurements/{second['id']}",
            json={"weightKg": 70.0},
        ).status_code
        == 404
    )
    assert client.delete(f"/api/v1/users/alice/body-measurements/{second['id']}").status_code == 404

    # Owner DELETE -> 204
    r_del = client.delete(
        f"/api/v1/body-measurements/{second['id']}",
        headers=alice_web_headers,
    )
    assert r_del.status_code == 204
    remaining = client.get("/api/v1/users/alice/body-measurements").json()
    assert [i["id"] for i in remaining] == [first["id"]]


def test_body_measurements_validation_errors(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    alice = seed_user("alice", "UTC")
    headers = {"Authorization": f"Bearer {alice.token}"}

    # Non-positive weight / invalid body fat / tiny weight rounding to 0 -> 422
    for payload in [
        {"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 0},
        {"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 0.001},
        {"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 70, "heightCm": -10},
        {"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 70, "bodyFatPct": 105},
    ]:
        assert (
            client.post("/api/v1/body-measurements", headers=headers, json=payload).status_code
            == 422
        )

    created = client.post(
        "/api/v1/body-measurements",
        headers=headers,
        json={"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 70},
    ).json()

    # PATCH cannot set required fields to null
    assert (
        client.patch(
            f"/api/v1/body-measurements/{created['id']}",
            headers=headers,
            json={"weightKg": None},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/v1/body-measurements/{created['id']}",
            headers=headers,
            json={"measuredAt": None},
        ).status_code
        == 422
    )
