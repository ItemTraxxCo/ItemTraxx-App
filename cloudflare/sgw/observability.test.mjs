import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
test('SGW returns only fixed metadata to the log sink even on an unexpected exception', async t => {
  const recorded = [];
  for (const level of ['info', 'error', 'warn', 'log']) {
    t.mock.method(console, level, (...args) => recorded.push(args));
  }
  const marker = 'synthetic-borrower';
  const request = new Request('https://test.invalid/' + marker + '?id=' + marker, {
    method: 'POST', headers: { authorization: marker },
    body: JSON.stringify({name: marker, ciphertext: marker, payload: marker}),
  });
  assert.equal((await worker.fetch(request, {})).status, 401);
  const response = await worker.fetch(request, { get KMS_INTERNAL_SECRET() { throw Error(marker); } });
  assert.equal(response.status, 500);
  assert.ok(!(await response.text()).includes(marker));
  assert.equal(recorded.length, 2);
  for (const [index, args] of recorded.entries()) {
    assert.equal(args.length, 1);
    assert.match(args[0], new RegExp('^sgw.status=' + [401, 500][index] + ' id=[a-f0-9-]{36}$'));
  }
});
