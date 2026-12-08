import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { getPool } from './database';

export const ROLE_NAMES = ['ADMIN', 'ANALYST', 'AUDITOR', 'VIEWER'] as const;
export type Role = typeof ROLE_NAMES[number];
export interface Identity { id: string; email: string; roles: Role[] }
export interface SessionRequest { method: string; headers: Record<string, string | undefined>; identity?: Identity }

const ROLES_KEY = 'roles';
const PUBLIC_KEY = 'public';
export const SESSION_COOKIE = 'ghost_session';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
export const Public = () => SetMetadata(PUBLIC_KEY, true);

export function sessionHash(cookie: string | undefined) {
  const token = cookie?.match(/(?:^|;\s*)ghost_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return token && hashToken(token);
}

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionCookieOptions() {
  return { httpOnly: true, secure: process.env.SESSION_COOKIE_SECURE !== 'false', sameSite: 'strict' as const, path: '/' };
}

export async function getIdentity(tokenHash: string | undefined) {
  if (!tokenHash) return undefined;
  const result = await getPool()?.query<Identity>(
    `SELECT u.id, u.email, ARRAY(SELECT r.name FROM roles r JOIN user_roles ur
       ON ur.role_id = r.id WHERE ur.user_id = u.id ORDER BY r.name) AS roles
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > NOW() AND u.active`,
    [tokenHash],
  );
  return result?.rows[0];
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const http = ctx.switchToHttp();
    http.getResponse<{ setHeader(name: string, value: string): void }>().setHeader('Cache-Control', 'no-store');
    const req = http.getRequest<SessionRequest>();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-ghost-request'] !== '1') {
      throw new ForbiddenException('Solicitud de escritura no válida');
    }

    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const identity = await getIdentity(sessionHash(req.headers.cookie));
    if (!identity?.roles.length) throw new UnauthorizedException('Inicia sesión');
    req.identity = identity;
    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, targets);
    if (required && !required.some((role) => identity.roles.includes(role))) {
      throw new ForbiddenException('Tu cuenta no tiene permiso para esta operación');
    }
    return true;
  }
}
