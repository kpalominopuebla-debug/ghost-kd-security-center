const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SecurityController } = require('../dist/security.controller');

test('el tablero de demostración recalcula el riesgo tras resolver un hallazgo', async () => {
  const controller = new SecurityController();
  const initial = await controller.dashboard();
  const findings = await controller.getFindings();
  const highFinding = findings.find((finding) => finding.severity === 'HIGH');

  await controller.changeStatus(highFinding.id, { status: 'RESOLVED' });
  const updated = await controller.dashboard();

  assert.equal(updated.source, 'memory');
  assert.equal(updated.openFindings, initial.openFindings - 1);
  assert.equal(updated.high, initial.high - 1);
  assert.equal(updated.score, initial.score + 8);
  assert.ok((await controller.getAudit()).some((entry) => entry.resource === highFinding.id));
});

test('una solicitud de análisis requiere un activo existente', async () => {
  const controller = new SecurityController();
  await assert.rejects(controller.createScan({ assetId: 'desconocido' }), {
    message: 'assetId no existe',
  });
  const [asset] = await controller.getAssets();
  const scan = await controller.createScan({ assetId: asset.id });
  assert.equal(scan.status, 'QUEUED');
  assert.equal((await controller.listScans())[0].id, scan.id);
});
