import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Exercise the real linodeFetch wiring (default fetch, not the fetchImpl bypass used by
// core.test.js): GET caching, onHeaders replay, cache:false, and write invalidation.
test('linodeFetch: GET cache wiring, headers, live bypass, write invalidation, fetchAll', async () => {
  const calls = [];
  const srv = http.createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    const url = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-OAuth-Scopes', '*');
    if (req.method === 'DELETE') { res.end('{}'); return; }
    if (url.pathname === '/linode/instances') {
      res.end(JSON.stringify({ data: [{ id: 1, label: 'a' }], pages: 1 }));
      return;
    }
    if (url.pathname === '/volumes') {
      const page = Number(url.searchParams.get('page') || 1);
      res.end(JSON.stringify({ data: [{ page }], pages: 2 }));
      return;
    }
    const m = /^\/linode\/instances\/(\d+)$/.exec(url.pathname);
    if (m) { res.end(JSON.stringify({ id: Number(m[1]), status: 'running' })); return; }
    res.statusCode = 404;
    res.end(JSON.stringify({ errors: [{ reason: 'Not found' }] }));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  process.env.LINODE_API_URL = base;
  try {
    const { linodeFetch, fetchAll } = await import('../server/linode.js');

    // 1) fresh cache hit; onHeaders must still see the cached x-oauth-scopes header
    const token1 = 'cache-wiring-hit';
    const seen = [];
    const r1 = await linodeFetch(token1, '/linode/instances', { onHeaders: h => seen.push(h.get('x-oauth-scopes')) });
    const afterFirst = calls.length;
    const r2 = await linodeFetch(token1, '/linode/instances', { onHeaders: h => seen.push(h.get('x-oauth-scopes')) });
    assert.deepEqual(r1, r2);
    assert.equal(calls.length, afterFirst, 'second GET should be served from the fresh cache');
    assert.deepEqual(seen, ['*', '*']);
    assert.equal(afterFirst, 1);

    // 2) different token is a different cache key
    await linodeFetch('cache-wiring-other', '/linode/instances');
    assert.equal(calls.length, afterFirst + 1);

    // 3) cache:false always reaches the upstream (live pollers)
    const token2 = 'cache-wiring-live';
    await linodeFetch(token2, '/linode/instances/2');
    const beforeBypass = calls.length;
    await linodeFetch(token2, '/linode/instances/2', { cache: false });
    assert.equal(calls.length, beforeBypass + 1);

    // 4) a write bumps the token epoch; a subsequent GET refetches the new value
    const token3 = 'cache-wiring-write';
    await linodeFetch(token3, '/linode/instances/3');
    const beforeWrite = calls.length;
    await linodeFetch(token3, '/linode/instances/3', { method: 'DELETE' });
    assert.equal(calls.length, beforeWrite + 1);
    const afterWrite = await linodeFetch(token3, '/linode/instances/3');
    assert.equal(afterWrite.status, 'running');
    assert.equal(calls.length, beforeWrite + 2, 'GET after a write must bypass the old cache entry');

    // 5) fetchAll caches each page through the same layer
    const token4 = 'cache-wiring-pages';
    const beforePagesFetch = calls.length;
    const pages1 = await fetchAll(token4, '/volumes');
    assert.deepEqual(pages1, [{ page: 1 }, { page: 2 }]);
    assert.equal(calls.length - beforePagesFetch, 2, 'two pages should mean two upstream calls');
    const beforePages = calls.length;
    const pages2 = await fetchAll(token4, '/volumes');
    assert.deepEqual(pages2, [{ page: 1 }, { page: 2 }]);
    assert.equal(calls.length, beforePages, 'both pages should be cache hits on repeat');
  } finally {
    await new Promise(r => srv.close(r));
  }
});
