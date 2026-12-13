import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/chain-view.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/chain-view.css', import.meta.url), 'utf8');

function node(type, textContent = '', attrs = {}) {
  return {
    type, textContent, attrs, children: [],
    getAttribute(key) { return attrs[key] ?? null; },
    setAttribute(key, value) { attrs[key] = value; },
    removeAttribute(key) { delete attrs[key]; },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
  };
}

function historical(labels, leading = 1, override = {}) {
  const text = ['上游', '中游', '下游'].map((s, i) =>
    node('text', s + (leading === i ? '★' : ''), { x: String(52 + i * 98) }));
  const line = [];
  for (const [i, strength] of labels.entries()) {
    if (!strength) continue;
    text.unshift(node('text', strength, { x: (101 + i * 98).toFixed(1) }));
    line.unshift(node('line', '', { x1: String(86 + i * 98), x2: String(112 + i * 98) }));
  }
  return {
    querySelectorAll(tag) { return { text, line }[tag]; },
    parentElement: { matches: () => false },
    replaceWith(result) { this.result = result; },
    ...override,
  };
}

function project(...charts) {
  runInNewContext(source, {
    document: {
      createElement: node,
      querySelectorAll(selector) {
        assert.equal(selector, '#tab-daily svg[viewBox="0 0 300 64"]');
        return charts;
      },
    },
  });
}

test('old arrow labels stay on the original edges regardless of source order', () => {
  const both = historical(['传导弱', '传导强']);
  const second = historical([null, '传导中'], 2);
  const empty = historical([], -1);
  project(both, second, empty);
  const items = svg => svg.result.children.map(item => item.textContent || item.children[0].textContent);
  assert.deepEqual(items(both), ['上游', '传导弱', '中游', '传导强', '下游']);
  assert.deepEqual(items(second), ['上游', '未给出', '中游', '传导中', '下游']);
  assert.deepEqual(items(empty), ['上游', '未给出', '中游', '未给出', '下游']);
  assert.equal(both.result.children[2].children[0].textContent, '领涨');
  assert.equal(second.result.children[4].children[0].textContent, '领涨');
  assert.equal(empty.result.children.some(item => item.className.includes('tc-lead')), false);
  assert.equal(second.result.children[1].className, 'tc-route tc-absent');
  assert.equal(both.result.attrs['aria-label'], '产业链传导');
});

test('unknown charts remain unchanged and do not prevent valid charts from rendering', () => {
  const invalid = historical(['<img>']);
  const other = historical(['传导强']);
  other.querySelectorAll('line')[0].attrs.x2 = '210';
  const partial = historical(['传导中']);
  partial.querySelectorAll('text').shift();
  const ambiguous = historical([]);
  ambiguous.querySelectorAll('text')[0].textContent += '★';
  const valid = historical(['传导弱']);
  project(invalid, other, partial, ambiguous, valid);
  for (const item of [invalid, other, partial, ambiguous]) assert.equal(item.result, undefined);
  assert.equal(valid.result.children[1].className, 'tc-route tc-weak');
});

test('legacy board retains risk, the original title, evidence and the missing-evidence caveat', () => {
  const risk = node('b', '未知');
  const brief = node('div', '赛道风险：未知 ｜ 对板块评分构成拖累 ｜ 当前领涨环节：中游');
  brief.matches = () => true;
  brief.querySelector = () => risk;
  const title = node('div', '存储产业链');
  title.querySelector = () => node('span', '降温');
  const board = node('div');
  const card = { firstElementChild: title, parentElement: board, matches: () => true };
  const caution = { ...node('div', '本轮 AI 语义辅助分析不可用，缺少风险证据时不能推定安全。'), matches: () => true };
  const note = { ...node('div', '· 联动强度 6.3/10'), matches: () => true, nextElementSibling: caution };
  const old = historical(['传导弱', '传导强'], 1, {
    parentElement: card, previousElementSibling: brief, nextElementSibling: note,
  });
  project(old);
  assert.equal(board.className, 'tc-board');
  assert.equal(card.className, 'tc-card');
  assert.equal(title.textContent, '存储产业链');
  assert.equal(brief.children[0].children[0], risk);
  assert.equal(brief.children[1].textContent, '对板块评分构成拖累');
  assert.equal(brief.children[2].textContent, '当前领涨环节：中游');
  assert.equal(caution.className, 'tc-warning');
  assert.equal(note.className, 'tc-note');
});

test('the offline generator embeds the same styles as the historical projection', () => {
  const generator = readFileSync(new URL('../../trading_system/report_html.py', import.meta.url), 'utf8');
  assert.ok(generator.includes(css.trim()));
});
