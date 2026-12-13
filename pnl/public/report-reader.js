// The original report stays immutable. Enhance the verified daily section
// only after the text, quote history and their matching run are available.
(() => {
  if (window.parent !== window) document.body.classList.add("embedded");
  const page = document.getElementById('tab-daily');
  if (!page) return;
  const make = (tag, cls, label) => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = label;
    return node;
  };
  const opinions = page.querySelector('#selection-opinions');
  const cards = Array.from(opinions?.querySelectorAll(':scope > article') || []);
  const ticker = card => card.querySelector('h3')?.textContent.split(' · ')[0]?.trim();
  const timeline = symbol => dailyHistory.appearances?.[symbol] || [];
  const frozenChart = card => card.querySelector(':scope > svg[aria-label="逐交易日收盘走势"]');
  function enhance(card, date, runId, forward) {
    const symbol = ticker(card);
    const selected = timeline(symbol).some(event => event.runId === runId && event.marketDate === date);
    if (!selected && !dailyHistory.cohorts?.[date]?.stocks?.[symbol]) return;
    const emptyQuote = Array.from(card.querySelectorAll(':scope > p.sub'))
      .find(p => p.textContent.trim() === '尚无可核验的收盘行情。');
    const original = frozenChart(card) || emptyQuote;
    const chart = window.tigerStockChart(dailyHistory, date, symbol, forward, runId);
    if (original) {
      const daily = original.nextElementSibling;
      const previous = original.previousElementSibling;
      // Keep the sealed change with its prices. The refreshed chart may use
      // a newer adjustment basis, so the two returns can legitimately differ.
      const snapshot = forward && previous?.matches('p') &&
        /^(?:截至 \d{4}-\d{2}-\d{2}，较入选日 [+-]\d+\.\d{2}%|推荐日收盘价待补|已记录推荐日收盘，等待下个交易日)$/.test(previous.textContent.trim());
      const archive = make('details', 'reader-original', '');
      archive.append(make('summary', '', '核对本期封存的行情图'));
      original.replaceWith(chart, archive);
      if (snapshot) archive.append(previous);
      archive.append(original);
      if (daily?.matches('details') && daily.querySelector('summary')?.textContent === '查看逐日数据') {
        archive.append(daily);
      }
    } else card.append(chart);
  }
  for (const card of cards) enhance(card, dailySession, dailyHistory.runId, false);

  // Some editions contain previous daily windows grouped by cash session.
  // A group with several runs has no single "current run" to attribute to it.
  for (const group of page.querySelectorAll('#recommendation-history > details')) {
    const title = group.querySelector('summary');
    const date = title?.textContent.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    if (!date) continue;
    const runs = new Map();
    for (const card of group.querySelectorAll('article')) {
      const events = timeline(ticker(card)).filter(event => event.marketDate === date);
      for (const event of events) runs.set(event.runId, event.sequence);
      if (events.length) enhance(card, date, events.length === 1 ? events[0].runId : 'session', true);
    }
    if (runs.size) {
      title.textContent = title.textContent.replace('入选', '纽约收盘') + ' · ' + runs.size + ' 轮研究';
    }
  }

  if (cards.length > 1) {
    const tabs = make('div', 'reader-picks', '');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', '按股票阅读本期意见');
    const buttons = [];
    function select(index) {
      cards.forEach((card, i) => { card.hidden = index !== cards.length && i !== index; });
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
    }
    for (let i = 0; i <= cards.length; i++) {
      const symbol = i < cards.length && ticker(cards[i]);
      const button = make('button', '', symbol || (i === cards.length ? '展开全部' : '第 ' + (i + 1) + ' 只'));
      button.type = 'button';
      const hits = symbol ? timeline(symbol).length : 0;
      if (hits > 1) button.append(make('small', '', hits + ' 次'));
      button.addEventListener('click', () => select(i));
      buttons.push(button);
      tabs.append(button);
    }
    cards[0].before(tabs);
    select(0);
  }

  // Shortcuts stay inside the same verified report and never invoke source
  // event handlers. Scroll in the parent frame or the standalone tab.
  const jumps = make('nav', 'reader-index', '');
  jumps.setAttribute('aria-label', '晨报目录');
  const headings = Array.from(page.querySelectorAll('#daily-pane-today h2'));
  for (const [name, target] of [
    ['选股意见', opinions],
    ['市场环境', headings.find(h => h.textContent.includes('市场环境'))],
    ['产业链', headings.find(h => h.textContent.includes('产业链'))],
    ['传导图', headings.find(h => h.textContent.includes('科技赛道'))],
    ['选股漏斗', headings.find(h => h.textContent.includes('选股漏斗'))],
    ['交易计划', headings.find(h => h.textContent.includes('交易计划'))],
    ['历史走势', page.querySelector('#recommendation-history')],
  ]) {
    if (!target) continue;
    const button = make('button', '', name);
    button.type = 'button';
    button.addEventListener('click', () => {
      if (target.closest('#daily-pane-today')) showDaily('today');
      target.setAttribute('tabindex', '-1');
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'start'});
    });
    jumps.append(button);
  }
  if (jumps.childElementCount > 1) page.prepend(jumps);
})();
