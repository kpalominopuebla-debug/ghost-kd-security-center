import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { audit, getPool, isDbReady } from './database';
import { insertJsonReport } from './report-snapshot';
import { Roles } from './rbac';
import type { SessionRequest } from './rbac';

// Datos demo cuando no hay DB (primer arranque sin postgres)
interface AssetInput {
  name?: unknown;
  type?: unknown;
  environment?: unknown;
  url?: unknown;
  owner?: unknown;
  authorizedScope?: unknown;
}

interface AssetDetails {
  url?: string | null;
  owner?: string | null;
  authorizedScope?: string | null;
}

const assetColumns = 'id, name, type, environment, url, owner_name AS owner, authorized_scope AS "authorizedScope"';

function boundedText(value: unknown, field: string, max: number) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length > max) {
    throw new BadRequestException(`${field} debe ser texto de hasta ${max} caracteres`);
  }
  return value.trim() || null;
}

function assetDetails(body: AssetInput): AssetDetails {
  const url = boundedText(body?.url, 'URL', 2048);
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('Introduce una URL HTTP o HTTPS válida');
    }
    if (!/^https?:\/\//i.test(url) || !parsed.hostname || parsed.username || parsed.password) {
      throw new BadRequestException('Usa una URL HTTP o HTTPS sin credenciales');
    }
  }
  return {
    url,
    owner: boundedText(body?.owner, 'Responsable', 160),
    authorizedScope: boundedText(body?.authorizedScope, 'Alcance autorizado', 2000),
  };
}

const memAssets: Array<AssetDetails & { id: string; name: string; type: string; environment: string; risk: string }> = [
  { id: 'AST-001', name: 'Portal Web Principal', type: 'WEB', environment: 'STAGING', risk: 'MEDIUM' },
  { id: 'AST-002', name: 'API Principal', type: 'API', environment: 'STAGING', risk: 'MEDIUM' },
];

const memFindings = [
  { id: 'GKD-001', title: 'Missing authorization validation', severity: 'HIGH', status: 'NEW', asset: 'Portal Web Principal', confidence: 0.92 },
  { id: 'GKD-002', title: 'Security header review required', severity: 'MEDIUM', status: 'CONFIRMED', asset: 'Portal Web Principal', confidence: 0.88 },
  { id: 'GKD-003', title: 'Dependency update recommended', severity: 'LOW', status: 'IN_PROGRESS', asset: 'API Gateway', confidence: 0.81 },
];

const memScans: any[] = [];
const memAudit: any[] = [];
const memReports: any[] = [];

const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
const STATUSES = ['NEW', 'CONFIRMED', 'IN_PROGRESS', 'FIXED', 'RETEST', 'RESOLVED', 'FALSE_POSITIVE', 'ACCEPTED_RISK'];

function riskScore(sev: string, cvss?: number, confidence?: number): number {
  const base: Record<string, number> = { CRITICAL: 95, HIGH: 80, MEDIUM: 55, LOW: 25, INFO: 10 };
  let s = base[sev] ?? 30;
  if (typeof cvss === 'number') s = Math.round(s * 0.5 + cvss * 10 * 0.5);
  if (typeof confidence === 'number') s = Math.round(s * (0.7 + confidence * 0.3));
  return Math.max(0, Math.min(100, s));
}

@Controller()
export class SecurityController {
  @Get('dashboard')
  async dashboard() {
    const pool = getPool();
    const [assets, findings, workload] = pool
      ? await Promise.all([
          pool.query('SELECT COUNT(*)::int AS c FROM assets WHERE active IS DISTINCT FROM FALSE').then(({ rows }) => rows[0].c as number),
          pool.query<{ severity: string; status: string; count: number }>(
            'SELECT severity, status, COUNT(*)::int AS count FROM findings GROUP BY severity, status',
          ).then(({ rows }) => rows),
          pool.query(`SELECT
            (SELECT COUNT(*)::int FROM findings
             WHERE due_date < (NOW() AT TIME ZONE 'UTC')::date
             AND status NOT IN ('RESOLVED', 'FALSE_POSITIVE', 'ACCEPTED_RISK')) AS "overdueFindings",
            (SELECT COUNT(*)::int FROM findings WHERE status IN ('FIXED', 'RETEST')) AS "awaitingVerification",
            (SELECT COUNT(*)::int FROM scans WHERE status = 'QUEUED') AS "queuedReviews"`)
            .then(({ rows }) => rows[0] as { overdueFindings: number; awaitingVerification: number; queuedReviews: number }),
        ])
      : [memAssets.length, memFindings.map((finding) => ({ ...finding, count: 1 })), {
          overdueFindings: 0,
          awaitingVerification: memFindings.filter(item => ['FIXED', 'RETEST'].includes(item.status)).length,
          queuedReviews: memScans.filter(item => item.status === 'QUEUED').length,
        }];

    let openFindings = 0;
    const counts = new Map<string, number>();
    for (const finding of findings) {
      if (['RESOLVED', 'FALSE_POSITIVE'].includes(finding.status)) continue;
      openFindings += finding.count;
      counts.set(finding.severity, (counts.get(finding.severity) ?? 0) + finding.count);
    }

    const critical = counts.get('CRITICAL') ?? 0;
    const high = counts.get('HIGH') ?? 0;
    const medium = counts.get('MEDIUM') ?? 0;
    const low = counts.get('LOW') ?? 0;
    const score = Math.max(0, 100 - critical * 15 - high * 8 - medium * 3 - low);
    return { score, assets, openFindings, critical, high, medium, low, ...workload, source: pool ? 'db' : 'memory' };
  }

  @Get('assets')
  async getAssets() {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query(`SELECT ${assetColumns} FROM assets ORDER BY created_at DESC LIMIT 200`);
      return rows;
    }
    return memAssets;
  }

  @Roles('ANALYST')
  @Post('assets')
  async createAsset(@Body() body: AssetInput, @Req() req?: SessionRequest) {
    const name = boundedText(body?.name, 'Nombre', 200);
    const type = boundedText(body?.type, 'Tipo', 40);
    if (!name || !type) throw new BadRequestException('Nombre y tipo son obligatorios');
    const environment = boundedText(body.environment, 'Entorno', 40) ?? 'STAGING';
    const details = assetDetails(body);
    const pool = getPool();
    if (pool) {
      const id = randomUUID();
      const { rows: [asset] } = await pool.query(
        `WITH created AS (
           INSERT INTO assets(id, name, type, environment, url, owner_name, authorized_scope)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *
         ), logged AS (
           INSERT INTO audit_logs(actor_id, action, resource_type, resource_id)
           SELECT $8, 'asset.create', 'asset', id::text FROM created
         ) SELECT ${assetColumns} FROM created`,
        [id, name, type, environment, details.url, details.owner, details.authorizedScope, req?.identity?.id],
      );
      return { ...asset, status: 'CREATED' };
    }
    const asset = { id: `AST-${randomUUID()}`, name, type, environment, ...details, risk: 'MEDIUM' };
    memAssets.push(asset);
    memAudit.unshift({ action: 'asset.create', resource: asset.id, at: new Date().toISOString() });
    return asset;
  }

  @Roles('ANALYST')
  @Patch('assets/:id/inventory')
  async updateAssetInventory(@Param('id') id: string, @Body() body: AssetInput, @Req() req?: SessionRequest) {
    if (!body || !['url', 'owner', 'authorizedScope', 'environment'].some(key => Object.hasOwn(body, key))) {
      throw new BadRequestException('Indica al menos un campo del inventario');
    }
    const details = assetDetails(body);
    const environment = boundedText(body.environment, 'Entorno', 40);
    if (body.environment !== undefined && !environment) {
      throw new BadRequestException('El entorno no puede quedar vacío');
    }

    const pool = getPool();
    if (pool) {
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
        throw new NotFoundException('El activo no existe');
      }
      const { rows: [asset] } = await pool.query(
        `WITH updated AS (
           UPDATE assets SET
             url = CASE WHEN $2 THEN $3 ELSE url END,
             owner_name = CASE WHEN $4 THEN $5 ELSE owner_name END,
             authorized_scope = CASE WHEN $6 THEN $7 ELSE authorized_scope END,
             environment = COALESCE($8, environment)
           WHERE id = $1 RETURNING *
         ), logged AS (
           INSERT INTO audit_logs(actor_id, action, resource_type, resource_id)
           SELECT $9, 'asset.inventory.update', 'asset', id::text FROM updated
         ) SELECT ${assetColumns} FROM updated`,
        [id, body.url !== undefined, details.url, body.owner !== undefined, details.owner,
          body.authorizedScope !== undefined, details.authorizedScope, environment, req?.identity?.id],
      );
      if (!asset) throw new NotFoundException('El activo no existe');
      return asset;
    }

    const asset = memAssets.find(item => item.id === id);
    if (!asset) throw new NotFoundException('El activo no existe');
    if (body.url !== undefined) asset.url = details.url;
    if (body.owner !== undefined) asset.owner = details.owner;
    if (body.authorizedScope !== undefined) asset.authorizedScope = details.authorizedScope;
    if (environment) asset.environment = environment;
    memAudit.unshift({ action: 'asset.inventory.update', resource: id, at: new Date().toISOString() });
    return asset;
  }

  @Roles('ANALYST')
  @Post('assets/:id/findings')
  async createManualFinding(
    @Param('id', new ParseUUIDPipe()) assetId: string,
    @Body() body: { title?: unknown; severity?: unknown; evidence?: unknown; impact?: unknown; recommendation?: unknown },
    @Req() req: SessionRequest,
  ) {
    const title = boundedText(body?.title, 'Título', 300);
    const severity = boundedText(body?.severity, 'Severidad', 30)?.toUpperCase();
    if (!title) throw new BadRequestException('El título es obligatorio');
    if (!severity || !SEVERITIES.includes(severity)) {
      throw new BadRequestException('Selecciona una severidad válida');
    }
    const evidence = boundedText(body.evidence, 'Evidencia', 8000);
    const impact = boundedText(body.impact, 'Impacto', 4000);
    const recommendation = boundedText(body.recommendation, 'Recomendación', 4000);

    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('El registro de hallazgos requiere PostgreSQL');
    const { rows: [finding] } = await pool.query(
      `WITH target AS (
         SELECT id FROM assets WHERE id = $2 AND active FOR SHARE
       ), created AS (
         INSERT INTO findings(id, asset_id, title, severity, status, evidence, impact, recommendation)
         SELECT $1, id, $3, $4, 'NEW', $5, $6, $7 FROM target
         RETURNING id, asset_id, title, severity, status, created_at
       ), logged AS (
         INSERT INTO audit_logs(actor_id, action, resource_type, resource_id, metadata)
         SELECT $8, 'finding.create', 'finding', id::text,
           jsonb_build_object('assetId', asset_id, 'severity', severity) FROM created
       ) SELECT * FROM created`,
      [randomUUID(), assetId, title, severity, evidence, impact, recommendation, req.identity?.id],
    );
    if (!finding) throw new NotFoundException('El activo no existe o está inactivo');
    return finding;
  }

  @Roles('ANALYST')
  @Patch('findings/:id/follow-up')
  async updateFindingFollowUp(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { owner?: unknown; dueDate?: unknown },
    @Req() req: SessionRequest,
  ) {
    const setOwner = body?.owner !== undefined;
    const setDate = body?.dueDate !== undefined;
    if (!setOwner && !setDate) throw new BadRequestException('Indica un responsable o una fecha objetivo');

    const owner = boundedText(body?.owner, 'Responsable', 160);
    const dueDate = body?.dueDate;
    if (dueDate !== undefined && dueDate !== null) {
      if (typeof dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate.startsWith('0000')) {
        throw new BadRequestException('Usa una fecha válida con formato AAAA-MM-DD');
      }
      const date = new Date(`${dueDate}T00:00:00Z`);
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dueDate) {
        throw new BadRequestException('Usa una fecha válida con formato AAAA-MM-DD');
      }
    }

    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('El seguimiento requiere PostgreSQL');
    const { rows: [updated] } = await pool.query(
      `WITH previous AS (
         SELECT id, remediation_owner, due_date FROM findings WHERE id = $1 FOR UPDATE
       ), changed AS (
         UPDATE findings f SET
           remediation_owner = CASE WHEN $2 THEN $3 ELSE f.remediation_owner END,
           due_date = CASE WHEN $4 THEN $5::date ELSE f.due_date END,
           updated_at = NOW()
         FROM previous p WHERE f.id = p.id
         RETURNING f.id, f.remediation_owner, f.due_date,
           p.remediation_owner AS old_owner, p.due_date AS old_date
       ), logged AS (
         INSERT INTO audit_logs(actor_id, action, resource_type, resource_id, metadata)
         SELECT $6, 'finding.follow_up', 'finding', id::text, jsonb_build_object(
           'from', jsonb_build_object('owner', old_owner, 'dueDate', old_date),
           'to', jsonb_build_object('owner', remediation_owner, 'dueDate', due_date)
         ) FROM changed
       )
       SELECT id, remediation_owner AS owner, due_date::text AS "dueDate" FROM changed`,
      [id, setOwner, owner, setDate, dueDate, req.identity?.id],
    );
    if (!updated) throw new NotFoundException('El hallazgo no existe');
    return updated;
  }

  @Get('findings')
  async getFindings() {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query(
        `SELECT f.id, f.title, f.severity, f.status, f.confidence, f.cvss, a.name AS asset,
           f.remediation_owner AS owner, f.due_date::text AS "dueDate",
           COALESCE(f.due_date < (NOW() AT TIME ZONE 'UTC')::date
             AND f.status NOT IN ('RESOLVED', 'FALSE_POSITIVE', 'ACCEPTED_RISK'), FALSE) AS overdue
         FROM findings f LEFT JOIN assets a ON a.id = f.asset_id
         ORDER BY f.created_at DESC, f.id LIMIT 200`,
      );
      return rows.map((r) => ({ ...r, riskScore: riskScore(r.severity, r.cvss == null ? undefined : Number(r.cvss), r.confidence == null ? undefined : Number(r.confidence)) }));
    }
    return memFindings.map((f) => ({ ...f, riskScore: riskScore(f.severity, undefined, (f as any).confidence) }));
  }

  @Roles('ANALYST', 'AUDITOR')
  @Get('findings/:id')
  async getFinding(@Param('id') id: string) {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query('SELECT * FROM findings WHERE id = $1', [id]);
      if (!rows[0]) {
        // fallback a demo legacy GKD-xxx
        const legacy = memFindings.find((f) => f.id === id);
        if (legacy) return legacy;
        return { error: 'Finding not found' };
      }
      const { rows: hist } = await getPool()!.query(
        'SELECT old_status, new_status, changed_at, changed_by FROM finding_status_history WHERE finding_id = $1 ORDER BY changed_at DESC LIMIT 20',
        [id],
      );
      return { ...rows[0], history: hist };
    }
    return memFindings.find((f) => f.id === id) ?? { error: 'Finding not found' };
  }

  @Roles('ANALYST')
  @Patch('findings/:id/status')
  async changeStatus(@Param('id') id: string, @Body() body: { status: string }, @Req() req?: SessionRequest) {
    if (!STATUSES.includes(body?.status)) throw new BadRequestException(`status inválido. Válidos: ${STATUSES.join(', ')}`);
    if (isDbReady() && getPool()) {
      const pool = getPool()!;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query('SELECT status FROM findings WHERE id = $1 FOR UPDATE', [id]);
        if (!rows[0]) throw new BadRequestException('El hallazgo no existe');
        const old = rows[0].status;
        const actorId = req?.identity?.id;
        await client.query('UPDATE findings SET status = $1, updated_at = NOW() WHERE id = $2', [body.status, id]);
        await client.query(
          'INSERT INTO finding_status_history(finding_id, old_status, new_status, changed_by) VALUES ($1,$2,$3,$4)',
          [id, old, body.status, actorId],
        );
        await client.query(
          `INSERT INTO audit_logs(actor_id, action, resource_type, resource_id, metadata)
           VALUES ($1, 'finding.status', 'finding', $2, $3)`,
          [actorId, id, { from: old, to: body.status }],
        );
        await client.query('COMMIT');
        return { id, from: old, to: body.status };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    const f = memFindings.find((x) => x.id === id);
    if (!f) throw new BadRequestException('Finding not found');
    const from = f.status;
    f.status = body.status;
    memAudit.unshift({ action: `finding ${from} → ${body.status}`, resource: id, at: new Date().toISOString() });
    return { id, from, to: body.status };
  }

  @Roles('ANALYST', 'AUDITOR')
  @Get('scans')
  async listScans() {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query(
        'SELECT s.*, a.name AS asset_name FROM scans s LEFT JOIN assets a ON a.id = s.asset_id ORDER BY s.created_at DESC, s.id LIMIT 50',
      );
      return rows;
    }
    return memScans;
  }

  @Roles('ANALYST')
  @Post('scans')
  async createScan(@Body() body: { assetId: string; type?: string }, @Req() req?: SessionRequest) {
    if (!body?.assetId) throw new BadRequestException('assetId es obligatorio y debe existir');
    const scanType = body.type ?? 'WEB';
    if (isDbReady() && getPool()) {
      const pool = getPool()!;
      const a = await pool.query('SELECT id FROM assets WHERE id = $1', [body.assetId]);
      if (!a.rows[0]) throw new BadRequestException('assetId no existe en la DB');
      const id = randomUUID();
      await pool.query("INSERT INTO scans(id, asset_id, scan_type, status) VALUES ($1,$2,$3,'QUEUED')", [id, body.assetId, scanType]);
      await audit('scan.create', 'scan', id, body, req?.identity?.id);
      return { id, assetId: body.assetId, type: scanType, status: 'QUEUED', createdAt: new Date().toISOString() };
    }
    if (!memAssets.some((asset) => asset.id === body.assetId)) {
      throw new BadRequestException('assetId no existe');
    }
    const s = { id: `SCAN-${randomUUID()}`, assetId: body.assetId, type: scanType, status: 'QUEUED', createdAt: new Date().toISOString() };
    memScans.unshift(s);
    memAudit.unshift({ action: 'scan.create', resource: s.id, at: s.createdAt });
    return s;
  }

  @Roles('ANALYST')
  @Patch('scans/:id/resolution')
  async resolveReview(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { status?: unknown; notes?: unknown },
    @Req() req: SessionRequest,
  ) {
    const status = body?.status;
    if (status !== 'COMPLETED' && status !== 'CANCELLED') {
      throw new BadRequestException('Selecciona un resultado válido');
    }
    const notes = boundedText(body.notes, 'Observaciones', 4000);
    if (!notes) throw new BadRequestException('Registra las observaciones de la revisión');
    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('La revisión requiere PostgreSQL');
    const { rows: [result] } = await pool.query(
      `WITH target AS (
         SELECT id, status FROM scans WHERE id = $1 FOR UPDATE
       ), changed AS (
         UPDATE scans s SET status = $2::varchar, resolution_notes = $3, finished_at = NOW()
         FROM target t WHERE s.id = t.id AND t.status = 'QUEUED'
         RETURNING s.*
       ), logged AS (
         INSERT INTO audit_logs(actor_id, action, resource_type, resource_id, metadata)
         SELECT $4, 'scan.resolution', 'scan', id::text, jsonb_build_object('status', status)
         FROM changed
       )
       SELECT EXISTS(SELECT 1 FROM target) AS found, (SELECT to_jsonb(c) FROM changed c) AS review`,
      [id, status, notes, req.identity?.id],
    );
    if (!result.found) throw new NotFoundException('La solicitud no existe');
    if (!result.review) throw new ConflictException('La solicitud ya está cerrada');
    return result.review;
  }

  @Roles('ADMIN', 'AUDITOR')
  @Get('audit')
  async getAudit() {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100');
      return rows;
    }
    return memAudit;
  }

  @Roles('ANALYST', 'AUDITOR')
  @Get('reports')
  async listReports() {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query(
        'SELECT id, name, format, status, created_at, snapshot IS NOT NULL AS downloadable FROM reports ORDER BY created_at DESC, id LIMIT 50',
      );
      return rows;
    }
    return memReports;
  }

  @Roles('ANALYST')
  @Post('reports')
  async createReport(@Body() body: { name?: unknown; format?: unknown }, @Req() req?: SessionRequest) {
    const name = boundedText(body?.name, 'Nombre', 200);
    if (!name) throw new BadRequestException('El nombre es obligatorio');
    const format = (boundedText(body?.format, 'Formato', 20) ?? 'PDF').toUpperCase();
    if (!['PDF', 'CSV', 'JSON'].includes(format)) throw new BadRequestException('format debe ser PDF, CSV o JSON');
    if (isDbReady() && getPool()) {
      const id = randomUUID();
      if (format === 'JSON') {
        const { rows: [report] } = await getPool()!.query(insertJsonReport, [id, name, req?.identity?.id]);
        return report;
      }
      await getPool()!.query('INSERT INTO reports(id, name, format, status) VALUES ($1,$2,$3,$4)', [id, name, format, 'PENDING']);
      await audit('report.create', 'report', id, body, req?.identity?.id);
      return { id, name, format, status: 'PENDING', downloadable: false };
    }
    const r = { id: `REP-${randomUUID()}`, name, format, status: 'PENDING', downloadable: false };
    memReports.unshift(r);
    memAudit.unshift({ action: 'report.create', resource: r.id, at: new Date().toISOString() });
    return r;
  }

  @Roles('ANALYST', 'AUDITOR')
  @Get('reports/:id/download')
  async downloadReport(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
  ) {
    const result = await getPool()?.query(
      "SELECT snapshot FROM reports WHERE id = $1 AND format = 'JSON' AND status = 'READY' AND snapshot IS NOT NULL",
      [id],
    );
    const snapshot = result?.rows[0]?.snapshot;
    if (!snapshot) throw new NotFoundException('Este reporte no tiene un archivo disponible');
    response.setHeader('Content-Disposition', `attachment; filename="ghost-kd-reporte-${id}.json"`);
    return snapshot;
  }

  @Roles('ANALYST')
  @Post('qa/:findingId')
  async recordVerification(
    @Param('findingId', new ParseUUIDPipe()) findingId: string,
    @Body() body: { result?: unknown; notes?: unknown },
    @Req() req: SessionRequest,
  ) {
    const result = body?.result;
    if (result !== 'PASSED' && result !== 'FAILED') {
      throw new BadRequestException('Selecciona un resultado válido');
    }
    const notes = boundedText(body.notes, 'Observaciones', 4000);
    if (!notes) throw new BadRequestException('Describe qué comprobaste');

    const pool = getPool();
    if (!pool) throw new ServiceUnavailableException('La verificación requiere PostgreSQL');
    const actor = req.identity?.id;
    const newStatus = result === 'PASSED' ? 'RESOLVED' : 'IN_PROGRESS';

    const { rows: [outcome] } = await pool.query(
      `WITH target AS (
         SELECT id, status FROM findings WHERE id = $1 FOR UPDATE
       ), changed AS (
         UPDATE findings f SET status = $2::varchar, updated_at = NOW()
         FROM target t WHERE f.id = t.id AND t.status IN ('FIXED', 'RETEST')
         RETURNING f.id, t.status AS old_status, f.status AS new_status
       ), verified AS (
         INSERT INTO qa_tests(id, finding_id, title, status, notes, verified_by, verified_at)
         SELECT $3, id, 'Verificación de corrección', $4, $5, $6::uuid, NOW() FROM changed
         RETURNING *
       ), history AS (
         INSERT INTO finding_status_history(finding_id, old_status, new_status, changed_by)
         SELECT id, old_status, new_status, $6::uuid FROM changed
       ), logged AS (
         INSERT INTO audit_logs(actor_id, action, resource_type, resource_id, metadata)
         SELECT $6::uuid, 'finding.verification', 'finding', c.id::text,
           jsonb_build_object('verificationId', v.id, 'result', v.status, 'from', c.old_status, 'to', c.new_status)
         FROM changed c JOIN verified v ON v.finding_id = c.id
       )
       SELECT EXISTS(SELECT 1 FROM target) AS found,
         (SELECT to_jsonb(v) FROM verified v) AS verification`,
      [findingId, newStatus, randomUUID(), result, notes, actor],
    );
    if (!outcome.found) throw new NotFoundException('El hallazgo no existe');
    if (!outcome.verification) {
      throw new ConflictException('El hallazgo debe estar en FIXED o RETEST para verificarlo');
    }
    return { ...outcome.verification, findingStatus: newStatus };
  }

  @Roles('ANALYST', 'AUDITOR')
  @Get('qa/:findingId')
  async getQa(@Param('findingId') findingId: string) {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query('SELECT * FROM qa_tests WHERE finding_id = $1 ORDER BY created_at DESC, id DESC', [findingId]);
      return rows;
    }
    // Plantilla QA generada para modo memoria
    return [
      { id: 'QA-001', finding_id: findingId, title: `Retest ${findingId}: verificar corrección`, preconditions: 'Entorno staging disponible', steps: '1. Reproducir evidencia 2. Aplicar fix 3. Re-escanear', expected_result: 'Finding pasa a FIXED y retest OK', status: 'PENDING' },
    ];
  }

  @Roles('ANALYST')
  @Post('intelligence/analyze')
  async analyze(@Body() body: { findingId: string; provider?: string }, @Req() req?: SessionRequest) {
    const enabled = String(process.env.AI_ENABLED || 'false') === 'true';
    if (!enabled) return { status: 'DISABLED', message: 'AI_ENABLED=false. Configura OPENAI_API_KEY o ANTHROPIC_API_KEY y pon AI_ENABLED=true' };
    if (!body?.findingId) throw new BadRequestException('findingId es obligatorio');
    const provider = body.provider ?? 'openai';
    if (!['openai', 'claude'].includes(provider)) throw new BadRequestException('provider debe ser openai o claude');
    if (provider === 'openai' && !process.env.OPENAI_API_KEY) throw new BadRequestException('Falta OPENAI_API_KEY');
    if (provider === 'claude' && !process.env.ANTHROPIC_API_KEY) throw new BadRequestException('Falta ANTHROPIC_API_KEY');
    // Capa de integración lista: aquí se llamaría al proveedor con prompt versionado y validación de esquema.
    await audit('ai.analyze', 'finding', body.findingId, { provider }, req?.identity?.id);
    return { status: 'QUEUED', provider, findingId: body.findingId, note: 'Conector listo. Implementa la llamada HTTP al proveedor con sanitización de PII (ver docs/SECURITY.md).' };
  }

  @Get('meta')
  meta() {
    return {
      app: 'GHOST KD',
      version: '1.1.0',
      severities: SEVERITIES,
      statuses: STATUSES,
      lifecycle: 'NEW → CONFIRMED → IN_PROGRESS → FIXED → RETEST → RESOLVED (alt: FALSE_POSITIVE, ACCEPTED_RISK)',
      rbac: 'Los permisos se obtienen de la sesión del usuario.',
    };
  }
}
