// Parcels map (`parcelMap` in maps.json): the Province's property parcels in town, with a tab per way of looking at them
// (`views` with `tool: "parcels"`; the tab's key picks the look). Base = plain outlines; Access = lot types as layers (corner,
// flag, waterfront...) to light up those lots; Area and Frontage = lots coloured by acres or by road frontage (metres, or
// metres per acre), each with bands as layers that count the lots in them and a bar chart (Frontage also draws the frontage itself in pink);
// Base layers: Government land, and Empty lots (vacant residential lots like the built ones beside them).
// A lot is each piece of land the Province draws, even when several share a parcel ID (Derek 2026-12-07; unlike Housing
// Density's Lots tab, which joins pieces under one building). Outlines and acres: opt.url (Housing Density's parcel file, shared so the browser
// loads it once); addresses, coastal, frontage, empty lots, types and frontage lines: data.parcels, from jobs/parcels/build.py.
// Every tab: a search box (address or PID) at the top of the Map key (civic numbers come from mapgl.js, as on every map), a link to each lot (?pid=), Street View from the popup, and Add up (tap lots to total them; right click removes).
// mapgl.js calls window.ParcelMap(map, data, opt) after the map loads, sets pm.show (opens a popup), then calls setTab on
// each tab change, mount(el) to fill the tab's part of the Map key, click(e) for taps and remove(e) for right clicks.
window.ParcelMap = function (map, data, opt) {
  const info = { split: {}, addresses: {}, numbers: [], views: {}, coastal: [], frontage: {}, empty: {}, types: {}, frontSides: {}, frontBars: {}, frontLines: {}, ...(data.parcels || {}) };
  const coastal = new Set(info.coastal), gov = new Set(info.government || []);
  const COAST = '#0b2a6f'; // dark blue
  // Empty lots, by kind of zone (Derek 2026-12-08): residential orange, mixed use dark orange, industrial brown.
  const KINDS = [['res', 'Residential', '#ff6d00'], ['mixed', 'Commercial and mixed use', '#c24e00'], ['ind', 'Industrial', '#7a4419']];
  const emptyKind = new Map(KINDS.flatMap(([k]) => (info.empty[k] || []).map((pid) => [pid, k])));
  const emptyOn = (k) => `empty_${k}`;
  const GOV_C = '#9c36b5'; // purple
  const OPEN_C = '#e03131'; // red: land not parcelled out
  const SHARED_C = '#15d6f0'; // cyan outline (not yellow: that's a selected lot)
  const FRONT_LINE = '#ff2fd0'; // pink
  // Area and Frontage: seven bands each, light to dark. Area's edges sit in the gaps between the sizes lots bunch up at
  // (about 0.15, 0.3 and 1 acre), not at round numbers that split those groups (Derek 2026-12-11); you tick the bands to
  // show, like layers. Frontage (metres, most are 15 to 45 m) still picks a range.
  const FRONT_C = ['#9e9e9e', '#fde725', '#a0da39', '#4ac16d', '#1fa187', '#277f8e', '#46327e']; // Area's viridis, less one blue, after grey
  const METRICS = {
    area: { value: (l) => l.jac, chart: { w: 0.05, n: 40, ticks: [0, 0.5, 1, 1.5, 2], caption: 'Lots by size in acres, up to 2 acres.' }, unit: (x) => `acre${x === 1 ? '' : 's'}`, short: 'acres', step: 0.25, all: 'Show all sizes',
      colors: ['#fde725', '#a0da39', '#4ac16d', '#1fa187', '#277f8e', '#365c8d', '#46327e'], // viridis (Coastal has the dark blue)
      bands: [{ to: 0.2, label: 'Under 0.2 acres' }, { from: 0.2, to: 0.4, label: '0.2 to 0.4 acres' }, { from: 0.4, to: 0.75, label: '0.4 to 0.75 acres' },
        { from: 0.75, to: 1.25, label: '0.75 to 1.25 acres' }, { from: 1.25, to: 2.5, label: '1.25 to 2.5 acres' }, { from: 2.5, to: 10, label: '2.5 to 10 acres' }, { from: 10, label: '10 acres or more' }] },
    frontAcre: { value: (l) => (l.jac ? l.jfr / l.jac : 0), chart: { w: 10, n: 40, ticks: [0, 100, 200, 300, 400], caption: 'Lots by metres of frontage per acre, up to 400.' }, unit: () => 'm per acre', short: 'm per acre', step: 5, all: 'Show all frontages',
      colors: FRONT_C,
      bands: [{ to: 0.01, label: 'No frontage' }, { from: 0.01, to: 40, label: 'Under 40 m per acre' }, { from: 40, to: 60, label: '40 to 60' }, { from: 60, to: 110, label: '60 to 110' },
        { from: 110, to: 170, label: '110 to 170' }, { from: 170, to: 260, label: '170 to 260' }, { from: 260, label: '260 m per acre or more' }] },
    frontage: { value: (l) => l.jfr, chart: { w: 2, n: 60, ticks: [0, 20, 40, 60, 80, 100, 120], caption: 'Lots by metres of frontage, up to 120 m.' }, unit: () => 'm', short: 'm', step: 1, all: 'Show all frontages',
      colors: FRONT_C, // grey for none, then Area's viridis
      bands: [{ to: 1, label: 'No frontage' }, { from: 1, to: 18, label: 'Under 18 m' }, { from: 18, to: 27, label: '18 to 27 m' }, { from: 27, to: 34, label: '27 to 34 m' },
        { from: 34, to: 40, label: '34 to 40 m' }, { from: 40, to: 100, label: '40 to 100 m' }, { from: 100, label: '100 m or more' }] },
  };
  // Access tab (split from Typology 2026-12-09; Shape dropped and its flag lots moved here, Derek 2026-12-11): each type is a layer you can turn on, like Base. A lot
  // in two types that are on takes the colour of the one higher in the list (least common first, draggable).
  const FAMILIES = [
    ['access', [['mainroad', 'Busy road lot', 'On a busy road', '#f59f00'], ['culdesac', 'Cul-de-sac lot', 'Around the turning circle at the end of a street', '#2f9e44'],
      ['corner', 'Corner lot', 'Two streets that meet', '#f76707'], ['through', 'Through lot', 'Streets front and back', '#ae3ec9'], ['triple', 'Triple frontage lot', 'Streets on three sides', '#faa2c1'], ['interior', 'Interior lot', 'One ordinary street, mid-block', '#4dabf7'],
      ['flag', 'Flag lot', 'A narrow strip out to the road', '#e03131'], ['waterfront', 'Waterfront', 'Touches the water', COAST]]],
  ];
  const isTypo = (tab) => tab === 'access';
  const joins = (tab) => tab === 'access' || tab === 'area' || tab === 'frontage'; // tabs that treat a joined lot as one (Derek 2026-12-11)
  const TYPE = Object.fromEntries(FAMILIES.flatMap(([fam, items]) => items.map(([k, label, note, color]) => [k, { label, note, color, fam }])));
  const typesOf = new Map(); // pid -> [type keys]
  for (const [k, pids] of Object.entries(info.types)) for (const pid of pids) typesOf.set(pid, [...(typesOf.get(pid) || []), k]);
  // Access joins a PID's touching lots (info.typoKey: lot -> the joined lot's key); they share its types.
  const typoKey = (pid) => (info.typoKey || {})[pid] || pid;
  for (const [k, t] of Object.entries(info.typoKey || {})) if (typesOf.has(t)) typesOf.set(k, typesOf.get(t));
  // A lot's colour on the open tab: the first of its types that's turned on.
  const famType = (pid, fam) => {
    const ts = typesOf.get(pid) || [];
    return pm.order[fam].find((k) => ts.includes(k) && pm.types[k]) || null;
  };
  // Lots on the map: those with a type that's on. pid -> type key
  const shownTypes = () => {
    const out = new Map();
    for (const pid of lots.keys()) {
      const k = famType(pid, pm.tab);
      if (k) out.set(pid, k);
    }
    return out;
  };
  // on: the Base layers switched on (Derek 2026-12-07: Empty moved there from its own tab).
  const pm = { bandOn: { area: new Set([0, 1, 2, 3, 4, 5, 6]), frontage: new Set([0, 1, 2, 3, 4, 5, 6]), frontAcre: new Set([0, 1, 2, 3, 4, 5, 6]) }, tab: 'base', on: { gov: false, empty_res: false, empty_mixed: false, empty_ind: false, shared: false, open: false }, emptyOpen: false, frontMode: 'm', order: Object.fromEntries(FAMILIES.map(([f, items]) => [f, items.map(([k]) => k).sort((x, y) => (info.types[x] || []).length - (info.types[y] || []).length)])), types: Object.fromEntries(FAMILIES.flatMap(([, items]) => items.map(([k]) => [k, true]))) };
  pm.group = new Set(); // Add up: the lots picked
  pm.adding = false;
  pm.q = ''; // search text
  let lots = null; // pid -> { ac, pieces, front }
  let feats = null;
  let frontPids = []; // lots with frontage lines, for the selected lot's frontage

  const EMPTY = { type: 'FeatureCollection', features: [] };
  map.addSource('pm', { type: 'geojson', data: EMPTY });
  map.addSource('pm-sel', { type: 'geojson', data: EMPTY });
  const before = map.getLayer('street-names') ? 'street-names' : undefined; // under the street names
  map.addLayer({ id: 'pm-fill', type: 'fill', source: 'pm', paint: { 'fill-color': '#fff', 'fill-opacity': 0.04 } }, before);
  map.addLayer({ id: 'pm-line', type: 'line', source: 'pm', paint: { 'line-color': '#fff', 'line-opacity': 0.75, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 17, 1.4] } }, before);
  map.addSource('pm-front', { type: 'geojson', data: EMPTY }); // filled in load(), from the lot outlines
  // Land with no parcel (Base layer): land in town under no parcel, mostly road allowances (data.parcels.unparcelled).
  if (info.unparcelled) {
    map.addSource('pm-open', { type: 'geojson', data: { type: 'Feature', geometry: info.unparcelled.geometry, properties: {} } });
    map.addLayer({ id: 'pm-open', type: 'fill', source: 'pm-open', layout: { visibility: 'none' }, paint: { 'fill-color': OPEN_C, 'fill-opacity': 0.6 } }, before);
  }
  // Shared parcel ID (Base layer): every lot of a PID that covers more than one lot, outlined in yellow.
  map.addLayer({ id: 'pm-shared', type: 'line', source: 'pm', filter: ['==', ['get', 'shared'], 1], layout: { visibility: 'none' }, paint: { 'line-color': SHARED_C, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 17, 2.5] } }, before);
  map.addLayer({ id: 'pm-front', type: 'line', source: 'pm-front', layout: { visibility: 'none', 'line-cap': 'round' }, paint: { 'line-color': FRONT_LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 17, 3] } }, before);
  map.addLayer({ id: 'pm-sel', type: 'line', source: 'pm-sel', paint: { 'line-color': '#ffd400', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2, 17, 4] } }, before);
  // The selected lot's own frontage, drawn over its yellow outline (another lot's frontage on the same line stays under it).
  map.addLayer({ id: 'pm-front-sel', type: 'line', source: 'pm-front', filter: ['in', ['get', 'pid'], ['literal', []]], layout: { visibility: 'none', 'line-cap': 'round' }, paint: { 'line-color': FRONT_LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 17, 3] } }, before);
  // Add up: the picked lots, filled and outlined in yellow.
  map.addSource('pm-group', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'pm-group-fill', type: 'fill', source: 'pm-group', paint: { 'fill-color': '#ffd400', 'fill-opacity': 0.35 } }, before);
  map.addLayer({ id: 'pm-group-line', type: 'line', source: 'pm-group', paint: { 'line-color': '#ffd400', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.5, 17, 3] } }, before);

  const n = (x) => Number(x).toLocaleString('en-CA');
  const acres = (a) => (a < 10 ? a.toFixed(2) : a.toFixed(1));
  const metricKey = () => (pm.tab === 'area' ? 'area' : pm.tab === 'frontage' ? (pm.frontMode === 'acre' ? 'frontAcre' : 'frontage') : null);
  const metric = () => METRICS[metricKey()];
  const bandOf = (m, v) => METRICS[m].bands.findIndex((b) => (b.from == null || v >= b.from) && (b.to == null || v < b.to));
  const inRange = (m, v) => pm.bandOn[m].has(bandOf(m, v));

  async function load() {
    if (lots) return;
    const raw = await (await fetch(opt.url)).json();
    // A PID in several pieces is one lot per piece, keyed PID-1, PID-2 (info.split has a point inside each piece; a sliver
    // shares its neighbour's key). From here on `pid` means that key.
    const inRing = ([x, y], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
    const inside = (pt, g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some((poly) => inRing(pt, poly[0]));
    const keyOf = (pid, g) => {
      const list = info.split[pid];
      if (!list) return pid;
      const hit = list.find(([, x, y]) => inside([x, y], g));
      if (hit) return hit[0];
      const r = (g.type === 'Polygon' ? g.coordinates : g.coordinates[0])[0], cx = r[0][0], cy = r[0][1]; // a sliver its rounded point missed: the nearest
      return list.reduce((a, b) => (Math.hypot(b[1] - cx, b[2] - cy) < Math.hypot(a[1] - cx, a[2] - cy) ? b : a))[0];
    };
    raw.parcels = raw.parcels.map(([pid, ac, g]) => [String(pid).trim(), ac, g]).map(([pid, ac, g]) => [keyOf(pid, g), ac, g]); // some PIDs have a stray space
    // Frontage lines, from each piece's own outline: info.frontSides[piece's place in the file] = [[polygon, first point, sides]].
    const fl = {};
    raw.parcels.forEach(([pid, , g], i) => {
      for (const [pi, st, n] of info.frontSides[i] || []) {
        const ring = (g.type === 'Polygon' ? g.coordinates : g.coordinates[pi])[0], m = ring.length - 1;
        (fl[pid] ||= []).push(Array.from({ length: n + 1 }, (_, t) => ring[(st + t) % m]));
      }
      for (const bar of info.frontBars[i] || []) (fl[pid] ||= []).push(bar); // 8 m where a road crosses in from the next lot
    });
    info.frontLines = fl;
    frontPids = Object.keys(fl);
    map.getSource('pm-front').setData({ type: 'FeatureCollection', features: Object.entries(fl).map(([pid, ls]) => ({ type: 'Feature', properties: { pid }, geometry: { type: 'MultiLineString', coordinates: ls } })) });
    lots = new Map();
    for (const [pid, ac] of raw.parcels) {
      const lot = lots.get(pid) || { ac: 0, pieces: 0, front: info.frontage[pid] || 0 };
      lot.ac += ac; lot.pieces += 1;
      lots.set(pid, lot);
    }
    // Area and Frontage count a joined lot (typoKey, as on Access) whole: jac and jfr on every piece, the same for each.
    const jac = new Map(), jfr = new Map();
    for (const [pid, l] of lots) { jac.set(typoKey(pid), (jac.get(typoKey(pid)) || 0) + l.ac); jfr.set(typoKey(pid), (jfr.get(typoKey(pid)) || 0) + l.front); }
    for (const [pid, l] of lots) { l.jac = jac.get(typoKey(pid)); l.jfr = jfr.get(typoKey(pid)); }
    feats = raw.parcels.map(([pid, , g]) => {
      const lot = lots.get(pid);
      return { type: 'Feature', geometry: g, properties: { pid, coast: coastal.has(pid) ? 1 : 0, empty: emptyKind.get(pid) || '', gov: gov.has(pid) ? 1 : 0, shared: pid.includes('-') ? 1 : 0, area: bandOf('area', lot.jac), frontage: bandOf('frontage', lot.jfr), frontAcre: bandOf('frontAcre', METRICS.frontAcre.value(lot)), on: 1 } };
    });
  }

  function draw() {
    const m = metricKey();
    if (m) for (const f of feats) f.properties.on = inRange(m, METRICS[m].value(lots.get(f.properties.pid))) ? 1 : 0;
    if (isTypo(pm.tab)) { const st = shownTypes(); for (const f of feats) { const k = st.get(f.properties.pid); f.properties.on = k ? 1 : 0; f.properties.tc = k ? TYPE[k].color : '#fff'; } }
    if (pm.tab === 'base') for (const f of feats) f.properties.on = (pm.on.gov && f.properties.gov) || (f.properties.empty && pm.on[emptyOn(f.properties.empty)]) ? 1 : 0;
    map.getSource('pm').setData({ type: 'FeatureCollection', features: feats });
    const flag = (k, c) => ['case', ['==', ['get', k], 1], c, '#fff'];
    const fill = m ? ['match', ['get', m], ...METRICS[m].colors.flatMap((c, i) => [i, c]), '#fff']
      : { base: ['case', ['all', pm.on.gov, ['==', ['get', 'gov'], 1]], GOV_C, ...KINDS.flatMap(([k, , c]) => [['all', pm.on[emptyOn(k)], ['==', ['get', 'empty'], k]], c]), '#fff'],
        access: ['get', 'tc'] }[pm.tab];
    const onOff = (k) => ['case', ['==', ['get', k], 1], 0.8, 0.04];
    map.setPaintProperty('pm-fill', 'fill-color', fill);
    map.setPaintProperty('pm-fill', 'fill-opacity', onOff('on'));
    map.setPaintProperty('pm-line', 'line-opacity', m ? ['case', ['==', ['get', 'on'], 1], 0.75, 0.3] : 0.75);
    if (map.getLayer('pm-open')) map.setLayoutProperty('pm-open', 'visibility', pm.tab === 'base' && pm.on.open ? 'visible' : 'none');
    map.setLayoutProperty('pm-shared', 'visibility', pm.tab === 'base' && pm.on.shared ? 'visible' : 'none');
    map.setLayoutProperty('pm-front', 'visibility', pm.tab === 'frontage' ? 'visible' : 'none');
    map.setLayoutProperty('pm-front-sel', 'visibility', pm.tab === 'frontage' ? 'visible' : 'none');
    if (pm.tab === 'frontage') map.setFilter('pm-front', ['in', ['get', 'pid'], ['literal', [...lots].filter(([, l]) => inRange(m, METRICS[m].value(l))).map(([pid]) => pid)]]);
  }

  pm.setTab = async (tab) => {
    pm.tab = tab;
    await load();
    if (tab !== 'base' && pm.adding) { pm.adding = false; pm.group.clear(); drawGroup(); } // Add up is on Base only
    draw(); pm.onChange?.();
  };

  // The selected lot, outlined in yellow.
  // With the Shared parcel ID layer on, every lot under the same parcel ID is outlined too.
  pm.select = (pid) => {
    // Base with Shared on: every lot of the PID. Access: every piece of the joined lot (typoKey).
    const same = pid && pm.tab === 'base' && pm.on.shared ? (k) => pidOf(k) === pidOf(pid) : pid && joins(pm.tab) ? (k) => typoKey(k) === typoKey(pid) : (k) => k === pid;
    map.getSource('pm-sel').setData({ type: 'FeatureCollection', features: pid && feats ? feats.filter((f) => same(f.properties.pid)) : [] });
    map.setFilter('pm-front-sel', ['in', ['get', 'pid'], ['literal', pid ? frontPids.filter(same) : []]]);
  };

  // Where the popup goes so it doesn't cover the lot: its tip on the lot's highest corner (the popup above it), or its
  // lowest corner (the popup below) when there isn't room above. Nothing of the lot is higher than that corner, so the tip
  // touches the outline. Near the screen's edge the popup slides inward, staying just clear of the outline under it.
  // A lot too big to leave room on either side gets the popup where it was tapped.
  const ROOM = 170; // px: about a popup's height plus its tip
  const HALF = 125; // px: about half a popup's width
  function clearOf(pid, at) {
    const rings = feats.filter((f) => f.properties.pid === pid)
      .flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).map((r) => r[0].map((c) => map.project(c))));
    const pts = rings.flat();
    const { width, height } = map.getCanvas().getBoundingClientRect();
    const hi = pts.reduce((a, p) => (p.y < a.y ? p : a)), lo = pts.reduce((a, p) => (p.y > a.y ? p : a));
    const up = hi.y >= ROOM;
    if (!up && height - lo.y < ROOM) return [at, undefined];
    const corner = up ? hi : lo, x = Math.max(HALF + 10, Math.min(width - HALF - 10, corner.x));
    // The outline's highest (lowest) point under the popup's span [x - HALF, x + HALF]: the corner itself unless it slid.
    const ys = [];
    for (const r of rings) for (let i = 1; i < r.length; i++) {
      const a = r[i - 1], b = r[i], l = Math.max(x - HALF, Math.min(a.x, b.x)), h = Math.min(x + HALF, Math.max(a.x, b.x));
      if (l > h) continue;
      const yAt = (px) => a.y + ((b.y - a.y) * (px - a.x)) / (b.x - a.x);
      ys.push(...(a.x === b.x ? [a.y, b.y] : [yAt(l), yAt(h)]));
    }
    return up ? [map.unproject([x, Math.min(...ys) - 2]), 'bottom'] : [map.unproject([x, Math.max(...ys) + 2]), 'top'];
  }

  const pidOf = (key) => key.split('-')[0];
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const piecesOf = (pid) => feats.filter((f) => f.properties.pid === pid);
  const boundsOf = (pid) => {
    const b = new maplibregl.LngLatBounds();
    for (const f of piecesOf(pid)) for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) for (const c of poly[0]) b.extend(c);
    return b;
  };
  // Street View: from the middle of the lot's longest frontage (the road side), else the lot's middle.
  const viewSpot = (pid) => {
    const ls = info.frontLines[pid] || [];
    const len = (l) => l.reduce((a, c, i) => a + (i ? Math.hypot(c[0] - l[i - 1][0], c[1] - l[i - 1][1]) : 0), 0);
    const l = ls.length ? ls.reduce((a, b) => (len(b) > len(a) ? b : a)) : null;
    return l ? l[Math.floor(l.length / 2)] : boundsOf(pid).getCenter().toArray();
  };
  const link = (pid) => `${location.origin}${location.pathname}?view=${pm.tab}&pid=${encodeURIComponent(pid)}`;

  // A lot's popup, clear of the lot (at: where it was tapped, for lots too big to stay clear of).
  function open(pid, at) {
    const lot = lots.get(pid);
    // On tabs that join lots, the popup is the joined lot's: its pieces' addresses (the piece with the house first).
    const joined = joins(pm.tab) ? [...lots.keys()].filter((k) => typoKey(k) === typoKey(pid)).sort((a, b) => (b === typoKey(pid)) - (a === typoKey(pid))) : [pid];
    const addr = [...new Set(joined.flatMap((k) => info.addresses[k] || []))];
    const addrText = addr.length > 3 ? `${addr.slice(0, 3).map(esc).join('<br>')}<br>and ${addr.length - 3} more` : addr.map(esc).join('<br>');
    const parts = pid.includes('-') ? [...lots.keys()].filter((k) => pidOf(k) === pidOf(pid)).length : 0;
    const size = joined.reduce((a, k) => a + (lots.get(k)?.ac || 0), 0), front = joined.reduce((a, k) => a + (lots.get(k)?.front || 0), 0);
    const rows = [['Parcel ID', esc(pidOf(pid))], parts && !joins(pm.tab) ? ['Shared PID', `${pid.split('-')[1]}/${parts}`] : null, addr.length ? [addr.length > 1 ? 'Addresses' : 'Address', addrText] : null, ['Size', `${acres(size)} acres`],
      ['Frontage', front ? `${n(front)} m` : 'None'], lot.pieces > 1 ? ['Drawn in', `${lot.pieces} pieces`] : null,
      pm.tab === 'frontage' && pm.frontMode === 'acre' && size ? ['Per acre', `${n(Math.round(front / size))} m`] : null,
      isTypo(pm.tab) ? ['Access', (typesOf.get(pid) || []).filter((k) => TYPE[k].fam === pm.tab).map((k) => TYPE[k].label).join('<br>') || 'None of these'] : null].filter(Boolean);
    // Street View from the job's spot on the road, facing the house; else from the lot's frontage.
    const [x, y, heading] = info.views[pid] || joined.map((k) => info.views[k]).find(Boolean) || viewSpot(pid);
    const sv = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${y.toFixed(6)},${x.toFixed(6)}${heading == null ? '' : `&heading=${heading}&pitch=0&fov=80`}`;
    const [where, anchor] = clearOf(pid, at || boundsOf(pid).getCenter());
    pm.show(where, `<h3>${addr.length === 1 ? esc(addr[0]) : 'Lot'}</h3><table>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</table>
<div class="pm-pop-btns"><a class="share-btn" href="${sv}" target="_blank" rel="noopener">Street View</a><button type="button" class="share-btn" data-pm-link="${esc(pid)}">Copy link</button></div>`, anchor);
    pm.select(pid);
  }
  // Copy link: phones get their share menu, computers copy it.
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pm-link]');
    if (!b) return;
    const url = link(b.dataset.pmLink);
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ url }); } catch { /* closed */ } return; }
    try { await navigator.clipboard.writeText(url); b.textContent = 'Link copied'; } catch { b.textContent = 'Couldn’t copy'; }
    setTimeout(() => { b.textContent = 'Copy link'; }, 2500);
  });
  // Frame a lot, then open its popup (search and ?pid= links).
  pm.goTo = async (pid, animate = true) => {
    await load();
    if (!lots.has(pid)) return false;
    map.fitBounds(boundsOf(pid), { padding: { top: 200, bottom: 80, left: 60, right: 60 }, maxZoom: 18, duration: animate ? 700 : 0 });
    if (animate) await new Promise((r) => map.once('moveend', r));
    open(pid);
    return true;
  };

  const lotAt = (e) => map.queryRenderedFeatures(e.point, { layers: ['pm-fill'] })[0]?.properties.pid;
  const drawGroup = () => map.getSource('pm-group').setData({ type: 'FeatureCollection', features: feats ? feats.filter((f) => pm.group.has(f.properties.pid)) : [] });
  pm.click = (e) => {
    const pid = lotAt(e);
    if (!pid) return;
    if (pm.adding) { // Add up: a tap adds the lot, a second tap takes it out (so does a right click)
      if (pm.group.has(pid)) pm.group.delete(pid); else pm.group.add(pid);
      drawGroup(); render();
      return;
    }
    open(pid, e.lngLat);
  };
  pm.remove = (e) => { // right click: take a lot out of Add up
    if (!pm.adding) return;
    const pid = lotAt(e);
    if (pid && pm.group.delete(pid)) { drawGroup(); render(); }
  };

  // Search: every word typed must be in the address, or the text starts a PID.
  const fold = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const matches = (q) => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (!words.length || !lots) return [];
    const out = [];
    const label = (pid) => `PID ${pidOf(pid)}${pid.includes('-') ? `, part ${pid.split('-')[1]}` : ''}`;
    if (/^\d{3,}$/.test(q.trim())) for (const pid of lots.keys()) if (pid.startsWith(q.trim())) out.push([pid, label(pid), info.addresses[pid]?.[0] || '']);
    for (const [pid, list] of Object.entries(info.addresses)) for (const a of list) if (words.every((w) => fold(a).includes(w))) out.push([pid, a, label(pid)]);
    return out.sort((a, b) => (a[1].startsWith('PID') && b[1].startsWith('PID') ? a[0].localeCompare(b[0], 'en', { numeric: true }) : 0)).slice(0, 8);
  };

  // Map key part for the open tab.
  let el = null;
  const total = () => [...lots.values()].reduce((a, l) => a + l.ac, 0);
  const share = (k) => `${Math.round((100 * k) / lots.size)}%`;
  function html() {
    if (!lots) return '<p class="pm-note">Loading the lots…</p>';
    if (pm.tab === 'base') {
      // The same layer list as the other maps: a Layers row that ticks them all, then a checkbox, swatch, name and count each.
      const layer = (k, count, color, label, sw = 'sw-area', unit = '') => `<label><input type="checkbox" data-pm-show="${k}"${pm.on[k] ? ' checked' : ''}><span class="sw ${sw}" style="--c:${color}"></span><span>${label}</span><span class="layer-count">${n(count)}${unit}</span></label>`;
      const sharedLots = [...lots.keys()].filter((k) => k.includes('-'));
      // Empty lots: one row that ticks all three kinds, with ▾ to open the list (like the other maps' layer groups).
      const emptyGroup = () => `<div class="key-group${pm.emptyOpen ? ' open' : ''}"><div class="group-row"><label><input type="checkbox" data-pm-show-group${KINDS.every(([k]) => pm.on[emptyOn(k)]) ? ' checked' : ''}><span class="sw sw-area" style="--c:${KINDS[0][2]}"></span><span>Empty lots</span><span class="layer-count">${n(emptyKind.size)}</span></label><button type="button" class="group-toggle" data-pm-group-toggle aria-expanded="${pm.emptyOpen}" aria-label="${pm.emptyOpen ? 'Hide' : 'Show'} the Empty lots list"><span class="caret" aria-hidden="true">▾</span></button></div><div class="group-list"${pm.emptyOpen ? '' : ' hidden'}>${KINDS.map(([k, label, c]) => layer(emptyOn(k), (info.empty[k] || []).length, c, label)).join('')}</div></div>`;
      return `<p class="pm-note pm-lines"><b>${n(lots.size)} lots</b><br>${n(Math.round(total()))} acres in all<br>Tap a lot to see its details.</p>
<fieldset><label class="all-row key-head"><input type="checkbox" data-pm-show-all aria-label="Select all layers"${Object.values(pm.on).every(Boolean) ? ' checked' : ''}><span>Layers</span></label>${layer('gov', gov.size, GOV_C, 'Government land')}${emptyGroup()}${layer('shared', sharedLots.length, SHARED_C, 'Shared parcel ID', 'sw-line')}${info.unparcelled ? layer('open', info.unparcelled.acres, OPEN_C, 'Land with no parcel', 'sw-area', ' acres') : ''}</fieldset>
${pm.on.open ? `<p class="pm-note pm-sub">Land that isn't part of any parcel, mostly streets and the strips beside them.</p>` : ''}
${pm.on.shared ? `<p class="pm-note pm-sub">Lots that share a parcel ID, like land split by a road or new house lots that don't have their own parcel ID yet.</p>` : ''}
${KINDS.some(([k]) => pm.on[emptyOn(k)]) ? `<p class="pm-note pm-sub">Lots with no building and room to build, at least 15 m wide with a way to the road. Government land and parks don't count.</p>` : ''}`;
    }
    if (isTypo(pm.tab)) {
      // The same layer list as Base: a Layers row that ticks them all, then a checkbox, swatch, name and count for each type.
      const items = pm.order[pm.tab].map((k) => FAMILIES.find(([f]) => f === pm.tab)[1].find(([t]) => t === k));
      const st = shownTypes(), ac = [...st.keys()].reduce((a, pid) => a + (lots.get(pid)?.ac || 0), 0);
      const seen = new Set([...st.keys()].map(typoKey));
      const row = ([k, label, , color]) => `<label><input type="checkbox" data-pm-type="${k}"${pm.types[k] ? ' checked' : ''}><span class="sw sw-area" style="--c:${color}"></span><span>${label}</span><span class="layer-count">${n((info.types[k] || []).length)}</span><span class="pm-drag" data-pm-drag aria-label="Drag to reorder ${label}" title="Drag to reorder">⠿</span></label>`;
      const note = 'How each lot is accessed. A lot that fits more than one type takes the colour highest on the list, drag ⠿ to reorder.';
      return `<p class="pm-note pm-result"><b>${n(seen.size)} lots</b> shown, ${n(Math.round(ac))} acres in all.</p>
<fieldset><label class="all-row key-head"><input type="checkbox" data-pm-type-all aria-label="Select all layers"${items.every(([k]) => pm.types[k]) ? ' checked' : ''}><span>Layers</span></label>${items.map(row).join('')}</fieldset>
<p class="pm-note pm-sub pm-rule">${note} Residential lots up to 2.5 acres only.</p>`;
    }
    // Area and Frontage: the bands as layers (a Layers row that ticks them all, then a row for each), then a bar chart.
    const m = metricKey(), M = METRICS[m], on = pm.bandOn[m], C = M.chart;
    const all = [...lots].filter(([pid]) => typoKey(pid) === pid).map(([, l]) => M.value(l)), shown = [...lots].filter(([pid, l]) => typoKey(pid) === pid && inRange(m, M.value(l))).map(([, l]) => l);
    const counts = M.bands.map(() => 0);
    for (const v of all) counts[bandOf(m, v)] += 1;
    // Bars up to the chart's end (bigger values thin out with no groups), each in its band's colour; no frontage has its own row.
    const bins = Array(C.n).fill(0);
    for (const v of all) if (v > 0 && v < C.n * C.w) bins[Math.floor(v / C.w)] += 1;
    const top = Math.max(...bins), bw = 300 / C.n, dp = C.w < 1 ? 2 : 0;
    const bars = bins.map((c, i) => { const b = bandOf(m, (i + 0.5) * C.w), h = Math.max(c ? 1 : 0, (c / top) * 70);
      return `<rect x="${(i * bw + 0.5).toFixed(1)}" y="${(72 - h).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${h.toFixed(1)}" fill="${M.colors[b]}" opacity="${on.has(b) ? 1 : 0.25}"><title>${(i * C.w).toFixed(dp)} to ${((i + 1) * C.w).toFixed(dp)} ${M.short}: ${n(c)} lots</title></rect>`; }).join('');
    const end = C.n * C.w, ticks = C.ticks.map((v) => `<text x="${(v / end) * 300}" y="86" text-anchor="${v ? (v === end ? 'end' : 'middle') : 'start'}">${v}</text>`).join('');
    const chart = `<svg class="pm-hist" viewBox="0 0 300 90" role="img" aria-label="${C.caption}">${bars}${ticks}</svg><p class="pm-note pm-sub">${C.caption}</p>`;
    const row = (b, i) => `<label><input type="checkbox" data-pm-aband="${i}"${on.has(i) ? ' checked' : ''}><span class="sw sw-area" style="--c:${M.colors[i]}"></span><span>${b.label}</span><span class="layer-count">${n(counts[i])}</span></label>`;
    const modes = pm.tab === 'frontage' ? `<div class="seg-row pm-modes"><span>Measure</span><div class="seg">${[['m', 'Metres'], ['acre', 'Per acre']].map(([v, label]) => `<button type="button" data-pm-mode="${v}" aria-pressed="${pm.frontMode === v}">${label}</button>`).join('')}</div></div>` : '';
    return `${modes}<p class="pm-note pm-result"><b>${n(shown.length)} lots</b> shown${shown.length < all.length ? ` (${Math.round((100 * shown.length) / all.length)}% of all lots)` : ''}, ${n(Math.round(shown.reduce((a, l) => a + l.jac, 0)))} acres in all.</p>
<fieldset><label class="all-row key-head"><input type="checkbox" data-pm-aband-all aria-label="Select all layers"${on.size === M.bands.length ? ' checked' : ''}><span>Layers</span></label>${M.bands.map(row).join('')}</fieldset>
${pm.tab === 'frontage' ? `<div class="feature-legend-row"><span class="pm-line-sw" style="background:${FRONT_LINE}"></span><span>Frontage: the edge that doesn't touch another lot or the water</span></div>` : ''}
<div class="pm-rule">${chart}</div>`;
  }
  // Add up (every tab): a switch, then the picked lots' totals.
  function addUp() {
    if (!lots || pm.tab !== 'base') return ''; // Base tab only
    const on = pm.adding, picked = [...pm.group].map((pid) => lots.get(pid)).filter(Boolean);
    const ac = picked.reduce((a, l) => a + l.ac, 0), fr = picked.reduce((a, l) => a + l.front, 0);
    const touch = window.matchMedia('(pointer: coarse)').matches;
    return `<div class="seg-row pm-addup"><span>Add up lots</span><div class="seg">${[['off', 'Off'], ['on', 'On']].map(([v, label]) => `<button type="button" data-pm-add="${v}" aria-pressed="${(v === 'on') === on}">${label}</button>`).join('')}</div></div>
${on ? `<p class="pm-note pm-lines">${picked.length ? `<b>${n(picked.length)} lot${picked.length === 1 ? '' : 's'}</b><br>${acres(ac)} acres<br>${n(fr)} m of frontage` : `${touch ? 'Tap lots to add them up, tap one again to take it out.' : 'Click lots to add them up, click one again to take it out.'}`}</p>
${picked.length ? '<button type="button" class="reset-btn" data-pm-clear>Clear</button>' : ''}` : ''}`;
  }
  const render = () => {
    if (!el) return;
    el.querySelector('.pm-body').innerHTML = html();
    const all = el.querySelector('[data-pm-show-all]');
    if (all) all.indeterminate = new Set(Object.values(pm.on)).size > 1; // some layers on, like the other maps' Layers box
    const grp = el.querySelector('[data-pm-show-group]');
    if (grp) grp.indeterminate = new Set(KINDS.map(([k]) => pm.on[emptyOn(k)])).size > 1;
    el.querySelector('.pm-add').innerHTML = addUp();
  };
  pm.onChange = render;
  pm.mount = (node) => {
    el = node;
    el.innerHTML = `<div class="pm-search"><input type="search" class="search-box" placeholder="Search an address or PID" aria-label="Search an address or PID" value="${esc(pm.q)}"><div class="pm-results" hidden></div></div><div class="pm-body"></div><div class="pm-add"></div>`;
    render();
    const box = el.querySelector('.pm-search input'), list = el.querySelector('.pm-results');
    const showResults = () => {
      const m = matches(pm.q);
      list.hidden = !pm.q.trim();
      list.innerHTML = m.length ? m.map(([pid, a, b]) => `<button type="button" data-pm-go="${esc(pid)}"><span>${esc(a)}</span><span class="pm-sub">${esc(b)}</span></button>`).join('') : '<p class="pm-note pm-sub">No lot matches that.</p>';
    };
    box.addEventListener('input', () => { pm.q = box.value; showResults(); });
    // Up and down arrows move through the results (the box keeps focus), Enter picks the highlighted one or the first.
    let at = -1;
    const mark = () => list.querySelectorAll('[data-pm-go]').forEach((b, i) => b.classList.toggle('pm-hit', i === at));
    box.addEventListener('input', () => { at = -1; mark(); });
    box.addEventListener('keydown', (e) => {
      const items = list.querySelectorAll('[data-pm-go]');
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length && !list.hidden) {
        e.preventDefault();
        at = e.key === 'ArrowDown' ? Math.min(at + 1, items.length - 1) : Math.max(at - 1, -1);
        mark();
        items[at]?.scrollIntoView({ block: 'nearest' });
      }
      if (e.key === 'Enter') (items[at] || items[0])?.click();
      if (e.key === 'Escape') { list.hidden = true; at = -1; }
    });
    el.addEventListener('click', (e) => {
      const go = e.target.closest('[data-pm-go]');
      if (go) { list.hidden = true; box.blur(); pm.onPick?.(); pm.goTo(go.dataset.pmGo); }
      const add = e.target.closest('[data-pm-add]');
      if (add) { // Off clears the added up lots
        pm.adding = add.dataset.pmAdd === 'on';
        if (!pm.adding) { pm.group.clear(); drawGroup(); }
        render();
      }
      if (e.target.closest('[data-pm-clear]')) { pm.group.clear(); drawGroup(); render(); }
      const mode = e.target.closest('[data-pm-mode]');
      if (mode) { pm.frontMode = mode.dataset.pmMode; draw(); render(); }
      if (e.target.closest('[data-pm-group-toggle]')) { pm.emptyOpen = !pm.emptyOpen; render(); return; }

    });
    // Layers start least common first (Derek 2026-12-11: rare types on top of common ones). Drag a layer's ⠿ handle to reorder: a lot takes the colour of the first type it has in this order.
    el.addEventListener('pointerdown', (e) => {
      const h = e.target.closest('[data-pm-drag]');
      if (!h) return;
      e.preventDefault();
      const row = h.closest('label'), box = row.parentElement;
      row.classList.add('pm-dragging');
      const move = (ev) => {
        const rows = [...box.querySelectorAll('label:has([data-pm-type])')].filter((r) => r !== row);
        const after = rows.find((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
        box.insertBefore(row, after || null);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        row.classList.remove('pm-dragging');
        pm.order[pm.tab] = [...box.querySelectorAll('[data-pm-type]')].map((i) => i.dataset.pmType);
        draw(); render();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    // The handle sits inside the row's label, so a click on it mustn't tick the box.
    el.addEventListener('click', (e) => { if (e.target.closest('[data-pm-drag]')) e.preventDefault(); }, true);
    el.addEventListener('change', (e) => {
      if (e.target.matches('[data-pm-show]')) { pm.on[e.target.dataset.pmShow] = e.target.checked; draw(); render(); return; }
      if (e.target.matches('[data-pm-show-all]')) { for (const k in pm.on) pm.on[k] = e.target.checked; draw(); render(); return; }
      if (e.target.matches('[data-pm-aband]')) { pm.bandOn[metricKey()][e.target.checked ? 'add' : 'delete'](+e.target.dataset.pmAband); draw(); render(); return; }
      if (e.target.matches('[data-pm-aband-all]')) { pm.bandOn[metricKey()] = new Set(e.target.checked ? metric().bands.map((_, i) => i) : []); draw(); render(); return; }
      if (e.target.matches('[data-pm-type]')) { pm.types[e.target.dataset.pmType] = e.target.checked; draw(); render(); return; }
      if (e.target.matches('[data-pm-type-all]')) { for (const [k] of FAMILIES.find(([f]) => f === pm.tab)[1]) pm.types[k] = e.target.checked; draw(); render(); return; }
      if (e.target.matches('[data-pm-show-group]')) { for (const [k] of KINDS) pm.on[emptyOn(k)] = e.target.checked; draw(); render(); return; }
    });
  };
  pm.layers = () => ['pm-fill'];
  // A link to one lot (?pid=): open on it.
  const linked = new URLSearchParams(location.search).get('pid');
  if (linked) load().then(() => pm.goTo(lots.has(linked) ? linked : `${linked}-1`, false)); // a split PID: its biggest part
  return pm;
};
