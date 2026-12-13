import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { digest } from '../lib/schema.mjs';
import { createPnlServer } from '../server.mjs';
import { instructionFixture, modelResearchFixture } from './model-fixture.mjs';

const OWNER = 'atlas-fixture-private-owner-token-for-tests-only';
const WRITER = 'atlas-fixture-private-writer-token-for-tests-only';
const REPORT = '/api/public/decision-report';
const META = REPORT + '/meta';
const RESEARCH = '/api/v1/research';
const DAY = '2026-01-02';

function edition(index, symbols) {
  const html = '<html><head><style>body{margin:0}</style></head><body>'
    + '<div id="tab-daily"><div id="daily-pane-today">测试期次 ' + index + '</div>'
    + '<div id="daily-pane-stock">选股</div><div id="daily-pane-history">历史</div></div>'
    + '<div id="tab-sim">PRIVATE_SIM_ACCOUNT</div><script>PRIVATE_SCRIPT()</script></body></html>';
  const row = modelResearchFixture({
    schemaVersion: 3, runId: 'run-' + String(index).repeat(32),
    asOf: '2026-01-0' + (index + 1) + 'T22:00:00Z',
    idempotencyKey: 'atlas-fixture-private-record-' + index,
    executionDecisions: symbols.map(symbol => instructionFixture({ symbol })),
    reportSha256: digest(html),
  });
  Object.assign(row.model, {
    search_mode: 'intelligence_source_registry', acquisition_contract: 'tiger.intelligence-acquisition.v2',
    bundle_id: 'bundle_' + 'b'.repeat(32), fetch_count: 6, source_requests: 17,
  });
  const query = '?runId=' + row.runId;
  const metadata = { report: { runId: row.runId, marketDate: DAY, sha256: row.reportSha256 } };
  return { html, row, query, metadata };
}

async function site(t, history) {
  const dataDir = await mkdtemp(join(tmpdir(), 'atlas-report-'));
  let app;
  t.after(async () => {
    try { await app?.close(); }
    finally { await rm(dataDir, { recursive: true, force: true }); }
  });
  if (history) await writeFile(join(dataDir, 'recommendation-history.v1.json'), JSON.stringify(history));
  app = await createPnlServer({ dataDir, token: OWNER, researchToken: WRITER });
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', resolve);
  });
  const request = (path, init) => fetch('http://127.0.0.1:' + app.server.address().port + path, init);
  async function publish({ row, html }, includeHtml = true) {
    const post = await request(RESEARCH, {
      method: 'POST', headers: { Authorization: 'Bearer ' + WRITER, 'Content-Type': 'application/json' },
      body: JSON.stringify(row),
    });
    assert.equal(post.status, 201, await post.text());
    if (!includeHtml) return;
    const put = await request(RESEARCH + '/decision-report/' + row.idempotencyKey, {
      method: 'PUT', headers: { Authorization: 'Bearer ' + WRITER, 'Content-Type': 'text/html' }, body: html,
    });
    assert.equal(put.status, 201, await put.text());
  }
  return { dataDir, request, publish };
}

function publicOnly(text) {
  assert.doesNotMatch(text, /PRIVATE_SIM_ACCOUNT|PRIVATE_SCRIPT|atlas-fixture-private|test-only-model-response-|response_ids|idempotencyKey/);
}

function historyFrom(page) {
  const match = page.match(/const dailyHistory=(.+?);const dailySession="2026-01-02";/);
  assert.ok(match, 'missing projected report history');
  return JSON.parse(match[1]);
}

test('concurrent same-session editions resolve by run, with distinct content, metadata and HEAD', async t => {
  const { request, publish } = await site(t);
  const first = edition(1, ['AAPL']);
  const second = edition(2, ['AAPL', 'MSFT']);
  await publish(first);
  await publish(second);
  await Promise.all([first, second].map(async ({ row, query, metadata }, i) => {
    const html = await request(REPORT + query);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /^text\/html/);
    assert.equal(html.headers.get('cache-control'), 'no-store');
    assert.match(html.headers.get('content-security-policy'), /sandbox allow-scripts.*frame-ancestors 'self'/);
    const page = await html.text();
    publicOnly(page);
    assert.ok(page.includes('测试期次 ' + (i + 1)));
    assert.ok(!page.includes('测试期次 ' + (2 - i)));
    assert.ok(page.includes('报告日期（北京） 2026-01-0' + (3 + i) + ' · 行情收盘日（纽约） ' + DAY));
    const history = historyFrom(page);
    assert.equal(history.runId, row.runId);
    assert.deepEqual(history.appearances.AAPL.map(x => x.runId), [first, second].slice(0, i + 1).map(x => x.row.runId));
    const meta = await request(META + query);
    assert.equal(meta.status, 200);
    assert.deepEqual(await meta.json(), metadata);
    for (const path of [REPORT, META]) {
      const head = await request(path + query, { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), '');
      if (path === REPORT) assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(page));
    }
  }));
  assert.deepEqual(await (await request(META)).json(), second.metadata);
  assert.equal(historyFrom(await (await request(REPORT)).text()).runId, second.row.runId);
});

test('a refreshed quote cache retains subsequent closes but omits later selections in an earlier edition', async t => {
  const first = edition(1, ['AAPL']);
  const later = edition(2, ['AAPL', 'MSFT']);
  const prices = { [DAY]: 100, '2026-01-05': 105 };
  const { request, publish } = await site(t, {
    version: 1, asOf: '2026-01-05', sessions: Object.keys(prices),
    series: { AAPL: prices, MSFT: prices },
    cohorts: { [DAY]: {
      runId: first.row.runId,
      selections: { [first.row.runId]: ['AAPL'], [later.row.runId]: ['AAPL', 'MSFT'] },
      stocks: { AAPL: prices, MSFT: prices },
    } },
  });
  await publish(first);
  await publish(later, false);
  for (const query of [first.query, '']) {
    const history = historyFrom(await (await request(REPORT + query)).text());
    assert.deepEqual(history.series.AAPL, prices);
    assert.deepEqual(Object.keys(history.cohorts[DAY].stocks), ['AAPL']);
    assert.deepEqual(history.cohorts[DAY].selections, { [first.row.runId]: ['AAPL'] });
    assert.ok(!Object.hasOwn(history.series, 'MSFT'));
    assert.ok(!JSON.stringify(history).includes(later.row.runId));
  }
});

test('unpublished and unknown runs never fall back, malformed queries fail on both public routes', async t => {
  const { request, publish } = await site(t);
  const first = edition(1, ['AAPL']);
  const pending = edition(2, ['MSFT']);
  const unbound = edition(3, ['MSFT']);
  delete unbound.row.reportSha256;
  await publish(first);
  await publish(pending, false);
  await publish(unbound, false);
  for (const path of [REPORT, META]) {
    for (const query of [pending.query, unbound.query, '?runId=run-' + 'a'.repeat(32)]) {
      const response = await request(path + query);
      assert.equal(response.status, 404);
      assert.equal((await response.json()).error.code, 'DECISION_REPORT_NOT_FOUND');
    }
    for (const query of ['?runId=', '?runId=run-' + 'a'.repeat(31), '?runId=%2Fprivate', '?date=' + DAY,
      first.query + '&runId=' + first.row.runId, first.query + '&token=' + WRITER]) {
      const response = await request(path + query);
      assert.equal(response.status, 400);
      const text = await response.text();
      publicOnly(text);
      assert.equal(JSON.parse(text).error.code, 'INVALID_REPORT_QUERY');
    }
    assert.equal((await request(path + first.query, { method: 'PUT' })).status, 405);
  }
  const receipt = RESEARCH + '/decision-report/' + first.row.idempotencyKey;
  assert.equal((await request(receipt)).status, 401);
  assert.equal((await request(receipt, { headers: { Authorization: 'Bearer ' + OWNER } })).status, 403);
});

test('a previously read historical report is verified again on GET, metadata and HEAD', async t => {
  const { dataDir, request, publish } = await site(t);
  const first = edition(1, ['AAPL']);
  const second = edition(2, ['MSFT']);
  await publish(first);
  await publish(second);
  assert.deepEqual(await (await request(META + first.query)).json(), first.metadata);
  await writeFile(join(dataDir, 'research', 'decision-reports', first.row.runId + '.html'), second.html);
  for (const path of [REPORT, META]) {
    for (const method of ['GET', 'HEAD']) {
      const response = await request(path + first.query, { method });
      assert.equal(response.status, 503);
      const text = await response.text();
      publicOnly(text);
      if (method === 'HEAD') assert.equal(text, '');
      else assert.equal(JSON.parse(text).error.code, 'DECISION_REPORT_INTEGRITY');
    }
  }
  assert.deepEqual(await (await request(META + second.query)).json(), second.metadata);
});
