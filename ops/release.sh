#!/usr/bin/env bash
set -euo pipefail
: "${IMAGE:?provide an immutable image reference (e.g. ghcr.io/.../postmark@sha256:...)}"
: "${RELEASE_DIR:?private path on release host}"

mkdir -p "$RELEASE_DIR"
cp "$RELEASE_DIR/.env" .env
previous=$(cat "$RELEASE_DIR/active" 2>/dev/null || true)
timestamp=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

apply_migrations() {
  docker compose -p postmark exec -T db psql -U logic -d logic -v ON_ERROR_STOP=1 < ops/migrations/002_upgrade_existing_published_hearings.sql || return 1
}

business_rehearsal() {
  local hearing_id="release-verify-$(date +%s)"
  # 1. Process health check
  curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:8080/health || return 1
  # 2. Authenticated compulsory hearing & journal verification
  BASE_URL=http://127.0.0.1:8080 node --env-file=.env scripts/field.cjs data/morning.json "$hearing_id" || return 1
  # 3. Asynchronous bulletin contiguous-prefix business check (Exhibit C3 gate!)
  sleep 2
  BASE_URL=http://127.0.0.1:8080 node --env-file=.env scripts/reconcile.cjs "$hearing_id" --require-complete || return 1
}

launch() {
  local target_image="$1"
  IMAGE="$target_image" docker compose -p postmark up -d --no-build --wait --wait-timeout 150 || return 1
  apply_migrations || return 1
  docker compose -p postmark exec -T edge nginx -s reload || return 1
  business_rehearsal || return 1
}

docker pull "$IMAGE" || true
if launch "$IMAGE"; then
  printf '%s\n' "$IMAGE" > "$RELEASE_DIR/active"
  printf '{"at":"%s","status":"promoted","image":"%s","previous":"%s"}\n' "$timestamp" "$IMAGE" "$previous" >> "$RELEASE_DIR/release_history.jsonl"
else
  printf '{"at":"%s","status":"halted_rolling_back","failedCandidate":"%s","restoring":"%s"}\n' "$timestamp" "$IMAGE" "$previous" >> "$RELEASE_DIR/release_history.jsonl"
  if [ -n "$previous" ]; then
    launch "$previous"
  fi
  exit 1
fi
