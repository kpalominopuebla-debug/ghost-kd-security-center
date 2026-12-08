const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { readCertificate, certificateValidity } = require('../dist/certificate-evidence');

const pem = readFileSync(join(__dirname, 'fixtures', 'inventory-cert.pem'), 'utf8');

test('comprueba el nombre alternativo de un certificado público', () => {
  const evidence = readCertificate(pem, 'https://inventory.example.test/catalogo');
  assert.equal(evidence.hostnameMatches, true);
  assert.equal(evidence.hostname, 'inventory.example.test');
  assert.equal(readCertificate(pem, 'https://otra.example.test').hostnameMatches, false);
  assert.match(evidence.fingerprint, /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/);
});

test('rechaza entradas ambiguas y archivos que incluyen claves', () => {
  for (const invalid of [null, pem + pem, pem + '\n-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----']) {
    assert.throws(() => readCertificate(invalid, 'https://inventory.example.test'), { status: 400 });
  }
});

test('calcula vigencia para todo el intervalo y advierte a 30 días', () => {
  const start = new Date('2030-01-01T00:00:00Z');
  const end = new Date('2030-04-01T00:00:00Z');
  assert.equal(certificateValidity(start, end, start.getTime() - 1), 'NOT_YET_VALID');
  assert.equal(certificateValidity(start, end, start.getTime()), 'VALID');
  assert.equal(certificateValidity(start, end, Date.parse('2030-03-02T00:00:00Z')), 'EXPIRING');
  assert.equal(certificateValidity(start, end, end.getTime()), 'EXPIRED');
});
