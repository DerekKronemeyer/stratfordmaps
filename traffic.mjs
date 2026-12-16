// Streets map Traffic layer (`streetsTraffic` in maps.json), worked out at build time (Derek 2026-12-16): how busy each
// street is, roughly. Every household (Housing Density's buildings and their homes) drives to each way out of town
// (the bridge, Bunbury Road, TCH east, Georgetown Road east) and to the TCH / Kinlock / Jubilee intersection for trips
// in town, by the quickest way (src/static/trafficcore.js, the same routing as Housing Density's Traffic tab). Each
// way out counts by its traffic count (the latest Province count on that road nearest the town line, from the Roads
// layer's "Traffic volume"); the in-town trip counts like an average way out. Assumes everyone drives the quickest way
// and ignores other trips in town, so it's a picture of which streets carry the most, not a count.
// Returns a layer in the site's data format, coloured street by street, to add to the Streets map.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const M_LNG = 111320 * Math.cos((46.22 * Math.PI) / 180), M_LAT = 111320;

export function streetsTraffic(opt, streetsData, root) {
  const json = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
  const sandbox = { window: {}, Math, Map, Set, Float64Array, Int32Array, Number, Infinity, Array, Object };
  vm.runInNewContext(readFileSync(join(root, 'src', 'static', 'trafficcore.js'), 'utf8'), sandbox);
  const TrafficCore = sandbox.window.TrafficCore;

  // Buildings as Housing Density's map draws them: each outline's centre (mapgl.js centroid), its Street and Units.
  const centroid = (ring) => {
    const [ox, oy] = ring[0];
    let a = 0, x = 0, y = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0] - ox, yi = ring[i][1] - oy, xj = ring[j][0] - ox, yj = ring[j][1] - oy, k = xj * yi - xi * yj;
      a += k; x += (xj + xi) * k; y += (yj + yi) * k;
    }
    return a ? [ox + x / (3 * a), oy + y / (3 * a)] : ring[0];
  };
  const pts = json('src/static/data/housing-density.json').layers.flatMap((l) => l.features).map((f) => {
    const g = f.geometry, c = g.type === 'Point' ? g.coordinates : g.type === 'Polygon' ? centroid(g.coordinates[0]) : g.type === 'MultiPolygon' ? centroid(g.coordinates[0][0]) : null;
    return c && { c, street: f.properties.Street || '', units: Number(f.properties.Units) || 1 };
  }).filter(Boolean);
  const raw = json('src/static/data/housing-density-streets.json');
  const net = TrafficCore(raw, pts);

  // Each way out's count: the Roads line of that name nearest the spot, its "Traffic volume".
  const roads = [...streetsData.layers, ...(streetsData.dataOnly || [])].find((l) => l.name === 'Roads').features;
  const segDist = (p, a, b) => { const ax = a[0] * M_LNG, ay = a[1] * M_LAT, bx = b[0] * M_LNG, by = b[1] * M_LAT, px = p[0] * M_LNG, py = p[1] * M_LAT, dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
  const countAt = (road, at) => {
    let best = null;
    for (const f of roads) {
      if (f.properties.name !== road || !Number(f.properties['Traffic volume'])) continue;
      const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
      const d = Math.min(...lines.flatMap((l) => l.slice(1).map((q, i) => segDist(at, l[i], q))));
      if (!best || d < best.d) best = { d, v: Number(f.properties['Traffic volume']) };
    }
    if (!best) throw new Error(`streetsTraffic: no traffic count on ${road}`);
    return best.v;
  };
  const exits = opt.exits.map((x) => ({ ...x, count: countAt(x.road, x.at) }));
  const avg = exits.reduce((a, x) => a + x.count, 0) / exits.length;
  const trips = [...exits, { ...opt.inTown, count: avg }];

  // Add up every trip, each weighted by its count (as a share of the average way out).
  const total = new Float64Array(net.arcs.length);
  for (const t of trips) {
    const hook = net.hookAt(t.at), { flow, side } = net.trips(hook, net.buildings), w = t.count / avg;
    for (let i = 0; i < flow.length; i++) total[i] += w * flow[i];
    total[hook.arc] += w * (side.a + side.b);
  }

  // Colours: Housing Density's traffic colours and scale (TrafficCore.RAMP / level), street by street, a line for each
  // run of one street at one colour.
  const max = Math.max(...total), lvl = (v) => sandbox.window.TrafficCore.level(v, max);
  const RAMP = sandbox.window.TrafficCore.RAMP, GREY = '#9e9e9e';
  const features = [], key = (c) => `${Math.round(c[0] * 1e5)},${Math.round(c[1] * 1e5)}`;
  const arcAt = new Map(net.arcs.map((a, i) => [`${key(net.nodes[a.a])}|${key(net.nodes[a.b])}`, i]));
  for (const [ni, cs] of raw.edges) {
    let run = null;
    const flush = () => { if (run && run.coords.length > 1) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: run.coords }, properties: { name: raw.names[ni] || 'Link', _color: run.l < 0 ? GREY : RAMP[run.l], _weight: run.l < 0 ? 2 : 3 + run.l } }); run = null; };
    for (let i = 1; i < cs.length; i++) {
      const id = arcAt.get(`${key(cs[i - 1])}|${key(cs[i])}`) ?? arcAt.get(`${key(cs[i])}|${key(cs[i - 1])}`);
      if (id == null) continue;
      const l = total[id] > 0 ? lvl(total[id]) : -1;
      if (!run || run.l !== l) { flush(); run = { l, coords: [cs[i - 1]] }; }
      run.coords.push(cs[i]);
    }
    flush();
  }
  return {
    layer: { key: opt.key || 'traffic', name: opt.name || 'Traffic', color: RAMP[4], weight: 4, opacity: 1, fillColor: null, fillOpacity: 0.3, iconClass: null, iconUrl: null, show: false, showLabel: false, fields: ['name'], features: features.filter((f) => f.properties.name !== 'Link') },
    info: { trips: trips.map((t) => `${t.name} ${Math.round(t.count)}`), features: features.length },
  };
}

if (import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, '/').split('/').pop())) {
  const m = JSON.parse(readFileSync('src/maps.json', 'utf8')).maps.find((x) => x.streetsTraffic);
  const t = Date.now(), r = streetsTraffic(m.streetsTraffic, JSON.parse(readFileSync('src/static/data/streets.json', 'utf8')), '.');
  console.log(`${Date.now() - t} ms`, JSON.stringify(r.info), r.layer.features.length);
}
