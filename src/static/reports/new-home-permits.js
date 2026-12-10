// New Home Permits report: stacked bar chart of permits or homes 2004 to 2025 (the Permits | Homes switch), with a table view.
// Counted from the hub's building permits (the same as the Building Permits map), which match the Town's yearly summaries;
// numbers and the spreadsheet are written by jobs/new_home_permits/build.py.
(() => {
  // Validated dark categorical slots 1 to 5, fixed order, then slot 7 (violet) for Secondary suites: slot 6 (green) failed the
  // normal-vision check against the rows (aqua) it sits on when a year has no cottages; violet passes against all it can touch.
  // Secondary suites: in Homes, every suite; in Permits, only the permits for a suite added to an existing home.
  const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef'];
  const NAMES = ['Single detached', 'Semis and duplexes', 'Row and townhouses', 'Apartments', 'Cottages', 'Secondary suites'];
  let count = 'permits'; // the Permits | Homes switch
  const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const CHARTS = {
    permits: {
      years: span(2004, 2025), unit: 'permits',
      data: [
        [62, 49, 55, 89, 73, 61, 69, 60, 75, 40, 39, 27, 43, 61, 70, 30, 41, 54, 54, 29, 28, 28],
        [7, 5, 1, 11, 3, 1, 8, 8, 8, 2, 0, 2, 1, 0, 2, 3, 2, 9, 10, 9, 7, 2],
        [2, 1, 0, 0, 1, 6, 8, 1, 1, 0, 1, 1, 7, 7, 7, 11, 3, 5, 14, 9, 8, 5],
        [1, 1, 1, 1, 2, 4, 2, 6, 5, 2, 2, 1, 0, 3, 3, 3, 1, 1, 0, 0, 1, 0],
        [1, 0, 0, 0, 2, 2, 5, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2],
      ],
    },
    homes: {
      years: span(2004, 2025), unit: 'homes',
      data: [
        [62, 49, 55, 89, 73, 61, 69, 60, 75, 40, 39, 27, 43, 61, 70, 30, 41, 54, 54, 29, 28, 28],
        [14, 10, 2, 22, 6, 2, 16, 16, 16, 4, 0, 4, 2, 0, 4, 6, 4, 18, 20, 18, 14, 5],
        [7, 4, 0, 0, 4, 26, 41, 3, 3, 0, 3, 4, 27, 32, 29, 54, 15, 17, 51, 36, 41, 25],
        [0, 18, 18, 50, 30, 66, 38, 108, 78, 24, 24, 12, 0, 36, 121, 91, 12, 12, 0, 0, 60, 0],
        [1, 0, 0, 0, 2, 2, 5, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 4, 0, 0, 4],
      ],
    },
  };
  const total = (c, i) => c.data.reduce((t, s) => t + s[i], 0);
  const tip = document.getElementById('chart-tip');
  const showTip = (ev, html) => {
    tip.innerHTML = html; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = `${Math.max(8, Math.min(ev.clientX + 14, innerWidth - w - 8))}px`;
    tip.style.top = `${ev.clientY + 14 + h > innerHeight ? ev.clientY - h - 10 : ev.clientY + 14}px`;
  };
  document.addEventListener('click', () => { tip.hidden = true; });
  addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
  const legend = () => document.querySelectorAll('.chart-legend').forEach((ul) => { ul.innerHTML = CHARTS[count].data.map((_, k) => `<li><span class="swatch" style="background:${COLORS[k]}"></span>${NAMES[k]}</li>`).join(''); });

  // Drawn at the box's real width so text stays readable on phones.
  function draw() {
    const c = CHARTS[count], box = document.getElementById('chart-permits'), svg = box.querySelector('svg');
    const W = Math.max(300, box.clientWidth), H = W < 600 ? 300 : 380, narrow = W / c.years.length < 34;
    const pad = { l: 34, r: 12, t: 22, b: narrow ? 46 : 32 };
    const max = Math.ceil(Math.max(...c.years.map((_, i) => total(c, i))) / 20) * 20;
    const cw = (W - pad.l - pad.r) / c.years.length, bw = Math.min(56, cw * 0.66), ch = H - pad.t - pad.b;
    const y = (v) => pad.t + ch - (v / max) * ch;
    const el = (tag, attrs, parent = svg) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };
    svg.innerHTML = '';
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H);
    for (let v = 0; v <= max; v += max / 4) {
      el('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: 'grid' });
      el('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis' }).textContent = v;
    }
    c.years.forEach((yr, i) => {
      const x = pad.l + cw * i + (cw - bw) / 2, g = el('g', { class: 'bar' });
      let acc = 0;
      c.data.forEach((s, k) => {
        if (!s[i]) return;
        // 2 px surface gap between stacked segments.
        el('rect', { x, y: y(acc + s[i]) + 1, width: bw, height: Math.max(1, y(acc) - y(acc + s[i]) - 2), fill: COLORS[k], rx: 2 }, g);
        acc += s[i];
      });
      if (!narrow) el('text', { x: x + bw / 2, y: y(acc) - 6, 'text-anchor': 'middle', class: 'total' }, g).textContent = acc;
      // Narrow screens: year labels turned on their side so all of them fit.
      const lx = x + bw / 2, ly = H - pad.b + 14;
      el('text', narrow ? { x: lx + 4, y: ly - 4, 'text-anchor': 'end', class: 'axis', transform: `rotate(-60 ${lx + 4} ${ly - 4})` } : { x: lx, y: ly, 'text-anchor': 'middle', class: 'axis' }, g).textContent = narrow ? `'${String(yr).slice(2)}` : yr;
      const html = `<b>${yr}</b><br>${c.data.map((s, k) => `${NAMES[k]}: ${s[i]}`).join('<br>')}<br><b>Total: ${acc} ${c.unit}</b>`;
      const hit = el('rect', { x: pad.l + cw * i, y: pad.t, width: cw, height: ch, fill: 'transparent' }, g); // hit target: the whole column
      hit.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse') showTip(ev, html); });
      hit.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') tip.hidden = true; });
      hit.addEventListener('click', (ev) => { ev.stopPropagation(); showTip(ev, html); });
    });
  }
  legend(); draw();
  addEventListener('resize', draw);

  // Table view
  const table = () => {
    const c = CHARTS[count], caption = count === 'homes' ? 'New homes permitted by year' : 'New home permits by year';
    return `<div class="table-scroll"><table><caption>${caption}</caption><thead><tr><th>Year</th>${c.data.map((_, k) => `<th class="num">${NAMES[k]}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>${
      c.years.map((yr, i) => `<tr><td>${yr}</td>${c.data.map((s) => `<td class="num">${s[i]}</td>`).join('')}<td class="num"><strong>${total(c, i)}</strong></td></tr>`).join('')}</tbody></table></div>`;
  };
  // One line above the chart: every permit and every home, all years.
  const sum = (c) => c.data.flat().reduce((a, b) => a + b, 0), n = (x) => x.toLocaleString('en-CA');
  document.getElementById('permits-summary').textContent = `From ${CHARTS.permits.years[0]} to ${CHARTS.permits.years.at(-1)}, the Town issued ${n(sum(CHARTS.permits))} permits for ${n(sum(CHARTS.homes))} new homes.`;
  const fillTable = () => { document.getElementById('permits-table').innerHTML = table(); };
  fillTable();

  // Permits | Homes: the chart and the table switch together; the switch and the buttons around it stay put.
  const svg = document.querySelector('#chart-permits svg'), label = svg.getAttribute('aria-label');
  document.querySelectorAll('[data-count]').forEach((b) => b.addEventListener('click', (ev) => {
    ev.stopPropagation();
    count = b.dataset.count; tip.hidden = true;
    document.querySelectorAll('[data-count]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    svg.setAttribute('aria-label', count === 'homes' ? label.replace('new home permits', 'new homes permitted') : label);
    legend(); fillTable();
    if (!charts.hidden) draw();
  }));

  // The button swaps the charts for the tables and back; everything it hides sits below it.
  const btn = document.getElementById('view-toggle'), numbers = document.getElementById('permits-numbers'), hint = document.getElementById('chart-hint'), charts = document.getElementById('charts');
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const showTable = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(showTable));
    btn.textContent = showTable ? 'See the chart' : 'See the numbers as a table';
    numbers.hidden = !showTable; charts.hidden = showTable; hint.hidden = showTable; tip.hidden = true;
    if (!showTable) draw();
  });
})();
