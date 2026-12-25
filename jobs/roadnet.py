# The Streets map's Roads and service roads, read and joined up: shared by the walking network (jobs/walking_network) and the
# biking network (jobs/biking_network), so both see the same streets, widths and junctions.
# `from roadnet import *` after putting jobs/ on sys.path.
import json, math, collections
import shapely
from shapely.geometry import shape, Point, LineString
from shapely.strtree import STRtree

# Local metres (equirectangular around Stratford; error well under 1% across the town).
LAT0 = 46.22
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574
to_m = lambda g: shapely.transform(g, lambda c: c * (KX, KY))
to_ll = lambda x, y: [round(x / KX, 6), round(y / KY, 6)]


def heading(g, t, half):
    # direction (degrees) of line g at distance t along it, measured over +-half metres
    a, b = g.interpolate(max(0, t - half)), g.interpolate(min(g.length, t + half))
    return math.degrees(math.atan2(b.y - a.y, b.x - a.x))


def angle_off(a1, a2):
    # how far apart two directions are, ignoring which way along they run: 0 (parallel) to 90 (square)
    return abs((a1 - a2 + 90) % 180 - 90)


# What the Roads layer means (its Type values; layers)
BUSY_TYPES = {'Arterial', 'Highway'}    # busy roads
HIGHWAY_TYPE = 'Highway'                # crossed only on a walking route (a drawn crosswalk or a grade-separated crossing)
SERVICE_TYPE = 'Service'                # parking aisles, drive-through and service lanes, shared driveways (Derek 2026-11-27):
SERVICE_NAME = 'Service road'           # narrow, never busy, no crossings of the road they join (their own mouth is crossed)
SERVICE_LAYERS = ['Service Roads']  # Streets map layers whose lines are all service roads (field Unpaved)
PRIVATE_TYPE = 'Private'                # private roads: tagged, so Navigation can avoid them unless ticked
# Road widths: metres from the centreline to each edge
SIDE_OFFSET = {False: 4, True: 6}       # quiet / busy street (Derek 2026-11-23)
NARROW_OFFSET = 3                       # private or unpaved road (Derek 2026-11-25)
SERVICE_OFFSET = 2                      # service road (Derek 2026-11-27)
JOIN_ROADROAD_M = 6       # a road end this close to another road is extended onto it (same as Housing Density)

# A walking or biking route alongside a road
SIDEWALK_M = 15           # within this of a road's centreline and parallel to it = that road's sidewalk (else a trail)...
SIDEWALK_MIN_M = 25       # ...for at least this long (Derek 2026-11-25)
PARALLEL_DEG = 35         # "parallel" = within this many degrees
PAST_END_M = 2            # a route only runs alongside a road where the road continues beside it, not past the road's end
STEP_M = 5                # roads and routes are judged in pieces this long


def alongside(pt, ang, geoms, tree, tol, half=5, other=None):
    # index of a line in geoms that runs beside pt (within tol, within PARALLEL_DEG of direction ang, and not past its own
    # end), or None. With `other` (the matching point across the street) the line must also be nearer pt than other.
    for j in tree.query(pt.buffer(tol)):
        g = geoms[j]
        d = g.distance(pt)
        if d > tol or (other is not None and g.distance(other) <= d):
            continue
        t = g.project(pt)
        if t < PAST_END_M or t > g.length - PAST_END_M:
            continue  # past the end of that line (a path carrying on from a road end, or ending at the road)
        if angle_off(ang, heading(g, t, half)) <= PARALLEL_DEG:
            return j
    return None


def short_runs(vals, on, step, min_len):
    # (first, last) index of each run of consecutive equal values in vals that `on` accepts and that is shorter than min_len
    k, out = 0, []
    while k < len(vals):
        j = k
        while j + 1 < len(vals) and vals[j + 1] == vals[k]:
            j += 1
        if on(vals[k]) and (j - k + 1) * step < min_len:
            out.append((k, j))
        k = j + 1
    return out


def road_features(site):
    # the Roads layer plus the service-road layers (as Type Service), from streets.json in the folder `site`
    data = json.loads((site / 'streets.json').read_text(encoding='utf-8'))
    layers = data['layers'] + data.get('dataOnly', [])  # (dataOnly: fetched for Navigation, not drawn on the Streets page)
    roads = next(l for l in layers if l['name'] == 'Roads')['features']
    for l in layers:  # lines in a service-road layer join the roads as Type Service (paved unless ticked Unpaved)
        if l['name'] in SERVICE_LAYERS:
            roads = roads + [{**f, 'properties': {**f['properties'], 'Type': SERVICE_TYPE, 'Paved': f['properties'].get('Unpaved') is not True}} for f in l['features']]
    return roads


def road_lines_in(features):
    # one dict per road line: geom (metres), name, busy, highway, service, private, w (centreline to edge), id
    lines = []
    for f in features:
        typ = f['properties'].get('Type')
        service = typ == SERVICE_TYPE
        name = (f['properties'].get('name') or '').strip() or (SERVICE_NAME if service else '')  # (an empty name means a join in the network)
        g = to_m(shape(f['geometry']))
        for p in (g.geoms if hasattr(g, 'geoms') else [g]):
            if p.geom_type == 'LineString' and p.length > 0.5:
                busy = typ in BUSY_TYPES
                narrow = typ == PRIVATE_TYPE or f['properties'].get('Paved') is False
                lines.append({'kind': 'road', 'geom': p, 'name': name, 'busy': busy, 'w': SIDE_OFFSET[True] if busy else SERVICE_OFFSET if service else NARROW_OFFSET if narrow else SIDE_OFFSET[False],
                              'highway': typ == HIGHWAY_TYPE, 'service': service, 'private': typ == PRIVATE_TYPE, 'id': f['properties'].get('id'), 'override': None})
    return lines


def join_roads(roads):
    # Joins road ends to the roads they meet (changes each geom in `roads`). Returns the geometries, their STRtree, and
    # where each road is met by others: {index: [distances along it]}.
    # Near-miss road ends (the Province's lines often stop short of the road they meet): extend the end onto that road.
    rg = [L['geom'] for L in roads]
    rt = STRtree(rg)
    extra_cuts = collections.defaultdict(list)
    for i, L in enumerate(roads):
        cs = list(L['geom'].coords)
        if L['geom'].is_ring:
            continue  # a closed loop (roundabout, circle) has no loose ends
        for at in (0, -1):
            end = Point(cs[at])
            # within JOIN_ROADROAD_M, or anywhere the two road surfaces already touch: a driveway drawn from the edge of the
            # pavement would otherwise meet the road through a neck too narrow to walk round (Hopeton Road, Derek 2026-12-16)
            reach = lambda j: max(JOIN_ROADROAD_M, L['w'] + roads[j]['w'])
            near = [(rg[j].distance(end), j) for j in rt.query(end.buffer(JOIN_ROADROAD_M + 2 * SIDE_OFFSET[True])) if j != i]
            near = [x for x in near if x[0] < reach(x[1])]
            if not near:
                continue
            d, j = min(near)
            dj = rg[j].project(end)
            q = rg[j].interpolate(dj)
            extra_cuts[j].append(dj)
            if d > 0.05:
                if at == 0:
                    cs.insert(0, (q.x, q.y))
                else:
                    cs.append((q.x, q.y))
        L['geom'] = LineString(cs)
    rg = [L['geom'] for L in roads]
    rt = STRtree(rg)
    rcuts = collections.defaultdict(list, {k: list(v) for k, v in extra_cuts.items()})
    for i, g in enumerate(rg):
        for j in rt.query(g):
            if j <= i:
                continue
            x = g.intersection(rg[j])
            for q in (x.geoms if hasattr(x, 'geoms') else [x]):
                if q.geom_type == 'Point':
                    rcuts[i].append(g.project(q)); rcuts[j].append(rg[j].project(q))
        for at in (0, -1):  # ends that touch another road exactly
            end = Point(g.coords[at])
            for j in rt.query(end.buffer(0.1)):
                if j != i and rg[j].distance(end) < 0.1:
                    rcuts[j].append(rg[j].project(end))
    return rg, rt, rcuts
