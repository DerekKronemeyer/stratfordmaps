// Walking routes without a map: the network, its costs, snapping a point to it and Dijkstra. Shared by Navigation
// (route.js, Walking map), the Address Lookup's nearest bus stop, park and playground (lookup.js) and the Walking map's
// Heatmap (worked out at build time by heatmap.mjs), so all of them give the same walks.
// Biking Navigation uses it too: `mode: "bike"` in the map's `route` (maps.json) swaps in the bike speed, choices and costs,
// and its network comes from jobs/biking_network/build.py in the same format.
// The network is built by jobs/walking_network/build.py into /static/data/walking-network.json.
window.WalkCore = function (opt) {
  const LAT0 = 46.22, KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KY = 110574;
  const toM = ([lng, lat]) => [lng * KX, lat * KY];
  const toLL = ([x, y]) => [x / KX, y / KY];
  const BIKE = opt.mode === 'bike';
  const PACE = BIKE ? 16 : 4.8; // km/h on the flat
  const NEVER = 1000; // cost per metre of a piece that breaks a "Never" rule: only used when there is no other way
  const SNAP_MAX = 150; // a tap farther than this from the network is outside the area

  // Preferences: key, label, choices [value, label], default.
  const CHOICES = [['any', 'Any'], ['prefer', 'Prefer'], ['only', 'Only']];
  const PREFS = [
    // Each row names what you want; Any = don't mind, Prefer = worth a reasonable detour, Only = a strict rule (Derek, 2026-11-22).
    // The key is also the share-link parameter (?quiet=only&paths=any).
    { key: 'quiet', rule: 'busy', label: 'Quiet streets', choices: CHOICES, def: 'prefer' },
    { key: 'paths', rule: 'infra', label: BIKE ? 'Bike routes' : 'Sidewalks and trails', choices: CHOICES, def: 'prefer' },
  ];
  // Tick boxes (Derek 2026-11-27), both off by default. The key is also the share-link parameter (?lowtide=1).
  // Low-tide routes off: never used. Private roads off: each metre counts PRIVATE_OFF times, so a trip only uses them to
  // get on or off a start or end point that's on one.
  const TOGGLES = [
    { key: 'lowtide', label: 'Low-tide routes' },
    { key: 'private', label: 'Private roads' },
    { key: 'avoidhighway', label: 'Avoid highway', def: true, bike: true }, // on unless unticked (?avoidhighway=0)
  ].filter((t) => (BIKE ? t.key !== 'lowtide' : !t.bike)); // the biking network has no low-tide routes
  const PRIVATE_OFF = 50; // strong enough that a private shortcut never beats a public detour (10 let a 144 m shortcut through)
  const on = Object.fromEntries(TOGGLES.map((t) => [t.key, !!t.def]));
  const pref = Object.fromEntries(PREFS.map((p) => [p.key, p.def]));
  const level = (rule) => pref[PREFS.find((p) => p.rule === rule).key]; // 'any' | 'prefer' | 'only' for busy / infra / cross
  // How much longer a piece "feels" under Prefer (multiplies its length), and the extra metres for an unmarked road crossing.
  // Prefer weights (Derek 2026-11-23): sidewalks and trails 1x, a street with no sidewalk 1.5x, a busy street (on or beside)
  // 1.5x, so both settings weigh the same. They add up: walking on a quiet street with no sidewalk beside a busy one = 2x.
  // By bike: a quiet street is fine to ride (1.25x), riding in busy traffic isn't (+1x, so 2.25x on a busy street).
  const AVOID = BIKE ? { busy: 2, infra: 1.25 } : { busy: 1.5, infra: 1.5 };
  const TCH_PREFER = 2.5; // walking beside the TCH counts 2.5x on Quiet streets = Prefer, 1x above the other busy streets: it's far busier (Derek 2026-11-23)
  const isTch = (e) => net.highways.has(e.name || ''); // roads of Type Highway (from the network build)
  // Crossing costs (Derek 2026-11-23): on a walking route you drew (crosswalks, the underpass) free; a quiet street +25 m
  // (Derek 2026-11-25, was 5: neighbours on Mason Road were sent over to the sidewalk and back; with Prefer you now stay
  // on your side for up to ~150 m); a busy street at a pin or where a path meets it +100 m; across the middle of a busy
  // intersection +250 m; the TCH only on a drawn route.
  const CROSS_QUIET_M = 25;
  const CROSS_SERVICE_M = 5; // a lot entrance or service lane: stepping across a driveway, not a street (Derek 2026-11-27)
  const SERVICE_PREFER = 2;
  const CROSS_DRAWN_BUSY_M = 30; // a drawn crosswalk over a busy street still costs a little, so routes don't zigzag between the two sidewalks of Kinlock etc. (Derek)
  const CROSS_DEST_M = 100;
  const CROSS_UNMARKED_M = 250;
  // By bike along the highway (Derek 2026-12-24): with Avoid highway ticked, only when there's no other way at all, whatever
  // the choices. Unticked, each metre counts 5 times: worth it to save a long detour, still well behind any other street.
  const BIKE_HIGHWAY = 10 * NEVER, BIKE_HIGHWAY_SOFT = 5;
  // By bike: a street with a bike route running alongside it costs this much more per metre, whatever the choices, so the
  // route is always taken over the street beside it (Derek 2026-12-24: MacKinnon Drive, Glen Stewart Drive).
  const BIKE_ASIDE = 1;
  const BIKE_CROSS_QUIET_M = 10; // by bike: crossing a quiet street between a pin and the network
  const BIKE_CROSS_BUSY_M = 50; // by bike: riding across a busy street (turning onto one is half); quiet streets are free

  let net = null, loading = null;
  async function load() {
    if (net) return net;
    loading ||= fetch(opt.network).then((r) => r.json()).then((d) => {
      const F = d.flags;
      const nodes = d.nodes.map(toM);
      const edges = d.edges.map(([a, b, flags, name, len, mid]) => {
        const pts = [nodes[a]];
        for (let i = 0; i < mid.length; i += 2) pts.push(toM([mid[i], mid[i + 1]]));
        pts.push(nodes[b]);
        return { a, b, flags, name: d.names[name], len, pts };
      });
      const adj = nodes.map(() => []);
      edges.forEach((e, k) => { adj[e.a].push(k); adj[e.b].push(k); });
      // Busy-street centrelines, to tell when the walk from a pin to a sidewalk crosses a busy street (destination crossings)
      // Street centrelines (0 quiet, 1 busy, 2 TCH), to tell which street a pin's walk to the network crosses
      const streetSegs = [];
      for (const [type, c] of d.roadLines || []) for (let i = 2; i < c.length; i += 2) streetSegs.push([toM([c[i - 2], c[i - 1]]), toM([c[i], c[i + 1]]), type]);
      net = { F, nodes, edges, adj, streetSegs, highways: new Set(d.highways || []) };
      return net;
    });
    return loading;
  }

  // ---------- What a piece is, and what it costs ----------
  const kind = (e) => (BIKE && e.flags & net.F.nogo ? 'highway' : e.flags & net.F.busy ? 'busy' : e.flags & net.F.infra ? 'path' : 'road');
  // Colour of each leg: a road crossing takes the colour of the route around it (e.g. orange where the sidewalk beside a
  // busy street crosses a side street), so crossings don't break up a stretch (Derek 2026-11-23).
  function kinds(legs) {
    // Crossings and slivers under 12 m of path (corners where a sidewalk bends away from the road) take their neighbours' colour.
    const flex = (l) => !!(l.e.flags & net.F.cross) || (l.len < 12 && kind(l.e) === 'path');
    const out = legs.map((l) => (flex(l) ? null : kind(l.e)));
    const near = (i, dir) => { for (let j = i + dir; j >= 0 && j < out.length; j += dir) if (out[j]) return out[j]; return null; };
    return out.map((k, i) => {
      if (k) return k;
      const a = near(i, -1), b = near(i, 1);
      return a && a === b ? a : kind(legs[i].e) === 'busy' || a === 'busy' || b === 'busy' ? 'busy' : kind(legs[i].e);
    });
  }
  const broken = (e) => { // the Never rules a piece breaks
    const F = net.F, out = [];
    if (BIKE && e.flags & F.nogo && on.avoidhighway) return ['highway']; // whatever the other choices
    if (level('busy') === 'only' && e.flags & F.busy) out.push('busy');
    if (level('infra') === 'only' && !(e.flags & F.infra)) out.push('infra');
    return out;
  };
  function cost(e, len) {
    const F = net.F;
    if (BIKE && e.flags & F.nogo) return len * (on.avoidhighway ? BIKE_HIGHWAY : BIKE_HIGHWAY_SOFT + broken(e).length * NEVER);
    if (e.flags & F.nogo) return Infinity; // the TCH away from a crosswalk or the underpass
    if (e.flags & F.lowtide && !on.lowtide) return Infinity;
    let m = 1, add = 0;
    if (e.flags & F.private && !on.private && !home.has(e)) m += PRIVATE_OFF - 1;
    const rule = (key, hit) => { if (!hit) return; if (level(key) === 'prefer') m += AVOID[key] - 1; if (level(key) === 'only') m += NEVER; };
    rule('busy', e.flags & F.busy);
    if (e.flags & F.busy && !(e.flags & F.cross) && isTch(e) && level('busy') === 'prefer') m += TCH_PREFER - AVOID.busy;
    rule('infra', !(e.flags & F.infra));
    // a service lane (parking lot, drive-through) counts 2x under Sidewalks and trails = Prefer, not 1.5x (Derek 2026-11-27)
    if (e.flags & F.service && !(e.flags & F.cross) && level('infra') === 'prefer') m += SERVICE_PREFER - AVOID.infra;
    if (BIKE && e.flags & F.aside && !(e.flags & F.cross)) m += BIKE_ASIDE;
    // A drawn crossing piece of a busy street is part of an ~18 m span (8 m each side + 1): charge per metre so the whole crossing adds CROSS_DRAWN_BUSY_M
    if (BIKE) add += e.flags & F.crossBusy ? BIKE_CROSS_BUSY_M / 2 : 0; // each piece is half a crossing
    else if (e.flags & F.cross && e.flags & F.infra && e.flags & F.crossBusy && !(e.flags & F.under)) add += len * (CROSS_DRAWN_BUSY_M / 18);
    if (!BIKE && e.flags & F.cross && !(e.flags & F.under) && !(e.flags & F.infra)) { // crossings on a drawn walking route of a quiet street are free
      const whole = e.flags & F.full ? 1 : 0.5; // a FULL piece is a whole crossing, others are one half each
      if (!(e.flags & F.crossBusy)) add += (e.flags & F.service ? CROSS_SERVICE_M : CROSS_QUIET_M) * whole;
      else if (e.flags & F.entr) add += CROSS_DEST_M;
      else add += CROSS_UNMARKED_M * whole;
    } // crossings take time; busy streets more, so routes keep to one side of them. The underpass is free: it's just trail (Derek 2026-11-23)
    return len * m + add;
  }
  const plainCost = (e, len) => (BIKE && e.flags & net.F.nogo ? len * (on.avoidhighway ? BIKE_HIGHWAY : 1) : e.flags & net.F.nogo || (e.flags & net.F.lowtide && !on.lowtide) ? Infinity : len); // the shortest way, for comparison

  // ---------- Snapping a tap to the network ----------
  // A pin attaches to the nearest piece of network AND, if there is one within SNAP_PATH_M, the nearest walking route
  // (Derek 2026-11-23: a pin on a road beside a sidewalk made routes walk the road, or overshoot and walk back).
  // Each attachment is a short straight walk from the pin (across a lawn or driveway), and the router picks the best.
  const SNAP_PATH_M = 40;
  // By bike a pin only attaches to the highway when nothing else is in reach (a house on the highway).
  function snap(lngLat, highway = false) {
    const p = toM([lngLat.lng, lngLat.lat]);
    const cross2 = (a, b, c, d) => { const o = (p1, p2, p3) => (p2[0] - p1[0]) * (p3[1] - p1[1]) - (p2[1] - p1[1]) * (p3[0] - p1[0]); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; };
    // The busiest street the straight walk from the pin to q crosses: -1 none, 0 quiet, 1 busy, 2 TCH
    const crosses = (q) => { let worst = -1; for (const [a, b, type] of net.streetSegs) if (type > worst && Math.min(a[0], b[0]) < Math.max(p[0], q[0]) + 1 && Math.max(a[0], b[0]) > Math.min(p[0], q[0]) - 1 && Math.min(a[1], b[1]) < Math.max(p[1], q[1]) + 1 && Math.max(a[1], b[1]) > Math.min(p[1], q[1]) - 1 && cross2(p, q, a, b)) worst = type; return worst; };
    // By bike the network is the middle of the street: stop just short of it, or reaching a street would count as crossing it.
    const short = (q) => (BIKE ? [q[0] + (p[0] - q[0]) * 0.01, q[1] + (p[1] - q[1]) * 0.01] : q);
    const all = []; // by bike: the nearest point of every piece, cut down to the ones in reach below
    let best = null; const pick = {}; // pick[kind]: nearest walking route / street side, without or with a street to cross
    net.edges.forEach((e, k) => {
      if ((e.flags & net.F.nogo && !highway) || e.flags & net.F.cross) return; // never attach in the middle of a road crossing
      if (e.flags & net.F.lowtide && !on.lowtide) return; // nor to a low-tide route that's switched off
      let along = 0, own = null;
      for (let i = 1; i < e.pts.length; i++) {
        const [ax, ay] = e.pts[i - 1], [bx, by] = e.pts[i];
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy, seg = Math.sqrt(L2);
        const t = L2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2)) : 0;
        const qx = ax + t * dx, qy = ay + t * dy, d = Math.hypot(p[0] - qx, p[1] - qy);
        const c = { k, d, at: along + t * seg, q: [qx, qy], tap: p };
        if (!best || d < best.d) best = c;
        if (BIKE) { if (!own || d < own.d) own = c; } else if (d <= SNAP_PATH_M) {
          const kind = e.flags & net.F.infra ? 'path' : e.flags & (net.F.service || 0) ? 'service' : 'street'; // a lot's service lane never hides the real street beside the pin
          const x = crosses(short(c.q));
          if (x < 2) { // never across the TCH
            const key = kind + (x < 0 ? '' : 'X');
            if (!pick[key] || d < pick[key].d) pick[key] = { ...c, cross: x }; // cross: -1 none, 0 quiet street, 1 busy street
          }
        }
        along += seg;
      }
      if (own) all.push(own);
    });
    if (BIKE && !highway && (!best || best.d > SNAP_MAX)) return snap(lngLat, true);
    if (!best) return null;
    best.cross = crosses(short(best.q));
    const out = best.cross < 2 ? [best] : [];
    // By bike every piece up to SNAP_PATH_M farther than the nearest one is offered, and the router picks: a building set back
    // from its street is often nearer to a path behind it (Derek 2026-12-24: 35 Glen Stewart Drive).
    if (BIKE) for (const c of all) if (c.k !== best.k && c.d <= Math.min(SNAP_MAX, best.d + SNAP_PATH_M)) { c.cross = crosses(short(c.q)); if (c.cross < 2) out.push(c); }
    for (const c of Object.values(pick)) if (!out.some((o) => o.k === c.k && Math.abs(o.at - c.at) < 1)) out.push(c); // the same piece can be both sides of a street (a road edge wraps round a dead end)
    if (BIKE && !highway && !out.length) return snap(lngLat, true); // everything near is across the highway
    for (const c of out) {
      const e = net.edges[c.k], total = e.pts.reduce((s2, q, i) => (i ? s2 + Math.hypot(q[0] - e.pts[i - 1][0], q[1] - e.pts[i - 1][1]) : 0), 0);
      c.frac = total ? c.at / total : 0; // the drawn length can differ a little from e.len; work in fractions
      c.across = c.cross === 1; // crossing a busy street at the pin
    }
    out.d = best.d;
    return out.length ? out : null;
  }
  // Points of edge e between fractions f0 and f1 (f0 > f1 runs backwards).
  function slice(e, f0, f1) {
    const lens = [0];
    for (let i = 1; i < e.pts.length; i++) lens.push(lens[i - 1] + Math.hypot(e.pts[i][0] - e.pts[i - 1][0], e.pts[i][1] - e.pts[i - 1][1]));
    const total = lens[lens.length - 1] || 1;
    const at = (f) => {
      const d = f * total;
      let i = 1;
      while (i < lens.length - 1 && lens[i] < d) i++;
      const t = (d - lens[i - 1]) / ((lens[i] - lens[i - 1]) || 1);
      return [e.pts[i - 1][0] + t * (e.pts[i][0] - e.pts[i - 1][0]), e.pts[i - 1][1] + t * (e.pts[i][1] - e.pts[i - 1][1])];
    };
    const lo = Math.min(f0, f1), hi = Math.max(f0, f1);
    const out = [at(lo), ...e.pts.filter((_, i) => lens[i] / total > lo && lens[i] / total < hi), at(hi)];
    return f0 <= f1 ? out : out.reverse();
  }

  // ---------- Your own private road ----------
  // With Private roads off, the private roads around the start and end still count at their normal length: the private
  // street you live on and the private lanes joined to it (Derek 2026-12-16: from Saul's Pride Crescent the router went
  // 900 m round by Heather Drake Way instead of out J. K. Beauty Lane, because both ways out are private). The search
  // follows private roads, and footpaths and crossings of up to HOME_GAP_M between them, but never public streets or
  // sidewalks, so a trip still never cuts through someone else's private road.
  const HOME_GAP_M = 60;
  let home = new Set();
  function homePrivate(atts) {
    const F = net.F, out = new Set(), best = new Map(); // edge -> smallest gap reached with
    const linkable = (e) => (e.flags & F.private) || (e.flags & F.cross && !(e.flags & F.crossBusy)) || (e.flags & F.infra && !(e.flags & (F.sidewalk | F.busy)));
    const queue = [];
    const visit = (k, gap) => {
      const e = net.edges[k];
      if (!linkable(e)) return;
      gap = e.flags & F.private ? 0 : gap + e.len;
      if (gap > HOME_GAP_M || (best.has(k) && best.get(k) <= gap)) return;
      best.set(k, gap);
      if (e.flags & F.private) out.add(e);
      queue.push([k, gap]);
    };
    for (const c of atts) visit(c.k, 0);
    while (queue.length) {
      const [k, gap] = queue.pop();
      const e = net.edges[k];
      for (const n of [e.a, e.b]) for (const k2 of net.adj[n]) if (k2 !== k) visit(k2, gap);
    }
    return out;
  }

  // ---------- Dijkstra from a snapped start to a snapped end ----------
  function route(s, t, costFn, attach = (c) => c.d) {
    home = homePrivate([...s, ...t]);
    const { edges, adj, nodes } = net;
    const N = nodes.length, S = N, T = N + 1; // two extra nodes for the tap points
    const dist = new Float64Array(N + 2).fill(Infinity), prev = new Array(N + 2).fill(null);
    const heap = [];
    const push = (d, n) => { heap.push([d, n]); let i = heap.length - 1; while (i) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
    // s and t are lists of attachments (snap()); walking from the pin to an attachment costs its straight distance.
    const endMoves = new Map(); // network node -> moves into T: [edge, from fraction, to fraction, attachment]
    for (const c of t) {
      const e = edges[c.k];
      for (const [from, f0] of [[e.a, 0], [e.b, 1]]) { if (!endMoves.has(from)) endMoves.set(from, []); endMoves.get(from).push([c.k, f0, c.frac, c]); }
    }
    const step = (from, d0, to, k, f0, f1, extra = 0, at = null) => {
      const c = costFn(edges[k], edges[k].len * Math.abs(f1 - f0)) + extra;
      if (d0 + c < dist[to]) { dist[to] = d0 + c; prev[to] = [from, k, f0, f1, at]; push(dist[to], to); }
    };
    dist[S] = 0;
    for (const c of s) {
      const e = edges[c.k];
      step(S, 0, e.a, c.k, c.frac, 0, attach(c), c);
      step(S, 0, e.b, c.k, c.frac, 1, attach(c), c);
      for (const u of t) if (u.k === c.k) step(S, 0, T, c.k, c.frac, u.frac, attach(c) + attach(u), [c, u]); // both pins on the same piece
    }
    while (heap.length) {
      const [d, n] = pop();
      if (d > dist[n]) continue;
      if (n === T) break;
      if (n === S) continue;
      for (const [k, f0, f1, c] of endMoves.get(n) || []) step(n, d, T, k, f0, f1, attach(c), c);
      for (const k of adj[n]) {
        const e = edges[k];
        if (e.a === n) step(n, d, e.b, k, 0, 1);
        if (e.b === n) step(n, d, e.a, k, 1, 0);
      }
    }
    if (dist[T] === Infinity) return null;
    const legs = [];
    let from = null, to = null;
    for (let n = T; n !== S; n = prev[n][0]) {
      const [p0, k, f0, f1, at] = prev[n];
      if (n === T) to = Array.isArray(at) ? at[1] : at;
      if (p0 === S) from = Array.isArray(at) ? at[0] : at;
      legs.push({ e: edges[k], f0, f1, len: edges[k].len * Math.abs(f1 - f0) });
    }
    legs.reverse();
    legs.from = from; legs.to = to; // the attachments used, for the dashed walk from each pin
    return legs;
  }


  // ---------- Elevation (the Trace Water ground model: 2 m cells, heights averaged over 8 x 8 cells) ----------
  const R = 6378137;
  const merc = ([lng, lat]) => [(lng * Math.PI * R) / 180, R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
  let grid = null;
  const ztiles = new Map();
  async function heights(lls) {
    if (!opt.elevation) return null;
    try {
      grid ||= await fetch(`${opt.elevation}/meta.json`).then((r) => r.json()).then((m) => ({ ...m, have: new Set(m.tiles) }));
      const g = grid, cells = lls.map((ll) => { const [x, y] = merc(ll); return [Math.floor((g.y0 - y) / g.cell), Math.floor((x - g.x0) / g.cell)]; });
      const name = ([r, c]) => `${Math.floor(r / g.tile)}_${Math.floor(c / g.tile)}`;
      await Promise.all([...new Set(cells.map(name))].filter((n) => g.have.has(n) && !ztiles.has(n)).map((n) => {
        const job = fetch(`${opt.elevation}/z/${n}.bin`).then((r) => new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).then((b) => new Int16Array(b));
        ztiles.set(n, job);
        return job;
      }));
      const out = [];
      for (const rc of cells) {
        const n = name(rc);
        if (!g.have.has(n)) { out.push(null); continue; }
        const t = await ztiles.get(n), v = t[((rc[0] % g.tile) >> 3) * (g.tile >> 3) + ((rc[1] % g.tile) >> 3)];
        out.push(v === -32768 ? null : v / 10);
      }
      return out.some((v) => v != null) ? out : null;
    } catch { return null; } // hills are a bonus: the route still works without them
  }
  // Tobler's hiking rule, scaled so flat ground is PACE: about 15% slower up a 5% grade, faster on gentle descents.
  // By bike: a third slower up a 5% grade, faster downhill up to about 25 km/h. (Both: only the ratio to flat ground is used.)
  const tobler = BIKE ? (slope) => Math.min(1.55, Math.exp(-9 * slope)) : (slope) => 6 * Math.exp(-3.5 * Math.abs(slope + 0.05));
  async function hills(coords) { // coords in local metres along the route
    const cum = [0];
    for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]));
    const total = cum[cum.length - 1], pts = [], along = [];
    for (let d = 0, k = 1; ; d = Math.min(total, d + 10)) { // a point every 10 m, and the end
      while (k < cum.length - 1 && cum[k] < d) k++;
      const t = (d - cum[k - 1]) / ((cum[k] - cum[k - 1]) || 1);
      pts.push([coords[k - 1][0] + t * (coords[k][0] - coords[k - 1][0]), coords[k - 1][1] + t * (coords[k][1] - coords[k - 1][1])]);
      along.push(d);
      if (d >= total) break;
    }
    const z = await heights(pts.map(toLL));
    if (!z) return null;
    for (let i = 0; i < z.length; i++) if (z[i] == null) z[i] = z[i - 1] ?? z.find((v) => v != null); // fill gaps
    const sm = z.map((_, i) => (z[Math.max(0, i - 1)] + z[i] + z[Math.min(z.length - 1, i + 1)]) / 3); // soften the 16 m steps
    let up = 0, down = 0, ref = sm[0], minutes = 0;
    for (let i = 1; i < sm.length; i++) { // climb counted in 1 m steps so flat ground doesn't add up noise
      if (sm[i] - ref >= 1) { up += sm[i] - ref; ref = sm[i]; } else if (ref - sm[i] >= 1) { down += ref - sm[i]; ref = sm[i]; }
      const dx = along[i] - along[i - 1];
      // Slopes are judged over at least 10 m and capped at 30%: the last sample can sit millimetres from the one before,
      // and a 1 m height step over 1 mm read as a cliff and gave times of thousands of hours (Derek 2026-11-23).
      const slope = Math.max(-0.3, Math.min(0.3, (sm[i] - sm[i - 1]) / Math.max(dx, 10)));
      if (dx > 0) minutes += (dx / 1000 / (PACE * (tobler(slope) / tobler(0)))) * 60;
    }
    return { up: Math.round(up), down: Math.round(down), minutes, profile: sm.map((v, i) => [along[i], v]) };
  }
  const legCoords = (legs) => legs.flatMap((l, i) => slice(l.e, l.f0, l.f1).slice(i ? 1 : 0)); // a route's points, in local metres
  // Walking time: with the hills when the ground model loads, else at PACE on the flat.
  const minutes = (legs, hill) => (hill ? hill.minutes : (length(legs) / 1000 / PACE) * 60);
  const fmtLen = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
  const fmtMin = (min) => { min = Math.max(1, Math.round(min)); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`; };

  // Walking from a pin straight across a street to the network: a quiet one +25 m, a busy one +100 m (and against Quiet streets = Only).
  // By bike the bit between the pin and the network is pushing the bike over a lawn or lot, so it counts BIKE_PUSH times.
  const BIKE_PUSH = 3;
  const attachCost = (c) => c.d * (BIKE ? BIKE_PUSH : 1) + (BIKE ? (c.cross === 0 ? BIKE_CROSS_QUIET_M : c.cross === 1 ? BIKE_CROSS_BUSY_M : 0) : c.cross === 0 ? CROSS_QUIET_M : c.cross === 1 ? CROSS_DEST_M + (level('busy') === 'only' ? CROSS_UNMARKED_M * NEVER : 0) : 0);
  const length = (legs) => legs.reduce((a, l) => a + l.len, 0);

  // One search from a snapped start to every node (Address Lookup: which stop or park is nearest). Returns how far each
  // snapped target is, as the same search would reach it (route() stops at one target; this covers them all at once).
  function reach(s, costFn, attach = (c) => c.d) {
    home = homePrivate(s);
    const { edges, adj, nodes } = net;
    const dist = new Float64Array(nodes.length).fill(Infinity), heap = [];
    const push = (d, n) => { heap.push([d, n]); let i = heap.length - 1; while (i) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
    const relax = (n, d) => { if (d < dist[n]) { dist[n] = d; push(d, n); } };
    for (const c of s) {
      const e = edges[c.k];
      relax(e.a, attach(c) + costFn(e, e.len * c.frac));
      relax(e.b, attach(c) + costFn(e, e.len * (1 - c.frac)));
    }
    while (heap.length) {
      const [d, n] = pop();
      if (d > dist[n]) continue;
      for (const k of adj[n]) {
        const e = edges[k], c = costFn(e, e.len);
        if (e.a === n) relax(e.b, d + c);
        if (e.b === n) relax(e.a, d + c);
      }
    }
    return (t) => { // t: a target's attachments (snap())
      let best = Infinity;
      for (const u of t) {
        const e = edges[u.k];
        best = Math.min(best, dist[e.a] + costFn(e, e.len * u.frac) + attach(u), dist[e.b] + costFn(e, e.len * (1 - u.frac)) + attach(u));
        for (const c of s) if (c.k === u.k) best = Math.min(best, attach(c) + costFn(e, e.len * Math.abs(u.frac - c.frac)) + attach(u)); // both on the same piece
      }
      return best;
    };
  }

  // ---------- Everywhere within a walk of some places (Walking map's Heatmap, heatmap.mjs) ----------
  // Walking time of every piece of network, each way, with the hills (hills() on its own points), as
  // [minutes a -> b, minutes b -> a] per edge. Needs load() first; slow-ish (one hills() per piece and way), so done once.
  async function edgeMinutes() {
    const out = new Float32Array(net.edges.length * 2);
    for (let k = 0; k < net.edges.length; k++) {
      const e = net.edges[k], flat = (e.len / 1000 / PACE) * 60;
      const [f, b] = await Promise.all([hills(e.pts), hills([...e.pts].reverse())]);
      // hills() measures the drawn line; scale to the piece's length, as route times use legs' lengths
      const drawn = e.pts.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - e.pts[i - 1][0], q[1] - e.pts[i - 1][1]) : 0), 0) || 1;
      out[2 * k] = f ? (f.minutes * e.len) / drawn : flat;
      out[2 * k + 1] = b ? (b.minutes * e.len) / drawn : flat;
    }
    return out;
  }
  // Walking time from every node TO the nearest of some places (their snap() attachments), along the way Navigation would
  // pick (its costs), up to maxMin minutes: one search out from the places. Returns { min0, min1 }: Float32Array minutes
  // per node (Infinity past maxMin), the better of the two is the answer. Your own private road, as in route(): the
  // private roads around the places count at normal length (homePrivate), and so do the ones around the walker's end,
  // which here is any node: state 1 is "walking along your own private road" (private roads, quiet crossings and trails
  // between them), entered at normal length from state 0 and never left, so a walk can't cut through a private road.
  function around(places, maxMin, mins, costFn = cost, attach = attachCost) {
    home = homePrivate(places);
    const { edges, adj, nodes, F } = net, N = nodes.length;
    const priv = (e) => e.flags & F.private && !on.private && !home.has(e);
    const linkable = (e) => (e.flags & F.private) || (e.flags & F.cross && !(e.flags & F.crossBusy)) || (e.flags & F.infra && !(e.flags & (F.sidewalk | F.busy)));
    const dist = [new Float64Array(N).fill(Infinity), new Float64Array(N).fill(Infinity)];
    const min = [new Float32Array(N).fill(Infinity), new Float32Array(N).fill(Infinity)];
    const heap = [];
    const push = (d, x) => { heap.push([d, x]); let i = heap.length - 1; while (i) { const j = (i - 1) >> 1; if (heap[j][0] <= heap[i][0]) break; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
    const relax = (st, n, d, t) => { if (t <= maxMin && d < dist[st][n]) { dist[st][n] = d; min[st][n] = t; push(d, st * N + n); } };
    const walkMin = (m) => (m / 1000 / PACE) * 60;
    for (const c of places) {
      const e = edges[c.k], k = c.k;
      // from node a the walker goes a -> place (forward over frac), from b backward over 1 - frac
      relax(0, e.a, attach(c) + costFn(e, e.len * c.frac), walkMin(c.d) + mins[2 * k] * c.frac);
      relax(0, e.b, attach(c) + costFn(e, e.len * (1 - c.frac)), walkMin(c.d) + mins[2 * k + 1] * (1 - c.frac));
    }
    while (heap.length) {
      const [d, x] = pop(), st = x >= N ? 1 : 0, n = x - st * N;
      if (d > dist[st][n]) continue;
      const t0 = min[st][n];
      for (const k of adj[n]) {
        const e = edges[k], m = e.a === n ? e.b : e.a, t = t0 + mins[2 * k + (e.a === n ? 1 : 0)]; // the walker goes m -> n
        if (e.a === n && e.b === n) continue;
        const c = costFn(e, e.len);
        if (st === 1) { if (linkable(e)) relax(1, m, d + (priv(e) ? c - (PRIVATE_OFF - 1) * e.len : c), t); continue; }
        relax(0, m, d + c, t);
        if (priv(e)) relax(1, m, d + c - (PRIVATE_OFF - 1) * e.len, t);
      }
    }
    return { min0: min[0], min1: min[1] };
  }

  // ---------- Places to walk to (Address Lookup's nearest, Walking map's Heatmap) ----------
  // Bus stops ({ name, routes, lon, lat }, from lookup.json) and the Parks map's parks and playgrounds, each snapped to the
  // network ({ name, ll, s }; dropped when farther than SNAP_MAX). A park is reached at one of its entrances (the Parks
  // map's Park Entrances within 30 m of it), or at its edge when it has none: a spot at least every 30 m. Needs load() first.
  function places(parksMap, busStops) {
    const llOf = ([lng, lat]) => ({ lng, lat });
    const layer = (n) => parksMap.layers.find((l) => l.name === n)?.features || [];
    const nameOf = (f) => (f.properties.name || '').split('\n')[0].replace(/\s*\+\s*$/, '').trim();
    const place = (name, ll, extra = {}) => { const s = snap(ll); return s && s.d <= SNAP_MAX ? { name, ll, s, ...extra } : null; };
    const bus = busStops.map((b) => place(b.name, { lng: b.lon, lat: b.lat }, { routes: b.routes })).filter(Boolean);
    const playgrounds = layer('Playgrounds').filter(nameOf).map((f) => place(nameOf(f), llOf(f.geometry.coordinates))).filter(Boolean);
    const m = (ll) => toM([ll.lng, ll.lat]);
    const entrances = layer('Park Entrances').filter((f) => f.geometry.type === 'Point').map((f) => llOf(f.geometry.coordinates));
    const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
    const rings = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).flatMap((p) => p.map((r) => r.map((c) => toM(c))));
    const near = (p, rs) => Math.min(...rs.flatMap((r) => r.slice(1).map((q, i) => segDist(p, r[i], q))));
    // Each park spot carries its park's outline index (`park`) and acres (holes taken out), for the Heatmap.
    const acresOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).reduce((a, p) => a + p.reduce((b, r, j) => {
      const q = r.map((c) => toM(c)), s2 = Math.abs(q.slice(1).reduce((t, v, i) => t + q[i][0] * v[1] - v[0] * q[i][1], 0)) / 2;
      return b + (j ? -s2 : s2);
    }, 0), 0) / 4046.86;
    const parks = layer('Parks').filter(nameOf).flatMap((f, park) => {
      const rs = rings(f.geometry), acres = acresOf(f.geometry);
      let spots = entrances.filter((e) => near(m(e), rs) <= 30);
      if (!spots.length) {
        let last = null;
        for (const r of rs) for (const q of r) if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) >= 30) { spots.push(llOf(toLL(q))); last = q; }
      }
      return spots.map((ll) => place(nameOf(f), ll, { park, acres })).filter(Boolean);
    });
    return { bus, parks, playgrounds };
  }

  return { BIKE, toM, toLL, PACE, NEVER, SNAP_MAX, PREFS, TOGGLES, on, pref, level, load, kind, kinds, broken, cost, plainCost, snap, slice, route, reach, around, edgeMinutes, places, attachCost, length, hills, legCoords, minutes, fmtLen, fmtMin, get net() { return net; } };
};
