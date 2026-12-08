const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SecurityController } = require('../dist/security.controller');

test('el alta manual valida título, severidad y longitud de la evidencia', async () => {
  const controller = new SecurityController();
  const assetId = '10dd2fe1-49c7-4a73-b12f-550eefcf62c1';
  for (const body of [
    { title: ' ', severity: 'HIGH' },
    { title: 'Hallazgo', severity: 'URGENT' },
    { title: 'Hallazgo', severity: 'HIGH', evidence: 'a'.repeat(8001) },
  ]) {
    await assert.rejects(controller.createManualFinding(assetId, body, {}), { status: 400 });
  }
});

test('el alta manual requiere una base donde conservar el hallazgo', async () => {
  const controller = new SecurityController();
  await assert.rejects(controller.createManualFinding(
    '10dd2fe1-49c7-4a73-b12f-550eefcf62c1',
    { title: 'Hallazgo documentado', severity: 'LOW' },
    {},
  ), { status: 503 });
});
