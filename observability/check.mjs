import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const dashboardDir = join(root, 'observability/grafana/dashboards');
const files = readdirSync(dashboardDir).filter(name => name.endsWith('.json')).map(name => join(dashboardDir, name));
files.push(join(root, 'tests/load/grafana-dashboard.json'));
const uids = new Set(), queries = new Set();
for (const file of files) {
  const dashboard = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(dashboard.uid && !uids.has(dashboard.uid), `Missing or duplicated dashboard UID in ${file}`);
  uids.add(dashboard.uid);
  if (dashboard.refresh === '15s') {
    assert.ok(dashboard.timepicker?.refresh_intervals?.includes('15s'),
      `Grafana does not enable a custom refresh interval unless it is in timepicker.refresh_intervals: ${file}`);
  }
  const ids = new Set();
  for (const panel of dashboard.panels) {
    assert.ok(!ids.has(panel.id), `Duplicated panel ${panel.id} in ${file}`);
    ids.add(panel.id);
    for (const other of dashboard.panels) {
      if (panel === other) continue;
      const a = panel.gridPos, b = other.gridPos;
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
        `Overlapping panels ${panel.id} and ${other.id} in ${file}`);
    }
    for (const target of panel.targets ?? []) {
      const query = target.expr.replaceAll('$__rate_interval', '5m').replaceAll('\n', ' ');
      assert.ok(!query.includes('$'), `Unresolved query variable in ${file}: ${query}`);
      queries.add(query);
    }
  }
}

function docker(args, input) {
  const result = spawnSync('docker', args, { cwd: root, encoding: 'utf8', input, maxBuffer: 8 * 1024 * 1024 });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  assert.equal(result.status, 0, 'Monitoring validation failed; Docker must be running.');
}
const image = 'prom/prometheus:v3.1.0';
const mount = ['-v', `${join(root, 'observability/prometheus')}:/etc/prometheus:ro`];
docker(['run', '--rm', ...mount, '--entrypoint', 'promtool', image, 'check', 'config', '/etc/prometheus/prometheus.yml']);
docker(['run', '--rm', ...mount, '-w', '/etc/prometheus', '--entrypoint', 'promtool', image, 'test', 'rules', 'rules.test.yml']);
docker(['run', '--rm', '-i', '--entrypoint', 'sh', image, '-ec',
  'while IFS= read -r query; do /bin/promtool --experimental promql format "$query" >/dev/null; done'], [...queries].join('\n') + '\n');
console.log(`Validated ${files.length} dashboards and ${queries.size} distinct PromQL expressions.`);
