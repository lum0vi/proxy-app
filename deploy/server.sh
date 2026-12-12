#!/usr/bin/env bash
# Runs on the Linux host; stdin contains the short-lived GHCR read token.
set -Eeuo pipefail
umask 077

fail() { printf 'Deployment failed: %s\n' "$*" >&2; exit 1; }
[[ $# == 4 ]] || fail 'Expected deployment path, Compose project, registry user and health URL.'
deploy_root=$1
project=$2
registry_user=$3
health_url=$4
release_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
state_dir="$deploy_root/.deploy"
[[ -f "$deploy_root/.env" ]] || fail "Create the production .env at $deploy_root/.env."
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'Invalid Compose project name.'
[[ $health_url =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/health/ready$ ]] || fail 'A public HTTPS readiness URL is required.'
command -v flock >/dev/null || fail 'Install flock (util-linux).'
docker compose version >/dev/null || fail 'Install Docker Compose v2.24.4 or newer.'
mkdir -p "$state_dir/backups"
exec 9> "$state_dir/deploy.lock"
flock -n 9 || fail 'Another deployment is running on this host.'

# Read only the two validated image references, never source the production .env.
PROXI_API_IMAGE=$(sed -n 's/^PROXI_API_IMAGE=//p' "$release_dir/images.env")
PROXI_GATEWAY_IMAGE=$(sed -n 's/^PROXI_GATEWAY_IMAGE=//p' "$release_dir/images.env")
for image in "$PROXI_API_IMAGE" "$PROXI_GATEWAY_IMAGE"; do
  [[ $image =~ ^ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$ ]] || fail 'Invalid image digest.'
done
export PROXI_API_IMAGE PROXI_GATEWAY_IMAGE
ln -sfn "$deploy_root/.env" "$release_dir/.env"
if [[ -f "$deploy_root/.env.ce" ]]; then ln -sfn "$deploy_root/.env.ce" "$release_dir/.env.ce"; fi
compose=(docker compose --project-name "$project" --env-file "$deploy_root/.env"
  -f "$release_dir/docker-compose.yml" -f "$release_dir/deploy/compose.production.yml")
"${compose[@]}" config --quiet

# Require the existing database. A mistyped project must never create an empty replacement.
postgres_id=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=postgres')
[[ -n $postgres_id && $postgres_id != *$'\n'* ]] || fail 'Expected one running PostgreSQL container. Check DEPLOY_PROJECT_NAME and start the existing database.'

registry_config=$(mktemp -d)
backup_partial=''
cleanup() {
  local status=$?
  rm -rf -- "$registry_config"
  if [[ -n $backup_partial ]]; then rm -f -- "$backup_partial"; fi
  if ((status != 0)); then
    printf 'Release was not marked successful: %s\nDatabase backups: %s/backups\n' "$release_dir" "$state_dir" >&2
  fi
}
trap cleanup EXIT
docker --config "$registry_config" login ghcr.io --username "$registry_user" --password-stdin
docker --config "$registry_config" pull "$PROXI_API_IMAGE"
docker --config "$registry_config" pull "$PROXI_GATEWAY_IMAGE"
rm -rf -- "$registry_config"
"${compose[@]}" pull postgres-exporter nginx-exporter node-exporter prometheus grafana

printf 'Validating production configuration…\n'
expected_database=$("${compose[@]}" exec -T postgres printenv POSTGRES_DB)
"${compose[@]}" run --rm -T --no-deps --entrypoint node migrate --input-type=module - "$expected_database" <<'NODE'
const { config } = await import('./apps/api/dist/config.js');
if (config.NODE_ENV !== 'production') throw new Error('NODE_ENV must be production');
let database;
try { database = new URL(config.DATABASE_URL); }
catch { throw new Error('DATABASE_URL must be a valid PostgreSQL URL'); }
if (!process.argv[2] || !['postgres:', 'postgresql:'].includes(database.protocol)
  || database.hostname !== 'postgres' || !['', '5432'].includes(database.port)
  || decodeURIComponent(database.pathname.slice(1)) !== process.argv[2]) {
  throw new Error('DATABASE_URL must target the existing postgres service and its POSTGRES_DB; otherwise the backup would cover a different database.');
}
NODE

rub_cutover=$("${compose[@]}" exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT NOT EXISTS (SELECT 1 FROM schema_migrations WHERE filename = '\''027_rub_balances_and_prodamus.sql'\'')"')
[[ $rub_cutover == t || $rub_cutover == f ]] || fail 'Unable to determine RUB migration status.'
if [[ $rub_cutover == t ]]; then
  printf 'Checking RUB conversion settings before stopping application…\n'
  "${compose[@]}" run --rm -T --no-deps --entrypoint node migrate --input-type=module - <<'NODE'
const { config } = await import('./apps/api/dist/config.js');
const { sql, closeDatabase } = await import('./apps/api/dist/db/index.js');
try {
  const [existing] = await sql`SELECT EXISTS (SELECT 1 FROM orders) AS populated`;
  if (existing.populated && !(Number(config.BALANCE_MIGRATION_USD_RUB_RATE || config.BALANCE_MIGRATION_USDT_RUB_RATE) > 0)) {
    throw new Error('Set BALANCE_MIGRATION_USD_RUB_RATE before migrating existing balances. See docs/PRODAMUS_RU.md.');
  }
} finally { await closeDatabase(); }
NODE
  # Old processes hold in-memory USD accounting snapshots. Drain them before
  # converting the database; never restart the old image against RUB balances.
  printf 'Draining API and worker for the one-time RUB currency conversion…\n'
  "${compose[@]}" stop --timeout 930 api worker
fi

backup="$state_dir/backups/latest.dump"
[[ ! -d $backup ]] || fail 'The latest backup path must be a file.'
backup_partial="$backup.partial"
# Discard a stale partial file before opening a new private file under umask 077.
rm -f -- "$backup_partial"
printf 'Backing up PostgreSQL…\n'
# These variables belong to the PostgreSQL container, not the SSH user's shell.
# shellcheck disable=SC2016
"${compose[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$backup_partial"
[[ -s $backup_partial ]] || fail 'PostgreSQL backup is empty.'
# Both paths are on the same filesystem. Keep the previous snapshot until pg_dump
# finishes successfully, then atomically replace it with the complete new snapshot.
mv -- "$backup_partial" "$backup"
backup_partial=''

# Remove only backups produced by the earlier timestamped naming scheme, after
# the new snapshot is safe. Do not touch manual files or descend into directories.
for old_backup in "$state_dir/backups/"*.dump "$state_dir/backups/"*.dump.partial; do
  if [[ -f $old_backup && ${old_backup##*/} =~ ^[0-9]{8}T[0-9]{6}Z-[a-f0-9]{40}-[0-9]+-[0-9]+\.dump(\.partial)?$ ]]; then
    rm -f -- "$old_backup"
  fi
done

printf 'Applying migrations…\n'
"${compose[@]}" run --rm -T --no-deps -e BALANCE_MIGRATION_OFFLINE=true migrate
printf 'Updating application and monitoring containers…\n'
"${compose[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 180 \
  api worker nginx postgres-exporter nginx-exporter node-exporter prometheus grafana

printf 'Checking gateway and public HTTPS readiness…\n'
"${compose[@]}" exec -T api node --input-type=module - "$health_url" <<'NODE'
const urls = ['http://nginx/health/ready', process.argv[2]];
for (const url of urls) {
  let ready = false;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
      if (response.ok && (await response.json()).status === 'ready') { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 5_000));
  }
  if (!ready) throw new Error(`Readiness failed: ${url}`);
}
NODE

if [[ -L "$state_dir/current" ]]; then
  ln -sfn "$(readlink "$state_dir/current")" "$state_dir/previous"
fi
ln -sfn "$release_dir" "$state_dir/current"
printf 'Deployment succeeded: %s\nBackup: %s\n' "$(basename "$release_dir")" "$backup"
