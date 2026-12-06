// 2026 Revenues and Expenses report: Sankey diagram, numbers table, "Where do my property taxes go?" calculator, and term popups.
// Figures: Town of Stratford draft consolidated financial statements, year ended March 31, 2026 (as on the Town's Sankey).
(() => {
  // Plain-language explanations, opened by tapping a dotted-underlined term (or shown in the diagram's tooltip).
  const TERMS = {
    draft: 'The Town&rsquo;s financial statements before the audit is finished. The final numbers could change once the audit is done.',
    assessment: 'The value the Province puts on your property for tax purposes. It&rsquo;s set by the Province, not the Town, and it isn&rsquo;t the same as what you paid or what you could sell for.',
    per100: 'Property tax rates are set per $100 of assessed value. At $1.51 per $100, a property assessed at $400,000 pays $6,040 a year.',
    resident: 'Someone who owns the home they live in and lives in PEI. Non-resident owners and businesses pay higher Town rates.',
    'Provincial Municipal Support': 'A yearly grant from the Province to the Town. The Town&rsquo;s budget calls it the CUSA grant.',
    'Amortization of Tangible Capital Assets': 'Also called depreciation. The cost of things the Town owns, like buildings, roads and vehicles, spread over the years they&rsquo;re used. It&rsquo;s an accounting cost, not money paid out this year.',
    'Interest on Long Term Debt': 'Interest on money the Town borrowed for capital projects. Paying back the amount borrowed (the principal) isn&rsquo;t counted here.',
    'Business Park expansion': 'Part of what was left after the year&rsquo;s expenses. 57% of the operating surplus came from the Stratford Business Park and is set aside for a future expansion of the Business Park.',
    'Community Growth and other reserves': 'Part of what was left after the year&rsquo;s expenses. 36% of the operating surplus came from the Town and was moved into reserves, including the Community Growth Reserve, money set aside for future projects. The unspent Housing Accelerator Fund money is shown with the Housing Accelerator Fund instead.',
    'Utility capital project reserves': 'Part of what was left after the year&rsquo;s expenses. 7% of the operating surplus came from the Stratford Utility Corporation and was moved into its reserves for future water and sewer projects.',
    'Unspent Housing Accelerator Fund': 'Housing Accelerator Fund money received in the year but not spent by the end of it, so it&rsquo;s part of what was left after the year&rsquo;s expenses.',
    'Stratford Utility Corporation': 'The Town&rsquo;s water and sewer utility, a separate corporation paid for by water and sewer bills.',
    'Utility expenses': 'What the water and sewer utility spent running the water and sewer systems, paid for by water and sewer bills.',
    'Stratford Business Park': 'The Town&rsquo;s business park corporation, which runs the Stratford Business Park.',
    'Business Park expenses': 'What the Business Park corporation spent, paid for by its own revenue.',
    'CMHC Housing Accelerator Funding': 'Federal money from the Canada Mortgage and Housing Corporation that can only be spent on the Town&rsquo;s Housing Accelerator Fund projects.',
    'Housing Accelerator Fund projects': 'Projects paid for by the federal Housing Accelerator Fund, aimed at getting more homes built faster.',
  };

  // [group, colour, [[item, amount]...]]. Colours are the validated dark categorical slots.
  // The three flows property tax doesn't pay for come first on both sides, in the same order and colour, so their ribbons run straight across.
  // Their parts of the operating surplus sit in their own groups (surplus split per the Town's Winter 2027 newsletter, 57/36/7%;
  // the amounts are each body's revenue minus its spending, which matches those shares).
  const BYPASS = [
    ['Stratford Utility Corporation', '#338ced', [['Stratford Utility Corporation', 3929004]], [['Utility expenses', 3795792], ['Utility capital project reserves', 133212]]],
    ['Stratford Business Park', '#b08a5a', [['Stratford Business Park', 1223208]], [['Business Park expenses', 105890], ['Business Park expansion', 1117318]]],
    ['Housing Accelerator Fund', '#0aac23', [['CMHC Housing Accelerator Funding', 765912]], [['Housing Accelerator Fund projects', 616338], ['Unspent Housing Accelerator Fund', 149574]]],
  ];
  const REVENUE = [
    ...BYPASS.map(([, color, rev]) => [rev[0][0], color, rev]),
    ['Property tax', '#8a9099', [['Property tax', 8007435]]],
    ['Provincial Municipal Support', '#7a8089', [['Provincial Municipal Support', 2289305]]],
    ['Fees and other', '#a3a8b0', [['Rental', 893525], ['Development Permits', 178977], ['Recreation Programs', 173292], ['Police Fines', 129414], ['Other', 268029]]],
  ];
  const EXPENSES = [
    ...BYPASS.map(([name, color, , exp]) => [name, color, exp]),
    ['Staff', '#e76624', [['Salaries, Wages & Benefits', 3040341]]],
    ['Protective services', '#00a888', [['Fire Protection', 1512896], ['Police Protection', 1509408], ['Emergency Services Centre', 146192]]],
    ['Roads, transit and infrastructure', '#d28e05', [['Roads Conveyed to Province', 524089], ['Transit', 421458], ['Street Lighting & Electricity', 365955], ['Snow Removal', 272406], ['Buildings & Grounds Maintenance', 174565], ['Other - Infrastructure', 212737]]],
    ['Capital and debt', '#e24d8b', [['Amortization of Tangible Capital Assets', 1259209], ['Interest on Long Term Debt', 317673]]],
    ['Planning', '#b9bec6', [['Other - Planning', 6179]]],
    ['Recreation and community', '#9887ef', [['Arts, Culture & Events', 119784], ['Community Engagement', 104578], ['Rec Programs', 100555], ['Other - Recreation', 153149]]],
    ['General government', '#eb6263', [['Mayor & Council', 224695], ['Professional Fees', 153769], ['Insurance', 140699], ['Other - General', 381310], ['Other - Finance', 254455]]],
    // The Town's 36% of the surplus ($693,449) less the unspent Housing Accelerator Fund money shown above.
    ['Community Growth and other reserves', '#6b7078', [['Community Growth and other reserves', 543875]]],
  ];
  // Not paid for by property tax: these have their own funding, and the surplus isn't spending.
  const NOT_TAX = new Set([...BYPASS.map((g) => g[0]), 'Community Growth and other reserves']);
  const DEFAULT_TAX = 6040; // $400,000 assessment at $1.51 per $100 (the Town's own example)
  const TOWN_SHARE = 51 / 151;

  const sum = (a) => a.reduce((t, x) => t + x, 0);
  const gsum = (items) => sum(items.map((i) => i[1]));
  const TOTAL = sum(REVENUE.map((g) => gsum(g[2])));
  const short = (v) => v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : `$${Math.round(v / 1e3)}K`;
  const full = (v) => `$${Math.round(v).toLocaleString('en-CA')}`;
  const pct = (v, of = TOTAL) => `${(v / of * 100).toFixed(1)}%`;
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

  // ---------- Term popups (tap to open, tap again or elsewhere to close) ----------
  let openTerm = null;
  const pop = document.createElement('div');
  pop.className = 'term-pop'; pop.hidden = true; pop.setAttribute('role', 'tooltip'); pop.id = 'term-pop';
  document.body.appendChild(pop);
  const closeTerm = () => { if (openTerm) openTerm.setAttribute('aria-expanded', 'false'); openTerm = null; pop.hidden = true; };
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.term');
    if (!btn) { if (!pop.contains(e.target)) closeTerm(); return; }
    if (openTerm === btn) { closeTerm(); return; }
    closeTerm();
    openTerm = btn; btn.setAttribute('aria-expanded', 'true'); btn.setAttribute('aria-describedby', 'term-pop');
    pop.innerHTML = TERMS[btn.dataset.term] || '';
    pop.hidden = false;
    const r = btn.getBoundingClientRect(), w = Math.min(320, innerWidth - 24);
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(12, Math.min(r.left + scrollX, scrollX + innerWidth - w - 12))}px`;
    pop.style.top = `${r.bottom + scrollY + 6}px`;
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTerm(); });
  document.querySelectorAll('.term').forEach((b) => b.setAttribute('aria-expanded', 'false'));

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
  const hover = (e, html) => {
    e.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse') showTip(ev, html); });
    e.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') tip.hidden = true; });
    e.addEventListener('click', (ev) => { ev.stopPropagation(); showTip(ev, html); }); // taps on phones
  };
  document.addEventListener('click', () => { tip.hidden = true; });
  addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
  const tipFor = (name, v) => `${esc(name)}<br><b>${full(v)}</b> (${pct(v)} of all revenue)${TERMS[name] ? `<br><span class="tip-term">${TERMS[name]}</span>` : ''}`;

  function draw() {
    const { nodes, links, height } = layout();
    svg.innerHTML = '';
    svg.setAttribute('viewBox', `0 0 ${W} ${height}`);
    for (const l of links) {
      const x0 = X[l.s.col] + NODE, x1 = X[l.t.col], h = l.v * K, m = (x0 + x1) / 2;
      const p = el('path', { class: 'link', fill: l.color, d: `M${x0},${l.y0} C${m},${l.y0} ${m},${l.y1} ${x1},${l.y1} L${x1},${l.y1 + h} C${m},${l.y1 + h} ${m},${l.y0 + h} ${x0},${l.y0 + h} Z` });
      hover(p, `${esc(l.s.name)} to ${esc(l.t.name)}<br><b>${full(l.v)}</b> (${pct(l.v)} of all revenue)`);
    }
    for (const n of nodes) {
      const solo = !n.kids?.length && (n.col === 1 || n.col === 3);
      const left = n.col === 0 || (solo && n.col === 1), right = n.col === 4 || (solo && n.col === 3);
      const cy = n.y + Math.max(n.h, MINSLOT - GAP) / 2;
      const x = left ? X[n.col] - 8 : right ? X[n.col] + NODE + 8 : X[n.col] + NODE + 6;
      const g = el('g', { class: 'node' });
      el('rect', { x: X[n.col], y: n.y, width: NODE, height: Math.max(n.h, 1.5), fill: n.color, rx: 2 }, g);
      const t = el('text', { x, y: cy + 4, 'text-anchor': left ? 'end' : 'start', class: right || left ? '' : 'halo' }, g);
      t.textContent = `${n.name}  `;
      el('tspan', { class: 'val' }, t).textContent = short(n.value);
      hover(g, tipFor(n.name, n.value));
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
    numbers.hidden = !showTable; wrap.hidden = showTable; hint.hidden = showTable; tip.hidden = true;
  });

  // ---------- Where do my property taxes go? ----------
  const taxGroups = EXPENSES.filter(([name]) => !NOT_TAX.has(name));
  const TAX_SPEND = sum(taxGroups.map((g) => gsum(g[2])));
  const input = document.getElementById('tax-input'), result = document.getElementById('tax-result');
  input.value = DEFAULT_TAX;
  // A plain text box (no up/down arrows); commas and a $ are fine.
  const amount = () => parseFloat(input.value.replace(/[^0-9.]/g, ''));
  const taxItems = taxGroups.flatMap(([, , items]) => items.map(([, v]) => v));
  const cents = (c) => `$${(c / 100).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  // Groups open and close like an accordion; which ones are open survives re-renders while typing. All start closed.
  const open = new Set();
  const multi = taxGroups.filter((g) => g[2].length > 1).map((g) => g[0]);
  const bar = (name, v, max, color, cls = '') => `<div class="tax-row${cls}"><span class="tax-name">${esc(name)}</span><span class="tax-amt">${cents(v)}</span></div><div class="tax-track"><div class="tax-fill" style="width:${(v / max * 100).toFixed(2)}%;background:${color}"></div></div>`;
  function renderTax() {
    const raw = amount();
    const tax = Math.round((raw > 0 ? raw : DEFAULT_TAX) * 100); // in cents; empty or zero goes back to the starting example
    const town = Math.round(tax * TOWN_SHARE), province = tax - town;
    // Split the Town's cents by share, then hand leftover cents to the largest remainders so the rows add up exactly.
    const exact = taxItems.map((v) => town * v / TAX_SPEND), split = exact.map(Math.floor);
    let left = town - sum(split);
    exact.map((x, i) => [x - split[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { split[i]++; left--; } });
    let k = 0;
    const groups = taxGroups.map(([name, color, items]) => ({ name, color, items: items.map(([n]) => [n, split[k++]]) }));
    groups.forEach((g) => { g.total = sum(g.items.map((i) => i[1])); });
    const max = Math.max(province, ...groups.map((g) => g.total));
    const allOpen = multi.every((n) => open.has(n));
    result.innerHTML = `<p class="tax-summary">Of your <strong>${cents(tax)}</strong>, <strong>${cents(province)}</strong> went to the Province and <strong>${cents(town)}</strong> went to the Town.</p>
<div class="tax-toggle-all"><button type="button" id="tax-toggle-all" aria-pressed="${allOpen}">${allOpen ? 'Close all' : 'Open all'}</button></div>
<ul class="tax-bars"><li>${bar('Province of PEI', province, max, '#8a9099')}<div class="tax-detail">Set and spent by the Province.</div></li>${groups.map((g) => g.items.length > 1
      ? `<li><details data-group="${esc(g.name)}"${open.has(g.name) ? ' open' : ''}><summary>${bar(g.name, g.total, max, g.color)}</summary><ul class="tax-sub">${g.items.map(([n, v]) => `<li>${bar(n, v, max, g.color)}</li>`).join('')}</ul></details></li>`
      : `<li>${bar(g.items[0][0], g.total, max, g.color)}</li>`).join('')}</ul>`;
  }
  result.addEventListener('toggle', (e) => {
    const name = e.target.dataset.group;
    e.target.open ? open.add(name) : open.delete(name);
    const btn = document.getElementById('tax-toggle-all'), all = multi.every((n) => open.has(n));
    btn.textContent = all ? 'Close all' : 'Open all'; btn.setAttribute('aria-pressed', String(all));
  }, true);
  result.addEventListener('click', (e) => {
    if (e.target.id !== 'tax-toggle-all') return;
    const openAll = !multi.every((n) => open.has(n));
    open.clear(); if (openAll) multi.forEach((n) => open.add(n));
    renderTax();
  });
  input.addEventListener('input', renderTax);
  input.addEventListener('change', () => { if (!(amount() > 0)) { input.value = DEFAULT_TAX; renderTax(); } });
  renderTax();
})();
