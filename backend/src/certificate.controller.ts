import {
  BadRequestException, Body, ConflictException, Controller, Get, NotFoundException,
  Param, ParseUUIDPipe, Post, Req, ServiceUnavailableException,
} from '@nestjs/common';
import { certificateValidity, readCertificate } from './certificate-evidence';
import { getPool } from './database';
import { Roles } from './rbac';
import type { SessionRequest } from './rbac';

@Controller()
export class CertificateController {
  @Get('certificates')
  async list() {
    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('Se requiere PostgreSQL');
    const { rows } = await pool.query(
      `SELECT c.asset_id AS "assetId", c.hostname, c.hostname_matches AS "hostnameMatches",
         c.valid_from AS "validFrom", c.valid_until AS "validUntil", c.fingerprint,
         c.recorded_at AS "recordedAt", a.url IS DISTINCT FROM c.asset_url AS stale
       FROM (SELECT id, url FROM assets ORDER BY created_at DESC LIMIT 200) a
       JOIN asset_certificates c ON c.asset_id = a.id`,
    );
    return rows.map(row => ({
      ...row,
      validity: certificateValidity(row.validFrom, row.validUntil),
    }));
  }

  @Roles('ANALYST')
  @Post('assets/:id/certificate')
  async save(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { pem?: unknown },
    @Req() req: SessionRequest,
  ) {
    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('Se requiere PostgreSQL');
    const { rows: [asset] } = await pool.query<{ url: string | null }>('SELECT url FROM assets WHERE id = $1', [id]);
    if (!asset) throw new NotFoundException('El activo no existe');
    if (!asset.url) throw new BadRequestException('Registra una URL en la ficha antes de añadir evidencia');
    const evidence = readCertificate(body?.pem, asset.url);

    const { rowCount } = await pool.query(
      `WITH matched AS (
         SELECT id, url FROM assets WHERE id = $1 AND url = $2 FOR UPDATE
       ), saved AS (
         INSERT INTO asset_certificates(asset_id, asset_url, hostname, hostname_matches, valid_from, valid_until, fingerprint)
         SELECT id, url, $3, $4, $5, $6, $7 FROM matched
         ON CONFLICT (asset_id) DO UPDATE SET
           asset_url = EXCLUDED.asset_url, hostname = EXCLUDED.hostname, hostname_matches = EXCLUDED.hostname_matches,
           valid_from = EXCLUDED.valid_from, valid_until = EXCLUDED.valid_until,
           fingerprint = EXCLUDED.fingerprint, recorded_at = NOW()
         RETURNING asset_id
       )
       INSERT INTO audit_logs(actor_id, action, resource_type, resource_id, metadata)
       SELECT $8, 'asset.certificate.record', 'asset', asset_id::text, jsonb_build_object('fingerprint', $7::text)
       FROM saved`,
      [id, asset.url, evidence.hostname, evidence.hostnameMatches, evidence.validFrom,
        evidence.validUntil, evidence.fingerprint, req.identity?.id],
    );
    if (!rowCount) throw new ConflictException('La URL del activo cambió. Actualiza la ficha y vuelve a intentarlo.');
    return evidence;
  }
}
