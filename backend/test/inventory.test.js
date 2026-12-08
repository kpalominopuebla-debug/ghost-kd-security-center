const assert = require('node:assert/strict');
const { test } = require('node:test');
const { SecurityController } = require('../dist/security.controller');

test('una ficha anterior admite completar el inventario sin perder su nombre ni su entorno', async () => {
  const controller = new SecurityController();
  const original = await controller.createAsset({ name: 'Tienda de prueba', type: 'STORE', environment: 'PROD' });
  assert.equal(original.owner, null);
  const updated = await controller.updateAssetInventory(original.id, {
    owner: ' Comercio ',
    url: 'https://store.example.test/',
    authorizedScope: '/catalogo\nExcluir pagos',
  });
  assert.equal(updated.name, original.name);
  assert.equal(updated.environment, 'PROD');
  assert.equal(updated.owner, 'Comercio');
  assert.equal(updated.authorizedScope, '/catalogo\nExcluir pagos');
  await controller.updateAssetInventory(original.id, { owner: null });
  assert.equal(updated.owner, null);
  assert.equal(updated.url, 'https://store.example.test/');
});

test('el inventario rechaza esquemas ajenos a HTTP y credenciales en URLs', async () => {
  const controller = new SecurityController();
  for (const url of ['file:///etc/example', 'https://cuenta:clave@example.test', 'example.test']) {
    await assert.rejects(controller.createAsset({ name: 'Prueba', type: 'WEB', url }), { status: 400 });
  }
  await assert.rejects(controller.updateAssetInventory('no-existe', { owner: 'QA' }), { status: 404 });
});
