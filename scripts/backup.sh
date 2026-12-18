#!/usr/bin/env bash
# Backup: a consistent PostgreSQL dump plus the encrypted document store, with checksums.
# Quiesce local document writes/deletions for the duration of a local-storage backup.
# Usage: DATABASE_URL=… [FIDO_STORAGE_DIR=… | FIDO_STORAGE=pg] scripts/backup.sh <dest-dir>
# With FIDO_STORAGE=pg (Vercel) the encrypted documents are inside the dump (document_blobs).
# The storage key (FIDO_STORAGE_KEY) is NOT in the backup: keep it in the secret manager,
# separately from backups. Restore: scripts/restore.sh. Tested in tests/ops_readiness.test.ts.
set -euo pipefail
: "${DATABASE_URL:?source database URL}"
mode="${FIDO_STORAGE:-${VERCEL:+pg}}"; mode="${mode:-local}"
case "$mode" in local) : "${FIDO_STORAGE_DIR:?source storage directory}" ;; pg) ;; *) echo 'FIDO_STORAGE must be local or pg' >&2; exit 1 ;; esac
umask 077
dest="${1:?destination directory}"; stamp="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$dest"
# Independent invocations in the same second must never overwrite a previous recovery point.
out="$(mktemp -d "$dest/fido-$stamp-XXXXXX")"
pg_dump --format=custom --no-owner --file "$out/db.dump" "$DATABASE_URL"
if [ "$mode" = pg ]; then
  ( cd "$out" && sha256sum db.dump > SHA256SUMS )
else
  store="$FIDO_STORAGE_DIR"
  if command -v cygpath >/dev/null 2>&1; then store="$(cygpath -u "$store")"; fi
  tar --force-local -C "$store" -czf "$out/storage.tgz" .
  ( cd "$out" && sha256sum db.dump storage.tgz > SHA256SUMS )
fi
echo "$out"
