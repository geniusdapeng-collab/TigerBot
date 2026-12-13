// The stored report is immutable. Enhance only the known three-link diagram
// after the server has verified and projected that edition.
;(() => {
  const stages = ['上游', '中游', '下游'];
  const riskClasses = new Map([['高', 'tc-high'], ['中', 'tc-mid'], ['低', 'tc-low']]);
  const strengths = new Map([['传导强', 'tc-strong'], ['传导中', 'tc-middle'], ['传导弱', 'tc-weak']]);

  function element(type, name, text) {
    const node = document.createElement(type);
    node.className = name;
    if (text) node.textContent = text;
    return node;
  }

  function parse(svg) {
    // Match the old renderer's coordinates, not the order of labels. Either
    // adjacent pair can be absent. Do not reinterpret an unfamiliar diagram.
    const labels = [...svg.querySelectorAll('text')];
    const nodes = [52, 150, 248].map(x => labels.find(t => Number(t.getAttribute('x')) === x)?.textContent);
    if (nodes.some((name, i) => name !== stages[i] && name !== stages[i] + '★')) return;
    const leading = nodes.findIndex(name => name.endsWith('★'));
    if (nodes.filter(name => name.endsWith('★')).length > 1) return;
    const routes = [null, null];
    const edges = [...svg.querySelectorAll('line')];
    if (labels.length !== 3 + edges.length) return;
    for (const edge of edges) {
      const pair = edge.getAttribute('x1') + ',' + edge.getAttribute('x2');
      const index = ['86,112', '184,210'].indexOf(pair);
      if (index < 0 || routes[index]) return;
      const label = labels.find(t => Number(t.getAttribute('x')) === [101, 199][index])?.textContent;
      if (!strengths.has(label)) return;
      routes[index] = label;
    }
    return { leading, routes };
  }

  function diagram({ leading, routes }) {
    const map = element('div', 'tc-map');
    map.setAttribute('role', 'group');
    map.setAttribute('aria-label', '产业链传导');
    stages.forEach((name, index) => {
      const leader = index === leading;
      const stage = element('span', leader ? 'tc-stage tc-lead' : 'tc-stage', name);
      if (leader) stage.append(element('small', '', '领涨'));
      map.append(stage);
      if (index === routes.length) return;
      const label = routes[index];
      const link = element('span', 'tc-route ' + (strengths.get(label) || 'tc-absent'));
      const arrow = document.createElement('i');
      arrow.setAttribute('aria-hidden', 'true');
      link.append(element('span', '', label || '未给出'), arrow);
      map.append(link);
    });
    return map;
  }

  function enhanceCard(svg) {
    const card = svg.parentElement;
    if (!card.matches('.grid.g2 > .card, .tc-board > .card')) return;
    const title = card.firstElementChild;
    const badge = title.querySelector('.tag');
    const brief = svg.previousElementSibling;
    if (!badge || !brief?.matches('.sub') || !brief.textContent.startsWith('赛道风险：')) return;
    card.parentElement.className = 'tc-board';
    card.className = 'tc-card';
    title.className = 'tc-title';
    title.removeAttribute('style');
    badge.removeAttribute('class');
    badge.removeAttribute('style');
    brief.className = 'tc-brief';
    brief.removeAttribute('style');
    const fields = brief.textContent.split('｜').map(value => value.trim());
    const risk = brief.querySelector('b');
    if (risk && fields[0] === '赛道风险：' + risk.textContent) {
      risk.removeAttribute('style');
      risk.className = riskClasses.get(risk.textContent) || '';
      const first = element('span', '', '赛道风险：');
      first.append(risk);
      brief.replaceChildren(first, ...fields.slice(1).map(text => element('span', '', text)));
    }
    for (let note = svg.nextElementSibling; note?.matches('.sub'); note = note.nextElementSibling) {
      note.className = note.textContent.startsWith('本轮 AI 语义辅助分析不可用') ? 'tc-warning' : 'tc-note';
      note.removeAttribute('style');
    }
  }

  for (const svg of document.querySelectorAll('#tab-daily svg[viewBox="0 0 300 64"]')) {
    const data = parse(svg);
    if (!data) continue;
    enhanceCard(svg);
    svg.replaceWith(diagram(data));
  }
})();
