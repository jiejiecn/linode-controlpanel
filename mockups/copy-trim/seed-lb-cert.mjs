// Seed the local demo server with the generated test certificate.
// The server must be started with CREDENTIAL_TRUSTED_ROOTS_FILE pointing at
// assets/fixtures/lumen-test-root.pem. No production code is modified.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const payload = JSON.parse(readFileSync(join(HERE, 'assets', 'fixtures', 'lb-cert.json'), 'utf8'));
const s = await launch({ port: 9332 });
try {
  console.log('login:', await s.login());
  const result = await s.cdp.eval(`fetch('/api/credentials/certificates', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(${JSON.stringify(payload)})
  }).then(async r => ({ status: r.status, body: (await r.text()).slice(0, 400) }))`);
  console.log(result.status, result.body);
  if (result.status !== 201 && result.status !== 409) process.exitCode = 1;
} finally {
  await s.close();
}
