# One-off: draws the harbour and the Hillsborough River around Stratford as one shape (jobs/parcels/water.geojson), for the
# Parcels map's Coastal tab. The Province's parcels cover all the land, so water is what's left: every parcel within a box
# around town (in town and its neighbours, from the Province's public parcel service), with gaps under 30 m closed (roads),
# leaves two big open areas within 800 m of the Town boundary, the harbour (about 1,040 ha) and the river (about 260 ha).
# Smaller gaps are ponds, highway corridors and slivers.
# Also writes jobs/parcels/outside.geojson: the lots just outside town (middle outside, within 150 m of the boundary), which
# the hub doesn't keep, so build.py knows a town lot's edge along the boundary touches a lot, not a road, for its frontage.
# The shore and those lots barely change, so rerun only if the coastal lots or boundary frontages look wrong:
#   python jobs/parcels/make_water.py      (needs shapely and pyproj; build.py reads the result nightly)
import json
import urllib.parse
import urllib.request
from pathlib import Path

from pyproj import Transformer
from shapely.geometry import mapping, shape
from shapely.ops import transform, unary_union

HERE = Path(__file__).resolve().parent
TOWN = json.loads((HERE.parent / 'housing_streets' / 'town_boundary.geojson').read_text(encoding='utf-8'))
URL = 'https://gis.princeedwardisland.ca/server/rest/services/property_parcels/FeatureServer/0/query'
BOX = '-63.16,46.17,-63.00,46.265'
CLOSE_M = 15  # gaps narrower than twice this (road allowances) count as land
MIN_HA = 100  # open water bigger than this is the harbour or the river

to_m = Transformer.from_crs(4326, 2954, always_xy=True).transform  # PEI Stereographic, metres
to_deg = Transformer.from_crs(2954, 4326, always_xy=True).transform


def query(**params):
    body = urllib.parse.urlencode({'f': 'geojson', 'outSR': 4326, 'outFields': 'OBJECTID', **params}).encode()
    with urllib.request.urlopen(urllib.request.Request(URL, data=body, headers={'User-Agent': 'stratfordmaps-build'}), timeout=120) as r:
        return json.load(r)


def parcels():
    box = {'geometry': BOX, 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'spatialRel': 'esriSpatialRelIntersects'}
    ids = set(query(**box, returnIdsOnly='true', f='json')['objectIds'])
    got = {}
    for offset in range(0, len(ids) + 2000, 2000):
        for f in query(**box, orderByFields='OBJECTID', resultOffset=offset, resultRecordCount=2000)['features']:
            got[f['properties']['OBJECTID']] = f
    missing = sorted(ids - got.keys())  # paged queries quietly skip a few; fetch those by id
    for i in range(0, len(missing), 200):
        for f in query(objectIds=','.join(map(str, missing[i:i + 200])))['features']:
            got[f['properties']['OBJECTID']] = f
    print(f'{len(got)} of {len(ids)} parcels')
    return [shape(f['geometry']).buffer(0) for f in got.values() if f['geometry']]


def main():
    town = transform(to_m, shape(TOWN))
    lots = parcels()
    near = town.buffer(150)
    outside = [g for g in lots if not town.contains(transform(to_m, g.representative_point())) and transform(to_m, g).intersects(near)]
    (HERE / 'outside.geojson').write_text(json.dumps(mapping(unary_union(outside).simplify(0.000005)), separators=(',', ':')), encoding='utf-8')
    print(f'{len(outside)} lots just outside town')
    land = unary_union([transform(to_m, g) for g in lots]).buffer(CLOSE_M).buffer(-CLOSE_M)
    gaps = town.buffer(800).difference(land)
    water = [g for g in getattr(gaps, 'geoms', [gaps]) if g.area > MIN_HA * 1e4]
    print('water areas (ha):', [round(g.area / 1e4) for g in water])
    out = transform(to_deg, unary_union(water).simplify(0.5))
    (HERE / 'water.geojson').write_text(json.dumps(mapping(out), separators=(',', ':')), encoding='utf-8')


if __name__ == '__main__':
    main()
