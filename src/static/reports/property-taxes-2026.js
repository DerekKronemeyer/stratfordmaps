// Where Your Property Taxes Go, 2025-26: splits a yearly property tax bill between the Province and each Town service.
// Figures, terms and term popups: town-finances-2026.js.
(() => {
  const { EXPENSES, NOT_TAX, DEFAULT_TAX, TOWN_SHARE, sum, gsum, esc } = window.TownFinances2026;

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
  // ---------- What would it be in Cornwall, Charlottetown or Summerside? ----------
  // Resident homeowner rates per $100 of assessment, 2026: the Province's $1.00 plus each place's own rate.
  // Stratford $0.51 (resolution FT001-2026); Cornwall $0.46 (council minutes, March 25, 2026); Charlottetown $0.67 (2026-2027 Financial Plan, "Non-Commercial (Residential)");
  // Summerside $0.74 (2026-27 budget: rates unchanged since 2000, and its example of $1,142.54 on a $154,398 home).
  const PLACES = [['Stratford', 0.51, '#6cc58f'], ['Cornwall', 0.46, '#8a9099'], ['Charlottetown', 0.67, '#8a9099'], ['Summerside', 0.74, '#8a9099']];
  // Stratford's resident homeowner rate by year (links in the report's Sources). 2010 to 2015 and 2018: the Town's archived
  // tax rates page and budget documents; 2016 and 2017 aren't stated, but the 2020 budget speech says no increase since 2003;
  // 2019 on: each March's tax rate resolution. Before 2010: no published rate found (Derek 2026-12-12).
  const HISTORY = [[2010, 0.44], [2011, 0.44], [2012, 0.44], [2013, 0.44], [2014, 0.44], [2015, 0.44], [2016, 0.44], [2017, 0.44], [2018, 0.44], [2019, 0.44], [2020, 0.445], [2021, 0.45], [2022, 0.45], [2023, 0.45], [2024, 0.47], [2025, 0.49], [2026, 0.51]];
  // Province's part for resident homeowners: $1.50 less the $0.50 resident credit, every year shown (Real Property Tax Act ss. 4-5; Town tax rates pages)
  const PROV = 1.0;
  const history = document.getElementById('tax-history');
  // Line graph of the Town's rate each year, with a tooltip per year (hover, or tap on phones) that also gives the Town's part of your bill
  let town = [];
  const niceStep = (s) => { const p = 10 ** Math.floor(Math.log10(s)), m = s / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
  function historyChart(pts) {
    const W = Math.max(320, Math.min(600, history.clientWidth || 600)), H = W < 450 ? 250 : 300, L = 58, R = 62, T = 18, B = 36, n = pts.length;
    const hi0 = Math.max(...pts.map((p) => PROV + p.rate));
    const step = niceStep(hi0 / 4), lo = 0, hi = Math.ceil((hi0 * 1.05) / step) * step; // from $0, so small raises aren't exaggerated (Derek 2026-12-12)
    const x = (i) => L + (i * (W - L - R)) / (n - 1), y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
    let g = '';
    for (let k = 0; lo + k * step <= hi + 1e-9; k++) { const v = lo + k * step; g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">$${v.toFixed(2)}</text>`; }
    const every = [1, 2, 4, 5].find((k) => ((W - L - R) / (n - 1)) * k >= 44) || 8; // label every few years when they'd crowd, always keeping the last
    const years = pts.map((p, i) => ((n - 1 - i) % every ? '' : `<text class="axis" x="${x(i)}" y="${H - 12}" text-anchor="middle">${p.year}</text>`)).join('');
    const top = pts.map((p, i) => `${x(i)},${y(PROV + p.rate)}`).join(' ');
    const prov = `<rect class="band-prov" x="${L}" y="${y(PROV)}" width="${W - L - R}" height="${y(0) - y(PROV)}"/>`;
    const town = `<polygon class="band-town" points="${x(0)},${y(PROV)} ${top} ${x(n - 1)},${y(PROV)}"/><line class="gap" x1="${L}" x2="${W - R}" y1="${y(PROV)}" y2="${y(PROV)}"/>`;
    const names = `<text class="band-name" x="${L + 10}" y="${(y(PROV) + y(0)) / 2 + 5}">Province $1.00</text><text class="band-name" x="${L + 10}" y="${(y(PROV) + y(PROV + pts[0].rate)) / 2 + 5}">Town</text>`;
    const line = `<polyline class="line" points="${top}"/>`;
    const dots = pts.map((p, i) => `<circle class="dot" data-i="${i}" cx="${x(i)}" cy="${y(PROV + p.rate)}" r="4"/>`).join('');
    const end = `<text class="end" x="${x(n - 1) + 10}" y="${y(PROV + pts[n - 1].rate) + 5}">${rateText(PROV + pts[n - 1].rate)}</text>`;
    const band = (W - L - R) / (n - 1);
    const hits = pts.map((p, i) => `<rect class="hit" data-i="${i}" x="${x(i) - band / 2}" y="${T}" width="${band}" height="${H - T - B}"/>`).join('');
    const label = `Total rate per $100 of assessment each year, the Province's $1.00 plus the Town's rate: ${pts.map((p) => `${p.year}, ${rateText(PROV + p.rate)} (Town ${rateText(p.rate)})`).join('; ')}.`;
    return `<div class="rate-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${g}${prov}${town}${names}${years}${line}${dots}${end}${hits}</svg><div class="rate-tip" hidden></div></div>
<p class="tax-summary">The total went from <strong>${rateText(PROV + pts[0].rate)}</strong> per $100 in ${pts[0].year} to <strong>${rateText(PROV + pts[n - 1].rate)}</strong> in ${pts[n - 1].year}, all of it from the Town&rsquo;s part, the Province&rsquo;s $1.00 didn&rsquo;t change. On your assessed value, that&rsquo;s ${dollars(pts[n - 1].tax - pts[0].tax)} more a year.</p>`;
  }
  function showYear(e) {
    const hit = e.target.closest?.('.hit'), tip = history.querySelector('.rate-tip');
    history.querySelectorAll('.dot.on').forEach((d) => d.classList.remove('on'));
    if (!hit || !tip) { if (tip) tip.hidden = true; return; }
    const i = +hit.dataset.i, p = town[i], dot = history.querySelector(`.dot[data-i="${i}"]`), box = history.querySelector('.rate-chart').getBoundingClientRect(), d = dot.getBoundingClientRect();
    dot.classList.add('on');
    tip.innerHTML = `<b>${p.year}</b>, ${rateText(PROV + p.rate)} per $100<br>Province $1.00, Town ${rateText(p.rate)}<br>Your bill: <b>${dollars(p.total)}</b>, Town&rsquo;s part ${dollars(p.tax)}`;
    tip.hidden = false;
    tip.style.left = `${Math.min(Math.max(0, d.left - box.left + d.width / 2 - tip.offsetWidth / 2), box.width - tip.offsetWidth)}px`;
    tip.style.top = `${d.top - box.top - tip.offsetHeight - 10}px`;
  }
  history.addEventListener('pointermove', showYear);
  let lastW = 0;
  addEventListener('resize', () => { if (town.length && history.clientWidth !== lastW) { lastW = history.clientWidth; history.innerHTML = historyChart(town); } });
  history.addEventListener('click', showYear);
  history.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') showYear({ target: null }); });
  const rateText = (r) => `$${Number.isInteger(Math.round(r * 1000) / 10) ? r.toFixed(2) : r.toFixed(3)}`;
  const compare = document.getElementById('tax-compare');
  const dollars = (v) => `$${Math.round(v).toLocaleString('en-CA')}`;
  function renderCompare() {
    const raw = amount(), tax = raw > 0 ? raw : DEFAULT_TAX;
    const assessed = tax / (1 + PLACES[0][1]) * 100;
    const rows = PLACES.map(([name, rate, color]) => ({ name, rate, color, tax: assessed * (1 + rate) / 100 }));
    const max = Math.max(...rows.map((r) => r.tax));
    town = HISTORY.map(([year, rate]) => ({ year, rate, tax: (assessed * rate) / 100, total: (assessed * (PROV + rate)) / 100 }));
    history.innerHTML = historyChart(town);
    compare.innerHTML = `<p class="tax-summary">Your tax works out to an assessed value of about <strong>${dollars(Math.round(assessed / 100) * 100)}</strong>.</p>
<ul class="tax-bars">${rows.map((r, i) => `<li><div class="tax-row"><span class="tax-name">${r.name} <span class="muted small">($${(1 + r.rate).toFixed(2)} per $100)</span></span><span class="tax-amt">${dollars(r.tax)}${i && Math.round(r.tax) !== Math.round(rows[0].tax) ? ` <span class="muted small">(${dollars(Math.abs(r.tax - rows[0].tax))} ${r.tax > rows[0].tax ? 'more' : 'less'})</span>` : ''}</span></div><div class="tax-track"><div class="tax-fill" style="width:${(r.tax / max * 100).toFixed(2)}%;background:${r.color}"></div></div></li>`).join('')}</ul>`;
  }
  input.addEventListener('input', renderCompare);
  renderCompare();
  input.addEventListener('input', renderTax);
  input.addEventListener('change', () => { if (!(amount() > 0)) { input.value = DEFAULT_TAX; renderTax(); renderCompare(); } });
  renderTax();
})();
