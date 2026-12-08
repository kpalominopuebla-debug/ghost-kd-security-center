import { BadRequestException } from '@nestjs/common';
import { X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';

export function readCertificate(pem: unknown, assetUrl: string) {
  if (typeof pem !== 'string' || pem.length > 16384 ||
      !/^-----BEGIN CERTIFICATE-----[\r\n]+[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----$/.test(pem.trim())) {
    throw new BadRequestException('Pega un único certificado público en formato PEM');
  }
  let certificate: X509Certificate;
  let url: URL;
  try {
    certificate = new X509Certificate(pem);
    url = new URL(assetUrl);
  } catch {
    throw new BadRequestException('El certificado o la URL del activo no es válido');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new BadRequestException('El activo debe tener una URL HTTP o HTTPS');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const match = isIP(hostname)
    ? certificate.checkIP(hostname)
    : certificate.checkHost(hostname, { subject: 'never' });

  return {
    hostname,
    hostnameMatches: Boolean(match),
    validFrom: new Date(certificate.validFrom).toISOString(),
    validUntil: new Date(certificate.validTo).toISOString(),
    fingerprint: certificate.fingerprint256,
  };
}

export function certificateValidity(validFrom: Date, validUntil: Date, now = Date.now()) {
  if (now < validFrom.getTime()) return 'NOT_YET_VALID';
  if (now >= validUntil.getTime()) return 'EXPIRED';
  if (validUntil.getTime() - now <= 30 * 86400000) return 'EXPIRING';
  return 'VALID';
}
