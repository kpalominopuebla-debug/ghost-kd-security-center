import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, NotFoundException, Param, ParseUUIDPipe, Patch, Req, ServiceUnavailableException,
} from '@nestjs/common';
import { getPool } from './database';
import { ROLE_NAMES, Roles } from './rbac';
import type { SessionRequest } from './rbac';

@Roles('ADMIN')
@Controller('users')
export class UsersController {
  @Get()
  async list() {
    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('Se requiere PostgreSQL');
    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.active, ARRAY(SELECT r.name FROM roles r
        JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = u.id ORDER BY r.name) AS roles
       FROM users u ORDER BY u.email`,
    );
    return rows;
  }

  @Patch(':id')
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { active?: boolean; roles?: unknown[] },
    @Req() req: SessionRequest,
  ) {
    const actor = req.identity!.id;
    if (actor === id) throw new ForbiddenException('Otra cuenta administradora debe modificar tu acceso.');
    if (typeof body?.active !== 'boolean' || !Array.isArray(body.roles) || !body.roles.length ||
        body.roles.some((role) => !ROLE_NAMES.some((valid) => valid === role))) {
      throw new BadRequestException('Indica el estado de la cuenta y al menos un rol válido.');
    }
    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('Se requiere PostgreSQL');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(281116)');
      const permitted = await client.query(
        `SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id WHERE u.id = $1 AND u.active AND r.name = 'ADMIN'`, [actor],
      );
      if (!permitted.rowCount) throw new ForbiddenException('Tu cuenta ya no tiene permiso para esta operación.');
      const existing = await client.query(
        `SELECT u.active, u.password_hash IS NOT NULL AS provisioned, ARRAY(SELECT r.name
          FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = u.id ORDER BY r.name) AS roles
         FROM users u WHERE u.id = $1 FOR UPDATE`, [id],
      );
      const previous = existing.rows[0];
      if (!previous) throw new NotFoundException('La cuenta indicada no existe.');
      if (body.active && !previous.provisioned) throw new ConflictException('La cuenta requiere una contraseña antes de activarse.');
      const roles = [...new Set(body.roles)];
      await client.query('UPDATE users SET active = $1 WHERE id = $2', [body.active, id]);
      await client.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
      await client.query(
        'INSERT INTO user_roles(user_id, role_id) SELECT $1, id FROM roles WHERE name = ANY($2::text[])',
        [id, roles],
      );
      await client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
      await client.query(
        `INSERT INTO audit_logs(actor_id, action, resource_type, resource_id, metadata)
         VALUES ($1, 'user.access', 'user', $2, $3)`,
        [actor, id, { from: { active: previous.active, roles: previous.roles }, to: { active: body.active, roles } }],
      );
      await client.query('COMMIT');
      return { id, active: body.active, roles };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
