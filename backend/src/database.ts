import { Pool } from 'pg';

let pool: Pool | undefined;

export async function initDb() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString && !process.env.PGHOST) return;

  const candidate = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
  candidate.on('error', (error) => console.error('Conexión PostgreSQL:', error.message));
  try {
    await candidate.query('SELECT id FROM assets LIMIT 0');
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
) {
  await pool?.query(
    'INSERT INTO audit_logs(action, resource_type, resource_id, metadata) VALUES ($1,$2,$3,$4)',
    [action, resourceType, resourceId, metadata],
  );
}
