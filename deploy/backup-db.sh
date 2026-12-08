#!/bin/bash
# Run from cron on a host with PostgreSQL client tools. Keep BACKUP_DIR on an
# encrypted volume: dumps contain application data. DATABASE_URL selects a
# single database; without it, PG* variables select a cluster to enumerate.
# Cluster mode includes global roles by default (password hashes excluded).
# Set BACKUP_GLOBALS=1 to include roles for a DATABASE_URL backup.
set -euo pipefail
umask 077

BACKUP_DIR="${BACKUP_DIR:-/var/backups/trstprep}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
RETENTION_WEEKS="${RETENTION_WEEKS:-4}"
for period in "$RETENTION_DAYS" "$RETENTION_WEEKS"; do
  if [[ ! "$period" =~ ^[1-9][0-9]{0,3}$ ]]; then
    echo "[backup] Retention values must be positive integers (1–9999)." >&2
    exit 2
  fi
done

private_dir() {
  if [[ -L "$1" ]]; then
    echo "[backup] Refusing symbolic-link backup directory: $1" >&2
    exit 2
  fi
  mkdir -p -- "$1"
  if [[ ! -O "$1" ]]; then
    echo "[backup] Backup directory must be owned by the current user: $1" >&2
    exit 2
  fi
  chmod 700 -- "$1"
}
private_dir "$BACKUP_DIR"
daily="$BACKUP_DIR/daily"
weekly="$BACKUP_DIR/weekly"
private_dir "$daily"
private_dir "$weekly"

stamp="$(date -u +%Y%m%dT%H%M%S)"
day="$(date -u +%u)"
pending="$(mktemp -d "$daily/.pending-XXXXXXXX")"
weekly_pending=""
cleanup() {
  if [[ -n "$pending" ]]; then rm -rf -- "$pending"; fi
  if [[ -n "$weekly_pending" ]]; then rm -rf -- "$weekly_pending"; fi
}
trap cleanup EXIT

export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-10}"
export PGHOST="${PGHOST:-localhost}" PGPORT="${PGPORT:-5432}" PGUSER="${PGUSER:-postgres}"
connect=()
include_globals="${BACKUP_GLOBALS:-1}"
if [[ -n "${DATABASE_URL:-}" ]]; then
  connect=(--dbname "$DATABASE_URL")
  include_globals="${BACKUP_GLOBALS:-0}"
fi

echo "[backup] $(date -Iseconds) starting database backup"
if [[ "$include_globals" == "1" ]]; then
  pg_dumpall "${connect[@]}" --globals-only --no-role-passwords | gzip > "$pending/globals.sql.gz"
  gzip -t "$pending/globals.sql.gz"
fi

dump_database() {
  output="$1"
  shift
  pg_dump "$@" --format=custom --no-owner --file "$output"
  pg_restore --list "$output" > /dev/null
}

if [[ -n "${DATABASE_URL:-}" ]]; then
  dump_database "$pending/database.dump" "${connect[@]}"
else
  psql --dbname=postgres -X -A -t -0 -v ON_ERROR_STOP=1 \
    -c "SELECT datname FROM pg_database WHERE NOT datistemplate AND datallowconn ORDER BY datname;" \
    > "$pending/databases.nul"
  index=0
  while IFS= read -r -d '' db; do
    index=$((index + 1))
    dump_database "$pending/database-$index.dump" --dbname "$db"
  done < "$pending/databases.nul"
  if [[ "$index" == 0 ]]; then
    echo "[backup] No databases returned; refusing to publish a backup." >&2
    exit 1
  fi
fi

# Publish complete sets only. A UTC Sunday snapshot has its own retention
# directory so ordinary daily pruning cannot touch it.
suffix="${pending##*-}"
name="snapshot-${stamp}-${suffix}"
if [[ "$day" == "7" ]]; then
  weekly_pending="$(mktemp -d "$weekly/.pending-XXXXXXXX")"
  cp -p -- "$pending/"* "$weekly_pending/"
  mv -T -- "$weekly_pending" "$weekly/$name"
  weekly_pending=""
fi
mv -T -- "$pending" "$daily/$name"
pending=""

# Only rotate complete snapshots managed by this script; leave any legacy
# loose dumps in BACKUP_DIR untouched for an operator to review/migrate.
find "$daily" -mindepth 1 -maxdepth 1 -type d -name 'snapshot-*' \
  -mtime "+$((RETENTION_DAYS - 1))" -exec rm -rf -- {} +
find "$weekly" -mindepth 1 -maxdepth 1 -type d -name 'snapshot-*' \
  -mtime "+$((RETENTION_WEEKS * 7 - 1))" -exec rm -rf -- {} +
echo "[backup] $(date -Iseconds) completed $name"
