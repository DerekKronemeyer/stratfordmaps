# Building Permits map: src/static/data/building-permits.json from the hub's canonical.building_permit (the Town's permit
# report PDFs, parsed, merged and placed by the hub: pei-data-hub hub/building_permits.py; hand fixes for the reports'
# mistakes go in pei-data-hub hub/permits/fixes.py). Run nightly on elsa by stratfordmaps-sync; the file only changes
# when the permits do.
#   python jobs/building_permits/build.py
# The hub query runs through HUB_PSQL (as in .env for fetch-lookup.mjs), else `docker exec maps-db psql` (on elsa).
import json
import os
import re
import shlex
import subprocess
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src' / 'static' / 'data' / 'building-permits.json'
MIN_PERMITS = 2500  # about 3,620 placed in Dec 2026 (2004 on); fewer means the hub is broken, so keep the last file

# Map key: (category, group, label, colour, shape, radius). Each group is one colour; inside a group, new homes differ by
# size (bigger dot = bigger building) and everything else by shape. Listed top to bottom as the Map key shows them.
CATS = [
    ('home-single', 'New homes', 'Single detached', '#43A047', 'circle', 4),
    ('home-semi', 'New homes', 'Semis and duplexes', '#43A047', 'circle', 5.5),
    ('home-town', 'New homes', 'Townhouses', '#43A047', 'circle', 7),
    ('home-apt', 'New homes', 'Apartment buildings', '#43A047', 'circle', 9),
    ('reno-add', 'Additions and renovations', 'Additions', '#FFB300', 'circle', 5),
    ('reno-reno', 'Additions and renovations', 'Renovations and repairs', '#FFB300', 'square', 5),
    ('acc-building', 'Sheds, decks, pools and fences', 'Sheds and garages', '#1E88E5', 'square', 5),
    ('acc-deck', 'Sheds, decks, pools and fences', 'Decks and porches', '#1E88E5', 'triangle', 5),
    ('acc-pool', 'Sheds, decks, pools and fences', 'Pools', '#1E88E5', 'circle', 5),
    ('acc-fence', 'Sheds, decks, pools and fences', 'Fences', '#1E88E5', 'diamond', 5),
    ('acc-solar', 'Sheds, decks, pools and fences', 'Solar panels', '#1E88E5', 'star', 5),
    ('acc-other', 'Sheds, decks, pools and fences', 'Other or not listed', '#1E88E5', 'ring', 5),
    ('biz-new', 'Businesses and institutions', 'New buildings', '#8E24AA', 'circle', 7),
    ('biz-reno', 'Businesses and institutions', 'Renovations and fit-ups', '#8E24AA', 'square', 5),
    ('biz-sign', 'Businesses and institutions', 'Signs', '#8E24AA', 'triangle', 5),
    ('demolition', None, 'Demolitions', '#EC407A', 'circle', 5),
    ('other-dig', 'Other', 'Excavation and grading', '#26C6DA', 'square', 5),
    ('other', 'Other', 'Other', '#26C6DA', 'circle', 5),
]

# Popup note on marks that aren't simply on the address's building (the hub's `placed`).
LOCATION = {
    'parcel': "Approximate. The address wasn't found, so this is the middle of the property.",
    'old building': "Where the building stood, from the Town's 2013 building outlines.",
    'intersection': 'Where the two streets meet.',
    'street': 'Approximate. Somewhere along this street; the permit gives no house number.',
    'between': "Approximate. The address isn't in the Province's list yet, so this is between its neighbours.",
}
FROM_PID = 'The report gives no address; this is the address of the parcel on the permit.'

SQL = """SELECT json_build_object('id', id, 'permit', permit, 'category', category, 'issued', issued, 'address', address,
  'permit_for', permit_for, 'section', section, 'value', value, 'units', units, 'placed', placed, 'from_pid', from_pid,
  'report_url', report_url, 'lng', round(ST_X(geom)::numeric, 6), 'lat', round(ST_Y(geom)::numeric, 6))
FROM canonical.building_permit WHERE geom IS NOT NULL ORDER BY issued, id;"""


def tidy_what(w):
    """'SDD 5.00 2.50 1602.56 ft²' -> 'SDD', '4-Unit Stacked Sem8.00' -> '4-Unit Stacked Semi': the report's bedroom,
    bathroom and floor-area columns run into the permit type."""
    w = re.sub(r'\s*[\d,]+\.\d+\s*ft\S*', '', w or '')
    w = re.sub(r'(?<=[A-Za-z])\d+\.\d\d', '', w)
    w = re.sub(r'(\s+[\d.,]+)+$', '', w)
    if not re.search(r'[A-Za-z]', w):
        return ''  # only the bedroom/bathroom counts: fall back to the report's section
    w = re.sub(r'\bSem$', 'Semi', w.strip(' -/'))
    return re.sub(r'\s+', ' ', w).strip(' -/')


def tidy_address(a):
    """Drop plan and lot numbers, or a stray 0 from the units column, in front of an address: '2017-11 143 Creekside
    Drive', '10-1/201 26 Edgehill Terrace', '0 41, 43, 45, 47 Kelly Ht'."""
    a = re.sub(r'\s+', ' ', a or '').strip()
    return re.sub(r'^(?:(?:19|20)\d\d-\d+|\d+-\d+/\d+|0)\s+(?=\d)', '', a)


# Words that make an address with no house number a place ("Greenway Heights", "Community Campus Site"), not a person.
PLACE = re.compile(r"\b(dr|drive|rd|road|wa?y|wy|lane|ln|row|rw|heights?|hts?|ave?|avenue|cr|cres|crescent|crt|ct|court|st|street|"
                   r"terr|terrace|ga?te?|landing|lg|hwy|highway|tch|blvd|boulevard|pl|place|close|cl|park|field|site|campus|lot|"
                   r"area|block|plaza|subdivision|centre|center)\b\.?", re.I)


def safe_address(a):
    """The reports have put an applicant's name in the address column (2019): an address with no house number and no
    street or place word is shown as not listed, so a name never reaches the map."""
    return a if not a or re.search(r'\d', a) or PLACE.search(a) else ''


def day(iso):
    d = date.fromisoformat(iso)
    return f"{d.strftime('%b')} {d.day}, {d.year}"


def hub_rows(sql=SQL):
    cmd = os.environ.get('HUB_PSQL')
    if not cmd:
        env = ROOT / '.env'
        if env.exists():
            cmd = next((l.split('=', 1)[1].strip() for l in env.read_text(encoding='utf-8').splitlines() if l.startswith('HUB_PSQL=')), None)
    cmd = shlex.split(cmd) if cmd else ['docker', 'exec', '-i', 'maps-db', 'psql', '-U', 'datahub', '-d', 'datahub', '-At']
    out = subprocess.run(cmd, input=sql, capture_output=True, text=True, encoding='utf-8', check=True).stdout
    return [json.loads(l) for l in out.splitlines() if l.startswith('{')]


def main():
    ps = hub_rows()
    if len(ps) < MIN_PERMITS:
        sys.exit(f'Only {len(ps)} permits came back from the hub; expected about 3,600. Left the map as it was.')
    layers = {c[0]: [] for c in CATS}
    hidden = [p['id'] for p in ps if p['address'] and not safe_address(tidy_address(p['address']))]
    for p in ps:
        props = {
            'name': safe_address(tidy_address(p['address'])) or 'Address not listed',
            'Permit for': tidy_what(p['permit_for']) or (p['section'] or ''),
            'Value': f"${p['value']:,.0f}" if p['value'] else '',
            'New homes': p['units'] if p['units'] and re.fullmatch(r'\d+', p['units']) and int(p['units']) > 0 else '',
            'Issued': day(p['issued']) if p['issued'] else '',
            'Permit': p['permit'],
            'id': p['id'],
            '_date': p['issued'] or '',
            'Location': FROM_PID if p['from_pid'] else LOCATION.get(p['placed'], ''),
            '_faded': True if p['placed'] in ('parcel', 'street', 'between') else '',  # drawn see-through: a guess, not the building
            'description': f"[[{p['report_url']}|The Town's permit report]]" if p['report_url'] else '',
        }
        layers.setdefault(p['category'], []).append({'type': 'Feature', 'properties': {k: v for k, v in props.items() if v != ''},
                                                     'geometry': {'type': 'Point', 'coordinates': [p['lng'], p['lat']]}})
    basemap = json.loads((OUT.parent / 'pools-and-solar.json').read_text(encoding='utf-8'))['basemap']
    out_layers = []
    for key, group, name, color, shape, radius in reversed(CATS):  # the data runs bottom layer first; the Map key lists the top one first
        if layers[key]:
            out_layers.append({'key': key, 'name': name, 'group': group, 'color': color, 'shape': shape, 'radius': radius, 'weight': 3,
                               'opacity': 1, 'fillColor': None, 'fillOpacity': 0.3, 'iconClass': 'Circle', 'iconUrl': None, 'show': True,
                               'showLabel': False, 'fields': ['name', 'Permit for', 'Value', 'New homes', 'Issued', 'Permit', 'Location'],
                               'features': layers[key]})
    n = sum(len(l['features']) for l in out_layers)
    dates = [p['issued'] for p in ps if p['issued']]
    data = {'name': 'Building Permits',
            'description': (f'Building permits the Town of Stratford has issued since {min(dates)[:4]}, {n:,} in all, from new homes and apartments '
                            'to decks, fences and signs. Each mark sits on the permit\'s address. The colour shows what kind of project it is, '
                            'and for new homes a bigger dot means a bigger building.\n\n'
                            'The map is built from the weekly, monthly and yearly permit reports the Town posts on its '
                            '[[https://townofstratford.ca/business-development/building-permits-development-applications/permits-reports/|permits page]]. '
                            'Those reports have some typos and missing addresses, and not every permit appears in them, so a few permits may be '
                            'missing or in the wrong spot. For the official details of a permit, click its mark and open the Town\'s permit report. '
                            'If you notice anything strange, let me know.'),
            'center': [-63.085, 46.225], 'zoom': 13.4,
            'updated': max(dates) + 'T00:00:00.000Z',  # the newest permit, so the file only changes when the permits do
            'basemap': basemap, 'layers': out_layers}
    OUT.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
    unknown = set(layers) - {c[0] for c in CATS}
    print(f'Building permits: {n} on the map, newest {max(dates)}' + (f'; categories with no Map key layer: {sorted(unknown)}' if unknown else '')
          + (f'; address hidden (not a place): {hidden}' if hidden else ''))


if __name__ == '__main__':
    main()
