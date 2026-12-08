const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SecurityController } = require('../dist/security.controller');

test('rechaza nombres y formatos de reporte inválidos', async () => {
  const controller = new SecurityController();
  for (const input of [{ name: ' ' }, { name: 'a'.repeat(201) }, { name: 'Prueba', format: 42 }]) {
    await assert.rejects(controller.createReport(input), { status: 400 });
  }
});

test('un registro sin archivo no se presenta como descarga', async () => {
  const controller = new SecurityController();
  const report = await controller.createReport({ name: 'Histórico', format: 'PDF' });
  assert.equal(report.status, 'PENDING');
  assert.equal(report.downloadable, false);
  await assert.rejects(controller.downloadReport(report.id, { setHeader: assert.fail }), { status: 404 });
});
