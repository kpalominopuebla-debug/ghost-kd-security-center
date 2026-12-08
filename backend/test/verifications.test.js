const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SecurityController } = require('../dist/security.controller');

test('la verificación exige un resultado permitido y observaciones', async () => {
  const controller = new SecurityController();
  const id = '10dd2fe1-49c7-4a73-b12f-550eefcf62c1';
  for (const input of [
    { result: 'PENDING', notes: 'Observación' },
    { result: 'PASSED', notes: ' ' },
    { result: 'FAILED', notes: 'a'.repeat(4001) },
  ]) {
    await assert.rejects(controller.recordVerification(id, input, {}), { status: 400 });
  }
  await assert.rejects(controller.recordVerification(id, { result: 'PASSED', notes: 'Validado' }, {}), {
    status: 503,
  });
});
