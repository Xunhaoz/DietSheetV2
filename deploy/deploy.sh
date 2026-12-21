#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

REF="${1:-origin/main}"
COMPOSE=(docker compose -f deploy/compose.yaml)
if [ -f deploy/compose.override.yaml ]; then
  COMPOSE+=(-f deploy/compose.override.yaml)
fi

git fetch --prune origin
git checkout -f --detach "$REF"
echo "Deploying $(git rev-parse --short HEAD)..."

"${COMPOSE[@]}" up -d --build --remove-orphans

CID="$("${COMPOSE[@]}" ps -q app)"
if [ -z "$CID" ]; then
  echo "Error: app container is not running." >&2
  "${COMPOSE[@]}" logs --tail 50 app >&2
  exit 1
fi

STATUS="unknown"
for ((i = 1; i <= 30; i++)); do
  STATUS="$(docker inspect -f '{{.State.Health.Status}}' "$CID" 2>/dev/null || echo unknown)"
  if [ "$STATUS" = "healthy" ]; then
    echo "Deployment healthy ($(git rev-parse --short HEAD))."
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 2
done

echo "Error: app container did not become healthy within 60s (status: $STATUS)." >&2
"${COMPOSE[@]}" logs --tail 50 app >&2
exit 1
