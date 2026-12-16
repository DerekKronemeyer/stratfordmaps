// Streets view (Housing Density, `streets` in maps.json): streets coloured by the homes or buildings on them, or by
// the households that would pass along them if every household drove to one spot (the routing is in trafficcore.js). Each building names its street (`Street`, edited in uMap); the street
// network (static/data/housing-density-streets.json, from sandbox housing/build_streets.py) is the Province's road
// centrelines inside Stratford with a shared point at every junction.
// mapgl.js calls window.StreetsView(map, data, cfg.streets) after the map loads and drives it (setActive, refresh,
// click, html for the Map key options).
window.StreetsView = function (map, data, opt) {
  // Modes: homes, homesM (per 100 m), bldgs, bldgsM, traffic. The Map key shows them as two switches
  // (Count: Homes | Buildings, Measure: Total | Per 100 m) plus a "Where would traffic go?" button.
  const RAMP = window.TrafficCore.RAMP; // YlOrRd, like the buildings (trafficcore.js)
  const sv = { active: false, mode: 'homes', dest: null };
  let net = null; // loaded on first use

  const inRing = ([x, y], ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  // ---------- The network and each building's place on it (trafficcore.js, shared with the Streets map's Traffic layer) ----------
  async function load() {
    if (net) return net;
    const raw = await (await fetch(opt.url)).json();
    const pts = [];
    for (const l of data.layers) for (const f of l.features) {
      if (f.geometry.type !== 'Point') continue;
      pts.push({ l, f, c: f.geometry.coordinates, street: f.properties.Street || '', units: Number(f.properties.Units) || 1 });
    }
    net = window.TrafficCore(raw, pts);
    return net;
  }

  // ---------- Map layers ----------
  const EMPTY = { type: 'FeatureCollection', features: [] };
  map.addSource('sv-lines', { type: 'geojson', data: EMPTY });
  map.addSource('sv-dest', { type: 'geojson', data: EMPTY });
  const W = (a, b) => ['interpolate', ['linear'], ['zoom'], 12, a, 17, b];
  const WW = (a, b) => ['interpolate', ['linear'], ['zoom'], 12, ['*', ['get', 'w'], a], 17, ['*', ['get', 'w'], b]]; // per-line width, grows with zoom
  map.addLayer({ id: 'sv-glow', type: 'line', source: 'sv-lines', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' },
    paint: { 'line-color': ['get', 'c'], 'line-width': WW(3, 7), 'line-blur': W(3, 8), 'line-opacity': ['case', ['get', 'zero'], 0, 0.55] } });
  map.addLayer({ id: 'sv-line', type: 'line', source: 'sv-lines', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' },
    paint: { 'line-color': ['get', 'c'], 'line-width': WW(1.2, 3), 'line-opacity': ['case', ['get', 'zero'], 0.35, 1] } });
  map.addLayer({ id: 'sv-dest', type: 'circle', source: 'sv-dest', layout: { visibility: 'none' },
    paint: { 'circle-radius': 8, 'circle-color': '#fff', 'circle-stroke-color': '#bd0026', 'circle-stroke-width': 4 } });

  // A colour for a value: six classes split at even steps of the values' spread (quantiles), like uMap's palette.
  function scale(values) {
    const v = values.filter((x) => x > 0).sort((a, b) => a - b);
    if (!v.length) return { color: () => '#888', breaks: [] };
    const breaks = [1, 2, 3, 4, 5].map((k) => v[Math.min(v.length - 1, Math.floor((k * v.length) / 6))]);
    return { breaks, max: v[v.length - 1], color: (x) => (x <= 0 ? '#9e9e9e' : RAMP[breaks.filter((b) => x > b).length]) };
  }
  let legend = null;

  const counted = () => net.buildings.filter((b) => b.l.show);
  function drawMetric() {
    const per = new Map();
    for (const b of counted()) {
      const s = per.get(b.street) || { homes: 0, bldgs: 0 };
      s.homes += b.units; s.bldgs += 1;
      per.set(b.street, s);
    }
    const value = (name) => {
      const s = per.get(name) || { homes: 0, bldgs: 0 }, len = net.lengthOf.get(name) || 0;
      return { homes: s.homes, bldgs: s.bldgs, homesM: len ? s.homes / len : 0, bldgsM: len ? s.bldgs / len : 0, len }[sv.mode];
    };
    const names = [...net.lengthOf.keys()].filter(Boolean);
    const sc = scale(names.map(value));
    legend = { breaks: sc.breaks, max: sc.max, perMetre: sv.mode.endsWith('M') };
    const feats = net.arcs.filter((a) => a.name).map((a) => {
      const v = value(a.name), s = per.get(a.name) || { homes: 0, bldgs: 0 };
      return { type: 'Feature', geometry: { type: 'LineString', coordinates: [net.nodes[a.a], net.nodes[a.b]] },
        properties: { c: sc.color(v), w: v > 0 ? 1.6 : 0.8, zero: v <= 0, name: a.name, homes: s.homes, bldgs: s.bldgs, len: net.lengthOf.get(a.name) || 0 } };
    });
    map.getSource('sv-lines').setData({ type: 'FeatureCollection', features: feats });
  }

  // ---------- Traffic: everyone drives the quickest way to the destination (trafficcore.js) ----------
  function drawTraffic() {
    const { nodes, arcs, adj } = net;
    if (!sv.dest) { map.getSource('sv-lines').setData(EMPTY); legend = null; return; }
    const d = sv.dest.hook, A = arcs[d.arc];
    const list = counted(), { flow, side } = net.trips(d, list);
    const links = list.map((b) => [b.f.geometry.coordinates, b.hook.at, b.units]); // each building's way onto its street
    // Colours on a softened square-root scale (TrafficCore.level, shared with the Streets map's Traffic layer).
    const max = Math.max(1, side.a, side.b, ...flow);
    const frac = (t) => window.TrafficCore.frac(t, max);
    const sc = { max, color: (t) => (t <= 0 ? '#9e9e9e' : RAMP[window.TrafficCore.level(t, max)]) };
    legend = { breaks: [1], max, households: true };
    const width = (t) => 0.8 + 2.2 * Math.min(1, frac(t));
    const piece = (from, to, t, name) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [from, to] },
      properties: { c: sc.color(t), w: t > 0 ? width(t) : 0.6, zero: t <= 0, name, homes: Math.round(t) } });
    const feats = arcs.map((a, i) => (i === d.arc ? null : piece(nodes[a.a], nodes[a.b], flow[i], a.name))).filter(Boolean);
    feats.push(piece(nodes[A.a], d.at, side.a, A.name), piece(d.at, nodes[A.b], side.b, A.name));
    for (const [from, to, t] of links) feats.push(piece(from, to, t, 'Driveway'));
    map.getSource('sv-lines').setData({ type: 'FeatureCollection', features: feats });
  }

  // ---------- Driven by mapgl.js ----------
  sv.refresh = async () => {
    for (const id of ['sv-glow', 'sv-line']) map.setLayoutProperty(id, 'visibility', sv.active ? 'visible' : 'none');
    map.setLayoutProperty('sv-dest', 'visibility', sv.active && sv.mode === 'traffic' && sv.dest ? 'visible' : 'none');
    if (!sv.active) return;
    await load();
    if (sv.mode === 'traffic') drawTraffic(); else drawMetric();
    sv.onLegend?.();
  };
  sv.reset = () => { sv.mode = 'homes'; sv.dest = null; tip.remove(); map.getSource('sv-dest').setData(EMPTY); };
  sv.setMode = (m) => { sv.mode = m; tip.remove(); sv.refresh(); };
  // A Streets switch button: count (homes/bldgs) or measure (total/per100).
  sv.pick = (what, v) => {
    const h = what === 'count' ? v === 'homes' : !sv.mode.startsWith('bldgs');
    const m = what === 'measure' ? v === 'per100' : sv.mode.endsWith('M');
    sv.setMode((h ? 'homes' : 'bldgs') + (m ? 'M' : ''));
  };
  // A click: in traffic mode it picks the destination; otherwise it shows the street's numbers.
  sv.click = async (e, showPopup) => {
    await load();
    const c = [e.lngLat.lng, e.lngLat.lat];
    if (sv.mode === 'traffic') {
      if (!inRing(c, net.town)) return showPopup(e.lngLat, '<p>That spot is outside Stratford. Pick a destination in town.</p>');
      sv.dest = { at: c, hook: net.closest(c, net.nearArcs(c)) || net.closest(c, net.mainArcs) };
      map.getSource('sv-dest').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: sv.dest.hook.at } });
      return sv.refresh();
    }
    const hit = map.queryRenderedFeatures(e.point, { layers: ['sv-line'] }).find((x) => x.properties.name);
    if (!hit) return;
    const p = hit.properties, per100 = (x) => (p.len ? ((100 * x) / p.len).toFixed(1) : '0');
    showPopup(e.lngLat, `<h3>${p.name}</h3><table><tr><th>Homes</th><td>${p.homes.toLocaleString('en-CA')}</td></tr><tr><th>Buildings</th><td>${p.bldgs.toLocaleString('en-CA')}</td></tr><tr><th>Length</th><td>${Math.round(p.len).toLocaleString('en-CA')} m</td></tr><tr><th>Homes per 100 m</th><td>${per100(p.homes)}</td></tr><tr><th>Buildings per 100 m</th><td>${per100(p.bldgs)}</td></tr></table>`);
  };
  // Traffic mode: hovering a street shows its households in a small tooltip that follows the pointer.
  const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'sv-tip', offset: 12 });
  sv.hover = (e) => {
    const hit = sv.active && sv.mode === 'traffic' && sv.dest && map.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: ['sv-line'] }).find((x) => x.properties.homes > 0);
    if (!hit) return tip.remove();
    const n = hit.properties.homes;
    tip.setLngLat(e.lngLat).setHTML(`<strong>${hit.properties.name || 'Street'}</strong><br>${n.toLocaleString('en-CA')} household${n === 1 ? '' : 's'} travel this way`).addTo(map);
  };
  sv.hideTip = () => tip.remove();
  // The Map key's options for this view: one choice per mode, a hint for traffic, and a colour legend.
  const fmt = (x) => (legend?.perMetre ? (100 * x).toFixed(1) : Math.round(x).toLocaleString('en-CA')); // per metre shown per 100 m
  // The Map key's options: Streets gets Count and Measure switches; Traffic (its own tab) gets instructions. Both
  // end with the colour legend.
  sv.html = () => {
    const traffic = sv.mode === 'traffic', homes = !sv.mode.startsWith('bldgs'), per = sv.mode.endsWith('M');
    const seg = (what, pairs, on) => `<div class="seg">${pairs.map(([v, label]) => `<button type="button" data-sv="${what}" data-v="${v}" aria-pressed="${on === v}">${label}</button>`).join('')}</div>`;
    const unit = traffic ? 'households' : homes ? 'homes' : 'buildings';
    const top = traffic
      ? `<p class="sv-hint sv-hint--lead">${sv.dest ? 'Click the map to move the destination.' : 'Click anywhere in Stratford to pick a destination.'} Every household drives there by the quickest route, using main roads where they can; each street shows how many households pass along it.</p>`
      : `<div class="seg-row"><span>Count</span>${seg('count', [['homes', 'Homes'], ['bldgs', 'Buildings']], homes ? 'homes' : 'bldgs')}</div>
<div class="seg-row"><span>Measure</span>${seg('measure', [['total', 'Total'], ['per100', 'Per 100 m']], per ? 'per100' : 'total')}</div>`;
    return `<fieldset class="sv-modes">${top}
${legend && legend.breaks.length ? `<div class="sv-legend">${RAMP.map((c) => `<span style="background:${c}"></span>`).join('')}</div><div class="sv-legend-labels"><span>Fewer ${unit}</span><span>More (up to ${fmt(legend.max)}${legend.perMetre ? ' per 100 m' : ''})</span></div>` : ''}</fieldset>`;
  };
  return sv;
};
