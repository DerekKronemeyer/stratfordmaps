// Best Walks (`bestWalks` in maps.json, the Walking map), worked out at build time for each Best Walks pin:
// its route is the route segments whose hidden _best_walks field names the pin ("; " between walks, as a segment can be
// on several). Gives the walk's length, time and elevation, which mapgl.js shows in the pin's popup.
// Length: the shortest walk that covers every segment and comes back to where it started (a loop counts once, an
// out-and-back twice, a web whatever doubling back it needs). Loose ends near the pin join through it (a parking lot).
// Time: 5 km/h. Elevation: from the Trace Water ground model the Navigation tab uses (src/static/flow/2m).
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const KX = 111320 * Math.cos(46.22 * Math.PI / 180), KY = 110574; // metres per degree around Stratford
const TOL = 5, PIN_JOIN = 75, KMH = 5; // TOL: hand-drawn trail ends can land a few metres from the trail they meet
const dist = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);
const len = (line) => line.slice(1).reduce((n, c, i) => n + dist(line[i], c), 0);

// Ground height (m) at [lng, lat], or null outside the model. Same grid and tiles as route.js heights().
const elevation = (dir) => {
  if (!existsSync(join(dir, 'meta.json'))) return () => null;
  const g = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')), have = new Set(g.tiles), tiles = new Map(), R = 6378137;
  return ([lng, lat]) => {
    const x = (lng * Math.PI * R) / 180, y = R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
    const r = Math.floor((g.y0 - y) / g.cell), c = Math.floor((x - g.x0) / g.cell), n = `${Math.floor(r / g.tile)}_${Math.floor(c / g.tile)}`;
    if (!have.has(n)) return null;
    if (!tiles.has(n)) { const b = gunzipSync(readFileSync(join(dir, 'z', `${n}.bin`))); tiles.set(n, new Int16Array(b.buffer, b.byteOffset, b.length / 2)); }
    const v = tiles.get(n)[((r % g.tile) >> 3) * (g.tile >> 3) + ((c % g.tile) >> 3)];
    return v === -32768 ? null : v / 10;
  };
};

// Heights every 10 m along a line, softened like route.js (the model steps every 16 m).
const profile = (line, height) => {
  const pts = [];
  for (let i = 1; i < line.length; i++) {
    const d = dist(line[i - 1], line[i]), n = Math.max(1, Math.ceil(d / 10));
    for (let k = i === 1 ? 0 : 1; k <= n; k++) pts.push([line[i - 1][0] + (k / n) * (line[i][0] - line[i - 1][0]), line[i - 1][1] + (k / n) * (line[i][1] - line[i - 1][1])]);
  }
  const z = pts.map(height);
  for (let i = 0; i < z.length; i++) if (z[i] == null) z[i] = z[i - 1] ?? z.find((v) => v != null) ?? null;
  if (z[0] == null) return null;
  return z.map((_, i) => (z[Math.max(0, i - 1)] + z[i] + z[Math.min(z.length - 1, i + 1)]) / 3);
};
// Total up plus down along a profile, counted in 1 m steps so flat ground doesn't add up noise. The same either way along.
const variation = (zs) => {
  let ref = zs[0], v = 0;
  for (const z of zs) if (Math.abs(z - ref) >= 1) { v += Math.abs(z - ref); ref = z; }
  return v;
};

export function walkStats(lines, pin, height) {
  // A segment that ends partway along another is a junction: cut the other one there.
  const ends = lines.flatMap((l) => [l[0], l[l.length - 1]]);
  const pieces = lines.flatMap((l) => {
    const out = [];
    let from = 0;
    for (let i = 1; i < l.length - 1; i++) if (ends.some((e) => dist(e, l[i]) < TOL)) { out.push(l.slice(from, i + 1)); from = i; }
    return [...out, l.slice(from)];
  });
  const nodes = [], node = (c) => { let i = nodes.findIndex((n) => dist(n, c) < TOL); if (i < 0) i = nodes.push(c) - 1; return i; };
  const edges = pieces.map((l) => ({ a: node(l[0]), b: node(l[l.length - 1]), w: len(l), line: l }))
    .filter((e) => e.a !== e.b || e.w > 2 * TOL); // a bend within TOL of the line's own end cuts off a stub that starts and ends at one point: not a loop (Robert Cotton Park, 2026-12-16)
  if (pin) {
    const loose = nodes.map((_, i) => i).filter((i) => edges.filter((e) => e.a === i || e.b === i).length === 1 && dist(nodes[i], pin) < PIN_JOIN);
    if (loose.length) { const p = nodes.push(pin) - 1; for (const i of loose) edges.push({ a: p, b: i, w: dist(pin, nodes[i]), line: [pin, nodes[i]] }); }
  }
  for (const e of edges) { e.z = profile(e.line, height); e.v = e.z ? variation(e.z) : 0; e.times = 1; }
  const total = edges.reduce((n, e) => n + e.w, 0);
  // Shortest paths over the walk's own segments (Dijkstra), remembering the way back.
  const from = (s) => {
    const d = nodes.map(() => Infinity), via = nodes.map(() => null), done = new Set();
    d[s] = 0;
    while (done.size < nodes.length) {
      let u = -1;
      for (let i = 0; i < nodes.length; i++) if (!done.has(i) && (u < 0 || d[i] < d[u])) u = i;
      if (d[u] === Infinity) break;
      done.add(u);
      for (const e of edges) for (const [x, y] of [[e.a, e.b], [e.b, e.a]]) if (x === u && d[u] + e.w < d[y]) { d[y] = d[u] + e.w; via[y] = e; }
    }
    return { d, via };
  };
  const zs = edges.flatMap((e) => e.z || []);
  const low = zs.length ? Math.round(Math.min(...zs)) : null, high = zs.length ? Math.round(Math.max(...zs)) : null;
  if (from(0).d.some((x) => x === Infinity)) return { total, roundTrip: null, climb: null, low, high }; // pieces that don't join up
  // Every junction with an odd number of segments means walking something twice: pair them up as cheaply as possible.
  const deg = nodes.map(() => 0);
  for (const e of edges) { deg[e.a]++; deg[e.b]++; }
  const odd = nodes.map((_, i) => i).filter((i) => deg[i] % 2);
  const sp = odd.map((o) => from(o)), memo = new Map(), FULL = (1 << odd.length) - 1;
  const pair = (mask) => { // [cost, pairs] for the odd junctions not yet in mask
    if (mask === FULL) return [0, []];
    if (memo.has(mask)) return memo.get(mask);
    let i = 0;
    while (mask & (1 << i)) i++;
    let best = [Infinity, []];
    for (let j = i + 1; j < odd.length; j++) {
      if (mask & (1 << j)) continue;
      const [c, ps] = pair(mask | (1 << i) | (1 << j));
      if (sp[i].d[odd[j]] + c < best[0]) best = [sp[i].d[odd[j]] + c, [[i, j], ...ps]];
    }
    memo.set(mask, best);
    return best;
  };
  const [extra, pairs] = odd.length <= 20 ? pair(0) : [0, []];
  for (const [i, j] of pairs) for (let n = odd[j]; n !== odd[i];) { const e = sp[i].via[n]; e.times++; n = e.a === n ? e.b : e.a; } // the doubled paths
  // A round trip ends where it began, so it climbs exactly as much as it descends: half of all the ups and downs.
  const climb = Math.round(edges.reduce((n, e) => n + e.v * e.times, 0) / 2);
  return { total, roundTrip: total + extra, climb, low, high };
}

// { pin name: { km, minutes, climb, low, high } } for a map's data, or null.
export function bestWalkStats(data, opt, flowDir) {
  if (!opt) return null;
  const height = elevation(flowDir), segs = data.layers.filter((l) => l.name === opt.routes).flatMap((l) => l.features), out = {};
  for (const pin of data.layers.filter((l) => l.name === opt.pins).flatMap((l) => l.features)) {
    const name = pin.properties.name;
    const lines = segs.filter((f) => String(f.properties._best_walks || '').split('; ').includes(name))
      .flatMap((f) => (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates))
      .filter((l) => l.length > 1); // an empty or one-point line (a slip in uMap) must not stop the site build
    if (!lines.length) continue;
    const s = walkStats(lines, pin.geometry.coordinates, height), m = s.roundTrip ?? s.total;
    out[name] = { km: +(m / 1000).toFixed(1), roundTrip: s.roundTrip != null, minutes: Math.max(5, Math.round(m / 1000 / KMH * 60 / 5) * 5), climb: s.climb, low: s.low, high: s.high };
  }
  return out;
}
