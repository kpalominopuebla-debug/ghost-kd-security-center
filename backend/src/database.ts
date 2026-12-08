import { Pool } from 'pg';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

let pool: Pool | undefined;

export async function initDb() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString && !process.env.PGHOST) return;

  const candidate = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
  candidate.on('error', (error) => console.error('Conexión PostgreSQL:', error.message));
  try {
    await candidate.query('SELECT id FROM assets LIMIT 0');
    const client = await candidate.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(281115)');
      await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY)');
      for (const migration of ['001-access.sql', '002-asset-inventory.sql', '003-certificate-evidence.sql', '004-report-snapshots.sql', '005-qa-verifications.sql', '006-finding-follow-up.sql', '007-review-outcomes.sql']) {
        const applied = await client.query('SELECT version FROM schema_migrations WHERE version = $1', [migration]);
        if (!applied.rowCount) {
          await client.query(await readFile(join(__dirname, '..', 'migrations', migration), 'utf8'));
          await client.query('INSERT INTO schema_migrations(version) VALUES ($1)', [migration]);
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    pool = candidate;
  } catch (error) {
    await candidate.end();
    throw error;
  }
}

export function getPool() {
  return pool;
}

export function isDbReady() {
  return pool !== undefined;
}

export async function audit(
  action: string,
  resourceType: string,
  resourceId: string,
  metadata: object,
  actorId?: string,
) {
  await pool?.query(
    'INSERT INTO audit_logs(action, resource_type, resource_id, metadata, actor_id) VALUES ($1,$2,$3,$4,$5)',
    [action, resourceType, resourceId, metadata, actorId],
  );
}
