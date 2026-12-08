import { randomUUID } from 'node:crypto';
import { text } from 'node:stream/consumers';
import { getPool, initDb } from './database';
import { hashPassword } from './password';
import { ROLE_NAMES } from './rbac';

async function main() {
  const [command, inputEmail, ...roles] = process.argv.slice(2);
  const email = inputEmail?.trim().toLowerCase();
  if (!email || email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !['upsert', 'disable'].includes(command) ||
      (command === 'upsert' && (!roles.length || roles.some((role) => !ROLE_NAMES.some((name) => name === role)))) ||
      (command === 'disable' && roles.length)) {
    throw new Error('Uso: manage-user upsert correo ROL [ROL...] (contraseña por stdin) o manage-user disable correo');
  }

  let passwordHash: string | undefined;
  if (command === 'upsert') {
    if (process.stdin.isTTY) throw new Error('Proporciona la contraseña por stdin.');
    const password = (await text(process.stdin)).replace(/\r?\n$/, '');
    if (password.length < 14 || password.length > 256) throw new Error('La contraseña debe tener entre 14 y 256 caracteres.');
    passwordHash = await hashPassword(password);
  }
  await initDb();
  const pool = getPool();
  if (!pool) throw new Error('Configura la conexión PostgreSQL antes de gestionar cuentas.');
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(281116)');
      const result = command === 'upsert'
        ? await client.query<{ id: string }>(
          `INSERT INTO users(id, email, active, password_hash) VALUES ($1,$2,TRUE,$3)
           ON CONFLICT(email) DO UPDATE SET password_hash = EXCLUDED.password_hash, active = TRUE
           RETURNING id`, [randomUUID(), email, passwordHash],
        )
        : await client.query<{ id: string }>('UPDATE users SET active = FALSE WHERE email = $1 RETURNING id', [email]);
      const userId = result.rows[0]?.id;
      if (!userId) throw new Error('La cuenta indicada no existe.');
      if (command === 'upsert') {
        await client.query('DELETE FROM user_roles WHERE user_id = $1', [userId]);
        await client.query(
          'INSERT INTO user_roles(user_id, role_id) SELECT $1, id FROM roles WHERE name = ANY($2::text[])',
          [userId, roles],
        );
      }
      await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
      await client.query(
        `INSERT INTO audit_logs(action, resource_type, resource_id, metadata) VALUES ($1, 'user', $2, $3)`,
        [`user.${command}`, userId, { source: 'cli', roles }],
      );
      await client.query('COMMIT');
      console.log(`Cuenta actualizada: ${email}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
