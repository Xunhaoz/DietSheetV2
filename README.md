# DietSheetV2

Self-hosted multi-user meal & body-composition tracker with Gemini vision nutrition estimation.

## Screenshots

![Desktop Dashboard](docs/screenshots/desktop-dashboard.png)

| Meal Detail | Add Meal | Mobile Dashboard |
| :---: | :---: | :---: |
| <img src="docs/screenshots/meal-detail.png" alt="Meal Detail" width="360" /> | <img src="docs/screenshots/add-meal.png" alt="Add Meal" width="360" /> | <img src="docs/screenshots/mobile-dashboard.png" alt="Mobile Dashboard" width="160" /> |

## Features

- **Flexible Meal Logging**: Upload via **iPhone Shortcut** (`POST /api/v1/meals` with Bearer token) or web drag-and-drop (`+ Add meal`). Accepts 3:4, 4:3, 16:9, and 9:16 photos (≤ 10 MB), stripping EXIF/GPS metadata, auto-orienting, and resizing to ≤ 1024 px on the long edge.
- **Background Gemini Vision Estimation**: Automatically estimates foods and all 5 nutrients (`calories`, `carbs`, `protein`, `fat`, `fiber`) in English, retrying every 1 minute (up to 10 retries) on transient failures. All foods and nutrient values can be edited manually at any time.
- **Monochrome Dashboard & Body Tracking**: Full-viewport 2×2 Inter desktop grid and dedicated mobile layout featuring a horizontally draggable 30-day calorie trend, unknown-vs-zero daily totals, configurable daily goals (`PUT /api/v1/goals`), and body-composition history with automatic **BMI** calculation.
- **Lightweight Self-Hosted Stack**: **3 PostgreSQL tables** (`users`, `meals`, `body_measurements`), **2 Docker containers** (`db` + `app` serving both the FastAPI API and built React SPA), and automatic backend-issued HMAC Bearer tokens for all write endpoints.

## Quick Start (Docker Compose)

1. **Configure environment variables**:

   ```bash
   cp deploy/.env.example deploy/.env
   ```

   Edit `deploy/.env` and set `POSTGRES_PASSWORD` and `GEMINI_API_KEY` (or set `GEMINI_MODE=fake` for local testing without calling the Gemini API).

2. **Start the stack**:

   ```bash
   docker compose -f deploy/compose.yaml up -d --build
   ```

   Alembic migrations run automatically on container startup.

3. **Create a user**:

   ```bash
   docker compose -f deploy/compose.yaml exec app \
     uv run --no-sync python -m app.cli create-user --handle alice --timezone Asia/Taipei
   ```

   Save the printed upload token (shown once) for your iPhone Shortcut. Additional user management commands:

   ```bash
   # List users
   docker compose -f deploy/compose.yaml exec app \
     uv run --no-sync python -m app.cli list-users

   # Rotate an existing user's upload token
   docker compose -f deploy/compose.yaml exec app \
     uv run --no-sync python -m app.cli rotate-token --handle alice
   ```

   > **Using `deploy/compose.override.yaml` (production / reverse proxy hosts)**:
   > Passing `-f deploy/compose.yaml` explicitly disables Docker Compose's automatic loading of `deploy/compose.override.yaml`. If your override sets a custom project `name:` (or custom network/ports), omitting `-f deploy/compose.override.yaml` falls back to the default `deploy` project and fails with `service "app" is not running`.
   >
   > Include both files from the repo root:
   >
   > ```bash
   > docker compose -f deploy/compose.yaml -f deploy/compose.override.yaml exec app \
   >   uv run --no-sync python -m app.cli rotate-token --handle alice
   > ```
   >
   > Or run `docker compose` from inside `deploy/`, where both `compose.yaml` and `compose.override.yaml` are merged automatically:
   >
   > ```bash
   > cd deploy && docker compose exec app uv run --no-sync python -m app.cli list-users
   >
   > # Reload after editing deploy/.env (`restart` does not reload .env)
   > cd deploy && docker compose up -d
   >
   > # Rebuild and redeploy manually
   > cd deploy && docker compose up -d --build
   > ```

4. **Open the dashboard**:

   Visit `http://localhost:8000/dashboard?user=alice`.

> **Storage**: Uploaded meal photos are persisted on the host at `deploy/data/photos` (bind-mounted to `/data/photos` in `app`), and PostgreSQL data is stored in the `db-data` Docker volume.

## iPhone Shortcut Setup

Configure a Shortcut using **Get Contents of URL**:

- **URL**: `POST https://<your-domain>/api/v1/meals`
- **Headers**: `Authorization: Bearer <64-char-hex-token>` (printed once by `create-user` or `rotate-token`)
- **Request Body**: `Form` (`multipart/form-data`)

| Field | Required | Format / Values |
| --- | :---: | --- |
| `photo` | Yes | Image file (`3:4`, `4:3`, `16:9`, or `9:16`, ≤ 10 MB) |
| `capturedAt` | Yes | ISO-8601 timestamp with offset (e.g. `2026-12-20T12:30:00+08:00`) |
| `mealType` | Yes | `breakfast` \| `lunch` \| `dinner` \| `snack` \| `late_snack` \| `drink` |
| `notes` | No | Optional text context for estimation (portion size, ingredients, restaurant) |

The endpoint responds immediately with `202 Accepted` and `{"mealId": "<uuid>"}` while Gemini estimates nutrition in the background.

## Local Development

### Backend (Python 3.12+, `uv`)

Defaults to a local SQLite database (`./data/dev.db`) and `./data/photos` when `DATABASE_URL` is unset.

```bash
cd backend
uv sync
uv run alembic upgrade head
uv run uvicorn app.main:app --reload
```

Lint and test:

```bash
cd backend
uv run ruff check .
uv run pytest -v
```

### Frontend (Node.js 22+)

Vite dev server runs on `http://localhost:5173` and proxies `/api` to `http://127.0.0.1:8000`.

```bash
cd frontend
npm ci
npm run dev
```

Typecheck and production build:

```bash
cd frontend
npx tsc --noEmit && npm run build
```

## CI / CD (GitHub Actions)

`.github/workflows/deploy.yml` runs on pull requests, pushes to `main`, and manual `workflow_dispatch`:

- **CI (`ci` job)**: Runs backend `uv run ruff check .` and `uv run pytest -v`, frontend `npx tsc --noEmit` and `npm run build`, and shell syntax checks on `deploy/entrypoint.sh` and `deploy/deploy.sh`.
- **Deploy (`deploy` job)**: On `main` (non-PR) after CI passes, connects to the target host over SSH in the `production` environment, checks out the tested commit, and executes `deploy/deploy.sh` (which automatically includes a gitignored `deploy/compose.override.yaml` if present) to rebuild containers and verify container health.

Configure the following in GitHub **Settings → Environments → `production`**:

| Name | Type | Required | Description |
| --- | --- | :---: | --- |
| `SSH_PRIVATE_KEY` | Secret | Yes | Private SSH key authorized for deployment on the host |
| `SSH_KNOWN_HOSTS` | Secret | Yes | Host key entry for strict SSH host verification |
| `SSH_HOST` | Secret | Yes | Target server hostname or IP address |
| `SSH_USER` | Secret | Yes | SSH username on the target server |
| `DEPLOY_PATH` | Variable | Yes | Absolute path to the DietSheetV2 checkout on the host |
| `SSH_PORT` | Variable | No | SSH port (defaults to `22`) |

## API Overview

Write endpoints require `Authorization: Bearer <token>` (accepting either the user's upload token or a backend-issued HMAC web token returned by the dashboard and token endpoints).

| Method & Path | Auth | Description |
| --- | :---: | --- |
| `GET /api/v1/health` | — | Health check and database connectivity probe |
| `GET /api/v1/users/{handle}/dashboard` | — | Daily summary, meals, 30-day calorie trend, latest body stats, and web token (`?date=YYYY-MM-DD`) |
| `POST /api/v1/users/{handle}/token` | — | Issue a fresh HMAC Bearer web token for the user |
| `POST /api/v1/meals` | Bearer | Upload a meal photo (`multipart/form-data`) and enqueue Gemini analysis |
| `PATCH /api/v1/meals/{mealId}` | Bearer | Edit meal metadata, foods, or nutrient values |
| `DELETE /api/v1/meals/{mealId}` | Bearer | Delete a meal record and its stored photo |
| `GET /api/v1/meals/{mealId}/photo` | — | Fetch the processed JPEG meal photo |
| `PUT /api/v1/goals` | Bearer | Set or clear daily calorie and macro targets |
| `GET /api/v1/users/{handle}/body-measurements` | — | List body-composition history (newest first, with computed BMI) |
| `POST /api/v1/body-measurements` | Bearer | Record a body measurement entry |
| `PATCH /api/v1/body-measurements/{measurementId}` | Bearer | Update a body measurement entry |
| `DELETE /api/v1/body-measurements/{measurementId}` | Bearer | Delete a body measurement entry |
