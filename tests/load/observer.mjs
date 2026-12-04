import { createServer } from 'node:http';

if (process.env.PGAPPNAME !== 'ksapi-load-observer'
  || process.env.DATABASE_URL !== 'postgres://ksapi_load:load-db-only@postgres:5432/ksapi_load') {
  throw new Error('Observer requires the isolated test database');
}
const { sql } = await import('/app/apps/api/dist/db/index.js');

async function metrics(_, reply) {
  try {
    const [stats] = await sql.begin(async tx => {
      await tx`SET LOCAL statement_timeout = '2s'`;
      return tx`
      SELECT
        (SELECT count(*) FROM pg_stat_activity WHERE application_name = 'ksapi-load-api')::int AS db_connections,
        (SELECT count(*) FROM pg_stat_activity WHERE application_name = 'ksapi-load-api' AND state = 'active')::int AS db_active,
        (SELECT count(*) FROM pg_stat_activity WHERE application_name = 'ksapi-load-api' AND xact_start IS NOT NULL)::int AS db_transactions,
        (SELECT count(*) FROM pg_stat_activity WHERE application_name = 'ksapi-load-api' AND wait_event_type = 'Lock')::int AS db_lock_waits,
        count(*) FILTER (WHERE expires_at > now() AND in_flight)::int AS leases_active,
        count(*) FILTER (WHERE expires_at > now() AND NOT in_flight)::int AS balance_holds,
        count(*) FILTER (WHERE expires_at <= now())::int AS leases_expired
      FROM request_leases
      `;
    });
    const series = [
      ['db_api_connections', stats.dbConnections], ['db_api_pool_capacity', sql.options.max],
      ['db_api_active', stats.dbActive], ['db_api_transactions', stats.dbTransactions], ['db_api_lock_waits', stats.dbLockWaits],
      ['leases_active', stats.leasesActive], ['balance_holds', stats.balanceHolds], ['leases_expired', stats.leasesExpired],
    ];
    reply.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    reply.end(series.map(([name, value]) => `ksapi_load_${name} ${value}\n`).join(''));
  } catch {
    reply.writeHead(503).end('Synthetic database metrics unavailable');
  }
}

createServer(metrics).listen(9119, '0.0.0.0');
