# Biking network for Navigation on the Biking map (src/static/route.js): the Biking map's Biking Routes plus the Streets
# map's Roads and service roads, joined into one network. Bikes ride with traffic, so a street is its own line (walking
# uses both edges of it, jobs/walking_network). Same file format and flags as walking-network.json, read by walkcore.js.
# Derek's decisions 2026-12-24: only Biking Routes and streets (no other sidewalks or trails); along a Highway only
# as a last resort (tagged 'nogo', walkcore.js prices it above everything else), across it at intersections or on a Biking Route.
# The rules are general: no one-off fixes for particular streets.
# Reads biking.json, walking.json (only for the 'Grade separated' ticks) and streets.json; writes biking-network.json, all
# in src/static/data. Only rebuilds when its inputs or code changed; `--force` rebuilds anyway.
# Local: python jobs/biking_network/build.py
import json, math, collections, hashlib, sys
from pathlib import Path
from shapely.geometry import shape, Point, LineString
from shapely.ops import substring, unary_union
from shapely.strtree import STRtree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from roadnet import *  # the roads: settings, projection, reading and joining them
import roadnet

SITE = HERE.parents[1] / 'src' / 'static' / 'data'
OUT = SITE / 'biking-network.json'

# ---- settings ---------------------------------------------------------------------------------------------------------
JOIN_ROUTE_M = 5     # a biking route end this close to another route is joined to it
ROUTE_TO_ROAD_M = 15 # a biking route this close to a junction, a dead end or (at the route's own end) a road is linked to it
LINK_APART_M = 10    # links from one junction land at least this far apart
CROSS_HALF_M = 8     # the last bit of a street or path before the middle of a busy road: half a crossing of it
GRADE_M = 6          # a biking route this close to a 'Grade separated' walking route goes under or over the road
# Flags (same bits as the walking network)
# ASIDE (bikes only): a stretch of street with a biking route running alongside it, so riders should be on the route.
INFRA, BUSYF, ASIDE, CROSS, NOGO, XBUSY, UNDER, SVC, PRIV = 1, 2, 4, 8, 32, 64, 128, 2048, 8192

layer = lambda name, lyr: next(l for l in json.loads((SITE / f'{name}.json').read_text(encoding='utf-8'))['layers'] if l['name'] == lyr)['features']
bike = layer('biking', 'Biking Routes')
grade = [f for f in layer('walking', 'Walking Routes') if f['properties'].get('Grade separated') is True]
ROADS = road_features(SITE)
fingerprint = hashlib.sha256(json.dumps([bike, grade, ROADS], sort_keys=True).encode() + (HERE / 'build.py').read_bytes() + Path(roadnet.__file__).read_bytes()).hexdigest()[:16]
if '--force' not in sys.argv and OUT.exists() and json.loads(OUT.read_text(encoding='utf-8')).get('src') == fingerprint:
    print('biking network: inputs unchanged, not rebuilt')
    sys.exit(0)

parts = lambda g: list(getattr(g, 'geoms', [g]))
points = lambda g: [q for q in parts(g) if q.geom_type == 'Point'] + [Point(c) for q in parts(g) if q.geom_type == 'LineString' for c in (q.coords[0], q.coords[-1])]

# ---- lines and where they meet ------------------------------------------------------------------------------------------
roads = road_lines_in(ROADS)
rg, rt, rcuts = join_roads(roads)
under = unary_union([to_m(shape(f['geometry'])) for f in grade]).buffer(GRADE_M)
routes = [p for f in bike for p in parts(to_m(shape(f['geometry']))) if p.length > 0.5]
qt = STRtree(routes)
qcuts = collections.defaultdict(list)
links = []  # (point, point): short joins between a route and a street
for i, g in enumerate(routes):  # near-miss route ends: extended onto the other route
    if g.is_ring:
        continue
    cs = list(g.coords)
    for at in (0, -1):
        end = Point(g.coords[at])
        near = min(((routes[j].distance(end), j) for j in qt.query(end.buffer(JOIN_ROUTE_M)) if j != i), default=None)
        if near and 0.05 < near[0] <= JOIN_ROUTE_M:
            q = routes[near[1]].interpolate(routes[near[1]].project(end))
            cs.insert(0 if at == 0 else len(cs), (q.x, q.y))
    routes[i] = LineString(cs)
qt = STRtree(routes)
for i, g in enumerate(routes):
    for j in qt.query(g.buffer(0.1)):
        if j == i:
            continue
        for q in points(g.intersection(routes[j])) if g.intersects(routes[j]) else []:
            qcuts[i].append(g.project(q))
        for c in (g.coords[0], g.coords[-1]):  # an end resting on the other route
            if routes[j].distance(Point(c)) < 0.1:
                qcuts[j].append(routes[j].project(Point(c)))
    for k in rt.query(g):  # a route across a street: riders can turn there, unless it goes under or over
        for q in points(g.intersection(rg[k])) if g.intersects(rg[k]) else []:
            if not under.contains(q):
                qcuts[i].append(g.project(q)); rcuts[k].append(rg[k].project(q))

highways = unary_union([L['geom'] for L in roads if L['highway']])


def link(p, i, q):  # joins street point p to point q on route i, unless that means riding across a highway
    s = LineString([p, q])
    if s.length > 1:
        if substring(s, 0.5, s.length - 0.5).intersects(highways):
            return
        links.append(s)
    qcuts[i].append(routes[i].project(q))


# Street junctions and dead ends beside a route
for p in {(round(q.x, 1), round(q.y, 1)): q for i, g in enumerate(rg) for q in [g.interpolate(d) for d in rcuts[i]] + ([] if g.is_ring else [Point(g.coords[0]), Point(g.coords[-1])])}.values():
    if under.contains(p):
        continue
    landed = []
    for d, i in sorted((routes[i].distance(p), i) for i in qt.query(p.buffer(ROUTE_TO_ROAD_M))):
        q = routes[i].interpolate(routes[i].project(p))
        if d <= ROUTE_TO_ROAD_M and all(q.distance(x) >= LINK_APART_M for x in landed):
            landed.append(q); link(p, i, q)
# Route ends near a street (never onto the middle of a highway)
for i, g in enumerate(routes):
    for c in ([] if g.is_ring else (g.coords[0], g.coords[-1])):
        end = Point(c)
        if under.contains(end):
            continue
        for k in rt.query(end.buffer(ROUTE_TO_ROAD_M)):  # every street in reach: one that splits round an island is two lines
            if not roads[k]['highway'] and rg[k].distance(end) <= ROUTE_TO_ROAD_M:
                d = rg[k].project(end)
                rcuts[k].append(d); link(rg[k].interpolate(d), i, end)

# ---- pieces ---------------------------------------------------------------------------------------------------------------
names, name_at = [], {}
nodes, grid = [], collections.defaultdict(list)  # metres
edges = []  # [a, b, flags, name, geom]


def name_id(s):
    if s not in name_at:
        name_at[s] = len(names); names.append(s)
    return name_at[s]


def node(c):  # line ends within 1 m of each other are one node
    gx, gy = int(c[0] // 2), int(c[1] // 2)
    for key in [(x, y) for x in (gx - 1, gx, gx + 1) for y in (gy - 1, gy, gy + 1)]:
        for n in grid[key]:
            if math.dist(nodes[n], c) < 1:
                return n
    nodes.append(tuple(c)); grid[(gx, gy)].append(len(nodes) - 1)
    return len(nodes) - 1


def add(g, flags, name):
    a, b = node(g.coords[0]), node(g.coords[-1])
    if a != b or g.length > 5:  # (a longer one is a loop)
        edges.append([a, b, flags, name_id(name), g])


def split(g, cuts):
    ds = [0.0]
    for c in sorted(cuts):
        if c - ds[-1] >= 1 and g.length - c >= 1:
            ds.append(c)
    return [substring(g, a, b) for a, b in zip(ds, ds[1:] + [g.length])]




def aside_runs(g):
    # stretches (from, to) of street g with a biking route alongside, judged every STEP_M like the walking map's sidewalks
    n = max(1, round(g.length / STEP_M)); step = g.length / n
    on = [alongside(g.interpolate((k + 0.5) * step), heading(g, (k + 0.5) * step, 5), routes, qt, SIDEWALK_M) is not None for k in range(n)]
    for a, b in short_runs(on, bool, step, SIDEWALK_MIN_M):
        on[a:b + 1] = [False] * (b - a + 1)
    starts = [k for k in range(n) if on[k] and (k == 0 or not on[k - 1])]
    ends = [k + 1 for k in range(n) if on[k] and (k == n - 1 or not on[k + 1])]
    return [(a * step, b * step) for a, b in zip(starts, ends)]


for i, L in enumerate(roads):
    aside = aside_runs(rg[i])
    for g in split(rg[i], rcuts[i] + [d for run in aside for d in run]):
        mid = rg[i].project(g.interpolate(0.5, normalized=True))
        add(g, (ASIDE if any(a <= mid <= b for a, b in aside) else 0) | (BUSYF if L['busy'] else 0) | (NOGO if L['highway'] else 0) | (SVC if L['service'] else 0) | (PRIV if L['private'] else 0), L['name'])
busy_nodes = {n for e in edges if e[2] & BUSYF for n in e[:2]}
for i, g in enumerate(routes):
    for p in split(g, qcuts[i]):
        add(p, INFRA | (UNDER if under.contains(p.interpolate(0.5, normalized=True)) else 0), '')
for s in links:
    add(s, CROSS, '')

# Getting onto or across a busy road: the last CROSS_HALF_M of whatever meets it is half a crossing.
def new_node(c):
    nodes.append(tuple(c))
    return len(nodes) - 1


out = []
for a, b, fl, nm, g in edges:
    at_a, at_b = a in busy_nodes, b in busy_nodes
    if fl & BUSYF or not (at_a or at_b):
        out.append([a, b, fl, nm, g])
    elif fl & CROSS or g.length <= CROSS_HALF_M * (at_a + at_b) + 2:
        out.append([a, b, fl | CROSS | XBUSY, nm, g])
    else:
        lo, hi = CROSS_HALF_M if at_a else 0, g.length - (CROSS_HALF_M if at_b else 0)
        na = new_node(g.interpolate(lo).coords[0]) if at_a else a
        nb = new_node(g.interpolate(hi).coords[0]) if at_b else b
        if at_a:
            out.append([a, na, fl | CROSS | XBUSY, nm, substring(g, 0, lo)])
        out.append([na, nb, fl, nm, substring(g, lo, hi)])
        if at_b:
            out.append([nb, b, fl | CROSS | XBUSY, nm, substring(g, hi, g.length)])
edges = out

road_lines = [[2 if L['highway'] else 1 if L['busy'] else 0, [c for xy in L['geom'].simplify(1).coords for c in to_ll(*xy)]] for L in roads]
flags = {'infra': INFRA, 'busy': BUSYF, 'aside': ASIDE, 'cross': CROSS, 'nogo': NOGO, 'crossBusy': XBUSY, 'under': UNDER, 'service': SVC, 'private': PRIV}
OUT.write_text(json.dumps({'v': 1, 'src': fingerprint, 'flags': flags, 'names': names, 'highways': sorted({L['name'] for L in roads if L['highway']}),
                           'nodes': [to_ll(*n) for n in nodes],
                           'edges': [[a, b, fl, nm, round(g.length, 1), [c for xy in g.simplify(0.3).coords[1:-1] for c in to_ll(*xy)]] for a, b, fl, nm, g in edges],
                           'roadLines': road_lines}, separators=(',', ':')), encoding='utf-8')

# ---- report: what a bike can reach -------------------------------------------------------------------------------------------
owner = list(range(len(nodes)))


def root(x):
    while owner[x] != x:
        owner[x] = owner[owner[x]]; x = owner[x]
    return x


ride = [e for e in edges if not e[2] & NOGO]  # without the highway
for e in ride:
    owner[root(e[0])] = root(e[1])
km = collections.Counter()
for e in ride:
    km[root(e[0])] += e[4].length / 1000
print(f'{len(nodes)} nodes, {len(edges)} edges, {OUT.stat().st_size / 1e3:.0f} KB; {len(links)} links between routes and streets')
print('connected pieces (km):', [round(v, 2) for _, v in km.most_common(12)])
for r, v in km.most_common()[1:]:
    e = max((e for e in ride if root(e[0]) == r), key=lambda e: e[4].length)
    print(f'  only by highway: {v:.2f} km', names[e[3]] or 'Biking Route', to_ll(*e[4].interpolate(0.5, normalized=True).coords[0])[::-1])
