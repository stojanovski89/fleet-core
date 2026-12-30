import pg from 'pg';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function getDb(): pg.Pool {
  if (!pool) {
    const connectionString =
      process.env.DATABASE_URL || 'postgres://fleetcore:fleetcore_dev@localhost:5432/fleetcore';
    pool = new Pool({
      connectionString,
      max: 25,
      idleTimeoutMillis: 30000,
    });
  }
  return pool;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<pg.QueryResult<T>> {
  return getDb().query<T>(text, params);
}

/**
 * Executes a callback inside a PostgreSQL transaction bound to a single tenant via
 * Row-Level Security (RLS) session config (`app.current_tenant_id`).
 * Even if a query omits `WHERE org_id = $1`, PostgreSQL RLS blocks cross-tenant access.
 */
export async function withTenantTx<T>(
  orgId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  if (!orgId) {
    throw new Error('withTenantTx requires a non-empty orgId');
  }
  const client = await getDb().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.platform_admin', 'false', true)`);
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [orgId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Executes a callback inside a PostgreSQL transaction explicitly marked as Platform Control Plane
 * (`app.platform_admin = 'true'`) for domain lookup, authentication, and multi-tenant monitoring.
 */
export async function withPlatformTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getDb().connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.platform_admin', 'true', true)`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDbHealth(): Promise<boolean> {
  try {
    await query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
