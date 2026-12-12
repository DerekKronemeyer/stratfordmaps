# Parcels for the Housing Density "Parcels" view: the Province's property parcels (hub pei_parcels, active rows only) inside
# Stratford, each with its PID and size in acres. The browser drops each building into its parcel and adds up the homes,
# so Derek's Units edits in uMap show up without rebuilding this file. Rerun when the parcels change (new subdivisions):
#   python jobs/housing_parcels/build.py
# The hub query runs through HUB_PSQL (as in .env for fetch-lookup.mjs), else `docker exec maps-db psql` (on elsa).
# Writes src/static/data/housing-density-parcels.json: {"parcels": [[pid, acres, geometry], ...]}.
import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src' / 'static' / 'data' / 'housing-density-parcels.json'
TOWN = json.loads((ROOT / 'jobs' / 'housing_streets' / 'town_boundary.geojson').read_text(encoding='utf-8'))
TOWN = TOWN.get('geometry', TOWN) if TOWN.get('type') != 'FeatureCollection' else TOWN['features'][0]['geometry']
# Parcels left off every stratfordmaps map (Derek): 842245, the Province's parcel along the Hillsborough Bridge, which
# makes the bridge look odd. jobs/parcels/build.py reads this list too.
DROPPED_PIDS = ['842245']
MIN_PARCELS = 3000  # about 4,900 in Nov 2026; fewer means the hub is broken, so keep the last file

# Parcels whose middle is in town (a ~0.4 m simplify keeps the file small without moving shared edges apart visibly).
SQL = f"""
with town as (select st_setsrid(st_geomfromgeojson('{json.dumps(TOWN)}'), 4326) g)
select json_build_object('pid', attrs->>'PID', 'ac', round((st_area(geom::geography) / 4046.8564224)::numeric, 3),
  'g', st_asgeojson(st_simplifypreservetopology(geom, 0.000005), 6)::json)
from canonical.feature, town
where dataset_id = 'pei_parcels' and state is distinct from 'stale' and st_intersects(st_pointonsurface(geom), town.g)
  and trim(attrs->>'PID') <> all(array[{', '.join(f"'{p}'" for p in DROPPED_PIDS)}]::text[])
order by attrs->>'PID', (attrs->>'OBJECTID')::bigint;  -- some PIDs have several rows; OBJECTID keeps the order (and the file) stable
"""


def hub_rows():
    cmd = os.environ.get('HUB_PSQL')
    if not cmd:
        env = ROOT / '.env'
        if env.exists():
            cmd = next((l.split('=', 1)[1].strip() for l in env.read_text(encoding='utf-8').splitlines() if l.startswith('HUB_PSQL=')), None)
    cmd = shlex.split(cmd) if cmd else ['docker', 'exec', '-i', 'maps-db', 'psql', '-U', 'datahub', '-d', 'datahub', '-At']
    out = subprocess.run(cmd, input=SQL, capture_output=True, text=True, encoding='utf-8', check=True).stdout
    return [json.loads(l) for l in out.splitlines() if l.startswith('{')]


def main():
    rows = hub_rows()
    if len(rows) < MIN_PARCELS:
        sys.exit(f'Only {len(rows)} parcels came back from the hub; expected about 4,900. Left the file as it was.')
    parcels = [[r['pid'], float(r['ac']), r['g']] for r in rows if r['g']['type'] in ('Polygon', 'MultiPolygon')]
    OUT.write_text(json.dumps({'parcels': parcels}, separators=(',', ':')), encoding='utf-8')
    print(f'{len(parcels)} parcels, {OUT.stat().st_size / 1e3:.0f} KB')


if __name__ == '__main__':
    main()
