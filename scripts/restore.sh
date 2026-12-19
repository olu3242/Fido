#!/usr/bin/env bash
# Restore into an EMPTY database and storage directory, then verify integrity before use.
# Usage: DATABASE_URL=<empty db> FIDO_STORAGE_KEY=… [FIDO_STORAGE_DIR=<empty dir> | FIDO_STORAGE=pg] scripts/restore.sh <backup-dir>
set -euo pipefail
src="${1:?backup directory}"
: "${DATABASE_URL:?empty recovery database URL}"
mode="${FIDO_STORAGE:-${VERCEL:+pg}}"; mode="${mode:-local}"
case "$mode" in local|pg) ;; *) echo 'FIDO_STORAGE must be local or pg' >&2; exit 1 ;; esac
# Every artifact restored below must occur exactly once in the checksum manifest.
# sha256sum -c alone accepts an incomplete list and would leave db.dump unchecked.
manifest_pattern='^[[:xdigit:]]{64} [ *](db[.]dump|storage[.]tgz)$'
dump_entries=0; storage_entries=0
while IFS= read -r line || [ -n "$line" ]; do
  [[ "$line" =~ $manifest_pattern ]] || { echo 'Backup checksum manifest has an invalid artifact entry' >&2; exit 1; }
  case "${BASH_REMATCH[1]}" in
    db.dump) dump_entries=$((dump_entries + 1)) ;;
    storage.tgz) storage_entries=$((storage_entries + 1)) ;;
  esac
done < "$src/SHA256SUMS"
expected_storage=0
if [ -f "$src/storage.tgz" ]; then expected_storage=1; fi
if [ "$dump_entries" -ne 1 ] || [ "$storage_entries" -ne "$expected_storage" ]; then
  echo 'Backup checksum manifest must cover each restored artifact exactly once' >&2; exit 1
fi
( cd "$src" && sha256sum -c SHA256SUMS )
# Refuse a mode mismatch before making any changes. Otherwise a local archive could be
# restored with verification pointed at document_blobs (or vice versa).
if [ -f "$src/storage.tgz" ]; then
  [ "$mode" = local ] || { echo 'Local backup requires FIDO_STORAGE=local' >&2; exit 1; }
  : "${FIDO_STORAGE_DIR:?empty recovery storage directory}"
  store="$FIDO_STORAGE_DIR"
  if command -v cygpath >/dev/null 2>&1; then store="$(cygpath -u "$store")"; fi
  if [ -L "$store" ] || { [ -e "$store" ] && [ ! -d "$store" ]; }; then
    echo 'Recovery storage directory must be empty and must not be a symlink' >&2; exit 1
  fi
  if [ -d "$store" ]; then
    entries="$(find "$store" -mindepth 1 -maxdepth 1 -print -quit)"
    [ -z "$entries" ] || { echo 'Recovery storage directory must be empty' >&2; exit 1; }
  fi
else
  [ "$mode" = pg ] || { echo 'Database-only backup requires FIDO_STORAGE=pg' >&2; exit 1; }
fi
# A new database has only the public schema and PostgreSQL built-ins. Checking functions,
# types, schemas and large objects as well as relations prevents a partial restore into
# a target that happens to have no tables. This query does not mutate the target.
occupied="$(psql --no-psqlrc --tuples-only --no-align --set=ON_ERROR_STOP=1 --dbname "$DATABASE_URL" --command "
select exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname !~ '^pg_' and n.nspname <> 'information_schema')
    or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname !~ '^pg_' and n.nspname <> 'information_schema')
    or exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname !~ '^pg_' and n.nspname <> 'information_schema')
    or exists (select 1 from pg_namespace where nspname !~ '^pg_' and nspname not in ('information_schema', 'public'))
    or exists (select 1 from pg_largeobject_metadata);")"
occupied="$(printf '%s' "$occupied" | tr -d '\r')"
[ "$occupied" = f ] || { echo 'Recovery database must be empty; use a new isolated database' >&2; exit 1; }
# A failed database restore rolls back every statement, rather than leaving half a schema.
pg_restore --no-owner --exit-on-error --single-transaction --dbname "$DATABASE_URL" "$src/db.dump"
if [ "$mode" = local ]; then
  mkdir -p "$store"
  tar --force-local --keep-old-files --no-same-owner --no-same-permissions -C "$store" -xzf "$src/storage.tgz"
fi
FIDO_STORAGE="$mode" node "$(dirname "$0")/verify.ts"
