import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../public/stock-paths.js', import.meta.url), 'utf8');

// Run the actual browser script. The mock covers DOM state and interactions,
// not sizing or appearance, which are checked in desktop and mobile Chrome.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.handlers = {};
    this.className = '';
    this.text = '';
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'class') this.className = String(value);
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  addEventListener(type, fn, options) {
    this.handlers[type] = () => {
      fn();
      if (options?.once) delete this.handlers[type];
    };
  }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.text = String(value); this.children = []; }
  set innerHTML(value) { assert.fail('Untrusted HTML: ' + value); }
  find(cls) {
    return [this, ...this.children.flatMap(child => child.find(cls))]
      .filter(child => child.className.split(' ').includes(cls));
  }
  one(cls) {
    const elements = this.find(cls);
    assert.equal(elements.length, 1, cls);
    return elements[0];
  }
}

const document = {createElement: tag => new Element(tag), createElementNS: (_ns, tag) => new Element(tag)};
const window = {};
runInNewContext(source, {document, window}, {filename: 'public/stock-paths.js', timeout: 2000});
const chart = window.tigerStockChart;
const sessions = [1, 2, 3, 4, 7, 8, 9, 10, 11].map(d => '2026-12-' + String(d).padStart(2, '0'));
const friday = sessions.at(-1);

function scenario() {
  const hits = [0, 1, 6, 8, 8].map((pos, i) => ({
    runId: 'run-' + i, sequence: i + 3, marketDate: sessions[pos],
    asOf: ['2026-12-01T23:44:45Z', '2026-12-03T00:00:02Z', '2026-12-10T00:00:42Z',
      '2026-12-12T03:29:17Z', '2026-12-13T00:01:29Z'][i],
    publishedAt: i === 4 ? '2026-12-13T00:30:03Z' : null, action: i === 3 ? 'buy' : 'watch',
  }));
  const PG = Object.fromEntries(sessions.map((day, i) => [day, 100 + i]));
  return {sessions: sessions.slice(), series: {PG}, cohorts: {}, asOf: friday, appearances: {PG: hits}};
}

test('five runs reference four closes, one Friday point serves both weekend reports', () => {
  const history = scenario();
  const before = structuredClone(history);
  const result = chart(history, friday, 'PG', false, 'run-4');
  assert.deepEqual(result.find('tsp-day').map(b => b.attrs['data-market-date']), sessions.slice(-6));
  assert.deepEqual(result.find('tsp-badge').map(el => el.textContent), ['', '', '', '历史', '', '最新×2']);
  assert.equal(result.find('tsp-dot').length, 6);
  assert.equal(result.find('tsp-line').length, 5);
  assert.match(result.one('tsp-totals').textContent, /5 次入选 · 4 个收盘日.*观察 4 次.*纸面买入 1 次/);
  assert.match(result.one('tsp-session').textContent, /周末报告.*2 轮共用.*本轮 · 最新.*12\/13 周日 08:01.*观察.*12\/12 周六 11:29.*纸面买入/);
  assert.match(result.find('tsp-day').at(-1).textContent, /意见不同/);
  assert.equal(result.find('tsp-event').length, 5);
  assert.equal(result.find('tsp-offscreen').length, 2);
  assert.match(result.find('tsp-event')[0].textContent, /#7.*生成 2026-12-13 周日 08:01:29.*发布 2026-12-13 周日 08:30:03.*纽约收盘 2026-12-11.*\$108\.00/);
  assert.match(result.find('tsp-event')[1].textContent, /发布 未记录/);
  assert.deepEqual(history, before);
});

test('a historical edition can be current while the last appearance is another edition on the same close', () => {
  const result = chart(scenario(), friday, 'PG', true, 'run-3');
  assert.equal(result.find('tsp-day').length, 1);
  assert.equal(result.find('tsp-line').length, 0);
  assert.match(result.one('tsp-session').textContent, /最新.*12\/13.*本轮.*12\/12/);
  assert.match(result.one('tsp-return').textContent, /等待后续交易日/);
  assert.doesNotMatch(result.textContent, /0\.00%/);
});

test('the plotted window ends on real sessions and controls select a close without implying a new hit', () => {
  const result = chart(scenario(), sessions[0], 'PG', true, 'run-0');
  const days = result.find('tsp-day');
  assert.deepEqual(days.map(el => el.attrs['data-market-date']), sessions.slice(0, 6));
  assert.equal(days[0].attrs['aria-pressed'], 'true');
  assert.match(result.one('tsp-return').textContent, /12\/01 至 12\/08 收盘涨跌 \+5\.00%/);
  assert.match(result.textContent, /最新入选在图外.*2026-12-11/);
  assert.doesNotMatch(result.textContent, /最新可核验收盘 2026-12-11/);
  days[1].handlers.click();
  assert.match(result.one('tsp-session').textContent, /历史.*12\/03/);
  days[2].handlers.click();
  assert.equal(days[2].attrs['aria-pressed'], 'true');
  assert.equal(days[0].attrs['aria-pressed'], 'false');
  assert.match(result.one('tsp-session').textContent, /2026-12-03.*没有入选记录/);
  assert.equal(result.find('tsp-event').length, 5);
});

test('late per-symbol prices stay blank, known holes break the path, corrected series wins over snapshots', () => {
  const h = scenario();
  h.cohorts[friday] = {stocks: {PG: {[friday]: 110, [sessions[5]]: 500}}};
  h.series.PG[sessions[5]] = null;
  const chart1 = chart(h, friday, 'PG', false, 'run-4');
  assert.equal(chart1.find('tsp-line').length, 3);
  assert.equal(chart1.find('tsp-area').length, 3);
  assert.equal(chart1.find('tsp-dot').length, 5);
  assert.match(chart1.one('tsp-session').textContent, /108\.00/);
  assert.doesNotMatch(chart1.textContent, /110\.00|500\.00/);
  delete h.series.PG[friday];
  delete h.cohorts[friday];
  const next = chart(h, friday, 'PG', false, 'run-4');
  assert.match(next.one('tsp-session').textContent, /行情待补/);
  assert.equal(next.find('tsp-event').length, 5);
  assert.match(next.find('tsp-event')[0].textContent, /行情待补/);
});

test('an admitted appearance survives an empty cache and rejected prices never become zero', () => {
  const {appearances} = scenario();
  const noQuote = chart({appearances}, friday, 'PG', false, 'run-4');
  assert.equal(noQuote.find('tsp-dot').length, 0);
  assert.equal(noQuote.find('tsp-event').length, 5);
  assert.match(noQuote.textContent, /行情待补/);
  const h = scenario();
  h.series.PG = Object.fromEntries(sessions.map((d, i) => [d, [null, 0, -1, false, '', Infinity, NaN, {}, '0'][i]]));
  const invalid = chart(h, friday, 'PG', false, 'run-4');
  assert.equal(invalid.find('tsp-dot').length, 0);
  assert.doesNotMatch(invalid.textContent, /\$0\.00|NaN|Infinity|undefined/);
  assert.match(chart(undefined, friday, 'PG', false).textContent, /等待可核验/);
});

test('a known exchange closure, weekends and malformed dates cannot add price points', () => {
  const h = scenario();
  h.sessions.splice(4, 1);
  for (const key of ['2026-12-12', '2026-12-13', 'bad', '2026-02-30']) h.series.PG[key] = 888;
  const chart1 = chart(h, friday, 'PG', false, 'run-4');
  assert.deepEqual(chart1.find('tsp-day').map(el => el.attrs['data-market-date']), h.sessions.slice(-6));
  assert.doesNotMatch(chart1.textContent, /888\.00/);
});

test('old cohorts can be read without inventing missing times, opinions or repeat counts', () => {
  const h = {cohorts: {[sessions[0]]: {stocks: {PG: {[sessions[0]]: 50}}},
    [friday]: {stocks: {PG: {[friday]: 50}}}}};
  const result = chart(h, sessions[0], 'PG', false);
  assert.match(result.textContent, /2026-12-01.*（曾入选）/);
  assert.match(result.textContent, /2026-12-11.*（最新入选）/);
  assert.doesNotMatch(result.one('tsp-totals').textContent, /观察|纸面买入|次入选/);
  assert.doesNotMatch(result.textContent, /NaN|undefined/);
  h.cohorts[friday].selections = {first: ['PG'], second: ['PG'], foreign: ['IBM']};
  assert.equal(chart(h, friday, 'PG', true, 'first').find('tsp-event').length, 3);
});

test('the event ledger takes precedence over stale cohort membership and duplicate run IDs', () => {
  const h = scenario();
  h.cohorts[friday] = {selections: {obsolete: ['PG']}, stocks: {PG: {}}};
  h.appearances.PG.push({...h.appearances.PG.at(-1)}, {...h.appearances.PG[0], runId: 'hidden', action: 'sell'});
  assert.equal(chart(h, friday, 'PG', false).find('tsp-event').length, 5);
  h.appearances = {};
  assert.equal(chart(h, friday, 'PG', false).find('tsp-event').length, 0);
});

test('long histories expose all prices on demand, and the current round survives a crowded day', () => {
  const h = scenario();
  const last = h.appearances.PG.at(-1);
  for (let i = 0; i < 30; i++) h.appearances.PG.push({...last, runId: 'more-' + i, sequence: i + 8});
  for (let i = 0; i < 60; i++) {
    const d = new Date(Date.UTC(2027, 0, 4 + i));
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const key = d.toISOString().slice(0, 10);
    h.sessions.push(key);
    h.series.PG[key] = 100;
    h.asOf = key;
  }
  const result = chart(h, friday, 'PG', true, 'run-3');
  assert.equal(result.find('tsp-event').length, 35);
  assert.equal(result.find('tsp-badge')[0].textContent, '最新×32');
  assert.match(result.one('tsp-session').textContent, /本轮.*12\/12.*另有 29 轮/);
  const prices = result.one('tsp-prices');
  assert.equal(prices.find('tsp-price-row').length, 0);
  prices.handlers.toggle();
  assert.equal(prices.find('tsp-price-row').length, h.sessions.length - 8);
  assert.match(chart(h, sessions[0], 'PG', false, 'run-0').textContent, /本轮在图外/);
});

test('sell desk identifies editions rather than merging two weekend reviews with the same Friday', () => {
  const history = scenario();
  history.sellAdvisories = {};
  for (const row of history.appearances.PG.slice(-2)) {
    history.sellAdvisories[row.runId] = {PG: {symbol: 'PG', runId: row.runId, signalDate: row.marketDate,
      publishedAt: row.publishedAt, sourceAction: row.action, pending: '等待后续行情', events: []}};
  }
  const desk = new Element('div');
  window.renderTigerSellDesk(desk, history);
  assert.equal(desk.find('tsp-desk-row').length, 2);
  const [recent, earlier] = desk.children;
  assert.match(recent.children[0].textContent, /PG.*观察.*#7.*报告 2026-12-13.*08:01:29.*纽约收盘 2026-12-11/);
  assert.match(earlier.children[0].textContent, /PG.*纸面买入.*#6.*报告 2026-12-12.*11:29:17.*纽约收盘 2026-12-11/);
  const card = chart(history, friday, 'PG', false, 'run-4');
  assert.equal(card.children.at(-1), card.one('tsp-advice'));
  assert.match(card.one('tsp-advice').textContent, /卖出复核.*等待后续行情/);
  window.renderTigerSellDesk(desk, null);
  assert.match(desk.textContent, /等待可核验/);
});

test('an advisory remains a separate, expandable scenario and never inserts a script URL', () => {
  const h = scenario();
  const PG = {symbol: 'PG', signalDate: friday, remaining: 0.5, entryDay: friday, entry: 108, target: 111,
    stop: 105, benchmark: 'XLP', sourceAction: 'watch', targetBasis: '测试', deadline: 5, warning: true,
    evaluatedThrough: friday, refutation: {url: 'javascript:alert(1)', reason: '模拟来源'},
    events: [{day: friday, reason: '历史事件'}, {day: friday, reason: '最新事件', observation: 109}]};
  h.sellAdvisories = {'run-4': {PG}};
  const el = chart(h, friday, 'PG', false, 'run-4').one('tsp-sale');
  assert.match(el.textContent, /假设买入.*原意见为观察.*最新事件.*第一目标.*客户成交未知.*历史事件/);
  assert.doesNotMatch(el.textContent, /查看核验公告/);
  PG.refutation.url = 'https://example.test/fixture';
  assert.match(chart(h, friday, 'PG', false, 'run-4').textContent, /查看核验公告/);
});

test('the verified reader keeps a frozen historical return with the original quote data', async () => {
  const reader = await readFile(new URL('../public/report-reader.js', import.meta.url), 'utf8');
  const h = scenario();
  const original = new Element('svg');
  const previous = new Element('p');
  previous.textContent = '截至 2026-12-11，较入选日 -2.33%';
  previous.matches = selector => selector === 'p';
  original.previousElementSibling = previous;
  let replacement;
  original.replaceWith = (...items) => { replacement = items; };
  const card = {
    querySelector: s => s === 'h3' ? {textContent:'PG · 示例'} : s.includes('svg') ? original : null,
    querySelectorAll: () => [],
  };
  const group = {querySelector: () => ({textContent: '2026-12-09 入选 · 1 只'}), querySelectorAll: () => [card]};
  const page = {querySelector: () => null, querySelectorAll: s => s === '#recommendation-history > details' ? [group] : []};
  const env = {window: {...window}, document: {...document, getElementById: () => page}, dailyHistory:h};
  env.window.parent = env.window;
  function render() {
    runInNewContext(reader, env, {timeout: 2000});
    assert.equal(replacement[1].className, 'reader-original');
    assert.equal(replacement[1].children.at(-1), original);
    return replacement[1].children;
  }
  assert.ok(render().includes(previous));
  previous.textContent = '系统意见 · 暂不建议买入';
  assert.equal(render().includes(previous), false);
});
