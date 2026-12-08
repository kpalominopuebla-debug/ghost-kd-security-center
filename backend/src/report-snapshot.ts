// Una sola sentencia usa la misma instantánea de PostgreSQL para todos los datos.
export const insertJsonReport = `
  WITH captured AS (
    SELECT NOW() AS at,
      COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.name, a.id)
        FROM (SELECT id, name, type, environment, active, url, owner_name AS owner,
          authorized_scope AS "authorizedScope" FROM assets) a), '[]'::jsonb) AS assets,
      COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at, f.id)
        FROM (SELECT id, asset_id, title, severity, status, cvss, confidence, remediation_owner AS owner, due_date,
          created_at, updated_at FROM findings) f), '[]'::jsonb) AS findings,
      COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.asset_id)
        FROM (SELECT c.asset_id, c.hostname, c.hostname_matches, c.valid_from, c.valid_until,
          c.fingerprint, c.recorded_at, a.url IS DISTINCT FROM c.asset_url AS stale
          FROM asset_certificates c JOIN assets a ON a.id = c.asset_id) c), '[]'::jsonb) AS certificates,
      COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.verified_at, q.id)
        FROM (SELECT id, finding_id, status, verified_at FROM qa_tests WHERE verified_at IS NOT NULL) q),
        '[]'::jsonb) AS verifications
  ), saved AS (
    INSERT INTO reports(id, name, format, status, created_at, snapshot)
    SELECT $1::uuid, $2::text, 'JSON', 'READY', at, jsonb_build_object(
      'schemaVersion', 1, 'reportId', $1::uuid, 'name', $2::text, 'generatedAt', at,
      'assets', assets, 'findings', findings, 'certificates', certificates, 'verifications', verifications
    ) FROM captured
    RETURNING id, name, format, status, created_at
  ), logged AS (
    INSERT INTO audit_logs(actor_id, action, resource_type, resource_id, metadata)
    SELECT $3, 'report.create', 'report', id::text, jsonb_build_object('format', format) FROM saved
  )
  SELECT *, TRUE AS downloadable FROM saved
`;
