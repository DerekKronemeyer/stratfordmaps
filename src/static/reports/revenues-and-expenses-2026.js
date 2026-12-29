// 2026 Revenues and Expenses report: Sankey diagram and numbers table. Figures, terms and term popups: town-finances-2026.js.
(() => {
  const { TERMS, BYPASS, REVENUE, EXPENSES, TOTAL, gsum, short, full, pct, esc } = window.TownFinances2026;
  // Old links to the property tax calculator, which moved to its own report (Derek 2026-12-12)
  if (location.hash === '#my-taxes') { location.replace('/reports/property-taxes-2026'); return; }

  // ---------- Sankey ----------
  const svg = document.getElementById('sankey'), tip = document.getElementById('sankey-tip');
  const W = 1700, NODE = 10, K = 420 / TOTAL, MINSLOT = 20, GAP = 5, TOP = 16;
  const X = [330, 600, 850, 1040, 1350];

  function layout() {
    const nodes = [], links = [];
    const add = (n) => (nodes.push({ ...n, h: n.value * K, out: 0, in: 0 }), nodes[nodes.length - 1]);
    // One side's outer column. A one-item group is a single bar in the group column, but keeps its slot in the stack.
    const stack = (groups, groupCol, itemCol, open) => {
      let y = 0;
      const out = groups.map(([name, color, items]) => {
        const g = add({ name, value: gsum(items), col: groupCol, color, items });
        if (items.length > 1 && open(name)) {
          g.kids = items.map(([n, v]) => { const node = add({ name: n, value: v, col: itemCol, color, y }); y += Math.max(node.h, MINSLOT) + GAP; return node; });
        } else { g.kids = []; g.slotY = y; y += Math.max(g.h, MINSLOT) + GAP; }
        y += 8;
        return g;
      });
      return { groups: out, height: y };
    };
    const rev = stack(REVENUE, 1, 0, () => true);
    const exp = stack(EXPENSES, 3, 4, () => true);
    // Centre both sides and the total on the same middle line.
    const mid = TOP + Math.max(rev.height, exp.height) / 2;
    for (const side of [rev, exp]) {
      const dy = mid - side.height / 2;
      side.groups.forEach((g) => { g.kids.forEach((k) => { k.y += dy; }); if (!g.kids.length) g.slotY += dy; });
    }
    // Groups sit centred on their items, get pushed apart so they don't overlap, then the column is re-centred.
    const place = (groups) => {
      groups.forEach((g) => {
        if (g.kids.length) { const a = g.kids[0].y, b = g.kids.at(-1).y + Math.max(g.kids.at(-1).h, MINSLOT); g.y = (a + b) / 2 - g.h / 2; }
        else g.y = g.slotY + (Math.max(g.h, MINSLOT) - g.h) / 2;
      });
      for (let i = 1; i < groups.length; i++) groups[i].y = Math.max(groups[i].y, groups[i - 1].y + Math.max(groups[i - 1].h, MINSLOT - GAP) + 12);
      const dy = mid - (groups[0].y + groups.at(-1).y + groups.at(-1).h) / 2;
      groups.forEach((g) => { g.y += dy; });
    };
    place(rev.groups);
    place(exp.groups);
    const total = add({ name: 'Total revenue', value: TOTAL, col: 2, color: '#ebecee' });
    total.y = 0;
    // Line the matched flows (the first BYPASS.length groups) up with where their ribbons meet the total bar, so they run
    // nearly straight across. The rest keep their spacing and move together to sit just below. Items move with their group.
    const align = (groups) => {
      let cum = 0, bottom = -Infinity;
      groups.slice(0, BYPASS.length).forEach((g) => {
        const y = Math.max(cum, bottom + 8), d = y - g.y;
        g.y = y; g.kids.forEach((k) => { k.y += d; });
        bottom = g.y + Math.max(g.h, MINSLOT - GAP); cum += g.h;
      });
      const rest = groups.slice(BYPASS.length), d = bottom + 12 - rest[0].y;
      rest.forEach((g) => { g.y += d; g.kids.forEach((k) => { k.y += d; }); });
      const kids = groups.flatMap((g) => g.kids);
      for (let i = 1; i < kids.length; i++) kids[i].y = Math.max(kids[i].y, kids[i - 1].y + Math.max(kids[i - 1].h, MINSLOT) + GAP);
    };
    align(rev.groups);
    align(exp.groups);
    // Shift everything so the topmost label sits at TOP.
    const minY = Math.min(...nodes.map((n) => n.y)), shift = TOP + 4 - minY;
    nodes.forEach((n) => { n.y += shift; });
    const maxY = Math.max(...nodes.map((n) => n.y + Math.max(n.h, MINSLOT)));
    // Links in node order, so ribbons don't cross at either end.
    rev.groups.forEach((g) => g.kids.forEach((k) => links.push({ s: k, t: g, v: k.value, color: g.color })));
    rev.groups.forEach((g) => links.push({ s: g, t: total, v: g.value, color: g.color }));
    exp.groups.forEach((g) => links.push({ s: total, t: g, v: g.value, color: g.color }));
    exp.groups.forEach((g) => g.kids.forEach((k) => links.push({ s: g, t: k, v: k.value, color: g.color })));
    links.forEach((l) => { l.y0 = l.s.y + l.s.out; l.s.out += l.v * K; l.y1 = l.t.y + l.t.in; l.t.in += l.v * K; });
    return { nodes, links, height: maxY + TOP };
  }

  const el = (tag, attrs, parent = svg) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };
  const showTip = (ev, html) => {
    tip.innerHTML = html; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = `${Math.min(ev.clientX + 14, innerWidth - w - 8)}px`;
    tip.style.top = `${ev.clientY + 14 + h > innerHeight ? ev.clientY - h - 10 : ev.clientY + 14}px`;
  };
  // Hovering or tapping lights up one path (its ribbons, bars and labels) and fades the rest until the popup closes.
  const light = (els) => {
    svg.querySelectorAll('.lit').forEach((e) => e.classList.remove('lit'));
    svg.classList.toggle('focus', els.length > 0);
    els.forEach((e) => e.classList.add('lit'));
  };
  const hide = () => { tip.hidden = true; light([]); };
  const hover = (e, html, path) => {
    e.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse') showTip(ev, html); });
    e.addEventListener('pointerenter', (ev) => { if (ev.pointerType === 'mouse') light(path()); });
    e.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') hide(); });
    e.addEventListener('click', (ev) => { ev.stopPropagation(); showTip(ev, html); light(path()); }); // taps on phones
  };
  document.addEventListener('click', hide);
  addEventListener('scroll', hide, { passive: true });
  // A bar or ribbon's popup: the description, or for a group of several items, what's in it.
  const tipFor = (n) => {
    const detail = TERMS[n.name] || (n.kids?.length ? n.items.map(([k, v]) => `${esc(k)} ${full(v)}`).join('<br>') : '');
    return `${esc(n.name)}<br><b>${full(n.value)}</b> (${pct(n.value)} of all revenue)${detail ? `<br><span class="tip-term">${detail}</span>` : ''}`;
  };
  const HIT = 20; // smallest hover/tap height for skinny ribbons and bars, in diagram units

  function draw() {
    const { nodes, links, height } = layout();
    const total = nodes.find((n) => n.col === 2);
    svg.innerHTML = '';
    // What lights up for a bar: itself, its group or its items, the ribbons joining them and the total bar. The total bar fades nothing.
    const drawn = new Map();
    const pathOf = (n) => () => {
      if (n === total) return [];
      const group = n.kids ? n : nodes.find((g) => g.kids?.includes(n));
      const keep = new Set(n === group ? [n, ...n.kids, total] : [n, group, total]);
      return [...keep, ...links.filter((l) => keep.has(l.s) && keep.has(l.t))].map((o) => drawn.get(o));
    };
    svg.setAttribute('viewBox', `0 0 ${W} ${height}`);
    // Wide invisible hover/tap areas go underneath the ribbons, so skinny ones are easy to hit but never cover a neighbour.
    const hits = el('g', { class: 'hits' });
    for (const l of links) {
      const x0 = X[l.s.col] + NODE, x1 = X[l.t.col], h = l.v * K, m = (x0 + x1) / 2;
      const d = `M${x0},${l.y0} C${m},${l.y0} ${m},${l.y1} ${x1},${l.y1} L${x1},${l.y1 + h} C${m},${l.y1 + h} ${m},${l.y0 + h} ${x0},${l.y0 + h} Z`;
      const p = el('path', { class: 'link', fill: l.color, d });
      const end = l.t.col <= total.col ? l.s : l.t; // the end further from the middle
      const html = tipFor(end), path = pathOf(end);
      drawn.set(l, p);
      hover(p, html, path);
      if (h < HIT) hover(el('path', { d, fill: 'transparent', stroke: 'transparent', 'stroke-width': HIT - h, 'pointer-events': 'all' }, hits), html, path);
    }
    for (const n of nodes) {
      const solo = !n.kids?.length && (n.col === 1 || n.col === 3);
      const left = n.col === 0 || (solo && n.col === 1), right = n.col === 4 || (solo && n.col === 3);
      const cy = n.y + Math.max(n.h, MINSLOT - GAP) / 2;
      const x = left ? X[n.col] - 8 : right ? X[n.col] + NODE + 8 : X[n.col] + NODE + 6;
      const g = el('g', { class: 'node' });
      drawn.set(n, g);
      el('rect', { x: X[n.col], y: n.y, width: NODE, height: Math.max(n.h, 1.5), fill: n.color, rx: 2 }, g);
      const t = el('text', { x, y: cy + 4, 'text-anchor': left ? 'end' : 'start', class: right || left ? '' : 'halo' }, g);
      t.textContent = `${n.name}  `;
      el('tspan', { class: 'val' }, t).textContent = short(n.value);
      // The space around the label and a skinny bar counts as part of it (underneath too, so it never covers a ribbon).
      const b = t.getBBox(), bx = Math.min(b.x, X[n.col]) - 2, top = Math.min(n.y, cy - HIT / 2);
      hover(el('rect', { x: bx, y: top, width: Math.max(b.x + b.width, X[n.col] + NODE) + 2 - bx, height: Math.max(n.y + n.h, cy + HIT / 2) - top, fill: 'transparent', 'pointer-events': 'all' }, hits), tipFor(n), pathOf(n));
      hover(g, tipFor(n), pathOf(n));
    }
  }
  draw();
  // On narrow screens the diagram scrolls sideways: start centred on the Total revenue bar.
  const wrap = document.getElementById('sankey-wrap');
  wrap.scrollLeft = (wrap.scrollWidth - wrap.clientWidth) * (X[2] / W);

  // ---------- Numbers table ----------
  const table = (title, groups, totalLabel) => `<table><caption>${title}</caption><thead><tr><th>Item</th><th class="num">Amount</th><th class="num">Share</th></tr></thead><tbody>${groups.map(([name, , items]) => {
    const head = items.length > 1 ? `<tr class="grp"><th>${esc(name)}</th><td class="num">${full(gsum(items))}</td><td class="num">${pct(gsum(items))}</td></tr>` : '';
    return head + items.map(([n, v]) => `<tr${items.length > 1 ? ' class="sub"' : ''}><td>${esc(n)}</td><td class="num">${full(v)}</td><td class="num">${pct(v)}</td></tr>`).join('');
  }).join('')}<tr class="tot"><th>${totalLabel}</th><td class="num">${full(TOTAL)}</td><td class="num">100%</td></tr></tbody></table>`;
  document.getElementById('sankey-table').innerHTML = table('Where the money came from', REVENUE, 'Total revenue') + table('How it was spent', EXPENSES, 'Total');

  // The button swaps the diagram for the tables and back.
  const viewBtn = document.getElementById('view-toggle'), numbers = document.getElementById('sankey-numbers'), hint = document.getElementById('sankey-hint');
  viewBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const showTable = viewBtn.getAttribute('aria-pressed') !== 'true';
    viewBtn.setAttribute('aria-pressed', String(showTable));
    viewBtn.textContent = showTable ? 'See the diagram' : 'See the numbers as a table';
    numbers.hidden = !showTable; wrap.hidden = showTable; hint.hidden = showTable; hide();
  });
})();
