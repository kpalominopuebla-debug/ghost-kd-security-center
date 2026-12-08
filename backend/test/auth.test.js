const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Reflector } = require('@nestjs/core');
const { Roles, RolesGuard, hashToken, sessionHash } = require('../dist/rbac');
const { hashPassword, verifyPassword } = require('../dist/password');

test('las contraseñas usan salt y verifican solo el valor y el hash válidos', async () => {
  const password = 'frase de prueba interna';
  const hash = await hashPassword(password);
  assert.notEqual(hash, await hashPassword(password));
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('incorrecta', hash), false);
  assert.equal(await verifyPassword(password, undefined), false);
});

test('una cabecera de rol nunca reemplaza la sesión', async () => {
  const handler = () => {};
  const controller = class {};
  Roles('ADMIN')(controller);
  const guard = new RolesGuard(new Reflector());
  const context = (method, headers) => ({
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({
      getRequest: () => ({ method, headers }),
      getResponse: () => ({ setHeader() {} }),
    }),
  });
  await assert.rejects(guard.canActivate(context('GET', { 'x-role': 'ADMIN' })), { status: 401 });
  await assert.rejects(guard.canActivate(context('PATCH', {})), { status: 403 });
});

test('la sesión se consulta mediante un hash de la cookie', () => {
  const token = 'a'.repeat(64);
  assert.equal(sessionHash('otro=valor; ghost_session=' + token), hashToken(token));
  assert.equal(sessionHash('ghost_session=incorrecto'), undefined);
  assert.equal(sessionHash('wrong_ghost_session=' + token), undefined);
});
