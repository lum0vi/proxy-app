import { sql } from './index.js';

export async function assertRubAccountingReady(): Promise<void> {
  const [migration] = await sql`SELECT filename FROM schema_migrations WHERE filename = '027_rub_balances_and_prodamus.sql'`;
  if (!migration) throw new Error('RUB accounting requires migration 027. Follow docs/PRODAMUS_RU.md before starting API or worker.');
}
