#!/usr/bin/env bash
# Sync the edge functions listed in FILES into the self-hosted Supabase runtime.
# The main app deploy does not update this mounted function bundle. A function
# that is not listed here still has to be copied by hand.
set -euo pipefail

APP_DIR=${SAASROW_APP_DIR:-/home/anthony/www/saasrow.com/app}
CONTAINER=${SAASROW_FUNCTIONS_CONTAINER:-saasrow-com-supabase-functions}
REMOTE_ROOT=${SAASROW_FUNCTIONS_ROOT:-/home/deno/functions}
TARGET=${1:?usage: deploy-selfhosted-edge-functions.sh <deployed-git-sha>}
cd "$APP_DIR"
ACTUAL=$(git rev-parse HEAD)
[ "$ACTUAL" = "$TARGET" ] || { echo "app checkout $ACTUAL does not match target $TARGET" >&2; exit 1; }

FILES=(
  "supabase/functions/_shared/listingAssets.ts"
  "supabase/functions/_shared/c0mpute.ts"
  "supabase/functions/_shared/c0mputeImage.ts"
  "supabase/functions/generate-news-post/index.ts"
  "supabase/functions/draft-email-broadcast/index.ts"
  "supabase/functions/fetch-metadata/index.ts"
  "supabase/functions/complete-listing/index.ts"
  "supabase/functions/capture-screenshots/index.ts"
  "supabase/functions/generate-banner-images/index.ts"
  "supabase/functions/_shared/renewalRetired.ts"
  "supabase/functions/renew-listing/index.ts"
)
changed=0
for file in "${FILES[@]}"; do
  local_hash=$(sha256sum "$APP_DIR/$file" | awk '{print $1}')
  remote_file=${file#supabase/functions/}
  remote_hash=$(docker exec "$CONTAINER" sha256sum "$REMOTE_ROOT/$remote_file" 2>/dev/null | awk '{print $1}' || true)
  if [ "$local_hash" != "$remote_hash" ]; then changed=1; fi
done
if [ "$changed" -eq 0 ]; then
  echo "edge functions already match $TARGET"
  exit 0
fi

docker inspect "$CONTAINER" >/dev/null
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="/home/anthony/backups/saasrow/edge-functions/$STAMP"
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

# A file that is new in this revision has nothing to back up; it is noted so a
# rollback takes it out again instead of leaving half a change behind.
NEW_FILES=()
for file in "${FILES[@]}"; do
  mkdir -p "$BACKUP_DIR/$(dirname "$file")"
  remote_file=${file#supabase/functions/}
  if docker exec "$CONTAINER" test -e "$REMOTE_ROOT/$remote_file"; then
    docker cp "$CONTAINER:$REMOTE_ROOT/$remote_file" "$BACKUP_DIR/$file"
  else
    NEW_FILES+=("$file")
  fi
done

rollback() {
  local file
  for file in "${FILES[@]}"; do
    remote_file=${file#supabase/functions/}
    if [ -e "$BACKUP_DIR/$file" ]; then
      docker cp "$BACKUP_DIR/$file" "$CONTAINER:$REMOTE_ROOT/$remote_file.riotcoder-rollback"
      docker exec "$CONTAINER" sh -ceu "mv '$REMOTE_ROOT/$remote_file.riotcoder-rollback' '$REMOTE_ROOT/$remote_file'"
    else
      # Moved aside, not deleted.
      docker exec "$CONTAINER" sh -ceu "[ ! -e '$REMOTE_ROOT/$remote_file' ] || mv '$REMOTE_ROOT/$remote_file' '$REMOTE_ROOT/$remote_file.rolled-back-$STAMP'"
    fi
  done
  docker restart "$CONTAINER" >/dev/null
}

for file in "${FILES[@]}"; do
  remote_file=${file#supabase/functions/}
  docker cp "$APP_DIR/$file" "$CONTAINER:$REMOTE_ROOT/$remote_file.riotcoder-new"
  docker exec "$CONTAINER" sh -ceu "mv '$REMOTE_ROOT/$remote_file.riotcoder-new' '$REMOTE_ROOT/$remote_file'"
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

echo "deployed edge functions for $TARGET; backup=$BACKUP_DIR; new files: ${NEW_FILES[*]:-none}"
