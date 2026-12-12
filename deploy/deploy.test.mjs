import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { afterEach, test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync,
  readlinkSync, symlinkSync, copyFileSync, rmSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const roots = [];
const apiImage = `ghcr.io/example/app-api@sha256:${'a'.repeat(64)}`;
const gatewayImage = `ghcr.io/example/app-gateway@sha256:${'b'.repeat(64)}`;
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'proxi-deploy-test-')));
  roots.push(root);
  const bin = join(root, 'bin'); mkdirSync(bin);
  const log = join(root, 'commands.jsonl');
  writeFileSync(join(bin, 'docker'), `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2), env = process.env;
appendFileSync(env.FAKE_LOG, JSON.stringify(args)+'\\n');
if (args[0] === 'ps') { if (!env.FAIL_DATABASE) console.log('existing-postgres'); }
else if (args.includes('login')) {
  if (readFileSync(0,'utf8').trim() !== 'test-registry-token') process.exit(2);
} else if (args[0] === '--config' && args.includes('pull') && env.FAIL_PULL) process.exit(1);
else if (args.includes('exec') && args.includes('printenv')) console.log('proxiapp_test');
else if (args.some(arg => arg.includes('SELECT NOT EXISTS'))) console.log(env.MOCK_RUB_CUTOVER || 'f');
else if (args.includes('pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc')) {
  if (env.EXPECT_SAVED_BACKUP && readFileSync(env.EXPECT_BACKUP_PATH,'utf8') !== env.EXPECT_SAVED_BACKUP) process.exit(2);
  if (env.FAIL_BACKUP) { process.stdout.write('incomplete-dump'); process.exit(1); }
  if (!env.EMPTY_BACKUP) process.stdout.write(env.MOCK_BACKUP_DATA || 'test-pg-dump');
} else if (args.includes('run')) {
  if (args.includes('--entrypoint')) {
    if (env.FAIL_CONFIG) process.exit(1);
    const child=spawnSync(process.execPath,args.slice(args.indexOf('migrate')+1),{
      cwd:env.FAKE_APP_ROOT,env,input:readFileSync(0),encoding:'utf8'
    });
    process.stderr.write(child.stderr || '');
    process.exit(child.status ?? 1);
  } else if (env.FAIL_MIGRATION) process.exit(1);
} else if (args.includes('up') && env.FAIL_UP) process.exit(1);
else if (args.includes('exec') && args.includes('api') && env.FAIL_HEALTH) process.exit(1);
`, { mode: 0o755 });
  writeFileSync(join(bin, 'flock'), '#!/bin/sh\n[ "${FAIL_LOCK:-}" != "1" ]\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_LOG: log };
  return { root, env, commands: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [] };
}

function serverFixture() {
  const f = fixture();
  const release = join(f.root, '.deploy', 'releases', 'candidate');
  const previous = join(f.root, '.deploy', 'releases', 'old');
  mkdirSync(join(release, 'deploy'), { recursive: true }); mkdirSync(previous);
  for (const name of ['server.sh', 'compose.production.yml']) copyFileSync(join(repo, 'deploy', name), join(release, 'deploy', name));
  copyFileSync(join(repo, 'docker-compose.yml'), join(release, 'docker-compose.yml'));
  writeFileSync(join(release, 'images.env'), `PROXI_API_IMAGE=${apiImage}\nPROXI_GATEWAY_IMAGE=${gatewayImage}\n`);
  const originalEnv = 'NODE_ENV=production\nTEST_SECRET=must-remain-local\n';
  writeFileSync(join(f.root, '.env'), originalEnv);
  writeFileSync(join(f.root, '.env.ce'), 'TEST_PROVIDER_SECRET=also-local\n');
  const app = join(f.root, 'app'); mkdirSync(join(app, 'apps/api/dist'), { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"type":"module"}');
  writeFileSync(join(app, 'apps/api/dist/config.js'), `export const config = {
    NODE_ENV: process.env.MOCK_NODE_ENV || 'production',
    BALANCE_MIGRATION_USD_RUB_RATE: process.env.MOCK_MIGRATION_RATE || '',
    DATABASE_URL: process.env.MOCK_DATABASE_URL || 'postgres://fixture:fixture@postgres:5432/proxiapp_test'
  };`);
  mkdirSync(join(app, 'apps/api/dist/db'));
  writeFileSync(join(app, 'apps/api/dist/db/index.js'), `export const sql = async () => [{populated: true}]; export const closeDatabase = async () => {};`);
  const current = join(f.root, '.deploy', 'current'); symlinkSync(previous, current);
  return { ...f, release, previous, current, originalEnv,
    run: (flags = {}) => spawnSync('bash', [join(release, 'deploy/server.sh'), f.root, 'existing-project', 'example', 'https://api.example.test/health/ready'],
      { env: { ...f.env, FAKE_APP_ROOT: app, ...flags }, input: 'test-registry-token\n', encoding: 'utf8' }) };
}

for (const flags of [
  { MOCK_NODE_ENV: 'development' },
  { MOCK_DATABASE_URL: 'postgres://fixture:fixture@external.example.test/proxiapp_test' },
  { MOCK_DATABASE_URL: 'postgres://fixture:fixture@postgres:5432/another_database' },
  { MOCK_DATABASE_URL: 'invalid-url-with-private-fixture-password' },
]) {
  test(`real preflight rejects configuration that cannot use this production backup: ${Object.keys(flags)[0]}=${Object.values(flags)[0]}`, () => {
    const f = serverFixture(), result = f.run(flags);
    assert.notEqual(result.status, 0);
    assert.equal(readlinkSync(f.current), f.previous);
    if (flags.MOCK_DATABASE_URL) assert.ok(!result.stderr.includes(flags.MOCK_DATABASE_URL));
    assert.ok(!f.commands().some(args => args.includes('up') || (args.includes('run') && !args.includes('--entrypoint'))));
    assert.equal(readdirSync(join(f.root, '.deploy/backups')).length, 0);
  });
}

test('successful deployment backs up before migration, uses existing database and never builds on the host', () => {
  const f = serverFixture(), result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const commands = f.commands();
  const backup = commands.findIndex(args => args.some(s => s.startsWith('pg_dump ')));
  const migration = commands.findIndex(args => args.includes('run') && !args.includes('--entrypoint'));
  const up = commands.findIndex(args => args.includes('up'));
  const health = commands.findIndex(args => args.includes('exec') && args.includes('api'));
  assert.ok(backup >= 0 && backup < migration && migration < up && up < health);
  assert.ok(commands[up].includes('--no-build') && commands[up].includes('--no-deps'));
  assert.ok(commands[up].includes('node-exporter'), 'deploy must start the host metrics collector');
  assert.ok(commands.some(args => args.includes('pull') && args.includes('node-exporter')));
  assert.ok(!commands[up].includes('postgres'));
  assert.ok(commands.every(args => !args.some(arg => ['down', 'build', 'prune', '--volumes'].includes(arg))));
  assert.equal(readlinkSync(f.current), f.release);
  assert.equal(readlinkSync(join(f.root, '.deploy/previous')), f.previous);
  assert.equal(readFileSync(join(f.root, '.env'), 'utf8'), f.originalEnv);
  assert.equal(readlinkSync(join(f.release, '.env')), join(f.root, '.env'));
  const dumps = readdirSync(join(f.root, '.deploy/backups'));
  assert.deepEqual(dumps, ['latest.dump']);
  assert.equal(readFileSync(join(f.root, '.deploy/backups', dumps[0]), 'utf8'), 'test-pg-dump');
  assert.ok(!JSON.stringify(commands).includes('test-registry-token'));
  const login = commands.find(args => args.includes('login'));
  assert.ok(!existsSync(login[1]), 'temporary registry credentials must be removed');
});

test('repeated deployments keep only the latest complete database snapshot', () => {
  const f = serverFixture();
  const backups = join(f.root, '.deploy/backups');
  const latest = join(backups, 'latest.dump');
  const first = f.run({ MOCK_BACKUP_DATA: 'first-complete-snapshot' });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(readFileSync(latest, 'utf8'), 'first-complete-snapshot');
  const second = f.run({ MOCK_BACKUP_DATA: 'second-complete-snapshot',
    EXPECT_BACKUP_PATH: latest, EXPECT_SAVED_BACKUP: 'first-complete-snapshot' });
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(readdirSync(backups), ['latest.dump']);
  assert.equal(readFileSync(latest, 'utf8'), 'second-complete-snapshot');
  assert.equal(statSync(latest).mode & 0o777, 0o600);
});

for (const failure of ['FAIL_BACKUP', 'EMPTY_BACKUP']) {
  test(`${failure}: preserves the previous complete snapshot and removes the failed temporary dump`, () => {
    const f = serverFixture();
    const backups = join(f.root, '.deploy/backups'); mkdirSync(backups);
    const latest = join(backups, 'latest.dump'); writeFileSync(latest, 'previous-good-snapshot');
    const legacy = `20261128T120000Z-${'c'.repeat(40)}-123-1.dump`;
    writeFileSync(join(backups, legacy), 'older-snapshot');
    const result = f.run({ [failure]: '1', EXPECT_BACKUP_PATH: latest, EXPECT_SAVED_BACKUP: 'previous-good-snapshot' });
    assert.notEqual(result.status, 0);
    assert.equal(readFileSync(latest, 'utf8'), 'previous-good-snapshot');
    assert.deepEqual(readdirSync(backups).sort(), [legacy, 'latest.dump'].sort());
    assert.ok(!f.commands().some(args => args.includes('run') && !args.includes('--entrypoint')));
  });
}

test('removes legacy automatic dumps only after saving a complete replacement', () => {
  const f = serverFixture();
  const backups = join(f.root, '.deploy/backups'); mkdirSync(backups);
  const legacy = `20261128T120000Z-${'c'.repeat(40)}-123-1.dump`;
  writeFileSync(join(backups, legacy), 'older-snapshot');
  writeFileSync(join(backups, legacy + '.partial'), 'interrupted-legacy-dump');
  writeFileSync(join(backups, 'latest.dump.partial'), 'interrupted-latest-dump');
  writeFileSync(join(backups, 'manual.dump'), 'manual-snapshot');
  mkdirSync(join(backups, 'archive'));
  writeFileSync(join(backups, 'archive', legacy), 'separately-managed-snapshot');
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(backups).sort(), ['archive', 'latest.dump', 'manual.dump']);
  assert.equal(readFileSync(join(backups, 'latest.dump'), 'utf8'), 'test-pg-dump');
  assert.equal(statSync(join(backups, 'latest.dump')).mode & 0o777, 0o600);
  assert.equal(readFileSync(join(backups, 'manual.dump'), 'utf8'), 'manual-snapshot');
  assert.equal(readFileSync(join(backups, 'archive', legacy), 'utf8'), 'separately-managed-snapshot');
});

for (const [flag, hasBackup, canMigrate, canUpdate] of [
  ['FAIL_LOCK', false, false, false],
  ['FAIL_DATABASE', false, false, false],
  ['FAIL_PULL', false, false, false],
  ['FAIL_CONFIG', false, false, false],
  ['FAIL_BACKUP', false, false, false],
  ['EMPTY_BACKUP', false, false, false],
  ['FAIL_MIGRATION', true, true, false],
  ['FAIL_UP', true, true, true],
  ['FAIL_HEALTH', true, true, true],
]) {
  test(`${flag}: deployment fails without recording success or advancing past the failed stage`, () => {
    const f = serverFixture(), result = f.run({ [flag]: '1' });
    assert.notEqual(result.status, 0);
    assert.equal(readlinkSync(f.current), f.previous);
    assert.equal(readFileSync(join(f.root, '.env'), 'utf8'), f.originalEnv);
    const commands = f.commands();
    assert.equal(commands.some(args => args.includes('run') && !args.includes('--entrypoint')), canMigrate);
    assert.equal(commands.some(args => args.includes('up')), canUpdate);
    const files = readdirSync(join(f.root, '.deploy/backups'));
    assert.equal(files.some(name => name.endsWith('.dump')), hasBackup);
    assert.ok(!files.some(name => name.endsWith('.partial')));
    const login = commands.find(args => args.includes('login'));
    if (login) assert.ok(!existsSync(login[1]));
  });
}

function clientFixture() {
  const f = fixture();
  const archive = join(f.root, 'uploaded.tar.gz');
  writeFileSync(join(f.root, 'bin/ssh'), `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const args=process.argv.slice(2);
appendFileSync(process.env.FAKE_LOG,JSON.stringify(args)+'\\n');
if(args.at(-1).includes('tar --no-same-owner')) writeFileSync(process.env.FAKE_ARCHIVE,readFileSync(0));
else if(readFileSync(0,'utf8').trim()!=='test-registry-token') process.exit(2);
`, { mode: 0o755 });
  const env = { ...f.env, FAKE_ARCHIVE: archive, DEPLOY_HOST: 'host.example.test', DEPLOY_USER: 'deploy', DEPLOY_PATH: '/srv/proxiapp',
    DEPLOY_PORT: '22',
    DEPLOY_PROJECT_NAME: 'existing-project', DEPLOY_HEALTH_URL: 'https://api.example.test/health/ready',
    DEPLOY_SSH_KEY: 'synthetic-test-private-key', DEPLOY_KNOWN_HOSTS: 'synthetic-test-host-key',
    DEPLOY_API_IMAGE: apiImage, DEPLOY_GATEWAY_IMAGE: gatewayImage, GHCR_USERNAME: 'example', GHCR_TOKEN: 'test-registry-token',
    GITHUB_SHA: 'c'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1' };
  return { ...f, archive, run: (flags = {}) => spawnSync('bash', ['deploy/client.sh'], { cwd: repo, env: { ...env, ...flags }, encoding: 'utf8' }) };
}

test('release upload contains only deploy configuration, pins host identity and sends the registry token via stdin', () => {
  const f = clientFixture(), result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const entries = spawnSync('tar', ['-tzf', f.archive], { encoding: 'utf8' });
  assert.equal(entries.status, 0);
  const paths = entries.stdout.trim().split('\n').map(p => p.replace(/^\.\//, ''));
  assert.ok(paths.includes('images.env') && paths.includes('deploy/server.sh') && paths.includes('docker-compose.yml'));
  for (const file of ['observability/prometheus/recording.yml', 'observability/grafana/dashboards/ksapi-server.json',
    'observability/grafana/dashboards/ksapi-api.json', 'observability/grafana/dashboards/ksapi-keys.json']) {
    assert.ok(paths.includes(file), `release must include ${file}`);
  }
  assert.ok(paths.every(p => p === '' || ['docker-compose.yml', 'images.env', 'deploy/', 'deploy/server.sh', 'deploy/compose.production.yml'].includes(p) || p.startsWith('observability/')));
  const commands = f.commands(); assert.equal(commands.length, 2);
  assert.ok(commands.every(args => args.includes('StrictHostKeyChecking=yes') && args.includes('BatchMode=yes')));
  assert.ok(!JSON.stringify(commands).includes('test-registry-token'));
  assert.ok(!result.stdout.includes('synthetic-test-private-key') && !result.stderr.includes('synthetic-test-private-key'));
  const keyPath = commands[0][commands[0].indexOf('-i') + 1];
  assert.ok(!existsSync(keyPath), 'temporary SSH credentials must be removed');
  const unpacked = join(f.root, 'unpacked'); mkdirSync(unpacked);
  const uploadCommand = commands[0].at(-1);
  assert.match(uploadCommand, /umask 077/);
  const tarFlags = uploadCommand.match(/tar ((?:--[a-z-]+ )+)-xzf/)[1].trim().split(' ');
  assert.equal(spawnSync('bash', ['-c', 'umask 077; tar "$@"', '--', ...tarFlags, '-xzf', f.archive, '-C', unpacked]).status, 0);
  assert.equal(readFileSync(join(unpacked, 'images.env'), 'utf8'), `PROXI_API_IMAGE=${apiImage}\nPROXI_GATEWAY_IMAGE=${gatewayImage}\n`);
  assert.equal(statSync(join(unpacked, 'observability/prometheus/prometheus.yml')).mode & 0o777, 0o644);
  assert.equal(statSync(join(unpacked, 'observability/prometheus')).mode & 0o777, 0o755);
});

for (const values of [
  { DEPLOY_SSH_KEY: '' },
  { DEPLOY_KNOWN_HOSTS: '' },
  { DEPLOY_PATH: '/srv/app; echo injected' },
  { DEPLOY_PATH: '/' },
  { DEPLOY_HEALTH_URL: 'http://api.example.test/health/ready' },
  { DEPLOY_API_IMAGE: 'ghcr.io/example/app-api:latest' },
  { DEPLOY_PORT: '65536' },
]) {
  test(`rejects invalid or missing deployment settings before SSH: ${Object.keys(values)[0]}=${Object.values(values)[0]}`, () => {
    const f = clientFixture(), result = f.run(values);
    assert.notEqual(result.status, 0);
    assert.equal(f.commands().length, 0);
  });
}

test('real Compose merge uses pinned images, existing volumes and release monitoring files without builds', () => {
  let command = ['docker', 'compose'];
  if (spawnSync(command[0], [...command.slice(1), 'version'], { stdio: 'ignore' }).status !== 0) command = ['docker-compose'];
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'proxi-compose-test-'))); roots.push(root);
  const release = join(root, 'release'); mkdirSync(join(release, 'deploy'), { recursive: true });
  copyFileSync(join(repo, 'docker-compose.yml'), join(release, 'docker-compose.yml'));
  copyFileSync(join(repo, 'deploy/compose.production.yml'), join(release, 'deploy/compose.production.yml'));
  writeFileSync(join(root, '.env'), 'NODE_ENV=production\nPUBLIC_APP_URL=https://api.example.test\nPAYMENT_METHODS=ton\nALLOW_MOCK_PAYMENTS=false\nTON_RECEIVER_ADDRESS=test-only-placeholder\n');
  writeFileSync(join(root, '.env.ce'), 'CE_PROVISION_EMAIL=fixture@example.test\n');
  symlinkSync(join(root, '.env'), join(release, '.env'));
  symlinkSync(join(root, '.env.ce'), join(release, '.env.ce'));
  // CI exports NODE_ENV=test and database credentials; they must not override this production fixture.
  const cliEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['PATH', 'HOME', 'TMPDIR', 'USER', 'LANG', 'LC_ALL'].includes(key) || key.startsWith('DOCKER_')));
  const result = spawnSync(command[0], [...command.slice(1), '--project-name', 'existing-project', '--env-file', join(root, '.env'),
    '-f', join(release, 'docker-compose.yml'), '-f', join(release, 'deploy/compose.production.yml'), 'config', '--format', 'json'],
  { cwd: root, encoding: 'utf8', env: { ...cliEnvironment, PROXI_API_IMAGE: apiImage, PROXI_GATEWAY_IMAGE: gatewayImage } });
  assert.equal(result.status, 0, result.stderr || 'Docker Compose v2.24.4+ is required for this configuration check.');
  const config = JSON.parse(result.stdout);
  for (const service of ['migrate', 'api', 'worker']) {
    assert.equal(config.services[service].image, apiImage);
    assert.equal(config.services[service].build, undefined);
    assert.equal(config.services[service].environment.NODE_ENV, 'production');
    assert.equal(config.services[service].environment.TON_RECEIVER_ADDRESS, 'test-only-placeholder');
  }
  assert.equal(config.services.nginx.image, gatewayImage);
  assert.equal(config.services.nginx.build, undefined);
  assert.equal(config.services.worker.environment.CE_PROVISION_EMAIL, 'fixture@example.test');
  assert.equal(config.volumes.postgres_data.name, 'existing-project_postgres_data');
  assert.ok(config.services.api.healthcheck.test.join(' ').includes('/health/ready'));
  assert.equal(config.services.prometheus.volumes[0].source, join(release, 'observability/prometheus/prometheus.yml'));
  assert.equal(config.services['node-exporter'].pid, 'host');
  assert.equal(config.services['node-exporter'].ports, undefined, 'host metrics must not be published to the internet');
  assert.equal(config.services['node-exporter'].volumes[0].source, '/');
  assert.equal(config.services['node-exporter'].volumes[0].read_only, true);
  assert.ok(config.services.prometheus.volumes.some(volume => volume.target === '/etc/prometheus/recording.yml'));
});

test('RUB cutover validates the conversion rate before stopping, then drains before backup and migration', () => {
  const f = serverFixture(), result = f.run({ MOCK_RUB_CUTOVER: 't', MOCK_MIGRATION_RATE: '90' });
  assert.equal(result.status, 0, result.stderr);
  const commands = f.commands();
  const stop = commands.findIndex(args => args.includes('stop'));
  const backup = commands.findIndex(args => args.some(arg => arg.startsWith('pg_dump ')));
  const migration = commands.findIndex(args => args.includes('run') && !args.includes('--entrypoint'));
  const up = commands.findIndex(args => args.includes('up'));
  assert.ok(stop >= 0 && stop < backup && backup < migration && migration < up);
  assert.ok(commands[stop].includes('api') && commands[stop].includes('worker'));
  assert.ok(commands[migration].includes('BALANCE_MIGRATION_OFFLINE=true'));
});

test('missing conversion rate stops deployment before draining or overwriting the backup', () => {
  const f = serverFixture(), result = f.run({ MOCK_RUB_CUTOVER: 't' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /BALANCE_MIGRATION_USD_RUB_RATE/);
  assert.ok(!f.commands().some(args => args.includes('stop') || args.includes('up') || args.some(arg => arg.startsWith('pg_dump '))));
  assert.equal(readlinkSync(f.current), f.previous);
});

test('failed RUB migration never restarts old containers against converted balances', () => {
  const f = serverFixture(), result = f.run({ MOCK_RUB_CUTOVER: 't', MOCK_MIGRATION_RATE: '90', FAIL_MIGRATION: '1' });
  assert.notEqual(result.status, 0);
  assert.ok(f.commands().some(args => args.includes('stop')));
  assert.ok(!f.commands().some(args => args.includes('up') || args.includes('start')));
  assert.equal(readlinkSync(f.current), f.previous);
  assert.equal(readFileSync(join(f.root, '.deploy/backups/latest.dump'), 'utf8'), 'test-pg-dump');
});
