import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateResearch } from '../lib/schema.mjs';
import { publicResearch } from '../lib/projection.mjs';
import { createPnlServer } from '../server.mjs';
import { modelResearchFixture } from './model-fixture.mjs';

// Synthetic legacy submissions for local validation and loopback HTTP only.
function legacy() {
  return modelResearchFixture({
    universeSize: 2,
    atlas: {
      pool: [
        { code: 'AAPL', ok: true, quote: true, setup: false, block: true, watch: true, action: 'watch',
          reason: '', setupReason: 'no_entry_setup', riskReason: 'market_block' },
        { code: 'MSFT', ok: null, quote: null, setup: null, block: false, watch: false, action: null,
          reason: 'no_data', setupReason: '', riskReason: '' },
      ],
      chains: [{ name: '测试产业链', score: 0, phase: '衰退', leader: '', rotation: '数据不足', hot: false }],
      stocks: [{ code: 'AAPL', group: '测试产业链', key: 95.25 }],
    },
  });
}

function registry() {
  const record = modelResearchFixture({ runId: 'run-' + 'a'.repeat(32), asOf: '2026-01-05T21:00:00Z',
    idempotencyKey: 'test-only-atlas-registry' });
  return { ...record, schemaVersion: 3, model: { ...record.model, search_mode: 'intelligence_source_registry',
    acquisition_contract: 'tiger.intelligence-acquisition.v2', bundle_id: 'bundle_' + '1'.repeat(32),
    search_count: 1, fetch_count: 1, source_requests: 2 } };
}

test('only v2 accepts the optional map and only explicitly allowed fields reach public readers', () => {
  const original = modelResearchFixture();
  validateResearch(original);
  assert.equal(Object.hasOwn(publicResearch({ record: original }), 'atlas'), false);
  const record = legacy();
  validateResearch(record);
  const copy = structuredClone(record);
  for (const rows of Object.values(copy.atlas)) rows[0].private = 'PRIVATE TEST FIELD';
  assert.deepEqual(publicResearch({ record: copy }).atlas, record.atlas);
  const current = registry();
  validateResearch(current);
  current.atlas = record.atlas;
  assert.throws(() => validateResearch(current), { status: 422 });
  assert.equal(Object.hasOwn(publicResearch({ record: current }), 'atlas'), false);
  for (const edit of [
    a => { a.stocks.pop(); }, a => { a.stocks[0].key = 0; }, a => { a.stocks[0].group = '未知'; },
    a => { a.pool[0].action = 'buy'; }, a => { a.pool.pop(); }, a => { a.pool[1].code = 'AAPL'; },
    a => { a.pool[0].block = false; }, a => { a.pool[0].reason = '<span>'; },
    a => { a.chains[0].score = 11; }, a => { a.chains[0].leader = 'https://example.com'; },
    a => { a.chains[0].links = []; }, a => { a.stocks[0].account = {}; }, a => { a.pool[0].notes = []; },
  ]) {
    const changed = legacy();
    edit(changed.atlas);
    assert.throws(() => validateResearch(changed), { status: 422 });
  }
});

test('legacy maps retain their original write scope and survive replay, a v3 successor and ledger reload', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'legacy-atlas-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const token = 'ATLAS-TEST-ONLY-LEGACY-NOT-A-CREDENTIAL';
  const researchToken = 'ATLAS-TEST-ONLY-REGISTRY-NOT-A-CREDENTIAL';
  const options = { dataDir, token, researchToken };
  const app = await createPnlServer(options);
  const input = legacy();
  try {
    await new Promise((ok, fail) => { app.server.once('error', fail); app.server.listen(0, '127.0.0.1', ok); });
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    const post = (body, key) => fetch(origin + '/api/v1/research', { method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post(input, researchToken)).status, 403);
    assert.equal((await post(registry(), token)).status, 403);
    assert.equal((await post({ ...registry(), atlas: input.atlas }, researchToken)).status, 422);
    assert.equal((await post(input, token)).status, 201);
    assert.equal((await post(input, token)).status, 200);
    assert.equal((await post(registry(), researchToken)).status, 201);
    const view = await (await fetch(origin + '/api/public/dashboard')).json();
    assert.equal(view.latest, null);
    assert.equal(view.research.history.length, 2);
    assert.deepEqual(view.research.history[1].atlas, input.atlas);
    assert.equal(Object.hasOwn(view.research.latest, 'atlas'), false);
    assert.equal(Object.hasOwn(view.research.latest.model, 'response_ids'), false);
  } finally { await app.close(); }
  const restored = await createPnlServer(options);
  try {
    assert.equal(restored.researchLedger.entries.length, 2);
    assert.deepEqual(restored.researchLedger.entries[0].record.atlas, input.atlas);
    assert.equal(restored.ledger.entries.length, 0);
  } finally { await restored.close(); }
});
