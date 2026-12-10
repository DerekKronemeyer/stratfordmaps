# New Home Permits report: the chart's numbers (src/static/reports/new-home-permits.js) and its spreadsheet
# (src/static/reports/new-home-permits.csv) from the hub's canonical.building_permit, the same permits as the Building
# Permits map, placed or not. Counts per year and type match the Town's yearly summaries (pei-data-hub
# catalog/building_permit.md). Run after the hub's permits change, then rebuild the site:
#   python jobs/new_home_permits/build.py
import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'building_permits'))
from build import hub_rows  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
JS = ROOT / 'src' / 'static' / 'reports' / 'new-home-permits.js'
CSV = ROOT / 'src' / 'static' / 'reports' / 'new-home-permits.csv'
FIRST, LAST = 2004, 2025  # the years with a yearly summary posted; a new year also needs the title (reports.json) and the page's year mentions
KINDS = [('home-single', 'Single detached'), ('home-semi', 'Semi or duplex'), ('home-town', 'Row or townhouse'), ('home-apt', 'Apartment'),
         ('cottage', 'Cottage')]  # the hub files cottages under 'other' (the map shows them there); the Town lists them as their own type

# Homes per permit (the Homes chart). Single detached and cottages: 1. Semis: 2, or more when the address lists more (95A,
# 95B, 97A, 97B). Rows: the civic numbers the address lists one by one (2 or more), else the count in the Town's permit
# type ('4 Unit Rowhouse'), else the homes on the Housing Density building it's placed on, else the Town's units column. Apartments: the homes on their building. Two permits on one
# building outline each count that building's homes (Derek: 53 and 55 Glen Stewart are two 12-home buildings).
# A new single detached home with a secondary suite ('SFD + Secondary Suite'): 1 single detached home, plus 1 secondary
# suite in the Homes chart's own Secondary suites series (Derek). The Permits chart counts the permit once, as single detached.
# A suite added to an existing home (a renovation or addition permit, 'Renovation Sec SDD') is a home too, and its permit shows
# as a Secondary suites permit in the Permits chart (Derek); a house + suite permit stays a single detached permit there.
SUITE = re.compile(r'secondary (suite|dwelling)|sec\.?\s*(suite|sdd)', re.I)
SUITE_SQL = r"""SELECT json_build_object('permit', permit, 'issued', issued, 'address', address, 'permit_for', permit_for, 'value', value,
  'report_url', report_url) FROM canonical.building_permit
WHERE category IN ('reno-add', 'reno-reno') AND permit_for ~* 'secondary (suite|dwelling)|sec\.?\s*(suite|sdd)' AND issued >= '2004-01-01' ORDER BY issued;"""
BUILDING_FIXES = {'DP2007-001': 'point-10-6'}  # 50 Ducks Landing: its address point sits 30 m off the building, on another parcel
# Demolitions: a demolition on the parcel between two permits at one address makes the later one a rebuild, and both count
# (9 Glen Stewart Drive: built 2015, burned down September 2020 (Derek), demolished, a new 12 unit building in 2021).
DEMO_SQL = r"""SELECT json_build_object('pid', pid, 'issued', issued) FROM canonical.building_permit
WHERE category = 'demolition' AND pid IS NOT NULL AND issued >= '2004-01-01';"""
# New homes the Town filed as commercial: a building with businesses below and apartments above (Derek: count it as an
# apartment permit, in the year of the full permit). The hub folds DP041-23A into the 2023 foundation permit DP2023-041.
MIXED_USE = [{'permit': 'DP041-23A', 'category': 'home-apt', 'issued': '2024-07-11', 'address': '9 Irving Avenue', 'pid': '790246',
              'permit_for': '9 Irving Avenue (Full Permit) 60-Unit Mixed Use', 'value': 250000, 'units': None,
              'report_url': 'https://townofstratford.ca/wp-content/uploads/2025/11/10.-October-Monthly-Building-Permit-Summary.pdf'}]
# Permits for the same building that the address rule can't see (the addresses are written differently): earlier -> later.
SAME_BUILDING = {'DP2025-117': 'DP2025-092'}  # 95A & B, 97A / 95A, 95B, 97A, 97B Smallwood Terrace: one 4-unit stacked townhouse (Derek)
NOT_HOMES = {'DP2004-098': 'Andrews of Stratford, a care home: counted as a permit, with no published number of homes'}
HD = ROOT / 'src' / 'static' / 'data' / 'housing-density.json'


def civics(addr):
    """The civic numbers an address lists one by one ('59,61,63 Saul's Pride', '95A & B, 97A'); a range ('7 - 10') isn't."""
    a = re.sub(r'^\s*\d{4}-\d+\s+', '', addr or '')  # a plan or lot number in front ('2020-22 9, 11, 13 Woodhouse Court')
    a = re.sub(r'(?i)\bdr\.?\s+john\b', '', a)
    if re.search(r'[\dA-H]\s*-\s*\d|\b[A-H]\s*-\s*[A-H]\b', a) and not re.search(r'\d+-\d+-\d+', a):  # '3-5-7' is a list; '3 - 9', '23A&B - 31A&B' and '14 A-H' are ranges
        return 0
    n = 0
    for no, letters in re.findall(r'\b(\d+)\s*((?:[A-H](?:\s*&\s*|\s*,\s*|\b))*)', a.replace('-', ',')):
        n += max(1, len(re.findall(r'[A-H]', letters)))
    return n


def homes(p, bld_units):
    if p['permit'] in NOT_HOMES:
        return None, NOT_HOMES[p['permit']]
    k, listed = p['category'], civics(p['address'])
    b = int(bld_units[p['permit']]) if bld_units.get(p['permit']) else None
    if k in ('home-single', 'cottage'):
        return 1, ''
    if k == 'home-semi':
        return max(2, listed), 'address' if listed > 2 else ''
    if k == 'home-town' and listed >= 2:
        return listed, 'address'
    typed = re.search(r'\b(\d+)[- ]Unit\b', p.get('permit_for') or '', re.I)  # '4 Unit Rowhouse', '8-Unit Stacked Townhouse', '60-Unit Mixed Use'
    if typed:
        return int(typed[1]), 'Town report'
    if b:
        return b, 'Housing Density map'
    if p.get('units') and int(p['units']) > 0:
        return int(p['units']), 'Town report'
    return None, 'no published number of homes'


def repeats(ps, demos):
    """Permits issued again later for the same type of home at the same civic numbers on the same street: each counts
    once, as the later permit (Derek checked the aerials: no home until the later one), unless the parcel had a
    demolition in between (a rebuild). Returns {earlier permit: later permit}."""
    def key(p):
        a = re.sub(r'^\s*\d{4}-\d+\s+', '', p['address'] or '')
        nums = tuple(sorted(re.findall(r'\d+[A-H]?', a)))
        street = re.sub(r'(?i)\b(dr|drive|rd|road|ln|lane|cres|crescent|ct|court|crt|ave?|avenue|terr|terrace|way|hts|heights|st|street)\b\.?|[^a-z ]', '', a.lower())
        return (p['category'], nums, ' '.join(street.split())) if nums and street.strip() else None
    last, out = {}, dict(SAME_BUILDING)
    for p in ps:  # issued order
        k = key(p)
        if k and k in last and not any(pid == p.get('pid') and last[k]['issued'] < d < p['issued'] for pid, d in demos):
            out[last[k]['permit']] = p['permit']
        if k:
            last[k] = p
    return out


# `bld`/`bld_units`: the Housing Density building the permit is placed on (within 3 m) and its homes.
SQL = r"""SELECT json_build_object('permit', permit, 'category', category, 'issued', issued, 'address', address, 'pid', p.pid,
  'permit_for', permit_for, 'value', value, 'units', units, 'report_url', report_url, 'bld', b.source_oid, 'bld_units', b.attrs->>'Units')
FROM canonical.building_permit p LEFT JOIN LATERAL (SELECT source_oid, attrs FROM canonical.feature f
  WHERE f.dataset_id = 'stratford_residential_buildings' AND ST_DWithin(f.geom::geography, p.geom::geography, 3)
  ORDER BY ST_Distance(f.geom::geography, p.geom::geography) LIMIT 1) b ON true
WHERE (category LIKE 'home-%' OR permit_for ~* '^cottage\s*-\s*new') AND issued >= '2004-01-01' ORDER BY issued, id;"""


def main():
    ps = sorted([p for p in hub_rows(SQL) if FIRST <= int(p['issued'][:4]) <= LAST] + [dict(p) for p in MIXED_USE], key=lambda p: p['issued'])
    for p in ps:
        p['category'] = p['category'] if p['category'].startswith('home-') else 'cottage'
    hd = {f['properties']['id']: f['properties'].get('Units') for l in json.loads(HD.read_text(encoding='utf-8'))['layers'] for f in l['features']}
    bld_units = {p['permit']: hd.get(BUILDING_FIXES[p['permit']]) if p['permit'] in BUILDING_FIXES else p.get('bld_units') for p in ps}
    for p in ps:
        p['homes'], p['homes_from'] = homes(p, bld_units)
        p['suite'] = int(p['category'] == 'home-single' and bool(SUITE.search(p['permit_for'] or '')))
    again = repeats(ps, [(d['pid'], d['issued']) for d in hub_rows(DEMO_SQL)])
    counted = [p for p in ps if p['permit'] not in again]
    if len(ps) < 1200:
        sys.exit(f'Only {len(ps)} new home permits came back from the hub; expected about 1,400. Left the report as it was.')
    years = range(FIRST, LAST + 1)
    data = [[sum(1 for p in counted if p['category'] == k and int(p['issued'][:4]) == y) for y in years] for k, _ in KINDS]
    hdata = [[sum(p['homes'] or 0 for p in counted if p['category'] == k and int(p['issued'][:4]) == y) for y in years] for k, _ in KINDS]
    added = [p for p in hub_rows(SUITE_SQL) if FIRST <= int(p['issued'][:4]) <= LAST]  # suites added to existing homes
    data.append([sum(1 for p in added if int(p['issued'][:4]) == y) for y in years])  # their permits
    hdata.append([sum(p['suite'] for p in counted if int(p['issued'][:4]) == y) + sum(1 for p in added if int(p['issued'][:4]) == y) for y in years])
    js = JS.read_text(encoding='utf-8')
    for chart, d in (('permits', data), ('homes', hdata)):
        rows = ',\n'.join(f"        [{', '.join(map(str, r))}]" for r in d)
        js, n = re.subn(r'(    ' + chart + r': \{\n.*?      data: \[\n).*?(\n      \],)', lambda m: m[1] + rows + ',' + m[2], js, count=1, flags=re.S)
        if not n:
            sys.exit(f'No {chart} data block found in new-home-permits.js')
    js = re.sub(r'years: span\(\d{4}, \d{4}\)', f'years: span({FIRST}, {LAST})', js)
    JS.write_text(js, encoding='utf-8')
    label = dict(KINDS)
    with CSV.open('w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['year', 'permit', 'issued', 'counted_as', 'listed_as', 'address', 'new_homes', 'new_homes_from', 'project_value', 'town_report'])
        for p in ps:
            gone = again.get(p['permit'])
            w.writerow([p['issued'][:4], p['permit'], p['issued'], f'Not counted: issued again as {gone}' if gone else label[p['category']],
                        p['permit_for'] or '', p['address'] or '', '' if gone or p['homes'] is None else p['homes'] + p['suite'], '' if gone else 'home + secondary suite' if p['suite'] else p['homes_from'],
                        p['value'] if p['value'] is not None else '', p['report_url'] or ''])
        for p in added:
            w.writerow([p['issued'][:4], p['permit'], p['issued'], 'Secondary suite added to a home', p['permit_for'] or '', p['address'] or '', 1,
                        'secondary suite', p['value'] if p['value'] is not None else '', p['report_url'] or ''])
    print(f'New home permits {FIRST} to {LAST}: {len(counted)} ({len(again)} issued again later, counted once)')
    for (k, name), d, h in zip(KINDS, data, hdata):
        print(f'  {name}: permits {sum(d)}, homes {sum(h)}')
    print(f'  Secondary suites: homes {sum(hdata[-1])} ({len(added)} added to existing homes: {", ".join(p["permit"] for p in added)})')
    for a, b in again.items():
        print(f'  repeat: {a} -> {b}')
    for p in counted:
        if p['homes'] is None or (p['category'] in ('home-town', 'home-apt') and p['homes'] < 2):
            print(f"  check: {p['permit']} {p['category']} {p['address']!r} homes={p['homes']} ({p['homes_from']})")


if __name__ == '__main__':
    main()
