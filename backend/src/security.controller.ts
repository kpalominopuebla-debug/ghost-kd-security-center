import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { audit, getPool, isDbReady } from './database';
import { Roles } from './rbac';
import type { SessionRequest } from './rbac';

// Datos demo cuando no hay DB (primer arranque sin postgres)
const memAssets = [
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
    const [assets, findings] = pool
      ? await Promise.all([
          pool.query('SELECT COUNT(*)::int AS c FROM assets WHERE active IS DISTINCT FROM FALSE').then(({ rows }) => rows[0].c as number),
          pool.query<{ severity: string; status: string; count: number }>(
            'SELECT severity, status, COUNT(*)::int AS count FROM findings GROUP BY severity, status',
          ).then(({ rows }) => rows),
        ])
      : [memAssets.length, memFindings.map((finding) => ({ ...finding, count: 1 }))];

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
    return { score, assets, openFindings, critical, high, medium, low, source: pool ? 'db' : 'memory' };
  }

  @Get('assets')
  async getAssets() {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query('SELECT id, name, type, environment FROM assets ORDER BY created_at DESC LIMIT 200');
      return rows;
    }
    return memAssets;
  }

  @Roles('ANALYST')
  @Post('assets')
  async createAsset(@Body() body: { name: string; type: string; environment?: string; url?: string }, @Req() req?: SessionRequest) {
    if (!body?.name || !body?.type) throw new BadRequestException('name y type son obligatorios');
    if (isDbReady() && getPool()) {
      const id = randomUUID();
      await getPool()!.query(
        'INSERT INTO assets(id, name, type, environment, url) VALUES ($1,$2,$3,$4,$5)',
        [id, body.name, body.type, body.environment ?? 'STAGING', (body as any).url ?? null],
      );
      await audit('asset.create', 'asset', id, body, req?.identity?.id);
      return { id, ...body, status: 'CREATED' };
    }
    const a = { id: `AST-${randomUUID()}`, name: body.name, type: body.type, environment: body.environment ?? 'STAGING', risk: 'MEDIUM' };
    memAssets.push(a);
    memAudit.unshift({ action: 'asset.create', resource: a.id, at: new Date().toISOString() });
    return a;
  }

  @Get('findings')
  async getFindings() {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query(
        'SELECT f.id, f.title, f.severity, f.status, f.confidence, f.cvss, a.name AS asset FROM findings f LEFT JOIN assets a ON a.id = f.asset_id ORDER BY f.created_at DESC LIMIT 200',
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
      const { rows } = await getPool()!.query('SELECT * FROM scans ORDER BY created_at DESC LIMIT 50');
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
      const { rows } = await getPool()!.query('SELECT * FROM reports ORDER BY created_at DESC LIMIT 50');
      return rows;
    }
    return memReports;
  }

  @Roles('ANALYST')
  @Post('reports')
  async createReport(@Body() body: { name: string; format?: string }, @Req() req?: SessionRequest) {
    if (!body?.name) throw new BadRequestException('name es obligatorio');
    const format = (body.format ?? 'PDF').toUpperCase();
    if (!['PDF', 'CSV', 'JSON'].includes(format)) throw new BadRequestException('format debe ser PDF, CSV o JSON');
    if (isDbReady() && getPool()) {
      const id = randomUUID();
      await getPool()!.query('INSERT INTO reports(id, name, format, status) VALUES ($1,$2,$3,$4)', [id, body.name, format, 'PENDING']);
      await audit('report.create', 'report', id, body, req?.identity?.id);
      return { id, name: body.name, format, status: 'PENDING' };
    }
    const r = { id: `REP-${randomUUID()}`, name: body.name, format, status: 'PENDING' };
    memReports.unshift(r);
    memAudit.unshift({ action: 'report.create', resource: r.id, at: new Date().toISOString() });
    return r;
  }

  @Roles('ANALYST', 'AUDITOR')
  @Get('qa/:findingId')
  async getQa(@Param('findingId') findingId: string) {
    if (isDbReady() && getPool()) {
      const { rows } = await getPool()!.query('SELECT * FROM qa_tests WHERE finding_id = $1 ORDER BY created_at DESC', [findingId]);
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
