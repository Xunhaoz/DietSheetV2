import base64
import hashlib
import hmac
import time
import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.cli import rotate_token
from app.config import Settings
from app.routers.helpers import create_web_token, verify_web_token
from tests.conftest import SeededUser
from tests.test_meals import make_test_image


def test_auth_secret_settings_defaults_and_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AUTH_SECRET", raising=False)
    s1 = Settings()
    s2 = Settings()
    assert len(s1.auth_secret.get_secret_value()) == 64
    assert s1.auth_secret.get_secret_value() != s2.auth_secret.get_secret_value()

    monkeypatch.setenv("AUTH_SECRET", "")
    s_empty = Settings()
    assert len(s_empty.auth_secret.get_secret_value()) == 64

    monkeypatch.setenv("AUTH_SECRET", "configured-prod-secret")
    s_env = Settings()
    assert s_env.auth_secret.get_secret_value() == "configured-prod-secret"


def test_web_token_create_verify_and_edge_cases() -> None:
    uid = uuid.uuid4()
    secret = "test-signing-secret"

    token = create_web_token(uid, secret, ttl_seconds=3600)
    parts = token.split(".")
    assert len(parts) == 3
    assert parts[0] == "web"
    assert "=" not in parts[1]
    assert len(parts[2]) == 64
    assert verify_web_token(token, secret) == uid

    # Wrong secret -> None
    assert verify_web_token(token, "wrong-secret") is None

    # Expired token (ttl=0 and negative ttl) -> None
    assert verify_web_token(create_web_token(uid, secret, ttl_seconds=0), secret) is None
    assert verify_web_token(create_web_token(uid, secret, ttl_seconds=-60), secret) is None

    # Tampered signature -> None
    bad_sig = ("0" if parts[2][0] != "0" else "1") + parts[2][1:]
    assert verify_web_token(f"web.{parts[1]}.{bad_sig}", secret) is None

    # Tampered payload (re-encoded other user id with original sig) -> None
    other_payload = (
        base64.urlsafe_b64encode(f"{uuid.uuid4().hex}:{int(time.time()) + 3600}".encode())
        .rstrip(b"=")
        .decode("ascii")
    )
    assert verify_web_token(f"web.{other_payload}.{parts[2]}", secret) is None

    # Malformed token shapes -> None
    for malformed in [
        "",
        "notweb.abc.def",
        "web.onlytwo",
        "web.a.b.c",
        "web..deadbeef",
        "web.payload.",
    ]:
        assert verify_web_token(malformed, secret) is None

    # Signed tokens with corrupted payload content -> None
    for raw_payload in [b"no-colon", b"not-a-uuid:9999999999", f"{uid.hex}:not-an-int".encode()]:
        p_b64 = base64.urlsafe_b64encode(raw_payload).rstrip(b"=").decode("ascii")
        sig = hmac.new(secret.encode(), p_b64.encode(), hashlib.sha256).hexdigest()
        assert verify_web_token(f"web.{p_b64}.{sig}", secret) is None


def test_every_write_endpoint_rejects_missing_invalid_expired_and_tampered_tokens(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    alice = seed_user("alice", "UTC")
    app = app_factory(sync_background=True)
    secret: str = app.state.settings.auth_secret.get_secret_value()
    img_bytes = make_test_image(1200, 900)

    with TestClient(app) as client:
        valid_headers = {"Authorization": f"Bearer {alice.token}"}

        # Seed one meal and one body measurement owned by alice
        meal_id = client.post(
            "/api/v1/meals",
            headers=valid_headers,
            files={"photo": ("meal.jpg", img_bytes, "image/jpeg")},
            data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
        ).json()["mealId"]
        measurement_id = client.post(
            "/api/v1/body-measurements",
            headers=valid_headers,
            json={"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 70.0},
        ).json()["id"]

        expired_web = create_web_token(alice.id, secret, ttl_seconds=-10)
        valid_web = create_web_token(alice.id, secret, ttl_seconds=3600)
        parts = valid_web.split(".")
        tampered_web = f"web.{parts[1]}.{'0' * 64}"
        wrong_secret_web = create_web_token(alice.id, "other-secret", ttl_seconds=3600)
        ghost_user_web = create_web_token(uuid.uuid4(), secret, ttl_seconds=3600)

        def call_all_writes(headers: dict[str, str]) -> list[tuple[str, Any]]:
            return [
                (
                    "POST /meals",
                    client.post(
                        "/api/v1/meals",
                        headers=headers,
                        files={"photo": ("meal.jpg", img_bytes, "image/jpeg")},
                        data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
                    ),
                ),
                (
                    "PATCH /meals/{id}",
                    client.patch(
                        f"/api/v1/meals/{meal_id}",
                        headers=headers,
                        json={"notes": "updated"},
                    ),
                ),
                (
                    "DELETE /meals/{id}",
                    client.delete(f"/api/v1/meals/{meal_id}", headers=headers),
                ),
                (
                    "PUT /goals",
                    client.put("/api/v1/goals", headers=headers, json={"caloriesKcal": 2000}),
                ),
                (
                    "POST /body-measurements",
                    client.post(
                        "/api/v1/body-measurements",
                        headers=headers,
                        json={"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 70.0},
                    ),
                ),
                (
                    "PATCH /body-measurements/{id}",
                    client.patch(
                        f"/api/v1/body-measurements/{measurement_id}",
                        headers=headers,
                        json={"weightKg": 71.0},
                    ),
                ),
                (
                    "DELETE /body-measurements/{id}",
                    client.delete(f"/api/v1/body-measurements/{measurement_id}", headers=headers),
                ),
            ]

        # Missing Authorization header -> 401 missing_token
        for name, resp in call_all_writes({}):
            assert resp.status_code == 401, f"{name} expected 401 for missing token"
            assert resp.json()["error"]["code"] == "missing_token"

        # Invalid headers / tokens -> 401 invalid_token
        bad_headers_cases = [
            {"Authorization": "Basic dXNlcjpwYXNz"},
            {"Authorization": "Bearer "},
            {"Authorization": "Bearer unknown-shortcut-token"},
            {"Authorization": f"Bearer {expired_web}"},
            {"Authorization": f"Bearer {tampered_web}"},
            {"Authorization": f"Bearer {wrong_secret_web}"},
            {"Authorization": f"Bearer {ghost_user_web}"},
            {"Authorization": "Bearer web.broken"},
        ]
        for headers in bad_headers_cases:
            for name, resp in call_all_writes(headers):
                assert resp.status_code == 401, f"{name} expected 401 for {headers}"
                assert resp.json()["error"]["code"] == "invalid_token"


def test_both_shortcut_and_web_tokens_work_across_all_write_endpoints(
    app_factory: Callable[..., FastAPI],
    seed_user: Callable[[str, str], SeededUser],
    db_url: str,
) -> None:
    alice = seed_user("alice", "UTC")
    bob = seed_user("bob", "UTC")
    app = app_factory(sync_background=True)
    img_bytes = make_test_image(1200, 900)

    with TestClient(app) as client:
        dash_token = client.get("/api/v1/users/alice/dashboard").json()["accessToken"]
        post_token = client.post("/api/v1/users/alice/token").json()["accessToken"]
        bob_web_token = client.post("/api/v1/users/bob/token").json()["accessToken"]

        assert dash_token.startswith("web.")
        assert post_token.startswith("web.")
        assert bob_web_token.startswith("web.")

        # Shortcut, dashboard web., and POST /token web. tokens all work on every write endpoint
        for label, token in [
            ("shortcut", alice.token),
            ("dashboard-web", dash_token),
            ("token-endpoint-web", post_token),
        ]:
            headers = {"Authorization": f"Bearer {token}"}

            r_meal = client.post(
                "/api/v1/meals",
                headers=headers,
                files={"photo": ("meal.jpg", img_bytes, "image/jpeg")},
                data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch", "notes": label},
            )
            assert r_meal.status_code == 202
            meal_id = r_meal.json()["mealId"]

            assert (
                client.patch(
                    f"/api/v1/meals/{meal_id}",
                    headers=headers,
                    json={"notes": f"{label}-patched"},
                ).status_code
                == 200
            )
            # Cross-user isolation using Bob's web. token
            assert (
                client.patch(
                    f"/api/v1/meals/{meal_id}",
                    headers={"Authorization": f"Bearer {bob_web_token}"},
                    json={"notes": "hijack"},
                ).status_code
                == 404
            )
            assert (
                client.delete(
                    f"/api/v1/meals/{meal_id}",
                    headers={"Authorization": f"Bearer {bob_web_token}"},
                ).status_code
                == 404
            )
            assert client.delete(f"/api/v1/meals/{meal_id}", headers=headers).status_code == 204

            assert (
                client.put(
                    "/api/v1/goals",
                    headers=headers,
                    json={"caloriesKcal": 2050},
                ).status_code
                == 200
            )

            r_body = client.post(
                "/api/v1/body-measurements",
                headers=headers,
                json={"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 71.0},
            )
            assert r_body.status_code == 201
            meas_id = r_body.json()["id"]

            assert (
                client.patch(
                    f"/api/v1/body-measurements/{meas_id}",
                    headers=headers,
                    json={"weightKg": 70.5},
                ).status_code
                == 200
            )
            assert (
                client.patch(
                    f"/api/v1/body-measurements/{meas_id}",
                    headers={"Authorization": f"Bearer {bob.token}"},
                    json={"weightKg": 99.0},
                ).status_code
                == 404
            )
            assert (
                client.delete(
                    f"/api/v1/body-measurements/{meas_id}",
                    headers={"Authorization": f"Bearer {bob_web_token}"},
                ).status_code
                == 404
            )
            assert (
                client.delete(f"/api/v1/body-measurements/{meas_id}", headers=headers).status_code
                == 204
            )

        # Rotating permanent token invalidates old shortcut token while new token & web. token work
        rotated = rotate_token("alice", database_url=db_url)
        assert (
            client.put(
                "/api/v1/goals",
                headers={"Authorization": f"Bearer {alice.token}"},
                json={"caloriesKcal": 2000},
            ).status_code
            == 401
        )
        assert (
            client.put(
                "/api/v1/goals",
                headers={"Authorization": f"Bearer {rotated}"},
                json={"caloriesKcal": 2000},
            ).status_code
            == 200
        )
        assert (
            client.put(
                "/api/v1/goals",
                headers={"Authorization": f"Bearer {post_token}"},
                json={"caloriesKcal": 2000},
            ).status_code
            == 200
        )


def test_legacy_handle_write_routes_are_removed(
    client: TestClient,
    seed_user: Callable[[str, str], SeededUser],
) -> None:
    seed_user("alice", "UTC")
    fake_id = uuid.uuid4()
    img_bytes = make_test_image(1200, 900)

    legacy_calls = [
        (
            "POST /users/{handle}/meals",
            client.post(
                "/api/v1/users/alice/meals",
                files={"photo": ("meal.jpg", img_bytes, "image/jpeg")},
                data={"capturedAt": "2026-12-19T12:00:00Z", "mealType": "lunch"},
            ),
        ),
        (
            "PATCH /users/{handle}/meals/{id}",
            client.patch(f"/api/v1/users/alice/meals/{fake_id}", json={"notes": "x"}),
        ),
        (
            "DELETE /users/{handle}/meals/{id}",
            client.delete(f"/api/v1/users/alice/meals/{fake_id}"),
        ),
        (
            "PUT /users/{handle}/goals",
            client.put("/api/v1/users/alice/goals", json={"caloriesKcal": 2000}),
        ),
        (
            "POST /users/{handle}/body-measurements",
            client.post(
                "/api/v1/users/alice/body-measurements",
                json={"measuredAt": "2026-12-19T08:00:00Z", "weightKg": 70.0},
            ),
        ),
        (
            "PATCH /users/{handle}/body-measurements/{id}",
            client.patch(
                f"/api/v1/users/alice/body-measurements/{fake_id}",
                json={"weightKg": 70.0},
            ),
        ),
        (
            "DELETE /users/{handle}/body-measurements/{id}",
            client.delete(f"/api/v1/users/alice/body-measurements/{fake_id}"),
        ),
    ]

    for label, resp in legacy_calls:
        assert resp.status_code in (404, 405), f"{label} returned {resp.status_code}"
