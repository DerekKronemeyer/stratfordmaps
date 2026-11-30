# Building Permits map

`build.py` writes `src/static/data/building-permits.json` from the hub's `canonical.building_permit`. The hub does the
work: it reads the Town's weekly and monthly permit report PDFs (scraper `stratford_building_permits`), merges them into
one record per permit with a category, and places each on its building (pei-data-hub `hub/building_permits.py`,
`hub/permits/`). It recomputes daily; elsa's nightly `stratfordmaps-sync` runs `build.py`, and the file (so the site)
only changes when permits do.

    python jobs/building_permits/build.py     # hub via HUB_PSQL in .env, else `docker exec maps-db psql` (on elsa)

- **The Town's reports have mistakes.** Hand fixes (addresses, categories, permits that only appear in garbled rows)
  go in pei-data-hub `hub/permits/fixes.py`; push the hub, then `POST /api/building-permits/recompute` on elsa (or wait
  for the daily run) and rerun `build.py`.
- **Names never reach the map:** an address with no house number and no street or place word shows as "Address not
  listed" (the reports once put an applicant's name there); the run prints those permit ids.
- **If it breaks:** the hub run (`catalog.ingest_run` 'building_permit') fails and keeps the last table when permits drop
  or stop arriving; the map then just stays as it was.
- **Here:** the Map key (categories → groups, colours, shapes, sizes), popup text tidying, the Location notes and the
  Info text. The Map key's groups, shapes, sizes, badges and spreading are generic `mapgl.js` features (`group`,
  `shape`, `radius` on layers; `spread: true` in maps.json).
