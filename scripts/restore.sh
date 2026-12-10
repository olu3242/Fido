#!/usr/bin/env bash
# Restore into an EMPTY database and storage directory, then verify integrity before use.
# Usage: DATABASE_URL=<empty db> FIDO_STORAGE_KEY=… [FIDO_STORAGE_DIR=<empty dir> | FIDO_STORAGE=pg] scripts/restore.sh <backup-dir>
set -euo pipefail
src="${1:?backup directory}"
( cd "$src" && sha256sum -c SHA256SUMS )
pg_restore --no-owner --exit-on-error --dbname "$DATABASE_URL" "$src/db.dump"
if [ -f "$src/storage.tgz" ]; then mkdir -p "$FIDO_STORAGE_DIR" && tar -C "$FIDO_STORAGE_DIR" -xzf "$src/storage.tgz"; fi
node "$(dirname "$0")/verify.ts"
