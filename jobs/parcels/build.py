# Parcels map data: for each lot (each piece of the Province's property parcels in town, hub pei_parcels, the same set as
# Housing Density's Lots tab, slivers under 100 m2 joined to a touching piece of their PID; a PID in several pieces is keyed
# PID-1, PID-2, biggest first, with `split` giving the browser a point inside each piece):
#   addresses  its civic addresses (hub pei_civic_addresses)
#   numbers    civic numbers to write on the map: [number, lng, lat], in the lot's middle (one number) or on the address points
#   coastal    touches the water (within 1 m of jobs/parcels/water.geojson, make_water.py), even at a point
#   frontage   metres of its edge that touch no other lot (any parcel within 1 m, including the lots just outside town in
#              jobs/parcels/outside.geojson) and aren't on the water, i.e. along a road; pieces under 5 m are slivers and don't count.
#              Some roads are parcels themselves (a Town road lot, a condo's common land with its lane, highway strips): an edge
#              shared with a parcel that carries 20 m or more of a road (the site's Roads layer) counts too, where it's within
#              15 m of that road, so the lots along it get their frontage and their side lines don't.
#              Which sides of each piece are frontage go in `frontSides` for the Frontage tab to draw.
#   empty      a lot with room to build on: no building on it, not a park, at least 15 m of frontage and at least 15 m wide
#              (so a house fits; a walkway or leftover strip is too narrow). Any size, farm fields included, and no one-off
#              exceptions (Derek 2026-12-07). Three kinds by Bylaw #56 zone (EMPTY_KINDS: residential, mixed use, industrial;
#              jobs/parcels/zones-bylaw56.json, from the zoning-extract in sandbox-projects); a lot newer than that file (no
#              zone) counts as residential. A lot short of frontage counts if it reaches the road through empty lots of its kind.
#   types      lot types for the Typology tab, see TYPES below.
# Buildings: Derek's uMap Building Footprints map (map 12): his Housing Density outlines (its map layers) and its
# Commercial/Industrial/Institutional Buildings layer (dataOnly, traced by Derek from Dec 2026), both read from the site's
# housing-density.json (refreshed nightly by fetch-umap), so a dev run sees his latest uMap edits (Derek 2026-12-11). The Province's own footprints aren't used: many are stale (Derek 2026-12-08).
# 30 m2 or more (sheds left out), counted on a lot when 20 m2 or more of one sits on it.
# Parks: stratford_parks_open_space covering over half the lot. The outlines and acres the browser draws come from Housing
# Density's file (housing-density-parcels.json, jobs/housing_parcels/build.py), so it loads them once for both maps.
#   python jobs/parcels/build.py         (needs shapely, like housing_streets and walking_network)
# The hub query runs through HUB_PSQL (as in .env for fetch-lookup.mjs), else `docker exec maps-db psql` (on elsa).
# Writes src/static/data/parcels.json (the map's data file: Info text, background, and `parcels`).
import json
import math
import os
import re
import shlex
import statistics
import subprocess
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

from shapely.geometry import LineString, Point, Polygon, mapping, shape
from shapely.ops import linemerge, nearest_points, polylabel, substring, transform, unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'jobs' / 'parcels'
OUT = ROOT / 'src' / 'static' / 'data' / 'parcels.json'
ZONES = json.loads((HERE / 'zones-bylaw56.json').read_text(encoding='utf-8'))
RESIDENTIAL = {'RL', 'RM1', 'RM2', 'RH', 'RN'}
# Empty lots come in three kinds, by zone (Derek 2026-12-08). Other zones (agricultural, open space, institutional) don't count.
EMPTY_KINDS = {'res': RESIDENTIAL, 'mixed': {'GMU', 'WMU', 'CMU'}, 'ind': {'M1', 'M2'}}
# Government land: lots owned by a government or public body in the Town's parcel records (hub stratford_parcels; the same
# owner list as the Google My Maps layer, sandbox-projects/scripts/stratford-data-scraper/owners.py), and the placeholder PIDs the Province gives public land (111111, 222222,
# 444444). 516021 is Town land with a numbered company on the record (the Town says it owns it; the trail runs through it).
# Shown as a Base layer, and never residential: not empty lots, and not typed as a small residential lot (Derek 2026-12-07).
# Only the PIDs and outlines come out of the hub, never owner names. A lot also counts when 90% or more of it is inside one of
# those parcels: the Province renumbers lots after the Town's records were taken (1198118, once 328062). Not the Town's Town-owned property layer: it lists whole developer
# PIDs (882084, 289637), likely for park land inside them.
GOVERNMENT = {'111111', '222222', '444444', '516021'}
GOVERNMENT_OWNERS = ['TOWN OF STRATFORD', 'GOVERNMENT OF PRINCE EDWARD ISLAND', 'PEI HOUSING CORPORATION', 'GOVERNMENT OF CANADA',
                     'STRATFORD UTILITY CORPORATION', 'STRATFORD UTILITY CORP', 'VILLAGE OF SOUTHPORT',
                     'CHARLOTTETOWN AREA DEVELOPMENT CORPORATION', 'BUNBURY SOUTHPORT POLLUTION CONTROL COMMISSION',
                     'CROSSROADS COMMUNITY COUNCIL', 'REGIONAL ADMINISTRATIVE SCHOOL UNIT NO 3', 'CROSS ROADS UTILITY CORPORATIO N',
                     'STRATFORD BUSINESS PARK CORPORATION INC', 'CROSSROADS COMMUNITY IMPROVEMENT COMMITTEE', 'COMMUNITY OF BUNBURY',
                     'COMMUNITY OF STRATFORD', 'COMUNITY OF CROSS ROADS', 'STRATFORD COMMUNITY SENIORS COMPLEX LTD']


GOV_LOTS = set()  # lot keys on government land, set in measure()
# Ownership Derek knows the Town's records get wrong (2026-12-07), by lot key: True = government land, False = not.
# 85 Clarey Way was sold after the records were taken; the second piece of 859009 is the Town's though the PID's record
# names the owner of 28/30 Aspin Crescent (Dolibarr TK2612-0097). Drop an entry once the records agree.
OWNER_FIXES = {'1191980': False, '859009-2': True}


def zone(key):
    """A lot's Bylaw #56 zone; a lot newer than the zone file counts as residential (RL), government land as not."""
    return 'GOV' if key in GOV_LOTS else ZONES.get(pid_of(key), 'RL')
# Parcels left off every stratfordmaps map: the list lives in jobs/housing_parcels/build.py.
DROPPED_PIDS = re.search(r"DROPPED_PIDS = (\[.*?\])", (ROOT / 'jobs' / 'housing_parcels' / 'build.py').read_text(encoding='utf-8')).group(1)
DROPPED_PIDS = json.loads(DROPPED_PIDS.replace("'", '"'))
MIN_PARCELS = 3000  # about 4,900 in Dec 2026; fewer means the hub is broken, so keep the last file

SQL = """
select json_build_object('k', 'p', 'pid', attrs->>'PID', 'g', st_asgeojson(geom, 7)::json)
from canonical.feature where dataset_id = 'pei_parcels' and state is distinct from 'stale' and trim(attrs->>'PID') <> all(array[%(dropped)s]::text[])
order by attrs->>'PID', (attrs->>'OBJECTID')::bigint;
select json_build_object('k', 'a', 'pid', attrs->>'PID', 'no', (attrs->>'STREET_NO')::int, 'st', attrs->>'STREET_NM',
  'xy', json_build_array(round(st_x(st_pointonsurface(geom))::numeric, 6), round(st_y(st_pointonsurface(geom))::numeric, 6)))
from canonical.feature where dataset_id = 'pei_civic_addresses' and state is distinct from 'stale' and attrs->>'STREET_NO' is not null;
select json_build_object('k', 'park', 'g', st_asgeojson(geom, 7)::json) from canonical.feature
where dataset_id = 'stratford_parks_open_space' and state is distinct from 'stale';
select json_build_object('k', 'gov', 'pid', trim(attrs->>'PID'), 'g', st_asgeojson(geom, 7)::json) from canonical.feature
where state is distinct from 'stale' and dataset_id = 'stratford_parcels' and (upper(regexp_replace(trim(coalesce(attrs->>'LASTNAME', '') || ' ' || coalesce(attrs->>'FIRSTNAME', '')), '[[:space:]]+', ' ', 'g'))
    = any(array[%(owners)s]));
""" % {'owners': ', '.join(f"'{o}'" for o in GOVERNMENT_OWNERS), 'dropped': ', '.join(f"'{p}'" for p in DROPPED_PIDS)}

# Metres on a flat grid centred on Stratford (good to well under 1% across town).
K = math.cos(math.radians(46.22))
to_m = lambda x, y, z=None: (x * K * 111320, y * 110574)  # noqa: E731
to_deg = lambda x, y, z=None: (round(x / (K * 111320), 5), round(y / 110574, 5))  # about 1 m  # noqa: E731
ACRE = 4046.8564224

# Street names come in capitals with short endings ("SAULS PRIDE CR"): spelled out as in fetch-lookup.mjs.
ENDINGS = {'AV': 'Avenue', 'BL': 'Boulevard', 'CL': 'Close', 'CR': 'Crescent', 'CRT': 'Court', 'DR': 'Drive', 'GT': 'Gate', 'HT': 'Heights', 'HTS': 'Heights',
           'HWY': 'Highway', 'LG': 'Landing', 'LN': 'Lane', 'PL': 'Place', 'RD': 'Road', 'RW': 'Row', 'ST': 'Street', 'TERR': 'Terrace', 'WY': 'Way'}


def title(s):
    s = re.sub(r"(^|[\s'-])([a-z])", lambda m: m[1] + m[2].upper(), s.lower())
    s = re.sub(r'\bMc([a-z])', lambda m: 'Mc' + m[1].upper(), s)
    return re.sub(r'\bMac([a-z])(?=[a-z]{3})', lambda m: 'Mac' + m[1].upper(), s)


def street_name(s):
    words = s.split()
    end = ENDINGS.get(words[-1])
    return title(' '.join(words[:-1] if end else words)) + (f' {end}' if end else '')


def hub_rows():
    cmd = os.environ.get('HUB_PSQL')
    if not cmd:
        env = ROOT / '.env'
        if env.exists():
            cmd = next((l.split('=', 1)[1].strip() for l in env.read_text(encoding='utf-8').splitlines() if l.startswith('HUB_PSQL=')), None)
    cmd = shlex.split(cmd) if cmd else ['docker', 'exec', '-i', 'maps-db', 'psql', '-U', 'datahub', '-d', 'datahub', '-At']
    out = subprocess.run(cmd, input=SQL, capture_output=True, text=True, encoding='utf-8', check=True).stdout
    return [json.loads(l) for l in out.splitlines() if l.startswith('{')]


def load(name):
    return transform(to_m, shape(json.loads((HERE / name).read_text(encoding='utf-8'))))


def parts(g):
    return list(getattr(g, 'geoms', [g]))


def parts_l(g):  # the lines in a geometry
    return [x for x in parts(g) if x.geom_type == 'LineString'] + [y for x in parts(g) if x.geom_type == 'MultiLineString' for y in x.geoms]


def parts_p(g):  # the points in a geometry
    return [x for x in parts(g) if x.geom_type == 'Point'] + [y for x in parts(g) if x.geom_type == 'MultiPoint' for y in x.geoms]


def pid_of(key):
    """A lot's PID: its key, without the -2, -3 of a PID drawn in separate parts."""
    return key.split('-')[0]


def by_key(key):
    return (int(pid_of(key)), key)


def lot_for(pid, pt, lots, keys):
    """The lot (key) of a PID that a point (an address) belongs to: the nearest of its parts."""
    ks = keys.get(pid, [])
    return ks[0] if len(ks) == 1 else min(ks, key=lambda k: lots[k].distance(pt)) if ks else None


def measure(rows):
    town, water, outside = load('../housing_streets/town_boundary.geojson'), load('water.geojson').buffer(3), load('outside.geojson')
    pieces = [(r['pid'], transform(to_m, shape(r['g'])).buffer(0)) for r in rows if r['k'] == 'p']
    pieces = [(pid, g) for pid, g in pieces if not g.is_empty]
    others = [g for _, g in pieces] + parts(outside)
    tree = STRtree(others)
    roads = load_roads()
    rtree = STRtree([g for _, _, g in roads])
    carried = {}  # index in `others` -> the road lines inside that parcel (only parcels carrying 20 m or more)
    for j, g in enumerate(others):
        inside = [roads[k][2].intersection(g) for k in rtree.query(g)]
        inside = [x for x in inside if not x.is_empty]
        if inside and sum(x.length for x in inside) >= 20:
            carried[j] = unary_union(inside)
    # A lot: each piece of a PID on its own, keyed PID-1, PID-2... biggest first when a PID has several. New house lots often
    # stay under the developer's PID until they get their own (398552: a 52-acre field plus ten house lots), so pieces are
    # the real lots (Derek 2026-12-07). Pieces of one PID still join when a building is drawn across them (10 m2 or more on
    # each: one property drawn in two pieces, as Housing Density's Lots tab does), and a sliver under 100 m2 joins the
    # biggest piece of its PID it touches.
    blds = [transform(to_m, shape(r['g'])).buffer(0) for r in rows if r['k'] == 'b']
    btree = STRtree(blds)
    in_town = defaultdict(list)
    for i, (pid, g) in enumerate(pieces):
        if town.contains(g.representative_point()):  # else a neighbour only (its middle is outside town), as in housing_parcels
            in_town[pid].append(i)
    key_of = {}
    for pid, idx in in_town.items():
        idx = sorted(idx, key=lambda i: -pieces[i][1].area)
        groups = [[i] for i in idx if pieces[i][1].area >= 100]
        for b in {j for i in idx for j in btree.query(pieces[i][1])}:
            on = [gr for gr in groups if any(blds[b].intersection(pieces[i][1]).area >= 10 for i in gr)]
            if len(on) > 1:
                groups = [gr for gr in groups if gr not in on] + [sorted((i for gr in on for i in gr), key=lambda i: -pieces[i][1].area)]
        for i in idx:
            if pieces[i][1].area < 100:
                host = next((gr for gr in groups if any(pieces[j][1].distance(pieces[i][1]) < 1 for j in gr)), None)
                host.append(i) if host else groups.append([i])
        groups.sort(key=lambda gr: -sum(pieces[j][1].area for j in gr))
        for n, gr in enumerate(groups, 1):
            for j in gr:
                key_of[j] = pid if len(groups) == 1 else f'{pid}-{n}'
    # Frontage, one straight side at a time: a side is frontage unless most of it lies along another lot (within 1 m: the
    # Province's lines don't always meet) or the water. Against a parcel carrying a road it is frontage only where the road
    # runs along it or ends at it (22 Scotiaview Heights, at the dead end), not where the road crosses it (Mourning Dove Lane
    # runs through 2/6 and 8/10: the line between them isn't a streetline). Where a road crosses from one lot into the next,
    # the lot further from the street (along the roads) gets a BAR_M bar there: it passes through to get out (Derek 2026-12-11).
    # Whole sides, so a lot's frontage runs corner to corner (Derek 2026-12-11: the old edge test trimmed 1 m off each end).
    def along(seg, lines):
        """Where these road lines run along the side (within 20 m and 35 degrees) for half its length or more: the side
        each side of the road it is on (+1 or -1), else 0. A road crossing the side doesn't count."""
        (ax, ay), (bx, by) = seg.coords[0], seg.coords[-1]
        sh, zone, mid = math.atan2(by - ay, bx - ax), seg.buffer(20), seg.interpolate(0.5, normalized=True)
        par, best = [], None
        for ln in lines:
            for x in parts_l(ln.intersection(zone)):
                for a, b in zip(x.coords, x.coords[1:]):
                    d = abs(math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]) - sh)) % 180
                    if min(d, 180 - d) <= 35:
                        piece = LineString([a, b])
                        par.append(piece)
                        if best is None or piece.distance(mid) < best[0]:
                            best = (piece.distance(mid), a, b)
        if not par or seg.intersection(unary_union(par).buffer(20)).length < seg.length / 2:  # half the side within 20 m of it
            return 0
        _, a, b = best
        return 1 if (b[0] - a[0]) * (mid.y - a[1]) - (b[1] - a[1]) * (mid.x - a[0]) > 0 else -1

    # Dead ends: road line ends not within 3 m of another road line.
    dead_ends = []
    for k, (_, _, rg) in enumerate(roads):
        for ln in parts_l(rg):
            for e in (Point(ln.coords[0]), Point(ln.coords[-1])):
                if not any(o != k and roads[o][2].distance(e) < 3 for o in rtree.query(e.buffer(3))):
                    dead_ends.append(e)
    dtree = STRtree(dead_ends) if dead_ends else None

    def ends_at(seg, lines):  # a dead end within 20 m, head-on to the side (45 degrees or more off it), the road not crossing it
        if dtree is None or any(ln.intersects(seg) for ln in lines):
            return False
        (ax, ay), (bx, by) = seg.coords[0], seg.coords[-1]
        for k in dtree.query(seg.buffer(20)):
            e = dead_ends[k]
            if e.distance(seg) > 20 or not any(ln.distance(e) < 0.5 for ln in lines):
                continue
            t = seg.project(e)
            if not 0.5 < t < seg.length - 0.5:  # head-on only: the end faces along the side, not just its corner (Derek 2026-12-12)
                continue
            q = seg.interpolate(t)
            vx, vy = q.x - e.x, q.y - e.y
            n = math.hypot(vx, vy) * math.hypot(bx - ax, by - ay)
            if not n or abs(vx * (bx - ax) + vy * (by - ay)) / n <= math.cos(math.radians(45)):
                return True
        return False

    # Distance along the roads to the street (road on land with no parcel), for the bars: road lines cut at every vertex and
    # every 10 m, joined where they meet (within 3 m), from every point not on a parcel.
    nodes, adj, on_line = [], defaultdict(list), []
    for k, (_, _, rg) in enumerate(roads):
        for ln in parts_l(rg):
            ds = sorted({0.0, ln.length} | {ln.project(Point(c)) for c in ln.coords} | {float(d) for d in range(10, int(ln.length), 10)})
            ids = []
            for d in ds:
                nodes.append(ln.interpolate(d))
                ids.append(len(nodes) - 1)
            for (d1, a), (d2, b) in zip(zip(ds, ids), zip(ds[1:], ids[1:])):
                adj[a].append((b, d2 - d1))
                adj[b].append((a, d2 - d1))
            on_line.append((ln, ds, ids))
    ntree = STRtree(nodes)
    for ln, ds, ids in on_line:
        for e in (ids[0], ids[-1]):
            for o in ntree.query(nodes[e].buffer(3)):
                if o != e and o not in ids:
                    adj[e].append((o, nodes[e].distance(nodes[o])))
                    adj[o].append((e, nodes[e].distance(nodes[o])))
    import heapq
    ptree = STRtree([g for _, g in pieces])
    dist = {n: 0.0 for n in range(len(nodes)) if not any(pieces[j][1].contains(nodes[n]) for j in ptree.query(nodes[n]))}
    heap = [(0.0, n) for n in dist]
    while heap:
        d, n = heapq.heappop(heap)
        if d > dist.get(n, 1e18):
            continue
        for o, w in adj[n]:
            if d + w < dist.get(o, 1e18):
                dist[o] = d + w
                heapq.heappush(heap, (d + w, o))
    line_of = {id(ln): (ds, ids) for ln, ds, ids in on_line}

    def to_street(ln, d):  # distance to the street from d along ln, leaving towards its start and towards its end
        ds, ids = line_of[id(ln)]
        import bisect
        b = bisect.bisect_left(ds, d)
        a = max(b - 1, 0) if b >= len(ds) or ds[b] != d else b
        b = min(b, len(ds) - 1)
        return dist.get(ids[a], 1e18) + d - ds[a], dist.get(ids[b], 1e18) + ds[b] - d

    BAR_M = 8  # a lane's width (Derek 2026-12-11)

    def bars(g, fronts):
        """Where a road crosses into this lot from the next one, and this lot is the further from the street: a BAR_M bar
        on its line, centred on the crossing. Not where the line is already frontage."""
        out = []
        F = unary_union(fronts).buffer(1) if fronts else None
        for poly in parts(g):
            ring = LineString(poly.exterior.coords)
            for k in rtree.query(ring):
                for ln in parts_l(roads[k][2]):
                    if id(ln) not in line_of:
                        continue
                    for pt in parts_p(ln.intersection(ring)):
                        if F is not None and F.contains(pt):
                            continue
                        d = ln.project(pt)
                        back, ahead = to_street(ln, d)
                        inside_ahead = poly.contains(ln.interpolate(min(d + 1, ln.length)))
                        mine, theirs = (ahead, back) if inside_ahead else (back, ahead)
                        if theirs < mine and theirs < 1e17:  # out through here is the way to the street
                            e = ring.project(pt)
                            out.append(substring(ring, max(e - BAR_M / 2, 0), min(e + BAR_M / 2, ring.length)))
        return out

    def free_runs(g, i, coords=False):
        near = [j for j in tree.query(g.buffer(1)) if j != i]
        rl = [j for j in near if j in carried]
        N = unary_union([others[j].buffer(1) for j in near if j not in carried]) if len(rl) < len(near) else None
        R = unary_union([others[j].buffer(1) for j in rl]) if rl else None
        RX = list({id(x): x for j in rl for k in rtree.query(others[j]) for x in parts_l(roads[k][2]) if x.intersects(others[j])}.values())  # whole lines
        W = water if g.distance(water) < 1 else None
        out = []
        for pi, poly in enumerate(parts(g)):
            cs = list(poly.exterior.coords)
            m = len(cs) - 1
            free = []
            for a, b in zip(cs, cs[1:]):
                seg = LineString([a, b])
                half = seg.length / 2
                on = lambda X: X is not None and seg.intersection(X).length > half  # noqa: E731
                free.append(seg.length > 0 and not on(W) and not on(N) and not (on(R) and not (along(seg, RX) or ends_at(seg, RX))))
            if all(free):
                runs = [(0, m)]
            else:  # runs of free sides, starting after a shared one so a run can wrap past the ring's start
                s0 = free.index(False) + 1
                runs, k = [], 0
                while k < m:
                    if free[(s0 + k) % m]:
                        st = k
                        while k < m and free[(s0 + k) % m]:
                            k += 1
                        runs.append(((s0 + st) % m, k - st))
                    else:
                        k += 1
            for st, n in runs:
                pts = [cs[(st + t) % m] for t in range(n + 1)]
                if LineString(pts).length >= 3:  # under 3 m: lines that don't quite meet, not frontage
                    out.append([pi, st, n] if coords else pts)
        return out
    front_lines, geo, bar_of = defaultdict(list), defaultdict(list), {}
    for i, (pid, g) in enumerate(pieces):
        if i not in key_of:
            continue
        pid = key_of[i]  # the lot's key from here on
        geo[pid].append(g)
        fr = [LineString(c) for c in free_runs(g, i)]
        bar_of[i] = bars(g, fr)
        front_lines[pid] += fr + bar_of[i]
    # A built piece with no frontage that touches an unbuilt piece of its PID with frontage is one lot with it: that piece
    # is the house's way to the road (58 Harland View Drive's driveway strip onto the bulb, Derek 2026-12-09). Empty back
    # land stays its own lot. Keys renumbered biggest first.
    has_bld = lambda g: any(blds[j].intersection(g).area >= 10 for j in btree.query(g))
    flen = {k: sum(l.length for l in front_lines[k]) for k in geo}
    by_pid = defaultdict(list)
    for k in geo:
        by_pid[pid_of(k)].append(k)
    for pid, ks in by_pid.items():
        if len(ks) < 2:
            continue
        shapes = {k: unary_union(geo[k]) for k in ks}
        built = {k: has_bld(shapes[k]) for k in ks}
        merged = {k: k for k in ks}
        for k in ks:
            if flen[k] < 1 and built[k]:
                outs = [j for j in ks if j != k and flen[j] >= 5 and not built[j] and shapes[j].distance(shapes[k]) < 1]
                if outs:
                    merged[k] = max(outs, key=lambda j: flen[j])
        if all(merged[k] == k for k in ks):
            continue
        groups = defaultdict(list)
        for k in ks:
            groups[merged[k]].append(k)
        order = sorted(groups, key=lambda r: -sum(unary_union(geo[k]).area for k in groups[r]))
        new_geo, new_lines = {}, {}
        for n, r in enumerate(order, 1):
            nk = pid if len(order) == 1 else f'{pid}-{n}'
            new_geo[nk] = [g for k in groups[r] for g in geo[k]]
            new_lines[nk] = [l for k in groups[r] for l in front_lines[k]]
        renamed = {}
        for n, r in enumerate(order, 1):
            for k in groups[r]:
                renamed[k] = pid if len(order) == 1 else f'{pid}-{n}'
        for i in key_of:
            if key_of[i] in renamed and pid_of(key_of[i]) == pid:
                key_of[i] = renamed[key_of[i]]
        for k in ks:
            geo.pop(k, None); front_lines.pop(k, None)
        geo.update(new_geo); front_lines.update(new_lines)
    lots = {pid: unary_union(gs) for pid, gs in geo.items()}
    front = {pid: sum(l.length for l in front_lines[pid]) for pid in lots}

    # Built lots and parks, for the empty lots.
    bld = [transform(to_m, shape(r['g'])).buffer(0) for r in rows if r['k'] == 'b']
    parks = unary_union([transform(to_m, shape(r['g'])).buffer(0) for r in rows if r['k'] == 'park'])
    btree = STRtree(bld)
    pids = list(lots)
    built = {p: any(lots[p].intersection(bld[j]).area >= 20 for j in btree.query(lots[p])) for p in pids}
    acres = {p: lots[p].area / ACRE for p in pids}
    gov_land = unary_union([transform(to_m, shape(r['g'])).buffer(0) for r in rows if r['k'] == 'gov'])
    GOV_LOTS.update(p for p in pids if OWNER_FIXES.get(p, OWNER_FIXES.get(pid_of(p), pid_of(p) in GOVERNMENT or lots[p].intersection(gov_land).area >= 0.9 * lots[p].area)))
    # Empty: room for a house, judged on the lot itself (Derek 2026-12-07: comparing with the built lots beside it failed in new
    # subdivisions, where most neighbours are empty too, and beside corner lots with long frontage).
    def width(g):  # the short side of the smallest rectangle around the lot
        c = g.minimum_rotated_rectangle.exterior.coords
        return min(math.dist(c[0], c[1]), math.dist(c[1], c[2]))
    kind = {p: next((k for k, zs in EMPTY_KINDS.items() if zone(p) in zs), None) for p in pids}
    # Road land isn't an empty lot: a lot with over half its area within 10 m of a Roads line (private lanes included),
    # like the parcel under the private Brickmaker and Keystone Way (1140649). A field with a road crossing it still counts.
    road_lines = [g for _, _, g in load_roads()]
    rtree_ = STRtree(road_lines)

    def has_road(g):
        near = unary_union([road_lines[j].buffer(10) for j in rtree_.query(g.buffer(10))])
        return not near.is_empty and g.intersection(near).area > g.area / 2
    road_land = [p for p in pids if has_road(lots[p].buffer(0))]
    # Part of a built property: an unbuilt piece under 12% of the size of a built piece of the same PID is that home's
    # extra land, so it scales with the property. A developer's unsold lots are about the size of the built ones, so they
    # still count (Derek 2026-12-08).
    # Roads through the lot (Roads and the Streets map's Service Roads, 4 m or more in from its lot lines) taking up 10% or
    # more of it, at 8 m wide: it's in use (50 Ducks Landing, the private lanes across 27 Henry Lane). A long lot with a
    # short lane across a corner still counts (20 Stratford Road, Derek 2026-12-08).
    service = [transform(to_m, shape(f['geometry'])) for l in json.loads((ROOT / 'src/static/data/streets.json').read_text(encoding='utf-8'))['layers']
               if l['name'] == 'Service Roads' for f in l['features'] if f.get('geometry')] + road_lines
    stree = STRtree(service)

    def on_service_road(g):
        inner = g.buffer(-4)
        return not inner.is_empty and 8 * sum(service[j].intersection(inner).length for j in stree.query(inner)) >= 0.1 * g.area
    built_size = defaultdict(float)
    for p in pids:
        if built[p]:
            built_size[pid_of(p)] = max(built_size[pid_of(p)], lots[p].area)
    # Homes: a residential outline with more than half of it on the lot (a neighbour's house drawn over the line doesn't count).
    res_b = [transform(to_m, shape(r['g'])).buffer(0) for r in rows if r['k'] == 'b' and r['res']]
    rtree_b = STRtree(res_b)
    homes = {k: int(any(res_b[j].intersection(lots[k]).area > res_b[j].area / 2 for j in rtree_b.query(lots[k]))) for k in lots}
    by_pid = defaultdict(list)
    for k in lots:
        by_pid[pid_of(k)].append(k)
    # Wetlands and the 15 m no-build buffer from the Watershed map: a lot more than half covered can't be built on (329060).
    ws = json.loads((ROOT / 'src/static/data/watershed.json').read_text(encoding='utf-8'))
    wet = unary_union([transform(to_m, shape(f['geometry'])).buffer(0) for l in ws.get('layers', []) + ws.get('dataOnly', [])
                       if l['name'] in ('Wetlands', 'No-build buffer (15 m)') for f in l['features'] if 'Polygon' in f['geometry']['type']])
    # Part of a house lot, not an empty lot: under 2.5 acres, under 15 m of its own frontage, and touching a piece of its own
    # parcel ID with a home on it (401000's piece beside 54 Harland View Drive, Derek 2026-12-10).
    side = {p for p in pids if lots[p].area < 2.5 * ACRE and front[p] < 15
            and any(homes[q] and q != p and lots[p].distance(lots[q]) < 1 for q in by_pid[pid_of(p)])}
    cand = [p for p in pids if kind[p] and not built[p] and width(lots[p]) >= 15 and lots[p].intersection(parks).area <= lots[p].area / 2
            and p not in set(road_land) and lots[p].area >= built_size[pid_of(p)] * 0.12
            and not on_service_road(lots[p]) and lots[p].intersection(wet).area <= lots[p].area / 2 and p not in side]
    # Frontage, or 15 m of lot line on road land (a road on its own parcel, like the end of Swallow Drive past 14).
    rltree = STRtree([lots[q] for q in road_land])
    on_road_land = {p for p in cand if sum(lots[p].buffer(0.5).intersection(lots[road_land[j]].boundary).length for j in rltree.query(lots[p].buffer(1))) >= 15}
    empty = {p for p in cand if front[p] >= 15 or p in on_road_land}
    # A lot without the frontage still counts if it shares 15 m or more of lot line with an empty lot of the same kind that
    # has it (or reaches one that way): they'd likely be developed together (Derek 2026-12-08).
    ctree, cg = STRtree([lots[p] for p in cand]), [lots[p] for p in cand]
    grew = True
    while grew:
        grew = False
        for i, p in enumerate(cand):
            if p in empty:
                continue
            for j in ctree.query(cg[i].buffer(1)):
                q = cand[j]
                if q in empty and kind[q] == kind[p] and cg[i].buffer(0.5).intersection(cg[j].boundary).length >= 15:
                    empty.add(p)
                    grew = True
                    break
    empty_res = {p for p in empty if kind[p] == 'res'}
    empty = {k: sorted((p for p in empty if kind[p] == k), key=by_key) for k in EMPTY_KINDS}
    # Any lot that touches the water counts, even by a point or a narrow arm (9 Scotiaview Heights, 20 Cottage Lane,
    # 10 Carrington Road, 4 Chelsea Lane: Derek 2026-12-07).
    raw_water = load('water.geojson')
    coastal = {p for p in pids if lots[p].distance(raw_water) < 1}
    # Access: a piece that can't be a lot on its own (no home on it and not an empty residential lot) and is under
    # 2.5 acres joins the touching piece of its parcel ID it shares the most lot line with, preferring one that is a lot. Pieces
    # that are lots on their own never join (Derek 2026-12-10). Its key is the biggest piece's; typoKey maps the others to it.
    alone = lambda k: homes[k] or k in empty_res  # noqa: E731
    tkey = {}
    for ks in by_pid.values():
        ks = sorted(ks, key=lambda k: -lots[k].area)
        root = {k: k for k in ks}
        find = lambda k: k if root[k] == k else find(root[k])  # noqa: E731
        for a in ks:
            if alone(a) or lots[a].area >= 2.5 * ACRE:
                continue
            near = [b for b in ks if b != a and lots[a].distance(lots[b]) < 1]
            if not near:
                continue
            b = max(near, key=lambda x: (bool(alone(x)), lots[a].boundary.intersection(lots[x].buffer(0.5)).length))
            ra, rb = find(a), find(b)
            if ra != rb:
                keep, gone = min(ra, rb, key=ks.index), max(ra, rb, key=ks.index)
                root[gone] = keep
        for k in ks:
            tkey[k] = find(k)
    t_members = defaultdict(list)
    for k, r in tkey.items():
        t_members[r].append(k)
    t_lots = {r: unary_union([lots[k] for k in ks]) for r, ks in t_members.items()}
    t_lines = {r: [l for k in ks for l in front_lines[k]] for r, ks in t_members.items()}
    t_geo = {r: [g for k in ks for g in geo[k]] for r, ks in t_members.items()}
    t_coastal = {r for r, ks in t_members.items() if any(k in coastal for k in ks)}
    t_empty = {r for r, ks in t_members.items() if any(k in empty_res for k in ks)}
    types = typology(t_lots, defaultdict(list, t_lines), t_coastal, parks, rows, t_geo, t_empty)
    typo_key = {k: r for k, r in sorted(tkey.items()) if k != r}
    # Land not parcelled out: inside the town boundary, not the harbour or river, and under no parcel (mostly road allowances).
    # Gaps under 2 m wide (lines that don't quite meet) are dropped. A Base layer (Derek 2026-12-07).
    gaps = town.difference(raw_water).difference(unary_union([g.buffer(0.2) for _, g in pieces]))
    gaps = gaps.buffer(-1).buffer(1)
    exact = lambda x, y, z=None: (round(x / (K * 111320), 6), round(y / 110574, 6))  # noqa: E731
    unparcelled = {'acres': round(gaps.area / ACRE), 'geometry': mapping(transform(exact, gaps.simplify(0.5)))}
    # The Frontage tab draws frontage on the site's own pieces (housing-density-parcels.json, simplified, so their points
    # differ from the hub's): for each piece (by its place in that file), its frontage sides as [polygon, first point, sides].
    lines, bar_lines = {}, {}
    site = json.loads((ROOT / 'src/static/data/housing-density-parcels.json').read_text(encoding='utf-8'))['parcels']
    for fi, (fpid, _, fg) in enumerate(site):
        g = transform(to_m, shape(fg))
        own = [j for j in tree.query(g) if j < len(pieces) and pieces[j][0].strip() == str(fpid).strip() and j in key_of]
        if not own:
            continue
        i = max(own, key=lambda j: pieces[j][1].intersection(g.buffer(0)).area)
        runs = free_runs(g, i, coords=True)
        if runs:
            lines[fi] = runs
        if bar_of.get(i):
            bar_lines[fi] = [[list(to_deg(*c)) for c in b.coords] for b in bar_of[i]]
    # Split PIDs: each piece's key and a point inside it, so the browser can tell the parts apart (it draws Housing Density's pieces).
    split = defaultdict(list)
    for i, k in key_of.items():
        if k != pieces[i][0]:
            split[pieces[i][0]].append([k, *to_deg(*pieces[i][1].representative_point().coords[0])])
    return lots, {p: round(front[p]) for p in pids}, sorted(coastal, key=by_key), empty, lines, types, dict(sorted(split.items())), unparcelled, typo_key, bar_lines


# Lot types (Access tab; the Shape tab was dropped, its flag lots moved here, Derek 2026-12-11). Only lots with one home on them get the street and water types: exactly one of the
# Town's residential building outlines (stratford_residential_buildings, Derek's Housing Density outlines; 20 m2 or more of
# it on the lot), so a lot with several buildings (a condo campus like 1061167) isn't typed (Derek 2026-12-06). A building
# may hold several homes. Large undeveloped (land with no building of 60 m2 or more; a shed doesn't count) and Waterfront
# (any coastal lot) go on every lot.
# Streets come from the site's Roads layer (src/static/data/streets.json, Streets map in uMap): each 5 m of frontage goes to
# the nearest road within 40 m. The front of a lot is the frontage nearest its civic address point.
TYPES = ['interior', 'corner', 'through', 'triple', 'flag', 'culdesac', 'mainroad', 'waterfront']

def load_roads():
    streets = json.loads((ROOT / 'src' / 'static' / 'data' / 'streets.json').read_text(encoding='utf-8'))
    for l in streets.get('dataOnly', []):
        if l['name'] == 'Roads':
            return [(f['properties'].get('name', ''), f['properties'].get('Type', ''), transform(to_m, shape(f['geometry']))) for f in l['features'] if f.get('geometry')]
    sys.exit('No Roads layer in src/static/data/streets.json (run fetch-umap.mjs first).')


def heading(line, pt):
    """Direction (degrees, 0 to 180) of a line near a point."""
    d = line.project(pt)
    a, b = line.interpolate(max(0, d - 3)), line.interpolate(min(line.length, d + 3))
    return math.degrees(math.atan2(b.y - a.y, b.x - a.x)) % 180


def alongside(front, pt, road):
    """The frontage runs along the road here (within 35 degrees). A side edge running from one street across to another, beside
    land with no parcel on it (Province land between 15 and 23 Picton Beete Crescent, Derek 2026-12-06), doesn't."""
    diff = abs(heading(front, pt) - heading(road, road.interpolate(road.project(pt))))
    return min(diff, 180 - diff) <= 35


def bent(ln, street_at, lot):
    """A bend: two straight runs (within 20 degrees, 12 m or more) along the line, on the same street (street_at(run, point):
    the public street the run runs along, or None), whose directions differ by 40 degrees or more, with the street turning
    around the lot (the line between the two runs crosses the lot). A lot on the outside of a curve, its frontage
    hollowed in (15 Ferguson Avenue, 22 Strathearn Lane), isn't a corner (Derek 2026-12-09)."""
    c = list(ln.simplify(2).coords)
    runs, cur, length = [], None, 0
    for a, b in zip(c, c[1:]):
        h = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        seg = math.dist(a, b)
        if cur is not None and abs((h - cur + 180) % 360 - 180) <= 20:
            cur = cur + ((h - cur + 180) % 360 - 180) * seg / (length + seg)  # running average heading
            length += seg
            end = b
        else:
            if cur is not None:
                runs.append((cur, length, start, end))
            cur, length, start, end = h, seg, a, b
    if cur is not None:
        runs.append((cur, length, start, end))
    mid = lambda a, b: Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    long_runs = [(h, street_at(LineString([a, b]), mid(a, b)), mid(a, b)) for h, l, a, b in runs if l >= 12]
    inner = lot.buffer(-0.5)
    return any(sx and sx == sy and abs((x - y + 180) % 360 - 180) >= 40 and inner.contains(mid(mx.coords[0], my.coords[0]))
               for i, (x, sx, mx) in enumerate(long_runs) for y, sy, my in long_runs[i + 1:])

def typology(lots, front_lines, coastal, parks, rows, geo, empty_lots):
    roads = load_roads()
    rtree = STRtree([g for _, _, g in roads])
    main_names = {name for name, kind, _ in roads if kind in ('Arterial', 'Highway') and name}
    pids = list(lots)
    ltree = STRtree([lots[p] for p in pids])

    # Residential outlines on each lot (20 m2 or more of each), and every building of 60 m2 or more.
    # Lots with a commercial, industrial or institutional building (20 m2 or more of it) get no access or shape type,
    # Waterfront included (Derek 2026-12-09).
    res_geo, big, cii = defaultdict(list), [], set()
    for r in rows:
        if r['k'] != 'b':
            continue
        b = transform(to_m, shape(r['g'])).buffer(0)
        for j in ltree.query(b):
            part = b.intersection(lots[pids[j]]).area
            if part > b.area / 2 and r['res']:  # most of it on the lot, not a neighbour's house over the line
                res_geo[pids[j]].append(b)
            elif part >= 20 and not r['res']:
                cii.add(pids[j])
        if b.area >= 60:
            big.append(b)
    several = {p for p, gs in res_geo.items() if len(parts(unary_union([g.buffer(0.5) for g in gs]))) > 1}
    # A building on the lot: 60 m2 or more of it there, or most of it (not a neighbour's poking over the line).
    built_on = set()
    for r in rows:
        if r['k'] == 'b':
            b = transform(to_m, shape(r['g'])).buffer(0)
            for j in ltree.query(b):
                part = b.intersection(lots[pids[j]]).area
                if part >= 20 and (part >= 60 or part >= b.area / 2):
                    built_on.add(pids[j])
    # Lots up to 2.5 acres with a home on them, or that are empty residential lots (the Empty layer). Derek 2026-12-10.
    typed = {p for p in lots if p not in several and lots[p].area <= 2.5 * ACRE and (p in built_on or p in empty_lots)}
    # Civic addresses: street name and point.
    keys = defaultdict(list)
    for k in lots:
        keys[pid_of(k)].append(k)
    addr = defaultdict(list)
    for r in rows:
        if r['k'] == 'a':
            pt = Point(to_m(*r['xy']))
            k = lot_for(r['pid'], pt, lots, keys)
            if k:
                addr[k].append((street_name(r['st']), pt))

    # Cul-de-sac bulbs: where the Roads layer draws a small loop at the end of a street (a lollipop). A street that just
    # stops is a dead end, not a cul-de-sac (St. Catherines Avenue, Humphrey Drive, Cable Court: Derek 2026-12-09), and
    # a loop on a main road or named Roundabout is a roundabout. The loop's middle starts the search below.
    bulbs = []
    for i, (name, kind, g) in enumerate(roads):
        if kind in ('Private', 'Arterial', 'Highway') or name == 'Roundabout':
            continue
        for ln in parts(g):
            for end in (0, 1):
                c = Point(ln.coords[-1] if end else ln.coords[0])
                # A loop: the end comes back to the line itself, at least 30 m away along it.
                rest = substring(ln, 0, ln.length - 30) if end else substring(ln, 30, ln.length)
                if rest.length > 0 and rest.distance(c) < 3:
                    d = ln.project(Point(rest.interpolate(rest.project(c)).coords[0]))
                    loop = substring(ln, d, ln.length) if end else substring(ln, 0, d)
                    if loop.length < 250 and len(loop.coords) >= 4:
                        bulbs.append(loop)
    # The lots on a bulb are the ones lining its loop (Derek 2026-12-09: the drawn loop alone decides, round or oval). The
    # road's half width there is the middle distance from the loop line to the lots around it; a lot is on the bulb when
    # 6 m or more of its lot line lies within 2.5 m past that from the loop, leaving out the first and last 10 m of the
    # loop, where it meets the street leading in (lots along that street aren't on the bulb). Lots inside the loop aside.
    bulb_lots = set()
    for loop in bulbs:
        inside = Polygon(loop.coords).buffer(0)
        near = [pids[j] for j in ltree.query(loop.buffer(60))]
        near = [p for p in near if not inside.contains(lots[p].representative_point())]
        if not near or loop.length < 30:
            continue
        around = unary_union([lots[p] for p in near])
        ds = sorted(around.distance(loop.interpolate(i / 40, normalized=True)) for i in range(41))
        edge = substring(loop, 10, loop.length - 10).buffer(ds[len(ds) // 2] + 2.5)
        for p in near:
            if lots[p].boundary.intersection(edge).length >= 6:
                bulb_lots.add(p)

    out = {t: [] for t in TYPES}
    for p, lot in lots.items():
        ac = lot.area / ACRE
        t = set()
        # Waterfront: any lot on the water, with the same limits as the other access types (Derek 2026-12-09): a home or an
        # empty residential lot under 2 acres, not several homes, not a commercial, industrial or institutional building.
        if p not in typed:
            continue
        if p in coastal:
            t.add('waterfront')
        ls = front_lines[p]
        # Frontage samples every 5 m, each with its street, grouped by connected piece of frontage.
        groups = []
        for ln in ls:
            pts = [ln.interpolate(d) for d in range(0, int(ln.length) + 1, 5)]
            named = []
            for pt in pts:
                near = sorted((roads[j][2].distance(pt), j) for j in rtree.query(pt.buffer(40)))
                near = [j for dist, j in near if dist < 40]
                named.append((pt, roads[near[0]] if near else None))
            groups.append((ln, named))
        by_street = defaultdict(list)
        for _, named in groups:
            for pt, rd in named:
                if rd:
                    by_street[rd[0]].append(pt)
        streets_on = {k: v for k, v in by_street.items() if len(v) >= 2}  # at least ~5 m on that street
        if ls:
            names = list(streets_on)
            # Corner: two streets whose frontage comes within 12 m, counting frontage within 20 m of its street's centre line,
            # or further when it runs along the street (the Roads line can sit well off the real right of way: Sunset Drive
            # beside 52 Earl Drive, Derek 2026-12-07). An edge running across from one street to another along land with no
            # parcel on it (between 23 Picton Beete Crescent and Keppoch Road) is neither, so it isn't on either street.
            close, axis = defaultdict(list), defaultdict(lambda: [0.0, 0.0])
            for ln, named in groups:
                for pt, rd in named:
                    if rd and (rd[2].distance(pt) <= 20 or alongside(ln, pt, rd[2])):
                        close[rd[0]].append(pt)
                        d = ln.project(pt)
                        a, b = ln.interpolate(max(0, d - 2)), ln.interpolate(min(ln.length, d + 2))
                        h = 2 * math.atan2(b.y - a.y, b.x - a.x)  # doubled, so a side's two directions agree
                        axis[rd[0]][0] += math.cos(h); axis[rd[0]][1] += math.sin(h)
            # ...and the frontage turns between them, 40 degrees or more (as a bend): frontage carrying straight on past the end
            # of another street isn't a corner (21 Isleview Drive by Crestwood Avenue, 58 Anne Crescent, Derek 2026-12-11).
            def turns(x, y):
                d = abs(math.degrees(math.atan2(axis[x][1], axis[x][0]) - math.atan2(axis[y][1], axis[y][0])) / 2) % 180
                return min(d, 180 - d) >= 40
            corner = any(close[x] and close[y] and min(a.distance(b) for a in close[x] for b in close[y]) < 12 and turns(x, y) for i, x in enumerate(names) for y in names[i + 1:])
            # Through: frontage on two opposite sides of the lot, 10 m or more on each. Each side is a stretch of frontage, or one
            # street's share of it, so a single line wrapping round the lot counts too (23 Picton Beete Crescent). Derek 2026-12-11.
            c = lot.centroid
            mids = [ln.interpolate(0.5, normalized=True).coords[0] for ln, _ in groups if ln.length >= 10]
            mids += [(sum(q.x for q in v) / len(v), sum(q.y for q in v) / len(v)) for v in close.values() if len(v) >= 3]
            dirs = [((x - c.x) / (math.hypot(x - c.x, y - c.y) or 1), (y - c.y) / (math.hypot(x - c.x, y - c.y) or 1)) for x, y in mids]
            through = any(a[0] * b[0] + a[1] * b[1] < -0.7 for i, a in enumerate(dirs) for b in dirs[i + 1:])
            # A street that bends around the lot is a corner too (5 Hillview Drive, Derek 2026-12-06): two straight runs of
            # frontage, 12 m or more each, meeting at 40 degrees or more around the lot, beside a public street (a private lane is too narrow
            # to make a corner: 35 Waterview Road, Derek). Not on a cul-de-sac bulb (that curves all the way).
            if not corner and p not in bulb_lots:
                def street_at(run, q):
                    near = [j for j in rtree.query(q.buffer(20)) if roads[j][1] != 'Private' and roads[j][2].distance(q) < 20 and alongside(run, q, roads[j][2])]
                    return roads[min(near, key=lambda j: roads[j][2].distance(q))][0] if near else None
                corner = any(bent(ln, street_at, lot) for ln in ls)
            # Both a corner and a through lot: streets on three sides, its own type (Derek 2026-12-11).
            if corner and through: t.add('triple')
            elif corner: t.add('corner')
            elif through: t.add('through')
            # Flag: a pole to the road that stays narrow (under 12 m wide, measured in every direction from the frontage, 5 to 10
            # and 15 to 20 m in) and a lot much wider behind it. A wedge touching the road at its tip keeps widening, so isn't
            # one (10 Breton Lane, Derek 2026-12-11).
            # Measured from the frontage within 20 m of a street's centre line, so a pole running along land with no parcel on it
            # still reads as a pole (34 Aintree Drive, Derek 2026-12-11).
            fr = unary_union(ls)
            near_road = fr.intersection(unary_union([roads[j][2] for j in rtree.query(lot.buffer(20))]).buffer(20))
            if near_road.length >= 3:
                fr = near_road
            band = lambda d0, d1: lot.intersection(fr.buffer(d1)).difference(fr.buffer(d0)).area / (d1 - d0)
            stem = max(band(5, 10), band(15, 20))
            ex = list(lot.minimum_rotated_rectangle.exterior.coords)
            sides = sorted([math.dist(ex[0], ex[1]), math.dist(ex[1], ex[2])])
            if stem < 12 and sides[0] >= 3 * stem and ac >= 0.1: t.add('flag')
        if p in bulb_lots: t.add('culdesac')  # even with no frontage counted (see the bulbs above)
        # Main road: the lot's address is on a highway or main road (a house beside one but addressed on the side street faces
        # the side street), or with no address, every street it fronts is one. Interior: every other lot (Derek 2026-12-11).
        if any(name in main_names for name, _ in addr[p]) if addr[p] else (streets_on and all(n in main_names for n in streets_on)):
            t.add('mainroad')
        if not t & {'mainroad', 'culdesac', 'corner', 'through', 'triple'}: t.add('interior')
        if p in cii:
            t = set()
        for k in t:
            out[k].append(p)
    return {k: sorted(v, key=by_key) for k, v in out.items()}

INFO = ("Every property in Stratford, as drawn on the Province of PEI's parcel map. Tap a lot to see its parcel ID (PID), "
        "civic address, size in acres and frontage, with a link to Street View. You can search for an address or PID at the top of the Map key, "
        "and turn on Add up lots to tap several lots and see their total size and frontage.\n\n"
        "Base shows the lots on their own, and you can turn on four layers. Government land is land owned by the Town, the "
        "Province, the federal government or another public body. Empty lots have no building on them "
        "and room to build: at least 15 m wide, with 15 m of road frontage or a way to the road through other empty lots of "
        "the same kind. They're split into residential, commercial and mixed use, and industrial, by zone. Big pieces of land like farm fields count too. Government land never counts as an empty lot. Shared parcel ID outlines the lots that share a parcel ID with "
        "others, and Land with no parcel shows the land in town that isn't part of any lot, mostly roads. Access shows how each lot meets the street, like corner lots, cul-de-sac lots "
        "flag lots or waterfront lots. Turn on the types you "
        "want to see. The access types only go on lots up to 2.5 acres with a home on them, or "
        "empty residential lots, and not on lots with several homes in separate buildings. A waterfront lot touches the water, a lot behind a shared or Town-owned strip "
        "along the shore doesn't count. Area colours each lot by its size. Most lots in town are about 0.15, 0.3 or 1 acre, so "
        "the size bands are split between those sizes, not through them, and you can turn bands on and off to see how many lots "
        "are in them and where they are. Frontage colours each lot by the length of its edge along a road, that is, the part that "
        "doesn't touch another lot or the water, in metres or in metres per acre. Most lots in town have about 23 or 30 m of frontage, so the bands are split between those lengths, and you can turn bands on and off the same way.\n\n"
        "Each piece of land the Province draws counts as its own lot. Some parcel IDs cover several pieces, like land split by a "
        "road, or new house lots that don't have their own parcel ID yet, so they show up as several lots. "
        "Lot lines and addresses come from the Province of PEI. Buildings are my own outlines. Government land from the Town's property records, zones from the Town's new zoning bylaw. "
        "Lot lines, sizes and frontage are approximate, worked out from public data rather than a survey, so check with the Town for anything official. "
        "If you notice anything strange, let me know.")


def buildings():
    """Derek's Building Footprints uMap map as building rows (see Buildings above): homes from its map layers, others from
    its Commercial/Industrial/Institutional Buildings layer."""
    hd = json.loads((ROOT / 'src/static/data/housing-density.json').read_text(encoding='utf-8'))
    layer = next((l for l in hd.get('dataOnly', []) if l['name'] == 'Commercial/Industrial/Institutional Buildings'), None)
    if layer is None or not hd.get('layers'):
        sys.exit('No building layers in src/static/data/housing-density.json (run fetch-umap.mjs first).')
    poly = lambda f: f['geometry']['type'] in ('Polygon', 'MultiPolygon')  # noqa: E731
    homes = [{'k': 'b', 'res': True, 'g': f['geometry']} for l in hd['layers'] for f in l['features'] if poly(f)]
    homes = [r for r in homes if transform(to_m, shape(r['g'])).area >= 30]  # sheds left out
    return homes + [{'k': 'b', 'res': False, 'g': f['geometry']} for f in layer['features'] if poly(f)]


def main():
    rows = hub_rows()
    for r in rows:  # some PIDs come with a stray space ("111111 ")
        if r.get('pid'):
            r['pid'] = r['pid'].strip()
    GOVERNMENT.update(r['pid'] for r in rows if r['k'] == 'gov' and r['pid'])
    rows += buildings()
    if sum(r['k'] == 'p' for r in rows) < MIN_PARCELS:
        sys.exit('Too few parcels came back from the hub (expected about 4,900). Left the file as it was.')
    lots, front, coastal, empty, lines, types, split, unparcelled, typo_key, bar_lines = measure(rows)
    keys = defaultdict(list)
    for k in lots:
        keys[pid_of(k)].append(k)
    addr, spots = defaultdict(set), defaultdict(dict)
    for r in rows:
        if r['k'] == 'a':
            pt = Point(to_m(*r['xy']))
            k = lot_for(r['pid'], pt, lots, keys)
            if k:
                addr[k].add((r['st'], r['no']))
                spots[k].setdefault((r['st'], r['no']), pt)  # by street too: one lot can have a 17 on two streets (1099639)
    addresses = {p: [f'{no} {street_name(st)}' for st, no in sorted(a)] for p, a in sorted(addr.items(), key=lambda kv: by_key(kv[0]))}
    # Civic numbers to write on the lots (on the aerials, zoomed in), on the buildings: each address goes to the nearest
    # building on its lot (only the part of it inside the lot), and a building with several (a duplex, a townhouse row) gets them spread evenly along its long
    # side, in the order their address points run. A lot with no building gets its one number in the middle of its
    # biggest piece, or several on their own address points.
    # Derek's two building layers can overlap where a business layer outline sits on a home: keep one of each. His home
    # outlines first, then an other-buildings outline only if under a fifth of it overlaps one already kept (biggest first).
    allb = sorted(((r['res'], transform(to_m, shape(r['g'])).buffer(0)) for r in rows if r['k'] == 'b'), key=lambda x: (not x[0], -x[1].area))
    allb = [(res, g) for res, g in allb if not g.is_empty]
    nres, allb = sum(res for res, _ in allb), [g for _, g in allb]
    atree, kept = STRtree(allb), set()
    for i, g in enumerate(allb):
        limit = 0.5 if i < nres else 0.2
        if not any(j in kept and g.intersection(allb[j]).area > limit * g.area for j in atree.query(g)):
            kept.add(i)
    bld = [allb[i] for i in sorted(kept)]
    bres = [i < nres for i in sorted(kept)]  # a Housing Density (home) outline
    btree = STRtree(bld)
    numbers = []
    for p in sorted(spots, key=by_key):
        g, nos = lots[p], spots[p]
        # The part of each building on this lot: a semi-detached home or a row is often one outline across several lots,
        # one unit per lot, so each lot's number goes on its own part (20 m2 or more, ignoring slivers along the lot lines).
        on, home = [], []
        for j in btree.query(g):
            b = bld[j]
            part = b.intersection(g)
            ps = [q for q in parts(part) if q.geom_type == 'Polygon']
            if ps and max(q.area for q in ps) >= 20:
                on.append(max(ps, key=lambda q: q.area))
                home.append(bres[j])
        if not on:
            if len(nos) == 1:
                big = max(parts(g), key=lambda q: q.area)
                numbers.append([str(next(iter(nos))[1]), *to_deg(*polylabel(big, 1).coords[0])])
            else:
                numbers += [[str(no), *to_deg(*pt.coords[0])] for (_, no), pt in sorted(nos.items()) if g.buffer(2).contains(pt)]
            continue
        if len(nos) == 1:
            main = max(on, key=lambda b: b.area)
            numbers.append([str(next(iter(nos))[1]), *to_deg(*polylabel(max(parts(main), key=lambda q: q.area), 0.5).coords[0])])
            continue
        per = defaultdict(list)  # (street, building) -> [(number, address point)]
        # With at least as many numbers as home buildings, each home building first takes its closest number (closest pairs
        # first), so a building whose address point sits nearer its neighbour still gets one (Reta Gerry Lane). The rest go
        # to their nearest building.
        left, homes = dict(nos), [k for k in range(len(on)) if home[k]]
        if 1 < len(homes) <= len(nos):
            for d, key, k in sorted((on[k].distance(pt), key, k) for key, pt in nos.items() for k in homes):
                if key in left and k in homes:
                    per[(key[0], k)].append((key[1], left.pop(key)))
                    homes.remove(k)
        for (st, no), pt in left.items():
            per[(st, min(range(len(on)), key=lambda k: on[k].distance(pt)))].append((no, pt))

        def axis(b):  # the long axis through the middle of the building's rectangle: (middle, unit direction, length)
            c = list(b.minimum_rotated_rectangle.exterior.coords)[:4]
            e1, e2 = (c[1][0] - c[0][0], c[1][1] - c[0][1]), (c[2][0] - c[1][0], c[2][1] - c[1][1])
            a = e1 if math.hypot(*e1) >= math.hypot(*e2) else e2
            L = math.hypot(*a)
            return (sum(x for x, _ in c) / 4, sum(y for _, y in c) / 4), (a[0] / L, a[1] / L), L
        # Rows (buildings that got two or more addresses): the address points are rough, so the rows' numbers are shared
        # out again in number order, each row getting a share by its length (units are about the same width).
        for street in {st for st, _ in per}:  # each street's numbers on their own
            rows_ = sorted((k for k in per if k[0] == street and len(per[k]) >= 2), key=lambda k: statistics.median(no for no, _ in per[k]))
            if len(rows_) > 1:
                pool = sorted((it for k in rows_ for it in per[k]), key=lambda it: it[0])
                lens = [axis(on[k[1]])[2] for k in rows_]
                want = [len(pool) * L / sum(lens) for L in lens]
                cnt = [max(1, int(w)) for w in want]
                for k in sorted(range(len(cnt)), key=lambda k: int(want[k]) - want[k])[:max(0, len(pool) - sum(cnt))]:
                    cnt[k] += 1
                while sum(cnt) > len(pool):
                    cnt[cnt.index(max(cnt))] -= 1
                at = 0
                for k, m in zip(rows_, cnt):
                    per[k], at = pool[at:at + m], at + m
        for k, items in per.items():
            b = on[k[1]]
            if len(items) == 1:
                numbers.append([str(items[0][0]), *to_deg(*polylabel(max(parts(b), key=lambda q: q.area), 0.5).coords[0])])
                continue
            # Equal steps along the long axis, in number order, running the way the address points mostly run.
            (mx, my), (ux, uy), L = axis(b)
            items.sort(key=lambda it: it[0])
            proj = [(pt.x - mx) * ux + (pt.y - my) * uy for _, pt in items]
            if sum((i - (len(items) - 1) / 2) * v for i, v in enumerate(proj)) < 0:
                ux, uy = -ux, -uy
            m = len(items)
            for i, (no, _) in enumerate(items):
                t = ((i + 0.5) / m - 0.5) * L
                numbers.append([str(no), *to_deg(mx + ux * t, my + uy * t)])
    basemap = json.loads((OUT.parent / 'pools-and-solar.json').read_text(encoding='utf-8'))['basemap']
    # Street View for each lot: stand on the road the lot is addressed on (its centre line, where Google's photos are taken),
    # at the point nearest the lot's main building (else the lot's middle), facing it. A lot with no address uses the
    # nearest road within 150 m. The addressed street wins at any distance (156 Bunbury Road sits back from Bunbury, nearer
    # Mason Road: Derek 2026-12-08). No road found: no spot (the popup falls back to the lot's frontage).
    roads = load_roads()
    rtree2 = STRtree([g for _, _, g in roads])
    drives = [transform(to_m, shape(f['geometry'])) for l in json.loads((ROOT / 'src/static/data/streets.json').read_text(encoding='utf-8'))['layers']
              if l['name'] == 'Service Roads' for f in l['features'] if f.get('geometry') and f['geometry']['type'] == 'LineString']
    dtree = STRtree(drives)
    views = {}
    for p in sorted(lots, key=by_key):
        if not front.get(p) and p not in addresses:
            continue
        g = lots[p]
        on = [bld[j].intersection(g) for j in btree.query(g)]
        on = [b for b in on if b.area >= 20]
        target = max(on, key=lambda b: b.area).centroid if on else polylabel(max(parts(g), key=lambda q: q.area), 1)
        named = {a.split(' ', 1)[1].lower() for a in addresses.get(p, [])}
        mine = [j for j in range(len(roads)) if roads[j][0].lower() in named] or [j for j in rtree2.query(target.buffer(150)) if roads[j][2].distance(target) <= 150]
        if not mine:
            continue
        road = unary_union([roads[j][2] for j in mine])
        # Through the lot's own frontage on that road (the point of it nearest the building), so a lot set back behind
        # others is seen from the end of its own driveway, not from in front of a neighbour (156 Bunbury Road).
        fl = [LineString([to_m(*c) for c in l]) for l in lines.get(p, [])]
        fl = [l for l in fl if l.distance(road) <= 40]
        via = nearest_points(min(fl, key=lambda l: l.distance(target)), target)[0] if fl else target
        at = nearest_points(road, via)[0]
        look = target
        # No frontage on that road, but a driveway (a Service Roads line) from the lot to it: stand at its end on the road,
        # looking up it (156 Bunbury Road, behind 152 and 168).
        if not fl:
            ds = [drives[j] for j in dtree.query(g.buffer(10)) if drives[j].distance(g) <= 10 and drives[j].distance(road) <= 15]
            if ds:
                d = min(ds, key=lambda d: d.distance(road))
                ends = [Point(d.coords[0]), Point(d.coords[-1])]
                i = min((0, 1), key=lambda i: ends[i].distance(road))
                at = nearest_points(road, ends[i])[0]
                look = d.interpolate(20 if i == 0 else d.length - 20)
        heading = round(math.degrees(math.atan2(look.x - at.x, look.y - at.y))) % 360
        views[p] = [*(round(v, 5) for v in to_deg(at.x, at.y)), heading]  # 5 decimals: about 1 m
    parcels = {'split': split, 'addresses': addresses, 'numbers': numbers, 'views': views, 'coastal': coastal, 'frontage': dict(sorted(front.items())), 'empty': empty, 'government': sorted(GOV_LOTS, key=by_key), 'types': types, 'typoKey': typo_key, 'frontSides': dict(sorted(lines.items())), 'frontBars': dict(sorted(bar_lines.items())), 'unparcelled': unparcelled}
    data = {'name': 'Parcels', 'center': [-63.085, 46.222], 'zoom': 13.4, 'updated': None, 'basemap': basemap, 'description': INFO,
            'layers': [], 'parcels': parcels}
    # 'updated' moves only when the lots' details change, so the nightly sync doesn't commit an identical file.
    old = json.loads(OUT.read_text(encoding='utf-8')) if OUT.exists() else {}
    data['updated'] = old['updated'] if old.get('parcels') == parcels and old.get('updated') else f'{date.today()}T00:00:00.000Z'
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'{len(lots)} lots, {len(addresses)} with an address, {len(coastal)} coastal, {sum(1 for v in front.values() if v)} with frontage, '
          f'empty {({k: len(v) for k, v in empty.items()})}, {OUT.stat().st_size / 1e3:.0f} KB')
    print('types:', {k: len(v) for k, v in types.items()})


if __name__ == '__main__':
    main()
