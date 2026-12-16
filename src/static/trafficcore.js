// Driving trips over Stratford's streets: the street network (housing-density-streets.json, jobs/housing_streets/build.py),
// each home joined to its street, and how many households pass along each street on their way to one spot. Shared by
// Housing Density's Traffic tab (streets.js, a spot you click) and the Streets map's Traffic layer (traffic.mjs at build
// time: the ways out of town and the TCH / Kinlock / Jubilee intersection), so both send trips the same way.
// Trips take the quickest way, judged by road type: a metre of main road counts as less than a metre of side street
// (TYPE_COST), the way a driver picks the faster road (Derek 2026-12-16; was plain shortest distance).
window.TrafficCore = function (raw, points) {
  const TYPE_COST = { Highway: 0.55, Arterial: 0.7, Commercial: 0.9, Residential: 1, Private: 1.2, '': 1 };
  const M_LAT = 111320, M_LNG = 111320 * Math.cos((46.22 * Math.PI) / 180);
  const dist = (a, b) => Math.hypot((a[0] - b[0]) * M_LNG, (a[1] - b[1]) * M_LAT);
  const key = (c) => `${Math.round(c[0] * 1e5)},${Math.round(c[1] * 1e5)}`; // ~1 m: the same junction
  // Nearest point on segment a-b to p: [point, distance from a along the segment, distance from p]
  function project(p, a, b) {
    const ax = a[0] * M_LNG, ay = a[1] * M_LAT, bx = b[0] * M_LNG, by = b[1] * M_LAT, px = p[0] * M_LNG, py = p[1] * M_LAT;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
    const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return [q, t * Math.sqrt(L2), Math.hypot(px - (ax + dx * t), py - (ay + dy * t))];
  }

  // ---------- The network: junction points (nodes) joined by short pieces (arcs), each on a named street ----------
  const nodeOf = new Map(), nodes = [], arcs = [], adj = [];
  const node = (c) => {
    const k = key(c);
    if (!nodeOf.has(k)) { nodeOf.set(k, nodes.length); nodes.push(c); adj.push([]); }
    return nodeOf.get(k);
  };
  for (const [ni, cs, ti] of raw.edges) {
    const type = (raw.types || [])[ti] || '', per = TYPE_COST[type] ?? 1;
    for (let i = 1; i < cs.length; i++) {
      const a = node(cs[i - 1]), b = node(cs[i]);
      if (a === b) continue;
      const id = arcs.length, len = dist(cs[i - 1], cs[i]);
      arcs.push({ a, b, name: raw.names[ni], type, len, per });
      adj[a].push(id); adj[b].push(id);
    }
  }
  // The main connected network (a few private bits stand alone): buildings and destinations attach to it.
  const comp = new Int32Array(nodes.length).fill(-1);
  let best = 0, bestSize = 0;
  for (let s = 0, c = 0; s < nodes.length; s++) {
    if (comp[s] >= 0) continue;
    let size = 0;
    const stack = [s];
    comp[s] = c;
    while (stack.length) {
      const x = stack.pop(); size++;
      for (const id of adj[x]) { const y = arcs[id].a === x ? arcs[id].b : arcs[id].a; if (comp[y] < 0) { comp[y] = c; stack.push(y); } }
    }
    if (size > bestSize) { bestSize = size; best = c; }
    c++;
  }
  const mainArcs = arcs.map((_, i) => i).filter((i) => comp[arcs[i].a] === best);
  const byName = new Map();
  const lengthOf = new Map();
  for (const i of mainArcs) {
    const n = arcs[i].name;
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(i);
  }
  for (const arc of arcs) lengthOf.set(arc.name, (lengthOf.get(arc.name) || 0) + arc.len);
  // A grid of arcs for quick "nearest street" lookups.
  const CELL = 0.002, grid = new Map();
  const cellKey = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  for (const i of mainArcs) {
    const p = nodes[arcs[i].a], q = nodes[arcs[i].b];
    const ks = new Set([cellKey(p[0], p[1]), cellKey(q[0], q[1]), cellKey((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)]);
    for (const k of ks) { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); }
  }
  const nearArcs = (c) => {
    const out = [];
    const cx = Math.floor(c[0] / CELL), cy = Math.floor(c[1] / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) out.push(...(grid.get(`${cx + dx},${cy + dy}`) || []));
    return out;
  };
  const closest = (c, ids) => {
    let bestArc = null;
    for (const i of ids) {
      const [q, along, d] = project(c, nodes[arcs[i].a], nodes[arcs[i].b]);
      if (!bestArc || d < bestArc.d) bestArc = { arc: i, at: q, along, d };
    }
    return bestArc;
  };
  const hookAt = (c) => closest(c, nearArcs(c)) || closest(c, mainArcs);
  // Each building ({ c: [lng, lat], street, units, ... }) hangs off the nearest point on its own street (else the nearest street).
  for (const b of points) {
    const own = b.street && byName.get(b.street);
    b.hook = (own && closest(b.c, own)) || hookAt(b.c);
  }

  // ---------- Trips: every listed household drives the quickest way to one spot ----------
  // dest: a hook ({ arc, at, along }). Returns flow (households per arc) and side (households reaching the spot from
  // each end of its own piece of street, a and b).
  function trips(dest, list) {
    const d = dest, A = arcs[d.arc];
    // Quickest costs from the destination to every junction (Dijkstra with a small binary heap).
    const D = new Float64Array(nodes.length).fill(Infinity), via = new Int32Array(nodes.length).fill(-1);
    const heap = [];
    const push = (n, v) => { heap.push([v, n]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    D[A.a] = d.along * A.per; D[A.b] = (A.len - d.along) * A.per; via[A.a] = via[A.b] = -2; // -2: next stop is the destination itself
    push(A.a, D[A.a]); push(A.b, D[A.b]);
    while (heap.length) {
      const [v, n] = pop();
      if (v > D[n]) continue;
      for (const id of adj[n]) {
        const arc = arcs[id], m = arc.a === n ? arc.b : arc.a, nv = v + arc.len * arc.per;
        if (nv < D[m]) { D[m] = nv; via[m] = id; push(m, nv); }
      }
    }
    // Each building's households join its street at its hook, leave by the quicker end of that piece of street, then
    // follow the tree to the destination.
    const flow = new Float64Array(arcs.length), load = new Float64Array(nodes.length);
    const side = { a: 0, b: 0 };
    for (const b of list) {
      const t = b.units, h = b.hook, H = arcs[h.arc];
      if (h.arc === d.arc) { side[h.along < d.along ? 'a' : 'b'] += t; continue; }
      const viaA = D[H.a] + h.along * H.per, viaB = D[H.b] + (H.len - h.along) * H.per;
      if (!Number.isFinite(Math.min(viaA, viaB))) continue;
      flow[h.arc] += t;
      load[viaA <= viaB ? H.a : H.b] += t;
    }
    const order = [...nodes.keys()].filter((n) => Number.isFinite(D[n])).sort((x, y) => D[y] - D[x]);
    for (const n of order) {
      if (!load[n]) continue;
      if (via[n] === -2) { side[n === A.a ? 'a' : 'b'] += load[n]; continue; }
      if (via[n] < 0) continue;
      const arc = arcs[via[n]], m = arc.a === n ? arc.b : arc.a;
      flow[via[n]] += load[n];
      load[m] += load[n];
    }
    return { flow, side };
  }

  return { nodes, arcs, adj, mainArcs, byName, lengthOf, nearArcs, closest, hookAt, buildings: points, town: raw.town, trips };
};
// Traffic colours (YlOrRd, like Housing Density's buildings) and the colour class of t households out of a busiest max:
// a softened square-root scale (power 0.35, Derek's pick), so busy roads stay distinct (1,000 vs 4,000 households look
// different, which a log scale squeezed together) while quiet streets still read lighter than busier ones.
window.TrafficCore.RAMP = ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#f03b20', '#bd0026'];
window.TrafficCore.frac = (t, max) => Math.pow(t / max, 0.35);
window.TrafficCore.level = (t, max) => Math.min(window.TrafficCore.RAMP.length - 1, Math.floor(window.TrafficCore.frac(t, max) * window.TrafficCore.RAMP.length));
