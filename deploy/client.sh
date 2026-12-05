#!/usr/bin/env bash
# Runs on the GitHub-hosted runner. Never archive the repository's .env files.
set -Eeuo pipefail
umask 077

fail() { printf 'Deployment configuration error: %s\n' "$*" >&2; exit 1; }
for name in DEPLOY_HOST DEPLOY_USER DEPLOY_PATH DEPLOY_PROJECT_NAME DEPLOY_HEALTH_URL \
  DEPLOY_SSH_KEY DEPLOY_KNOWN_HOSTS DEPLOY_API_IMAGE DEPLOY_GATEWAY_IMAGE \
  GHCR_USERNAME GHCR_TOKEN GITHUB_SHA GITHUB_RUN_ID GITHUB_RUN_ATTEMPT; do
  [[ -n ${!name:-} ]] || fail "Set $name (see docs/DEPLOYMENT_RU.md)."
done
DEPLOY_PORT=${DEPLOY_PORT:-22}
# Supplied by Actions and checked through indirect expansion in the loop above.
# shellcheck disable=SC2153
[[ $DEPLOY_HOST =~ ^[a-zA-Z0-9][a-zA-Z0-9.:-]*$ ]] || fail 'Invalid DEPLOY_HOST.'
[[ $DEPLOY_USER =~ ^[a-z_][a-z0-9_-]*$ ]] || fail 'Invalid DEPLOY_USER.'
[[ $DEPLOY_PORT =~ ^[0-9]{1,5}$ ]] || fail 'Invalid DEPLOY_PORT.'
((10#$DEPLOY_PORT > 0 && 10#$DEPLOY_PORT <= 65535)) || fail 'Invalid DEPLOY_PORT.'
[[ $DEPLOY_PATH =~ ^/[a-zA-Z0-9_./-]+$ && $DEPLOY_PATH != *'..'* ]] || fail 'DEPLOY_PATH must be an absolute path without spaces or .. .'
[[ $DEPLOY_PROJECT_NAME =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'Invalid DEPLOY_PROJECT_NAME.'
[[ $DEPLOY_HEALTH_URL =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/health/ready$ ]] || fail 'DEPLOY_HEALTH_URL must be https://your-domain/health/ready.'
[[ $GITHUB_SHA =~ ^[a-f0-9]{40}$ && $GITHUB_RUN_ID =~ ^[0-9]+$ && $GITHUB_RUN_ATTEMPT =~ ^[0-9]+$ ]] || fail 'Invalid release identifier.'
[[ $GHCR_USERNAME =~ ^[a-zA-Z0-9_-]+(\[bot\])?$ ]] || fail 'Invalid GHCR_USERNAME.'
for image in "$DEPLOY_API_IMAGE" "$DEPLOY_GATEWAY_IMAGE"; do
  [[ $image =~ ^ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$ ]] || fail 'Images must use immutable GHCR digests.'
done

work_dir=$(mktemp -d)
trap 'rm -rf -- "$work_dir"' EXIT
printf '%s\n' "$DEPLOY_SSH_KEY" > "$work_dir/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$work_dir/known_hosts"
ssh_args=(-i "$work_dir/key" -p "$DEPLOY_PORT" -o BatchMode=yes -o IdentitiesOnly=yes
  -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$work_dir/known_hosts"
  -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)
destination="$DEPLOY_USER@$DEPLOY_HOST"
release_id="$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
remote_dir="${DEPLOY_PATH%/}/.deploy/releases/$release_id"

mkdir -p "$work_dir/bundle/deploy"
cp docker-compose.yml "$work_dir/bundle/"
cp deploy/compose.production.yml deploy/server.sh "$work_dir/bundle/deploy/"
cp -R observability "$work_dir/bundle/"
printf 'PROXI_API_IMAGE=%s\nPROXI_GATEWAY_IMAGE=%s\n' \
  "$DEPLOY_API_IMAGE" "$DEPLOY_GATEWAY_IMAGE" > "$work_dir/bundle/images.env"
# Bind-mounted monitoring configuration must be readable by non-root containers.
# Only this public configuration bundle gets these permissions; SSH files stay private.
find "$work_dir/bundle" -type d -exec chmod 755 {} +
find "$work_dir/bundle" -type f -exec chmod 644 {} +

# All remote command arguments are validated above; no credential is a command argument.
tar -czf "$work_dir/release.tar.gz" -C "$work_dir/bundle" .
# Expand the validated runner values locally to form the remote command.
# shellcheck disable=SC2029
ssh "${ssh_args[@]}" "$destination" \
  "set -eu; umask 077; mkdir -p '$remote_dir'; tar --no-same-owner --same-permissions -xzf - -C '$remote_dir'" < "$work_dir/release.tar.gz"
# shellcheck disable=SC2029
printf '%s\n' "$GHCR_TOKEN" | ssh "${ssh_args[@]}" "$destination" \
  "bash '$remote_dir/deploy/server.sh' '${DEPLOY_PATH%/}' '$DEPLOY_PROJECT_NAME' '$GHCR_USERNAME' '$DEPLOY_HEALTH_URL'"
