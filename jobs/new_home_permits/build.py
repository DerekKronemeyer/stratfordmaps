# New Home Permits report: the chart's numbers (src/static/reports/new-home-permits.js) and its spreadsheet
# (src/static/reports/new-home-permits.csv) from the hub's canonical.building_permit, the same permits as the Building
# Permits map, placed or not. Counts per year and type match the Town's yearly summaries (pei-data-hub
# catalog/building_permit.md). Run after the hub's permits change, then rebuild the site:
#   python jobs/new_home_permits/build.py
import csv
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

SQL = r"""SELECT json_build_object('permit', permit, 'category', category, 'issued', issued, 'address', address,
  'permit_for', permit_for, 'value', value, 'units', units, 'report_url', report_url)
FROM canonical.building_permit WHERE (category LIKE 'home-%' OR permit_for ~* '^cottage\s*-\s*new') AND issued >= '2004-01-01' ORDER BY issued, id;"""


def main():
    ps = [p for p in hub_rows(SQL) if FIRST <= int(p['issued'][:4]) <= LAST]
    for p in ps:
        p['category'] = p['category'] if p['category'].startswith('home-') else 'cottage'
    if len(ps) < 1200:
        sys.exit(f'Only {len(ps)} new home permits came back from the hub; expected about 1,400. Left the report as it was.')
    years = range(FIRST, LAST + 1)
    data = [[sum(1 for p in ps if p['category'] == k and int(p['issued'][:4]) == y) for y in years] for k, _ in KINDS]
    rows = ',\n'.join(f"        [{', '.join(map(str, d))}]" for d in data)
    js = JS.read_text(encoding='utf-8')
    js, n = re.subn(r'(      data: \[\n).*?(\n      \],)', lambda m: m[1] + rows + ',' + m[2], js, count=1, flags=re.S)
    if not n:
        sys.exit('No data block found in new-home-permits.js')
    js = re.sub(r'years: span\(\d{4}, \d{4}\)', f'years: span({FIRST}, {LAST})', js)
    JS.write_text(js, encoding='utf-8')
    label = dict(KINDS)
    with CSV.open('w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(['year', 'permit', 'issued', 'counted_as', 'listed_as', 'address', 'new_homes', 'project_value', 'town_report'])
        for p in ps:
            w.writerow([p['issued'][:4], p['permit'], p['issued'], label[p['category']], p['permit_for'] or '', p['address'] or '',
                        p['units'] or '', p['value'] if p['value'] is not None else '', p['report_url'] or ''])
    print(f'New home permits {FIRST} to {LAST}: {len(ps)}')
    for (k, name), d in zip(KINDS, data):
        print(f'  {name}: {d}')


if __name__ == '__main__':
    main()
