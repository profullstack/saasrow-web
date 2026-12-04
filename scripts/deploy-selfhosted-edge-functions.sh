#!/usr/bin/env bash
# Sync the shared listing-asset edge code into the self-hosted Supabase runtime.
# The main app deploy does not update this mounted function bundle.
set -euo pipefail

APP_DIR=${SAASROW_APP_DIR:-/home/anthony/www/saasrow.com/app}
CONTAINER=${SAASROW_FUNCTIONS_CONTAINER:-saasrow-com-supabase-functions}
TARGET=${1:?usage: deploy-selfhosted-edge-functions.sh <deployed-git-sha>}
cd "$APP_DIR"
ACTUAL=$(git rev-parse HEAD)
[ "$ACTUAL" = "$TARGET" ] || { echo "app checkout $ACTUAL does not match target $TARGET" >&2; exit 1; }

FILES=(
  "supabase/functions/_shared/listingAssets.ts"
  "supabase/functions/complete-listing/index.ts"
  "supabase/functions/capture-screenshots/index.ts"
)
if git rev-parse "$TARGET^1" >/dev/null 2>&1 && ! git diff --quiet "$TARGET^1" "$TARGET" -- "${FILES[@]}"; then
  :
elif git rev-parse "$TARGET^1" >/dev/null 2>&1; then
  echo "no listing-asset edge changes at $TARGET"
  exit 0
fi

docker inspect "$CONTAINER" >/dev/null
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="/home/anthony/backups/saasrow/edge-functions/$STAMP"
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

for file in "${FILES[@]}"; do
  mkdir -p "$BACKUP_DIR/$(dirname "$file")"
  docker cp "$CONTAINER:/home/deno/functions/$file" "$BACKUP_DIR/$file"
done

rollback() {
  local file
  for file in "${FILES[@]}"; do
    docker cp "$BACKUP_DIR/$file" "$CONTAINER:/home/deno/functions/$file.riotcoder-rollback"
    docker exec "$CONTAINER" sh -ceu "mv '/home/deno/functions/$file.riotcoder-rollback' '/home/deno/functions/$file'"
  done
  docker restart "$CONTAINER" >/dev/null
}

for file in "${FILES[@]}"; do
  docker cp "$APP_DIR/$file" "$CONTAINER:/home/deno/functions/$file.riotcoder-new"
  docker exec "$CONTAINER" sh -ceu "mv '/home/deno/functions/$file.riotcoder-new' '/home/deno/functions/$file'"
done

if ! docker restart "$CONTAINER" >/dev/null; then
  rollback
  echo "edge runtime restart failed; restored its previous functions" >&2
  exit 1
fi

for attempt in $(seq 1 20); do
  state=$(docker inspect --format '{{.State.Status}}' "$CONTAINER")
  [ "$state" = running ] && break
  sleep 2
done
if [ "$(docker inspect --format '{{.State.Status}}' "$CONTAINER")" != running ]; then
  rollback
  echo "edge runtime did not return to running; restored its previous functions" >&2
  exit 1
fi

echo "deployed listing-asset functions for $TARGET; backup=$BACKUP_DIR"
