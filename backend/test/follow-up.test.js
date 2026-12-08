const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SecurityController } = require('../dist/security.controller');

test('el seguimiento valida fechas de calendario y longitud del responsable', async () => {
  const controller = new SecurityController();
  const id = '10dd2fe1-49c7-4a73-b12f-550eefcf62c1';
  for (const input of [
    {}, { dueDate: '2026-02-29' }, { dueDate: '2026-04-31' }, { dueDate: '2026-1-01' },
    { dueDate: '0000-01-01' }, { owner: 'a'.repeat(161) },
  ]) {
    await assert.rejects(controller.updateFindingFollowUp(id, input, {}), { status: 400 });
  }
  await assert.rejects(controller.updateFindingFollowUp(id, { dueDate: '2028-02-29', owner: null }, {}), {
    status: 503,
  });
});
