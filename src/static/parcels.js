// Lots view (Housing Density, `parcels` in maps.json): lots from the Province's property parcels, coloured by the homes on
// them in the same yellow-to-dark-red as the building dots. Lots with no homes stay clear. A building's homes (its `Units`,
// else its layer's typical size, like the heatmap) count on its lot, following the Map key's ticked layers. A lot is each
// piece of the parcel map, joined with the pieces a building's outline sits across: condos come as a strip per unit plus
// the shared land, and a semi's halves are two pieces. Pieces sharing a PID are NOT joined (Derek, 2026-11-30: one
// property drawn in several pieces, like the Billy MacMillan Dr townhouses, reads better as separate lots). Outlines and acres:
// static/data/housing-density-parcels.json, from jobs/housing_parcels/build.py.
// mapgl.js calls window.ParcelsView(map, data, cfg.parcels, weights, fillPoints) after the map loads and drives it (active, refresh,
// click, html for the Map key options, pick for its switch).
window.ParcelsView = function (map, data, opt, weights, fillPoints) {
  const RAMP = ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#f03b20', '#bd0026']; // YlOrRd, the dots' colours
  // Homes: six colours, the dots' own classes (1, 2, 3-4, 5-6, 7-12, 13+); a value above edge k gets colour k + 1.
  const HOMES = { edges: [1, 2, 4, 6, 12], labels: ['1', '2', '3-4', '5-6', '7-12', '13+'] };
  // Per acre: a smooth gradient through the same colours on a square-root scale from 0 to PER_ACRE_MAX homes an acre
  // (darkest at and above it; about 1% of lots are over 30). Square root spreads out the 2 to 5 an acre most single
  // detached lots have, which a linear scale (Derek tried it first) washed into one yellow.
  const PER_ACRE_MAX = 30;
  const scaleOf = (v) => Math.sqrt(Math.max(0, Math.min(1, v / PER_ACRE_MAX)));
  const rgb = RAMP.map((h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)));
  const gradient = (v) => {
    const t = scaleOf(v) * (RAMP.length - 1), k = Math.min(RAMP.length - 2, Math.floor(t)), f = t - k;
    return `rgb(${rgb[k].map((a, j) => Math.round(a + (rgb[k + 1][j] - a) * f)).join(',')})`;
  };
  const pv = { active: false, mode: 'homes' };
  const EMPTY = { type: 'FeatureCollection', features: [] };
  let parcels = null; // one per piece of the parcel map: [{ pid, ac, g, box }], loaded on first use
  let lots = null; // parcels joined by the buildings across them: [{ pids, ac, g }]

  map.addSource('pv-parcels', { type: 'geojson', data: EMPTY });
  const before = map.getLayer('street-names') ? 'street-names' : map.getLayer('heat') ? 'heat' : undefined; // under the street names
  map.addLayer({ id: 'pv-fill', type: 'fill', source: 'pv-parcels', layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.7 } }, before);
  map.addLayer({ id: 'pv-line', type: 'line', source: 'pv-parcels', layout: { visibility: 'none' },
    paint: { 'line-color': '#111', 'line-opacity': 0.45, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.3, 17, 1.2] } }, before);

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

  // Each building's lot, found once (a coarse grid of parcel boxes keeps it quick).
  let homeOf = null; // [{ l, units, lot index }]
  const MIN_SHARE = 0.1; // an outline only nicking a neighbouring parcel (traced a little off) doesn't join it
  async function load() {
    if (parcels) return;
    const raw = await (await fetch(opt.url)).json();
    parcels = raw.parcels.map(([pid, ac, g]) => {
      const coords = polys(g), box = [180, 90, -180, -90];
      for (const rings of coords) for (const [x, y] of rings[0]) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
      return { pid, ac, g, box };
    });
    const CELL = 0.002, cell = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`, grid = new Map();
    parcels.forEach((p, i) => {
      for (let x = Math.floor(p.box[0] / CELL); x <= Math.floor(p.box[2] / CELL); x++) for (let y = Math.floor(p.box[1] / CELL); y <= Math.floor(p.box[3] / CELL); y++) {
        const k = `${x},${y}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(i);
      }
    });
    const lotAt = (pt) => (grid.get(cell(...pt)) || []).find((k) => inParcel(pt, parcels[k]));
    const found = []; // [{ l, f, parcel indexes }]
    for (const l of data.layers) for (const f of l.features) {
      if (f.geometry.type !== 'Point') continue;
      // Points every ~3 m over the outline (the dot alone if there's no outline), tallied by lot.
      const tally = new Map();
      for (const pt of f._outline ? fillPoints(f._outline) : [f.geometry.coordinates]) {
        const i = lotAt(pt);
        if (i !== undefined) tally.set(i, (tally.get(i) || 0) + 1);
      }
      if (!tally.size) { const i = lotAt(f.geometry.coordinates); if (i !== undefined) tally.set(i, 1); }
      const total = [...tally.values()].reduce((a, b) => a + b, 0);
      let shares = [...tally].filter(([, n]) => n / total >= MIN_SHARE);
      if (shares.length) found.push({ l, f, idx: shares.map(([i]) => i) });
    }
    // Join the parcels each building sits across (union-find), then make one lot per group.
    const up = parcels.map((_, i) => i), root = (i) => (up[i] === i ? i : (up[i] = root(up[i])));
    for (const { idx } of found) for (const i of idx.slice(1)) up[root(i)] = root(idx[0]);
    const lotOf = new Map();
    lots = [];
    parcels.forEach((p, i) => {
      const r = root(i);
      if (!lotOf.has(r)) { lotOf.set(r, lots.length); lots.push({ pids: [], ac: 0, coords: [] }); }
      const lot = lots[lotOf.get(r)];
      if (!lot.pids.includes(p.pid)) lot.pids.push(p.pid);
      lot.ac += p.ac; lot.coords.push(...polys(p.g));
    });
    for (const lot of lots) lot.g = { type: 'MultiPolygon', coordinates: lot.coords };
    homeOf = found.map(({ l, f, idx }) => ({ l, units: Number(f.properties.Units) || weights[l.name] || 1, lot: lotOf.get(root(idx[0])) }));
  }

  const color = (v) => (pv.mode === 'perAcre' ? gradient(v) : RAMP[HOMES.edges.filter((e) => v > e).length]);
  function draw() {
    const per = new Map();
    for (const h of homeOf) {
      if (!h.l.show) continue;
      const s = per.get(h.lot) || { homes: 0, bldgs: 0 };
      s.homes += h.units; s.bldgs += 1;
      per.set(h.lot, s);
    }
    const feats = [...per].map(([i, s]) => {
      const p = lots[i], perAcre = p.ac ? s.homes / p.ac : 0;
      return { type: 'Feature', geometry: p.g, properties: { c: color(pv.mode === 'homes' ? s.homes : perAcre), pids: p.pids.join(', '), n: p.pids.length, ac: p.ac, homes: s.homes, bldgs: s.bldgs } };
    });
    map.getSource('pv-parcels').setData({ type: 'FeatureCollection', features: feats });
  }

  pv.refresh = async () => {
    for (const id of ['pv-fill', 'pv-line']) map.setLayoutProperty(id, 'visibility', pv.active ? 'visible' : 'none');
    if (!pv.active) return;
    await load();
    draw();
  };
  pv.reset = () => { pv.mode = 'homes'; };
  pv.pick = (v) => { pv.mode = v; pv.refresh(); };

  // A click shows the lot's numbers.
  pv.click = (e, showPopup) => {
    const hit = map.queryRenderedFeatures(e.point, { layers: ['pv-fill'] })[0];
    if (!hit) return;
    const p = hit.properties, n = (x) => Number(x).toLocaleString('en-CA');
    const homes = Math.round(p.homes * 10) / 10; // typical sizes (3.5 for a triplex or fourplex) can leave a half
    const acres = p.ac < 1 ? Number(p.ac).toFixed(2) : Number(p.ac).toFixed(1);
    showPopup(e.lngLat, `<h3>Lot</h3><table><tr><th>${p.n > 1 ? 'Parcel IDs' : 'Parcel ID'}</th><td>${p.n > 3 ? `${p.pids.split(', ').slice(0, 3).join(', ')} and ${p.n - 3} more` : p.pids}</td></tr><tr><th>Homes</th><td>${n(homes)}</td></tr><tr><th>Buildings</th><td>${n(p.bldgs)}</td></tr><tr><th>Size</th><td>${acres} acres</td></tr><tr><th>Homes per acre</th><td>${p.ac ? (p.homes / p.ac).toFixed(1) : '0'}</td></tr></table>`);
  };

  // The Map key's options: a Homes | Per acre switch.
  pv.html = () => {
    const seg = `<div class="seg">${[['homes', 'Homes'], ['perAcre', 'Per acre']].map(([v, label]) => `<button type="button" data-pv="${v}" aria-pressed="${pv.mode === v}">${label}</button>`).join('')}</div>`;
    return `<fieldset class="sv-modes"><div class="seg-row"><span>Measure</span>${seg}</div></fieldset>`;
  };
  // The colour legend, at the bottom of the Map key like the heatmap's.
  pv.legendHtml = () => `<div class="pv-legend">${pv.mode === 'perAcre'
    ? `<div class="pv-gradient" style="background:linear-gradient(90deg,${RAMP.join(',')})"></div><div class="pv-ticks">${[0, 2, 5, 10, 20, PER_ACRE_MAX].map((v) => `<span style="left:${(100 * scaleOf(v)).toFixed(1)}%">${v === PER_ACRE_MAX ? `${v}+` : v}</span>`).join('')}</div>`
    : `<div class="sv-legend">${RAMP.map((col) => `<span style="background:${col}"></span>`).join('')}</div><div class="pv-legend-labels">${HOMES.labels.map((t) => `<span>${t}</span>`).join('')}</div>`}
<p class="pv-unit">${pv.mode === 'homes' ? 'Homes on the lot' : 'Homes per acre of the lot'}</p></div>`;
  return pv;
};
