// Pools and Solar (`combo` in maps.json): two point layers (pools, solar panels) shown by one Show switch,
// All | Pools | Solar | Both, on three tabs: Dots, Lots and Streets. "Both" = a pool and solar panels on the same lot.
// Lots are the Province's parcels (housing-density-parcels.json) joined where a home's outline sits across them, like
// Housing Density's Lots; each lot's street and homes come from Housing Density's buildings (their `Street` and `Units`).
// Streets draws the Province's road centrelines (housing-density-streets.json) coloured by the lots on each street with
// what Show picks: Count (lots) or Share (of the street's homes' lots). Nothing is copied: the same files Housing
// Density draws are read here a different way, loaded the first time Both, Lots or Streets is opened.
// mapgl.js calls window.ComboView(map, data, cfg.combo, fillPoints) and mount() once the map loads, then drives it
// (view, refresh, pick, click, html, applyShow, ok/expr for the Dots filter).
window.ComboView = function (map, data, opt, fillPoints) {
  const RAMP = ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#f03b20', '#bd0026']; // YlOrRd, like Housing Density's Streets
  const BOTH_COLOR = '#43A047';
  const layerOf = Object.fromEntries(Object.entries(opt.layers).map(([k, name]) => [k, data.layers.find((l) => l.name === name)]));
  const pool = layerOf.pool, solar = layerOf.solar;
  const cv = { view: 'dots', filter: 'all', measure: 'count', ready: false, onLegend: null };
  const EMPTY = { type: 'FeatureCollection', features: [] };
  let lots = null; // [{ pids, ac, g, street, homes, pool: [names], solar: [names] }]
  let streets = null; // { names, edges }
  let legend = null;

  // ---------- Geometry ----------
  const inRing = ([x, y], ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const polys = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
  const inParcel = (pt, p) => pt[0] >= p.box[0] && pt[0] <= p.box[2] && pt[1] >= p.box[1] && pt[1] <= p.box[3]
    && polys(p.g).some((rings) => inRing(pt, rings[0]) && !rings.slice(1).some((h) => inRing(pt, h)));
  const M_LAT = 111320, M_LNG = 111320 * Math.cos((46.22 * Math.PI) / 180);
  const segDist = (p, a, b) => {
    const ax = a[0] * M_LNG, ay = a[1] * M_LAT, dx = b[0] * M_LNG - ax, dy = b[1] * M_LAT - ay, px = p[0] * M_LNG - ax, py = p[1] * M_LAT - ay;
    const L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / L2)) : 0;
    return Math.hypot(px - dx * t, py - dy * t);
  };

  // ---------- Loading: lots, their homes and streets, and which lots have a pool or solar panels ----------
  let loading = null;
  cv.load = () => (loading ||= (async () => {
    const [homes, raw, net] = await Promise.all([opt.homes, opt.parcels, opt.streets].map((u) => fetch(u).then((r) => r.json())));
    streets = net;
    const parcels = raw.parcels.map(([pid, ac, g]) => {
      const box = [180, 90, -180, -90];
      for (const rings of polys(g)) for (const [x, y] of rings[0]) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
      return { pid, ac, g, box };
    });
    const CELL = 0.002, grid = new Map();
    parcels.forEach((p, i) => {
      for (let x = Math.floor(p.box[0] / CELL); x <= Math.floor(p.box[2] / CELL); x++) for (let y = Math.floor(p.box[1] / CELL); y <= Math.floor(p.box[3] / CELL); y++) {
        const k = `${x},${y}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(i);
      }
    });
    const parcelAt = (pt) => (grid.get(`${Math.floor(pt[0] / CELL)},${Math.floor(pt[1] / CELL)}`) || []).find((k) => inParcel(pt, parcels[k]));
    // Each home's outline, tallied by parcel (points every ~3 m); pieces under 10% of an outline don't join (traced a little off).
    const found = [];
    for (const l of homes.layers) for (const f of l.features) {
      const g = f.geometry;
      if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) continue;
      const tally = new Map();
      for (const pt of fillPoints(g)) { const i = parcelAt(pt); if (i !== undefined) tally.set(i, (tally.get(i) || 0) + 1); }
      const total = [...tally.values()].reduce((a, b) => a + b, 0);
      const idx = [...tally].filter(([, n]) => n / total >= 0.1).map(([i]) => i);
      if (idx.length) found.push({ idx, street: f.properties.Street || '', units: Number(f.properties.Units) || 1 });
    }
    const up = parcels.map((_, i) => i), root = (i) => (up[i] === i ? i : (up[i] = root(up[i])));
    for (const { idx } of found) for (const i of idx.slice(1)) up[root(i)] = root(idx[0]);
    const lotOf = new Map();
    lots = [];
    parcels.forEach((p, i) => {
      const r = root(i);
      if (!lotOf.has(r)) { lotOf.set(r, lots.length); lots.push({ pids: [], ac: 0, coords: [], byStreet: {}, homes: 0, pool: [], solar: [] }); }
      const lot = lots[lotOf.get(r)];
      if (!lot.pids.includes(p.pid)) lot.pids.push(p.pid);
      lot.ac += p.ac; lot.coords.push(...polys(p.g));
    });
    for (const b of found) {
      const lot = lots[lotOf.get(root(b.idx[0]))];
      lot.homes += b.units;
      if (b.street) lot.byStreet[b.street] = (lot.byStreet[b.street] || 0) + b.units;
    }
    const known = new Set(net.names);
    // A lot's street: the one most of its homes are on; a lot with no homes takes the street in a pin's address, else the nearest street.
    const nearestStreet = (pt) => {
      let best = null, bd = Infinity;
      for (const [ni, cs] of net.edges) for (let i = 1; i < cs.length; i++) { const d = segDist(pt, cs[i - 1], cs[i]); if (d < bd) { bd = d; best = net.names[ni]; } }
      return best || '';
    };
    for (const [kind, l] of [['pool', pool], ['solar', solar]]) for (const f of l.features) {
      const pt = f.geometry.coordinates, i = parcelAt(pt);
      f._lot = i === undefined ? null : lotOf.get(root(i));
      if (f._lot === null) continue;
      const lot = lots[f._lot];
      lot[kind].push(f.properties.name && !/^Point \d+$/.test(f.properties.name) ? f.properties.name : '');
      if (!lot.street) {
        const named = Object.entries(lot.byStreet).sort((a, b) => b[1] - a[1])[0]?.[0];
        const fromName = String(f.properties.name || '').replace(/^\S+\s+/, '');
        lot.street = named || (known.has(fromName) ? fromName : nearestStreet(pt));
      }
    }
    for (const lot of lots) {
      if (!lot.street) lot.street = Object.entries(lot.byStreet).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      lot.g = { type: 'MultiPolygon', coordinates: lot.coords };
      delete lot.coords;
    }
    // Dots: mark the pins on lots with both, so the Both filter can pick them out.
    for (const l of [pool, solar]) {
      for (const f of l.features) f.properties._both = f._lot !== null && f._lot !== undefined && lots[f._lot].pool.length && lots[f._lot].solar.length ? 1 : 0;
      map.getSource(`src-${l.key}`)?.setData({ type: 'FeatureCollection', features: l.features });
    }
    cv.ready = true;
  })());

  // ---------- What Show picks ----------
  const has = (lot) => ({ all: lot.pool.length || lot.solar.length, pool: lot.pool.length, solar: lot.solar.length, both: lot.pool.length && lot.solar.length }[cv.filter]);
  const kindOf = (lot) => (lot.pool.length && lot.solar.length ? 'both' : lot.pool.length ? 'pool' : 'solar');
  const KIND = { pool: { label: 'Pool', color: pool.color }, solar: { label: 'Solar panels', color: solar.color }, both: { label: 'Both', color: BOTH_COLOR } };
  const lotColor = (lot) => (cv.filter === 'all' ? KIND[kindOf(lot)].color : KIND[cv.filter].color);
  // Dots: which layers are on, and (Both) only the pins on lots with both.
  cv.applyShow = () => { pool.show = cv.filter !== 'solar'; solar.show = cv.filter !== 'pool'; };
  cv.ok = (p) => cv.filter !== 'both' || p._both === 1;
  cv.expr = () => (cv.filter === 'both' ? ['==', ['get', '_both'], 1] : true);

  // ---------- Map layers ----------
  cv.mount = () => {
    const before = map.getLayer('street-names') ? 'street-names' : undefined;
    map.addSource('cv-lots', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'cv-fill', type: 'fill', source: 'cv-lots', layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.7 } }, before);
    map.addLayer({ id: 'cv-edge', type: 'line', source: 'cv-lots', layout: { visibility: 'none' },
      paint: { 'line-color': '#111', 'line-opacity': 0.45, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.3, 17, 1.2] } }, before);
    map.addSource('cv-streets', { type: 'geojson', data: EMPTY });
    const W = (a, b) => ['interpolate', ['linear'], ['zoom'], 12, ['*', ['get', 'w'], a], 17, ['*', ['get', 'w'], b]];
    map.addLayer({ id: 'cv-glow', type: 'line', source: 'cv-streets', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' },
      paint: { 'line-color': ['get', 'c'], 'line-width': W(3, 7), 'line-blur': ['interpolate', ['linear'], ['zoom'], 12, 3, 17, 8], 'line-opacity': ['case', ['get', 'zero'], 0, 0.55] } }, before);
    map.addLayer({ id: 'cv-line', type: 'line', source: 'cv-streets', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' },
      paint: { 'line-color': ['get', 'c'], 'line-width': W(1.2, 3), 'line-opacity': ['case', ['get', 'zero'], 0.35, 1] } }, before);
  };

  function drawLots() {
    const feats = [];
    lots.forEach((lot, i) => { if (has(lot)) feats.push({ type: 'Feature', geometry: lot.g, properties: { i, c: lotColor(lot) } }); });
    map.getSource('cv-lots').setData({ type: 'FeatureCollection', features: feats });
    const n = { pool: 0, solar: 0, both: 0 };
    for (const lot of lots) if (has(lot)) n[cv.filter === 'all' ? kindOf(lot) : cv.filter]++;
    legend = { lots: n };
  }

  const perStreet = () => {
    const per = new Map();
    for (const lot of lots) {
      if (!lot.street || (!lot.homes && !lot.pool.length && !lot.solar.length)) continue;
      const s = per.get(lot.street) || { lots: 0, pool: 0, solar: 0, both: 0, any: 0 };
      s.lots++;
      if (lot.pool.length) s.pool++;
      if (lot.solar.length) s.solar++;
      if (lot.pool.length && lot.solar.length) s.both++;
      if (lot.pool.length || lot.solar.length) s.any++;
      per.set(lot.street, s);
    }
    return per;
  };
  const picked = (s) => (s ? s[cv.filter === 'all' ? 'any' : cv.filter] : 0);
  function drawStreets() {
    const per = perStreet();
    const value = (name) => {
      const s = per.get(name);
      if (!s) return 0;
      if (cv.measure === 'count') return picked(s);
      return s.lots ? picked(s) / s.lots : 0;
    };
    // Six colours split at even steps of the values' spread (quantiles), like Housing Density's Streets.
    const vals = [...new Set(streets.names)].map(value).filter((x) => x > 0).sort((a, b) => a - b);
    const breaks = vals.length ? [1, 2, 3, 4, 5].map((k) => vals[Math.min(vals.length - 1, Math.floor((k * vals.length) / 6))]) : [];
    const color = (x) => (x <= 0 ? '#9e9e9e' : RAMP[breaks.filter((b) => x > b).length]);
    legend = { max: vals[vals.length - 1] || 0 };
    const feats = streets.edges.map(([ni, cs]) => {
      const name = streets.names[ni], v = value(name), s = per.get(name) || {};
      return { type: 'Feature', geometry: { type: 'LineString', coordinates: cs },
        properties: { name, c: color(v), w: v > 0 ? 1.6 : 0.8, zero: v <= 0, lots: s.lots || 0, pool: s.pool || 0, solar: s.solar || 0, both: s.both || 0, any: s.any || 0 } };
    });
    map.getSource('cv-streets').setData({ type: 'FeatureCollection', features: feats });
  }

  // ---------- Driven by mapgl.js ----------
  cv.refresh = async () => {
    const lotsOn = cv.view === 'parcels', streetsOn = cv.view === 'streets';
    for (const id of ['cv-fill', 'cv-edge']) map.setLayoutProperty(id, 'visibility', lotsOn ? 'visible' : 'none');
    for (const id of ['cv-glow', 'cv-line']) map.setLayoutProperty(id, 'visibility', streetsOn ? 'visible' : 'none');
    if (!lotsOn && !streetsOn) return;
    await cv.load();
    if (cv.view !== (lotsOn ? 'parcels' : 'streets')) return; // switched tabs while loading
    lotsOn ? drawLots() : drawStreets();
    cv.onLegend?.();
  };
  // A Show or Measure button. Both needs the lots, so it waits for them the first time.
  cv.pick = async (what, v) => {
    cv[what] = v;
    cv.applyShow();
    if (cv.filter === 'both') await cv.load();
  };
  cv.layers = () => (cv.view === 'parcels' ? ['cv-fill'] : cv.view === 'streets' ? ['cv-line'] : []);
  const n = (x) => Number(x).toLocaleString('en-CA');
  const yesNo = (names) => (names.length ? 'Yes' : 'No');
  cv.click = (e, showPopup) => {
    const hit = map.queryRenderedFeatures([[e.point.x - 3, e.point.y - 3], [e.point.x + 3, e.point.y + 3]], { layers: cv.layers() })[0];
    if (!hit) return;
    if (cv.view === 'parcels') {
      const lot = lots[hit.properties.i];
      const addr = [...new Set([...lot.pool, ...lot.solar].filter(Boolean))];
      const acres = lot.ac < 1 ? lot.ac.toFixed(2) : lot.ac.toFixed(1);
      return showPopup(e.lngLat, `<h3>${addr.length ? addr.join(', ') : 'Lot'}</h3><table><tr><th>Pool</th><td>${yesNo(lot.pool)}</td></tr><tr><th>Solar panels</th><td>${yesNo(lot.solar)}</td></tr><tr><th>${lot.pids.length > 1 ? 'Parcel IDs' : 'Parcel ID'}</th><td>${lot.pids.length > 3 ? `${lot.pids.slice(0, 3).join(', ')} and ${lot.pids.length - 3} more` : lot.pids.join(', ')}</td></tr><tr><th>Size</th><td>${acres} acres</td></tr></table>`);
    }
    const p = hit.properties, pct = (x) => (p.lots ? `${Math.round((100 * x) / p.lots)}%` : '0%');
    const row = (label, x) => `<tr><th>${label}</th><td>${n(x)}${p.lots ? ` <span class="muted">(${pct(x)})</span>` : ''}</td></tr>`;
    showPopup(e.lngLat, `<h3>${p.name}</h3><table><tr><th>Homes' lots</th><td>${n(p.lots)}</td></tr>${row('With a pool', p.pool)}${row('With solar panels', p.solar)}${row('With both', p.both)}</table>`);
  };
  // The Map key: the Show switch on every tab, Streets' Measure switch, then a legend for the tab.
  const seg = (what, pairs) => `<div class="seg">${pairs.map(([v, label]) => `<button type="button" data-cv="${what}" data-v="${v}" aria-pressed="${cv[what] === v}">${label}</button>`).join('')}</div>`;
  const swatchRow = (color, label, count, box) => `<div class="feature-legend-row"><span class="${box ? 'swatch-box' : 'sw sw-dot'}" style="--c:${color}"></span><span>${label}</span>${count === '' ? '' : `<span class="layer-count">${count}</span>`}</div>`;
  cv.html = (count) => {
    const show = `<div class="seg-row"><span>Show</span>${seg('filter', [['all', 'All'], ['pool', 'Pools'], ['solar', 'Solar'], ['both', 'Both']])}</div>`;
    if (cv.view === 'streets') {
      const unit = { all: 'lots with a pool or solar panels', pool: 'lots with a pool', solar: 'lots with solar panels', both: 'lots with both' }[cv.filter];
      const max = legend?.max ? (cv.measure === 'share' ? `${Math.round(100 * legend.max)}%` : n(legend.max)) : '';
      return `<fieldset class="sv-modes">${show}<div class="seg-row"><span>Measure</span>${seg('measure', [['count', 'Count'], ['share', 'Share']])}</div>
${cv.ready && legend ? `<div class="sv-legend">${RAMP.map((c) => `<span style="background:${c}"></span>`).join('')}</div><div class="sv-legend-labels"><span>Fewer</span><span>More (up to ${max})</span></div><p class="pv-unit">${cv.measure === 'share' ? `Share of the homes' lots on the street ${unit.replace(/^lots /, '')}` : `Number of ${unit} on the street`}</p>` : '<p class="pv-unit">Loading…</p>'}</fieldset>`;
    }
    if (cv.view === 'parcels') {
      const kinds = cv.filter === 'all' ? ['pool', 'solar', 'both'] : [cv.filter];
      return `<fieldset class="sv-modes">${show}</fieldset><div class="feature-legend">${cv.ready && legend?.lots ? kinds.map((k) => swatchRow(KIND[k].color, k === 'both' ? 'Pool and solar panels' : cv.filter === 'all' ? `${KIND[k].label} only` : KIND[k].label, n(legend.lots[k]), true)).join('') : '<p class="pv-unit">Loading…</p>'}</div>`;
    }
    return `<fieldset class="sv-modes">${show}</fieldset><div class="feature-legend">${[pool, solar].filter((l) => l.show).map((l) => swatchRow(l.color, l.name, count(l))).join('')}${cv.filter === 'both' ? '<p class="pv-unit">Homes with a pool and solar panels on the same lot</p>' : ''}</div>`;
  };
  return cv;
};
