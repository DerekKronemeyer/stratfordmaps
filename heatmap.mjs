// Heatmap tab of the Walking map (`walkHeatmap` in maps.json), worked out at build time: for a grid over the Town, how
// much of each kind of place is within a 15 minute walk. It runs the browser's own routing (src/static/walkcore.js) in
// Node, so the walks, costs and walking times (hills included) are Navigation's, and match the Address Lookup.
// Scoring (Derek 2026-12-16): every place within the walk adds to a spot's score, closer ones more (1 at the door, 0 at
// 15 minutes); parks weighted by the square root of their acres; bus stops count by route (the nearest stop of each route), trails by
// the km reachable. Each layer is then scaled so 1 is its busiest 5% of town, so ticked layers add up evenly.
// Only where people live is shaded (Derek 2026-12-16: an empty field beside Hamms Lane was shaded; inside Fullerton's
// Creek came out patchy): lots with a building on them, within YARD_M of their buildings (a farm's house and yard, not
// its fields). Parks, fields and woods stay clear. Anywhere else,
// outside the Town, or farther than Navigation's SNAP_MAX from a path or road scores 0.
// Writes heat.bin (one byte per cell per layer, layer after layer, gzipped) and returns its meta for MAP_CONFIG.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import vm from 'node:vm';

const MAX_MIN = 15, CELL_M = 20, YARD_M = 50, TRAIL_CHUNK_M = 50, TOP = 0.95;

export async function walkHeatmap(opt, root) {
  const file = (p) => join(root, 'src', p.replace(/^\//, ''));
  // walkcore.js is a browser script: give it a window and a fetch that reads the site's own files.
  const realFetch = globalThis.fetch;
  globalThis.window = globalThis;
  globalThis.fetch = async (u) => new Response(readFileSync(file(String(u))));
  try {
    vm.runInThisContext(readFileSync(join(root, 'src', 'static', 'walkcore.js'), 'utf8'));
    const core = globalThis.window.WalkCore(opt.route);
    const net = await core.load();
    const mins = await core.edgeMinutes();
    const { F, edges } = net;
    const json = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

    // ---------- The grid over the Town, each cell joined to the nearest piece of network ----------
    const town = json('jobs/housing_streets/town_boundary.geojson');
    const rings = (town.type === 'Polygon' ? [town.coordinates] : town.coordinates).flat();
    const inside = ([x, y]) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
    const all = rings.flat(), west = Math.min(...all.map((c) => c[0])), east = Math.max(...all.map((c) => c[0])), south = Math.min(...all.map((c) => c[1])), north = Math.max(...all.map((c) => c[1]));
    const [x0, y1] = core.toM([west, north]), [x1, y0] = core.toM([east, south]);
    const W = Math.ceil((x1 - x0) / CELL_M), H = Math.ceil((y1 - y0) / CELL_M);
    const CELL_SNAP_M = core.SNAP_MAX;

    // ---------- Where people live: the cells to shade ----------
    const polys = (g) => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []).map((p) => p.map((r) => r.map((c) => core.toM(c))));
    const inPoly = (pt, poly) => { let c = false; for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > pt[1]) !== (r[j][1] > pt[1]) && pt[0] < ((r[j][0] - r[i][0]) * (pt[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
    const edgeDist = (pt, poly) => { let m = Infinity; for (const r of poly) for (let i = 1; i < r.length; i++) { const a = r[i - 1], b = r[i], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); m = Math.min(m, Math.hypot(pt[0] - a[0] - t * dx, pt[1] - a[1] - t * dy)); } return m; };
    const bbox = (poly) => { const xs = poly.flat().map((c) => c[0]), ys = poly.flat().map((c) => c[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
    const centre = (c) => [x0 + (c[1] + 0.5) * CELL_M, y1 - (c[0] + 0.5) * CELL_M];
    const cellsIn = function* ([ax, ay, bx, by]) { // [row, col] of the cells whose middles fall in a box
      for (let r = Math.max(0, Math.floor((y1 - by) / CELL_M)); r <= Math.min(H - 1, Math.floor((y1 - ay) / CELL_M)); r++)
        for (let c = Math.max(0, Math.floor((ax - x0) / CELL_M)); c <= Math.min(W - 1, Math.floor((bx - x0) / CELL_M)); c++) yield [r, c];
    };
    const lived = new Uint8Array(W * H);
    // Buildings: Derek's Building Footprints (homes of 30 m2 or more, as jobs/parcels/build.py) and its other buildings.
    const hd = json('src/static/data/housing-density.json');
    const area = (poly) => Math.abs(poly[0].reduce((a, p, i) => { const q = poly[0][(i + 1) % poly[0].length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    const buildings = [...hd.layers.flatMap((l) => l.features.flatMap((f) => polys(f.geometry)).filter((p) => area(p) >= 30)),
      ...(hd.dataOnly || []).filter((l) => l.name === 'Commercial/Industrial/Institutional Buildings').flatMap((l) => l.features.flatMap((f) => polys(f.geometry)))];
    // A building belongs to each lot holding its middle or a point halfway from its middle to one of its corners, so
    // both lots of a semi-detached outline drawn across the line get it.
    const lots = json('src/static/data/housing-density-parcels.json').parcels.flatMap(([, , g]) => polys(g).map((p) => ({ p, box: bbox(p), b: [] })));
    const lotAt = new Map();
    lots.forEach((L, i) => { for (const [r, c] of cellsIn(L.box)) { const k = r * W + c; if (!lotAt.has(k)) lotAt.set(k, []); lotAt.get(k).push(i); } });
    for (const b of buildings) {
      const ring = b[0], mid = ring.slice(1).reduce((a, q) => [a[0] + q[0] / (ring.length - 1), a[1] + q[1] / (ring.length - 1)], [0, 0]);
      const probes = [mid, ...ring.slice(1).map((q) => [(mid[0] + q[0]) / 2, (mid[1] + q[1]) / 2])];
      const near = new Set(probes.flatMap((pt) => lotAt.get(Math.floor((y1 - pt[1]) / CELL_M) * W + Math.floor((pt[0] - x0) / CELL_M)) || []));
      for (const i of near) if (probes.some((pt) => inPoly(pt, lots[i].p))) lots[i].b.push(b);
    }
    for (const L of lots) {
      if (!L.b.length) continue;
      for (const [r, c] of cellsIn(L.box)) {
        const pt = centre([r, c]);
        if (inPoly(pt, L.p) && L.b.some((b) => inPoly(pt, b) || edgeDist(pt, b) <= YARD_M)) lived[r * W + c] = 1;
      }
    }
    // Segments a cell may join, bucketed: as snap(), never the middle of a road crossing, the TCH or a low-tide route.
    const B = 100, buckets = new Map(), bkey = (i, j) => i * 100000 + j;
    edges.forEach((e, k) => {
      if (e.flags & F.nogo || e.flags & F.cross || (e.flags & F.lowtide && !core.on.lowtide)) return;
      const total = e.pts.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - e.pts[i - 1][0], q[1] - e.pts[i - 1][1]) : 0), 0) || 1;
      let along = 0;
      for (let i = 1; i < e.pts.length; i++) {
        const a = e.pts[i - 1], b = e.pts[i], seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let bi = Math.floor((Math.min(a[0], b[0]) - CELL_SNAP_M) / B); bi <= Math.floor((Math.max(a[0], b[0]) + CELL_SNAP_M) / B); bi++)
          for (let bj = Math.floor((Math.min(a[1], b[1]) - CELL_SNAP_M) / B); bj <= Math.floor((Math.max(a[1], b[1]) + CELL_SNAP_M) / B); bj++) {
            const key = bkey(bi, bj);
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push([k, a, b, along / total, seg / total]);
          }
        along += seg;
      }
    });
    const cellK = new Int32Array(W * H).fill(-1), cellF = new Float32Array(W * H), cellD = new Float32Array(W * H);
    const byEdge = new Map(); // edge -> its cells
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const p = [x0 + (c + 0.5) * CELL_M, y1 - (r + 0.5) * CELL_M];
      if (!lived[r * W + c] || !inside(core.toLL(p))) continue;
      let best = null;
      for (const [k, a, b, f0, df] of buckets.get(bkey(Math.floor(p[0] / B), Math.floor(p[1] / B))) || []) {
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
        const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
        if (d <= CELL_SNAP_M && (!best || d < best[2])) best = [k, f0 + t * df, d];
      }
      if (!best) continue;
      const i = r * W + c;
      [cellK[i], cellF[i], cellD[i]] = best;
      if (!byEdge.has(best[0])) byEdge.set(best[0], []);
      byEdge.get(best[0]).push(i);
    }

    // Closeness (1 at the place, 0 at MAX_MIN) of every cell to the nearest of some places, added to raw x weight.
    const walkMin = (m) => (m / 1000 / core.PACE) * 60;
    const best = new Float32Array(W * H);
    function add(raw, spots, weight = 1) {
      if (!spots.length) return;
      const { min0, min1 } = core.around(spots, MAX_MIN, mins);
      const t = (n) => Math.min(min0[n], min1[n]);
      const touched = [];
      for (const [k, cells] of byEdge) {
        const e = edges[k], ta = t(e.a), tb = t(e.b), same = spots.filter((s) => s.k === k);
        if (ta === Infinity && tb === Infinity && !same.length) continue;
        for (const i of cells) {
          const f = cellF[i];
          // the walker goes cell -> a (backward over f) or cell -> b (forward over 1 - f), or straight along to a place on this piece
          let m = Math.min(ta + mins[2 * k + 1] * f, tb + mins[2 * k] * (1 - f));
          for (const s of same) m = Math.min(m, walkMin(s.d) + mins[2 * k + (s.frac < f ? 1 : 0)] * Math.abs(f - s.frac));
          m += walkMin(cellD[i]);
          if (m < MAX_MIN) { best[i] = 1 - m / MAX_MIN; touched.push(i); }
        }
      }
      for (const i of touched) { raw[i] += weight * best[i]; best[i] = 0; }
    }
    // Parks: each park (all outlines sharing its name) once, weighted by the square root of its acres: size counts, with
    // less for each extra acre, so three tiny parks don't outweigh living beside Fullerton's Creek (Derek 2026-12-16).
    const parkGroups = () => {
      const g = new Map();
      for (const p of parks) { if (!g.has(p.name)) g.set(p.name, { s: [], acres: new Map() }); g.get(p.name).s.push(...p.s); g.get(p.name).acres.set(p.park, p.acres); }
      return [...g.values()].map((x) => ({ s: x.s, w: Math.sqrt([...x.acres.values()].reduce((a, b) => a + b, 0)) }));
    };
    const group = (list, key) => { const g = new Map(); for (const p of list) for (const n of [].concat(key(p))) { if (!g.has(n)) g.set(n, []); g.get(n).push(...p.s); } return [...g.values()]; };

    // ---------- The places ----------
    const parksMap = json('src/static/data/parks.json'), lookup = json('src/static/data/lookup.json');
    const { bus, parks, playgrounds } = core.places(parksMap, lookup.busStops);
    const resources = json('src/static/data/community-resources.json').layers.filter((l) => !opt.skipResources.includes(l.name))
      .flatMap((l) => l.features).filter((f) => f.geometry?.type === 'Point')
      .map((f) => core.snap({ lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] })).filter((s) => s && s.d <= core.SNAP_MAX);
    const trailEdge = (e) => e.flags & F.infra && !(e.flags & (F.sidewalk | F.cross | F.busy)) && !(e.flags & F.lowtide && !core.on.lowtide);
    // Trails: the trail network in pieces of about TRAIL_CHUNK_M, each counting its km.
    const trailBits = [];
    edges.forEach((e, k) => {
      if (!trailEdge(e)) return;
      const n = Math.max(1, Math.round(e.len / TRAIL_CHUNK_M));
      for (let i = 0; i < n; i++) trailBits.push({ s: [{ k, frac: (i + 0.5) / n, d: 0, cross: -1 }], km: e.len / n / 1000 });
    });

    // ---------- Scores ----------
    const layers = [
      ['parks', null],
      ['playgrounds', () => playgrounds.map((p) => p.s)],
      ['bus', () => group(bus, (b) => b.routes)],
      ['resources', () => resources],
      ['trails', null],
    ];
    const out = new Uint8Array(W * H * layers.length), info = {};
    layers.forEach(([key, groups], li) => {
      const raw = new Float32Array(W * H);
      if (key === 'parks') for (const g of parkGroups()) add(raw, g.s, g.w);
      else if (key === 'trails') for (const b of trailBits) add(raw, b.s, b.km);
      else if (key === 'resources') for (const s of groups()) add(raw, s);
      else for (const s of groups()) add(raw, s);
      const vals = [...raw].filter((v) => v > 0).sort((a, b) => a - b), top = vals[Math.floor(vals.length * TOP)] || 1;
      for (let i = 0; i < raw.length; i++) out[li * W * H + i] = raw[i] > 0 ? Math.max(1, Math.round(Math.min(1, raw[i] / top) * 255)) : 0;
      info[key] = { cells: vals.length, top: +top.toFixed(2) };
    });
    const [wl, nl] = core.toLL([x0, y1]), [el, sl] = core.toLL([x0 + W * CELL_M, y1 - H * CELL_M]);
    return {
      bin: gzipSync(out),
      meta: { size: [W, H], layers: layers.map(([k]) => k), coordinates: [[wl, nl], [el, nl], [el, sl], [wl, sl]] },
      info: { ...info, places: { parks: new Set(parks.map((p) => p.name)).size, playgrounds: playgrounds.length, routes: new Set(bus.flatMap((b) => b.routes)).size, resources: resources.length, trailKm: +trailBits.reduce((a, b) => a + b.km, 0).toFixed(1) } },
    };
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.window;
  }
}
// gunzipSync kept for a quick check from the command line: node heatmap.mjs
if (import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, '/').split('/').pop())) {
  const maps = JSON.parse(readFileSync('src/maps.json', 'utf8')).maps, m = maps.find((x) => x.slug === 'walking');
  const t = Date.now(), r = await walkHeatmap({ route: m.route, skipResources: ['EV Chargers'] }, '.');
  console.log(`${((Date.now() - t) / 1000).toFixed(1)} s`, r.meta.size, `${(r.bin.length / 1024).toFixed(0)} KB`, JSON.stringify(r.info), gunzipSync(r.bin).length);
}
