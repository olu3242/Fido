#!/usr/bin/env bash
# Backup: a consistent PostgreSQL dump plus the encrypted document store, with checksums.
# Usage: DATABASE_URL=… [FIDO_STORAGE_DIR=… | FIDO_STORAGE=pg] scripts/backup.sh <dest-dir>
# With FIDO_STORAGE=pg (Vercel) the encrypted documents are inside the dump (document_blobs).
# The storage key (FIDO_STORAGE_KEY) is NOT in the backup: keep it in the secret manager,
# separately from backups. Restore: scripts/restore.sh. Tested in tests/ops_readiness.test.ts (PG16).
set -euo pipefail
dest="${1:?destination directory}"; stamp="$(date -u +%Y%m%dT%H%M%SZ)"; out="$dest/fido-$stamp"
mkdir -p "$out"
pg_dump --format=custom --no-owner --file "$out/db.dump" "$DATABASE_URL"
if [ "${FIDO_STORAGE:-local}" = "pg" ]; then ( cd "$out" && sha256sum db.dump > SHA256SUMS )
else tar -C "$FIDO_STORAGE_DIR" -czf "$out/storage.tgz" . && ( cd "$out" && sha256sum db.dump storage.tgz > SHA256SUMS ); fi
echo "$out"
