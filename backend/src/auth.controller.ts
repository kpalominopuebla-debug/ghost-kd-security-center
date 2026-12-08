import {
  Body, Controller, Get, HttpCode, HttpException, Post, Req, Res,
  ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { audit, getPool } from './database';
import { verifyPassword } from './password';
import { getIdentity, hashToken, Public, SESSION_COOKIE, sessionCookieOptions, sessionHash } from './rbac';
import type { SessionRequest } from './rbac';

const sessionMs = 8 * 60 * 60 * 1000;
const windowMs = 10 * 60 * 1000;
const attempts = new Map<string, { count: number; expires: number }>();
let pending = 0;

interface CookieResponse {
  cookie(name: string, value: string, options: ReturnType<typeof sessionCookieOptions> & { maxAge: number }): void;
  clearCookie(name: string, options: ReturnType<typeof sessionCookieOptions>): void;
}

@Controller('auth')
export class AuthController {
  @Public()
  @HttpCode(200)
  @Post('login')
  async login(@Body() body: { email?: string; password?: string }, @Res({ passthrough: true }) response: CookieResponse) {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!email || email.length > 255 || !password || password.length > 256) {
      throw new UnauthorizedException('Credenciales incorrectas');
    }
    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('El acceso requiere PostgreSQL');

    const now = Date.now();
    const attempt = attempts.get(email);
    if (attempts.size >= 1000) {
      for (const [key, entry] of attempts) if (entry.expires <= now) attempts.delete(key);
    }
    if (pending >= 8 || (!attempts.has(email) && attempts.size >= 1000) ||
        (attempt && attempt.expires > now && attempt.count >= 10)) {
      throw new HttpException('Demasiados intentos. Inténtalo más tarde.', 429);
    }
    attempts.set(email, attempt && attempt.expires > now
      ? { ...attempt, count: attempt.count + 1 }
      : { count: 1, expires: now + windowMs });

    pending++;
    try {
      const { rows: [user] } = await pool.query<{ id: string; password_hash: string | null }>(
        'SELECT id, password_hash FROM users WHERE email = $1 AND active', [email],
      );
      const verified = await verifyPassword(password, user?.password_hash);
      if (!user || !verified) throw new UnauthorizedException('Credenciales incorrectas');

      const token = randomBytes(32).toString('hex');
      const tokenHash = hashToken(token);
      await pool.query('DELETE FROM sessions WHERE expires_at <= NOW()');
      const inserted = await pool.query(
        'INSERT INTO sessions(token_hash, user_id, expires_at) SELECT $1, id, $3 FROM users WHERE id = $2 AND active AND password_hash = $4',
        [tokenHash, user.id, new Date(now + sessionMs), user.password_hash],
      );
      if (!inserted.rowCount) throw new UnauthorizedException('Credenciales incorrectas');
      const identity = await getIdentity(tokenHash);
      if (!identity?.roles.length) {
        await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
        throw new UnauthorizedException('Credenciales incorrectas');
      }
      await audit('auth.login', 'user', user.id, {}, user.id);
      attempts.delete(email);
      response.cookie(SESSION_COOKIE, token, { ...sessionCookieOptions(), maxAge: sessionMs });
      return identity;
    } finally {
      pending--;
    }
  }

  @Get('session')
  session(@Req() req: SessionRequest) {
    return req.identity;
  }

  @Public()
  @HttpCode(204)
  @Post('logout')
  async logout(@Req() req: SessionRequest, @Res({ passthrough: true }) response: CookieResponse) {
    const tokenHash = sessionHash(req.headers.cookie);
    if (tokenHash) await getPool()?.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    response.clearCookie(SESSION_COOKIE, sessionCookieOptions());
  }
}
