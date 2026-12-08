const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SecurityController } = require('../dist/security.controller');

test('el cierre manual de la revisión exige resultado y observaciones', async () => {
  const controller = new SecurityController();
  const id = '10dd2fe1-49c7-4a73-b12f-550eefcf62c1';
  await assert.rejects(controller.resolveReview(id, { status: 'QUEUED', notes: 'Registro' }, {}), { status: 400 });
  await assert.rejects(controller.resolveReview(id, { status: 'COMPLETED', notes: ' ' }, {}), { status: 400 });
  await assert.rejects(controller.resolveReview(id, { status: 'CANCELLED', notes: 'Cancelada por el equipo' }, {}), { status: 503 });
});
