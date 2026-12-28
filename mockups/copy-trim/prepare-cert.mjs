// Create a local, self-signed TEST certificate fixture for the load-balancer mockup.
// This is not an identity credential: it is generated from test/cert-helper.js and
// trusted only by the local demo server via CREDENTIAL_TRUSTED_ROOTS_FILE.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCertChain } from '../../test/cert-helper.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'assets', 'fixtures');
mkdirSync(OUT, { recursive: true });
const chain = makeCertChain({ domains: ['*.wanshinet.cn', 'wanshinet.cn'], days: 142 });
writeFileSync(join(OUT, 'lumen-test-root.pem'), chain.rootPem);
writeFileSync(join(OUT, 'lb-cert.json'), JSON.stringify({
  name: 'wanshinet-cn-cert',
  description: 'CONCISE REFRESH local mock fixture',
  accountIds: ['prod-account', 'test-account', 'global-account'],
  certificateChain: chain.certificateChain,
  privateKey: chain.privateKey,
}, null, 2));
console.log('wrote test root and certificate fixture to', OUT);
