// Draws a map page with MapLibre from window.MAP_CONFIG.data (made by fetch-umap.mjs).
// Shareable links: ?layers=best,winter shows only those layers; &feature=<id> opens that feature.
(function () {
  const cfg = window.MAP_CONFIG;
  const params = new URLSearchParams(location.search);
  const narrow = window.matchMedia('(max-width: 700px)').matches;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const link = (u, label) => `<a href="${u}" target="_blank" rel="noopener">${label}</a>`;
  // A block of lines that all start with "- " or "1. " becomes a list; anything else a paragraph.
  const block = (p) => {
    const lines = p.split('\n');
    if (lines.every((x) => /^- /.test(x))) return `<ul>${lines.map((x) => `<li>${x.slice(2)}</li>`).join('')}</ul>`;
    if (lines.every((x) => /^\d+\. /.test(x))) return `<ol>${lines.map((x) => `<li>${x.replace(/^\d+\. /, '')}</li>`).join('')}</ol>`;
    // A bold heading line followed by a list: "**Implementation**\n1. ...".
    if (lines.length > 1 && /^<strong>[^<]+<\/strong>$/.test(lines[0])) return `<p class="h">${lines[0]}</p>${block(lines.slice(1).join('\n'))}`;
    return `<p>${p.replace(/\n/g, '<br>')}</p>`;
  };
  // uMap text: {{image url}} (or {{url|width}}), [[url|label]] links, bare URLs, **bold**, *italic*, lists, line breaks.
  const richText = (s) => esc(s)
    // {{url|90}} (uMap's width syntax): a small photo beside the text that follows it, like a headshot next to contact details.
    .replace(/\{\{((?:https?:\/\/|\/)[^}\s|]+)\|(\d+)\}\}\n?/g, '<img class="thumb" src="$1" alt="" loading="lazy" width="$2">')
    .replace(/\{\{((?:https?:\/\/|\/)[^}\s]+)\}\}/g, '<img src="$1" alt="" loading="lazy">')
    // A link to a sound file becomes a small player ([[https://.../sound.m4a|Recording]]).
    .replace(/\[\[(https?:\/\/[^|\]\s]+\.(?:mp3|m4a|wav|ogg)(?:\?[^|\]\s]*)?)\|([^\]]+)\]\]/gi, '<audio controls preload="none" src="$1" title="$2"></audio>')
    .replace(/\[\[(https?:\/\/[^|\]]+)\|([^\]]+)\]\]/g, (_, u, t) => link(u, t))
    .replace(/\[\[(https?:\/\/[^\]]+)\]\]/g, (_, u) => link(u, u))
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, u) => `${pre}${link(u, u.replace(/^https?:\/\/(www\.)?/, '').replace(/[/?#].*$/, ''))}`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .split(/\n{2,}/).map(block).join('');
  // A field value: links show just their domain; everything else is plain text.
  const valueHtml = (v) => (/^https?:\/\/\S+$/.test(v) ? link(esc(v), esc(v.replace(/^https?:\/\/(www\.)?/, '').replace(/[/?#].*$/, ''))) : esc(v));

  // ---------- Backgrounds ----------

  const ESRI = { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: 'Imagery &copy; Esri, Vantor, City of Charlottetown, Earthstar Geographics' };
  const bases = {
    // Esri's aerial is not offered in the menu: it only fills in around the Town's photos (`under`).
    aerial: { name: 'Aerial', tiles: [ESRI.url], maxzoom: 18, attribution: ESRI.attribution, hidden: true },
    // The Town's photos only cover Stratford, so Esri's aerial shows underneath (`under`).
    town2025: { name: 'Aerial 2025 (Town)', tiles: ['https://tiles.stratfordmaps.ca/aerial-2025b/{z}/{x}/{y}.webp'], minzoom: 12, maxzoom: 18, bounds: [-63.1336, 46.1837, -63.0181, 46.2502], attribution: 'Imagery &copy; Town of Stratford, from the Province of PEI (2025)', under: 'aerial' },
    town2018: { name: 'Aerial 2018 (Town, detailed)', tiles: ['https://tiles.stratfordmaps.ca/aerial-2018/{z}/{x}/{y}.webp'], minzoom: 12, maxzoom: 20, bounds: [-63.1335, 46.186, -63.0265, 46.2505], attribution: 'Imagery &copy; Town of Stratford (2018)', under: 'aerial' },
    streets: { name: 'Streets', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], maxzoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
    // OpenStreetMap's own tiles, colours flipped and muted so bright layers stand out. No key, same source as Streets.
    dark: { name: 'Streets (dark)', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], maxzoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', paint: { 'raster-brightness-min': 1, 'raster-brightness-max': 0, 'raster-hue-rotate': 180, 'raster-saturation': -0.85, 'raster-contrast': 0.1 } },
  };
  const baseShown = (k, picked) => k === picked || bases[picked]?.under === k;
  // Our own street names (Streets map's Roads, built into street-labels.json) go over the aerials only:
  // the OpenStreetMap backgrounds already have names in their tiles.
  const namesShown = (picked) => !/tile\.openstreetmap\.org/.test(bases[picked].tiles[0]);
  // Names follow the street and grow as you zoom in. Main roads (r 0) show from the town view, other streets
  // one zoom in, private lanes another; when names would overlap, the main road's wins.
  const streetNames = (picked) => ({
    id: 'street-names', type: 'symbol', source: 'street-names', minzoom: 12.5,
    filter: ['<=', ['get', 'r'], ['step', ['zoom'], 0, 14, 1, 15, 2]],
    layout: {
      visibility: namesShown(picked) ? 'visible' : 'none',
      'symbol-placement': 'line', 'symbol-spacing': 350, 'symbol-sort-key': ['get', 'r'],
      'text-field': ['get', 'n'], 'text-font': ['label'], 'text-max-angle': 35, 'text-padding': 4, 'text-letter-spacing': 0.02,
      'text-size': ['interpolate', ['linear'], ['zoom'], 13, 11.5, 15, 13, 18, 16],
    },
    paint: { 'text-opacity': 0.75, 'text-color': '#ffffff', 'text-halo-color': 'rgba(0, 0, 0, 0.8)', 'text-halo-width': 1.4, 'text-halo-blur': 0.4 },
  });

  // ---------- Geometry helpers ----------

  const kindOf = (g) => (/Polygon/.test(g.type) ? 'area' : /LineString/.test(g.type) ? 'line' : 'point');
  const allCoords = (c) => (typeof c[0] === 'number' ? [c] : c.flatMap(allCoords));
  const centerOf = (g) => {
    if (g.type === 'Point') return g.coordinates;
    const pts = allCoords(g.coordinates);
    if (g.type === 'LineString') return pts[Math.floor(pts.length / 2)];
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  };
  // Maps with a done checkbox (`done` in maps.json, e.g. the AT Plan's "Completed") draw ticked features
  // with a coloured edge and let the Map key show all, planned or completed features.
  const done = cfg.done;
  const isDone = (p) => !!done && ['true', '1', 'yes'].includes(String(p[done.field]).toLowerCase());
  const doneExpr = done ? ['in', ['downcase', ['to-string', ['get', done.field]]], ['literal', ['true', '1', 'yes']]] : false;
  // Popup table rows: every field except name, description, id, the done checkbox and hidden _style fields.
  const extraFields = (l, p) => [...new Set([...(l.fields || []), ...Object.keys(p)])].filter((k) => !['name', 'description', 'id', done?.field].includes(k) && !k.startsWith('_') && p[k] !== '' && p[k] != null);
  const hasContent = (l, p) => p.name || p.description || extraFields(l, p).length > 0;
  // uMap "icons" here are emoji (up to 4 characters, since some emoji are several); image URLs are ignored.
  const emojiOf = (icon) => (icon && [...icon].length <= 4 && !/^https?:|\//.test(icon) ? icon : '');

  // Polygon centre (area-weighted, outer ring), for drawing a building outline as a dot.
  // Measured from the ring's first corner: multiplying raw longitudes and latitudes loses the precision a
  // building-sized shape needs (the dots landed tens of metres off).
  const centroid = (ring) => {
    const [ox, oy] = ring[0];
    let a = 0, x = 0, y = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0] - ox, yi = ring[i][1] - oy, xj = ring[j][0] - ox, yj = ring[j][1] - oy;
      const k = xj * yi - xi * yj;
      a += k; x += (xj + xi) * k; y += (yj + yi) * k;
    }
    return a ? [ox + x / (3 * a), oy + y / (3 * a)] : ring[0];
  };
  const inRing = ([px, py], ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  // Points about every 3 m inside a building outline (outer rings), for spreading its heat over the roof.
  const fillPoints = (geom) => {
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    const out = [];
    for (const poly of polys) {
      const ring = poly[0], xs = ring.map((c) => c[0]), ys = ring.map((c) => c[1]);
      const dy = 3 / 111320, dx = dy / Math.cos((ys[0] * Math.PI) / 180);
      for (let y = Math.min(...ys) + dy / 2; y < Math.max(...ys); y += dy)
        for (let x = Math.min(...xs) + dx / 2; x < Math.max(...xs); x += dx) if (inRing([x, y], ring)) out.push([x, y]);
      if (!out.length) out.push(centroid(ring));
    }
    return out;
  };

  fetch(cfg.data).then((r) => r.json()).then((data) => {
    // Drop empty shapes (a stray click with uMap's line tool saves one), so they can't change a layer's Map key sample.
    for (const l of data.layers) l.features = l.features.filter((f) => f.geometry && allCoords(f.geometry.coordinates).length);
    // `insetOutlines`: which side of each area's outline is inside (from the outer ring's winding), for line-offset.
    // Set here, before the features go to the map, which copies them when the source is added.
    for (const l of data.layers) if ((cfg.insetOutlines || []).includes(l.name)) for (const f of l.features) {
      const g = f.geometry;
      if (g.type !== 'Polygon' && g.type !== 'MultiPolygon') continue;
      const ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
      const [ox, oy] = ring[0];
      let a = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ox) * (ring[i][1] - oy) - (ring[i][0] - ox) * (ring[j][1] - oy);
      f.properties._inset = a > 0 ? 1 : -1;
    }
    // `areaDots` (Housing Density): each building is kept as its outline in uMap, but drawn as a dot at its centre.
    // The outline is kept aside (f._outline) for the heatmap.
    if (cfg.areaDots) for (const l of data.layers) for (const f of l.features) {
      const g = f.geometry;
      if (g.type !== 'Polygon' && g.type !== 'MultiPolygon') continue;
      f._outline = g;
      f.geometry = { type: 'Point', coordinates: centroid(g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0]) };
    }
    // How the map looks when it first opens, so switching Map key modes can return to it.
    const defaultShow = data.layers.map((l, i) => (cfg.oneLayer ? i === Math.max(0, data.layers.findIndex((x) => x.show !== false)) : l.show !== false));
    const wanted = (params.get('layers') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const focusId = params.get('feature');
    for (const l of data.layers) {
      if (wanted.length) l.show = wanted.includes(l.key);
      if (focusId && l.features.some((f) => f.properties.id === focusId)) l.show = true;
      const kinds = new Set(l.features.map((f) => kindOf(f.geometry)));
      l.kind = kinds.has('area') ? 'area' : kinds.has('line') ? 'line' : 'point';
      // Pins for Drop/Default markers; plain dots for "Circle" layers and very dense ones.
      l.pins = kinds.has('point') && l.iconClass !== 'Circle' && l.iconClass !== 'Dot' && l.features.length <= 400;
    }
    // `pickOne` in maps.json (Streets): layer keys listed under a line in the Map key, as radio buttons, so only one shows at a time.
    const pickOne = new Set(cfg.pickOne || []);
    const inPick = (l) => pickOne.has(l.key);
    if (pickOne.size) {
      const first = data.layers.filter(inPick).reverse().find((l) => l.show) || data.layers.filter(inPick).pop();
      for (const l of data.layers) if (inPick(l)) l.show = l === first;
    }
    // One-layer maps (oneLayer in maps.json) show a single layer at a time: the first one switched on.
    if (cfg.oneLayer) {
      const first = data.layers.find((l) => l.show) || data.layers[0];
      for (const l of data.layers) l.show = l === first;
    }
    // Phones are too narrow for the desktop view, so they start framed on what's switched on instead.
    const shownPts = data.layers.filter((l) => l.show).flatMap((l) => l.features.flatMap((f) => allCoords(f.geometry.coordinates)));
    const fit = narrow && !focusId && shownPts.length > 1
      ? shownPts.reduce(([[w, s], [e, n]], [x, y]) => [[Math.min(w, x), Math.min(s, y)], [Math.max(e, x), Math.max(n, y)]], [[180, 90], [-180, -90]])
      : null;
    // Network components (`components` in maps.json): every feature is grouped by its name, keyed by the
    // part before ":" ("F14: Intersection..." -> f14), as used in links like ?components=f2,f14.
    const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const comps = new Map();
    if (cfg.components) {
      for (const l of data.layers) for (const f of l.features) {
        const p = f.properties;
        if (!p.name) continue;
        p._comp = slug(String(p.name).split(':')[0]);
        if (!comps.has(p._comp)) comps.set(p._comp, { key: p._comp, name: p.name, color: p._color || l.color, features: [] });
        comps.get(p._comp).features.push(f);
      }
    }
    const compList = [...comps.values()].sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
    const linkComps = (params.get('components') || '').split(',').map((s) => s.trim().toLowerCase()).filter((k) => comps.has(k));
    let mode = linkComps.length ? 'components' : 'layers'; // which list the Map key shows
    // Heatmap (`heatmap` in maps.json, Housing Density): a Dots | Heatmap switch at the top of the Map key. In heatmap
    // view the dots hide and every ticked layer's points feed one heatmap, each point weighted by its number of
    // homes (its editable `Units` in uMap, else its layer's typical size from `heatmap.weights`).
    let view = 'dots';
    // `views` in maps.json (Watershed): tabs at the top of the Map key, each with its own layers (`layers`, all ticked
    // when the tab opens; "all" = every layer, starting as uMap has them), `locked` layers shown without a tick, and an
    // optional `tool` (flow = Trace Water, route = Navigation).
    const views = cfg.views || null;
    if (views) view = (views.find((v) => v.key === params.get('view')) || views[0]).key; // ?view=navigation opens that tab
    const viewDef = () => views?.find((v) => v.key === view);
    const listed = (l) => !views || viewDef().layers === 'all' || viewDef().layers.includes(l.name);
    const inView = (l) => !views || listed(l) || (viewDef().locked || []).includes(l.name);
    const enterView = () => { if (views) data.layers.forEach((l, i) => { l.show = viewDef().layers === 'all' ? defaultShow[i] : inView(l); }); };
    enterView();
    let flow = null; // Trace Water (flow.js), set once the map loads
    let route = null; // Navigation (route.js), set once the map loads
    const HOUSING_VIEWS = ['heat', 'streets', 'traffic']; // Housing Density views that hide the layers
    let sv = null; // Streets view (`streets` in maps.json, streets.js)
    let picked = new Set(linkComps.length ? linkComps : comps.keys()); // components ticked in that list
    const boundsOf = (features) => features.flatMap((f) => allCoords(f.geometry.coordinates))
      .reduce(([[w, s], [e, n]], [x, y]) => [[Math.min(w, x), Math.min(s, y)], [Math.max(e, x), Math.max(n, y)]], [[180, 90], [-180, -90]]);
    // Show: all, planned (not done) or completed features. ?show=completed in a link picks one.
    // `done.default` sets the starting choice (e.g. Wildlife starts on Yes: confirmed only).
    const showDefault = done?.default || 'all';
    let showMode = done && ['all', 'planned', 'completed'].includes(params.get('show')) ? params.get('show') : showDefault;
    // Date range (`dates` in maps.json, e.g. Wildlife): a preset (all time, last 12 months, last 30 days, last 7 days)
    // or a custom From/To range. dateFrom null = all dates. Features with no date are hidden while a range is set.
    const dates = cfg.dates;
    const allDates = dates ? data.layers.flatMap((l) => l.features.map((f) => String(f.properties[dates.field] || '').slice(0, 10))).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
    let dateFrom = null, dateTo = null, datePreset = 'all', dateMenuOpen = false;
    const PRESETS = [['all', 'All time'], ['12m', 'Last 12 months'], ['30d', 'Last 30 days'], ['7d', 'Last 7 days'], ['custom', 'Custom range']];
    const firstDay = () => allDates[0] || '1900-01-01';
    const lastDay = () => allDates[allDates.length - 1] || '2100-01-01';
    const dateOk = (p) => !dates || !dateFrom || (String(p[dates.field] || '').slice(0, 10) >= dateFrom && String(p[dates.field] || '').slice(0, 10) <= dateTo);
    const dateExpr = () => (!dates || !dateFrom ? true : ['all', ['>=', ['slice', ['to-string', ['get', dates.field]], 0, 10], dateFrom], ['<=', ['slice', ['to-string', ['get', dates.field]], 0, 10], dateTo]]);
    const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
    // Text search (`search: true` in maps.json): every word typed must appear somewhere in the popup's visible text
    // (name, extra fields, description without links or photos). Case and accents don't matter. Each feature gets a
    // hidden _q with that text so MapLibre can filter on it.
    const fold = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const visibleText = (l, p) => [p.name, ...extraFields(l, p).map((k) => p[k]),
      String(p.description || '').replace(/\{\{[^}]*\}\}/g, ' ').replace(/\[\[[^|\]]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[[^\]]*\]\]/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[*]/g, '')].join(' ');
    if (cfg.search) for (const l of data.layers) for (const f of l.features) f.properties._q = fold(visibleText(l, f.properties)).replace(/\s+/g, ' ');
    let searchText = '';
    const words = () => fold(searchText).split(/\s+/).filter(Boolean);
    const searchOk = (p) => !cfg.search || words().every((w) => (p._q || '').includes(w));
    const searchExpr = () => (!cfg.search || !words().length ? true : ['all', ...words().map((w) => ['in', w, ['get', '_q']])]);
    const showOk = (p) => (showMode === 'all' || (showMode === 'completed') === isDone(p)) && dateOk(p) && searchOk(p);
    const showFilter = () => ['all', showMode === 'all' ? true : showMode === 'completed' ? doneExpr : ['!', doneExpr], dateExpr(), searchExpr()];
    // Maps with an aerial background in uMap open on the Town's 2025 photos (one consistent look across Stratford).
    // A map can pick its own starting background in maps.json ("background": "dark").
    const startBase = bases[cfg.background] ? cfg.background : /World_Imagery|aerial|satellite/i.test(`${data.basemap?.url} ${data.basemap?.name}`) || !data.basemap ? 'town2025' : 'streets';

    const map = new maplibregl.Map({
      container: 'map',
      // uMap (Leaflet) counts zoom in 256px tiles, MapLibre in 512px, so MapLibre's zoom is one lower for the same view.
      center: data.center, zoom: data.zoom - 1, maxZoom: 20,
      ...(fit ? { bounds: fit, fitBoundsOptions: { padding: 24, maxZoom: 15 } } : {}),
      attributionControl: { compact: true },
      style: {
        version: 8,
        // Fonts for the street names: Noto Sans Bold, Latin letters only (/static/fonts/label/0-255.pbf).
        glyphs: `${location.origin}/static/fonts/{fontstack}/{range}.pbf`,
        sources: {
          ...Object.fromEntries(Object.entries(bases).map(([k, b]) => [`base-${k}`, { type: 'raster', tiles: b.tiles, tileSize: 256, minzoom: b.minzoom || 0, maxzoom: b.maxzoom, ...(b.bounds ? { bounds: b.bounds } : {}), attribution: b.attribution }])),
          ...(cfg.streetLabels ? { 'street-names': { type: 'geojson', data: new URL(cfg.streetLabels, location.href).href } } : {}),
        },
        // Map layers are added on top later, so the names sit over the photos and under the map's own lines and pins.
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#2a2d32' } },
          ...Object.keys(bases).map((k) => ({ id: `base-${k}`, type: 'raster', source: `base-${k}`, layout: { visibility: baseShown(k, startBase) ? 'visible' : 'none' }, ...(bases[k].paint ? { paint: bases[k].paint } : {}) })),
          ...(cfg.streetLabels ? [streetNames(startBase)] : []),
        ],
      },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    const geolocate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true });
    map.addControl(geolocate, 'top-right');
    if (document.fullscreenEnabled) map.addControl(new maplibregl.FullscreenControl(), 'top-right');
    // Background switcher: its own button under the map controls, opening a small menu beside it.
    class BackgroundControl {
      onAdd() {
        this.el = document.createElement('div');
        this.el.className = 'maplibregl-ctrl bg-ctrl';
        this.el.innerHTML = `<div class="maplibregl-ctrl-group"><button type="button" class="bg-btn" aria-label="Background" title="Background" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 3 2 8l10 5 10-5-10-5zM2 13l10 5 10-5M2 18l10 5 10-5" transform="translate(0 -1.5) scale(1 .92)"/></svg></button></div>
<div class="bg-menu" role="menu" hidden>${Object.entries(bases).filter(([, b]) => !b.hidden).map(([k, b]) => `<button type="button" role="menuitemradio" data-base="${k}" aria-checked="${k === startBase}">${esc(b.name)}</button>`).join('')}</div>`;
        const btn = this.el.querySelector('.bg-btn');
        const menu = this.el.querySelector('.bg-menu');
        const open = (on) => { menu.hidden = !on; btn.setAttribute('aria-expanded', String(on)); };
        btn.addEventListener('click', () => open(menu.hidden));
        menu.addEventListener('click', (e) => {
          const pick = e.target.closest('[data-base]');
          if (!pick) return;
          for (const k of Object.keys(bases)) map.setLayoutProperty(`base-${k}`, 'visibility', baseShown(k, pick.dataset.base) ? 'visible' : 'none');
          if (map.getLayer('street-names')) map.setLayoutProperty('street-names', 'visibility', namesShown(pick.dataset.base) ? 'visible' : 'none');
          for (const b of menu.querySelectorAll('[data-base]')) b.setAttribute('aria-checked', String(b === pick));
          open(false);
        });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
        map.on('click', () => open(false));
        return this.el;
      }
      onRemove() { this.el.remove(); }
    }
    map.addControl(new BackgroundControl(), 'top-right');
    // Once the map's layers are drawn, lift the street names above its lines and areas (the Streets map's own lines
    // run right along them) but keep them under its dots, like Google.
    map.once('idle', () => {
      if (!map.getLayer('street-names')) return;
      const dots = map.getStyle().layers.find((l) => (l.type === 'circle' || l.type === 'symbol') && l.id !== 'street-names');
      map.moveLayer('street-names', dots?.id);
    });

    // ---------- Drawing the layers ----------

    const markers = {}; // layer key -> [{ f, mk }] HTML pin markers
    const clickable = []; // MapLibre layer ids that open a popup, topmost first
    const layerOf = {}; // MapLibre layer id -> our layer
    // A feature's own style if it has one, otherwise the layer's.
    const style = (key, fallback) => ['coalesce', ['get', `_${key}`], fallback];
    // Lines scale with zoom: the uMap width is used at neighbourhood level,
    // thinner when the whole town is in view, thicker down at street and trail level.
    const LINE_SCALE = [[12, 0.4], [13, 0.55], [15, 1], [17, 1.7], [19, 2.3]];
    const widthAt = (w) => ['interpolate', ['linear'], ['zoom'], ...LINE_SCALE.flatMap(([z, k]) => [z, ['*', w, k]])];
    // Pins follow the same scale, held between 0.7 and 1.5 so they stay tappable zoomed out and not huge zoomed in.
    const scaleAt = (zoom) => {
      const i = LINE_SCALE.findIndex(([z]) => z >= zoom);
      if (i === 0) return LINE_SCALE[0][1];
      if (i === -1) return LINE_SCALE.at(-1)[1];
      const [[z0, k0], [z1, k1]] = [LINE_SCALE[i - 1], LINE_SCALE[i]];
      return k0 + ((k1 - k0) * (zoom - z0)) / (z1 - z0);
    };
    const scalePins = () => map.getContainer().style.setProperty('--pin-scale', Math.min(1.5, Math.max(0.7, scaleAt(map.getZoom()))).toFixed(3));
    scalePins();
    map.on('zoom', scalePins);
    const baseFilter = {}; // MapLibre layer id -> its geometry filter (the show or component filter is added on top)
    // What is visible: in Layers mode the layer checkboxes and Show choice; in components mode the ticked components.
    const extraFilter = () => (mode === 'components' ? ['in', ['get', '_comp'], ['literal', [...picked]]] : showFilter());
    const layerVisible = (l) => mode === 'components' || (l.show && inView(l));
    const featureShown = (l, p) => (mode === 'components' ? picked.has(p._comp) : l.show && inView(l) && showOk(p));
    // A tab's `muted` layers (Navigation: Walking Routes) are drawn faintly so the tab's own lines stand out.
    const mutedOrig = new Map();
    function applyMute() {
      const muted = new Set((views && viewDef().muted) || []);
      for (const l of data.layers) for (const ly of map.getStyle().layers.filter((x) => x.id.startsWith(`${l.key}-`))) {
        const props = ly.type === 'line' ? ['line-opacity'] : ly.type === 'circle' ? ['circle-opacity', 'circle-stroke-opacity'] : [];
        for (const pr of props) {
          const k = `${ly.id}|${pr}`;
          if (!mutedOrig.has(k)) mutedOrig.set(k, map.getPaintProperty(ly.id, pr) ?? 1);
          map.setPaintProperty(ly.id, pr, muted.has(l.name) ? (ly.id.endsWith('-casing') ? 0.15 : 0.4) : mutedOrig.get(k));
        }
      }
    }
    function refresh() {
      for (const [id, filter] of Object.entries(baseFilter)) {
        map.setFilter(id, ['all', filter, extraFilter()]);
        map.setLayoutProperty(id, 'visibility', layerVisible(layerOf[id]) && !HOUSING_VIEWS.includes(view) ? 'visible' : 'none');
      }
      if (map.getLayer('heat')) {
        map.setFilter('heat', ['in', ['get', '_lk'], ['literal', data.layers.filter((l) => l.show).map((l) => l.key)]]);
        map.setLayoutProperty('heat', 'visibility', view === 'heat' ? 'visible' : 'none');
      }
      if (sv) { sv.active = view === 'streets' || view === 'traffic'; sv.refresh(); }
      for (const l of data.layers) for (const { f, mk } of markers[l.key] || []) featureShown(l, f.properties) && !HOUSING_VIEWS.includes(view) ? mk.addTo(map) : mk.remove(); // pins hide in heatmap view
    }

    map.on('load', () => {
      // Start with the credits collapsed to the (i) button; MapLibre opens them on load.
      document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
      // Areas first, then lines, then dots, so smaller things stay on top.
      for (const l of data.layers) map.addSource(`src-${l.key}`, { type: 'geojson', data: { type: 'FeatureCollection', features: l.features } });
      const add = (l, spec, click) => {
        baseFilter[spec.id] = spec.filter;
        map.addLayer({ ...spec, filter: ['all', spec.filter, extraFilter()], source: `src-${l.key}`, layout: { ...(spec.layout || {}), visibility: layerVisible(l) ? 'visible' : 'none' } });
        layerOf[spec.id] = l;
        if (click) clickable.unshift(spec.id);
      };
      for (const l of data.layers) {
        if (!l.features.some((f) => kindOf(f.geometry) === 'area')) continue;
        const isArea = ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false];
        add(l, { id: `${l.key}-fill`, type: 'fill', filter: isArea, paint: { 'fill-color': ['coalesce', ['get', '_fillColor'], ['get', '_color'], l.fillColor || l.color], 'fill-opacity': style('fillOpacity', l.fillOpacity) } }, true);
        // `insetOutlines` (maps.json, layer names): the outline is drawn just inside each area, so where two areas share a
        // border (watersheds, wards) both colours show side by side instead of the last one covering the other.
        // _inset is the side the inside lies on (from the outer ring's winding); MapLibre offsets lines to their right.
        const inset = (cfg.insetOutlines || []).includes(l.name); // _inset set when the data loads (see insetSide)
        add(l, { id: `${l.key}-outline`, type: 'line', filter: isArea, paint: { 'line-color': style('color', l.color), 'line-width': style('weight', l.weight),
          ...(inset ? { 'line-offset': ['*', ['coalesce', ['get', '_inset'], 0], ['/', style('weight', l.weight), 2]] } : {}) } });
      }
      for (const l of data.layers) {
        if (!l.features.some((f) => kindOf(f.geometry) === 'line')) continue;
        const isLine = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
        const rounded = { 'line-join': 'round', 'line-cap': 'round' };
        // A thin dark edge under each line keeps it readable on the aerial photo; done features get a
        // wider edge in the done colour instead (green for completed AT Plan projects).
        const casing = done
          ? { 'line-color': ['case', doneExpr, done.outline, '#111'], 'line-opacity': ['case', doneExpr, 1, 0.5], 'line-width': widthAt(['+', style('weight', l.weight), ['case', doneExpr, 6, 3]]) }
          : { 'line-color': '#111', 'line-opacity': 0.5, 'line-width': widthAt(['+', style('weight', l.weight), 3]) };
        const lineOpacity = done ? ['case', doneExpr, 1, style('opacity', l.opacity)] : style('opacity', l.opacity);
        // See-through layers (like contour lines) are meant to sit quietly in the background, so they get no edge.
        if (done || !(l.opacity < 1)) add(l, { id: `${l.key}-casing`, type: 'line', filter: isLine, layout: rounded, paint: casing });
        add(l, { id: `${l.key}-line`, type: 'line', filter: isLine, layout: rounded, paint: { 'line-color': style('color', l.color), 'line-opacity': lineOpacity, 'line-width': widthAt(style('weight', l.weight)) } }, true);
      }
      for (const l of data.layers) {
        const points = l.features.filter((f) => f.geometry.type === 'Point');
        if (!points.length) continue;
        // Streetlights: a soft yellow glow (`_glowColor` if set, e.g. orange for sodium) under each dot, sized to how far its light reaches (`_glow`, metres on the
        // ground, an estimate made in jobs/hub_layers/layers.py). Metres become pixels at each zoom.
        if (points.some((f) => f.properties._glow)) {
          const mpp = (z) => (40075016.686 * Math.cos(((data.center?.[1] ?? 46.2) * Math.PI) / 180)) / (512 * 2 ** z);
          const glowRadius = ['interpolate', ['exponential', 2], ['zoom'], 10, ['/', ['get', '_glow'], mpp(10)], 22, ['/', ['get', '_glow'], mpp(22)]];
          add(l, { id: `${l.key}-glow`, type: 'circle', filter: ['has', '_glow'], paint: { 'circle-color': ['coalesce', ['get', '_glowColor'], '#FFE14D'], 'circle-radius': glowRadius, 'circle-blur': 0.75, 'circle-opacity': 0.6, 'circle-pitch-alignment': 'map' } });
        }
        if (!l.pins) {
          // `done.hollow` (Wildlife): features not ticked (e.g. unconfirmed) are rings in the layer colour, ticked ones solid dots.
          const paint = done?.hollow
            ? { 'circle-color': ['case', doneExpr, style('color', l.color), 'rgba(0,0,0,0)'], 'circle-radius': widthAt(5), 'circle-stroke-color': ['case', doneExpr, '#fff', style('color', l.color)], 'circle-stroke-width': widthAt(['case', doneExpr, 1.5, 2.2]) }
            : { 'circle-color': style('color', l.color), 'circle-radius': widthAt(5), 'circle-stroke-color': '#fff', 'circle-stroke-width': widthAt(1.5) };
          if (points.some((f) => f.properties._glow)) { paint['circle-radius'] = widthAt(2.5); paint['circle-stroke-width'] = widthAt(0.8); } // the glow shows the light, the dot just marks the pole
          add(l, { id: `${l.key}-point`, type: 'circle', filter: ['==', ['geometry-type'], 'Point'], paint }, true);
          continue;
        }
        markers[l.key] = points.map((f) => {
          const p = f.properties;
          const el = document.createElement('button');
          el.type = 'button';
          el.className = 'pin';
          el.style.setProperty('--pin-color', p._color || l.color);
          if (isDone(p)) el.style.setProperty('--pin-ring', done.outline);
          const mark = emojiOf(p._iconUrl || l.iconUrl) || (isDone(p) ? '✓' : '');
          el.innerHTML = `<span class="pin-head"><b>${esc(mark)}</b></span>${l.showLabel && p.name ? `<span class="pin-label">${esc(p.name)}</span>` : ''}`;
          el.setAttribute('aria-label', p.name || l.name);
          if (!hasContent(l, p)) el.style.cursor = 'default';
          el.addEventListener('click', (e) => { e.stopPropagation(); showPopup(l, f, f.geometry.coordinates); });
          const mk = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(f.geometry.coordinates);
          if (featureShown(l, p)) mk.addTo(map);
          return { f, mk };
        });
      }

      if (cfg.heatmap) {
        const w = cfg.heatmap.weights || {};
        // Each building's homes: its Units (else its layer's typical size), spread evenly over its outline if it has one.
        const pts = data.layers.flatMap((l) => l.features.filter((f) => f.geometry.type === 'Point').flatMap((f) => {
          const units = Number(f.properties.Units) || w[l.name] || 1;
          const spots = f._outline ? fillPoints(f._outline) : [f.geometry.coordinates];
          return spots.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { _lk: l.key, _w: units / spots.length } }));
        }));
        map.addSource('heat-src', { type: 'geojson', data: { type: 'FeatureCollection', features: pts } });
        map.addLayer({ id: 'heat', type: 'heatmap', source: 'heat-src', layout: { visibility: 'none' }, paint: {
          'heatmap-weight': ['get', '_w'],
          // Wide and soft zoomed out (neighbourhoods), tighter zoomed in so each building's outline shows through.
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 11, 6, 14, 28, 16, 48, 18, 88],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 11, 0.09, 14, 0.11, 16, 0.22, 18, 0.45],
          'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(0,0,0,0)', 0.1, 'rgba(43,131,186,0.55)', 0.3, '#abdda4', 0.5, '#ffffbf', 0.7, '#fdae61', 1, '#d7191c'],
          'heatmap-opacity': 0.85,
        } });
        refresh();
      }
      const hitAt = (pt) => map.queryRenderedFeatures(pt, { layers: clickable }).find((x) => hasContent(layerOf[x.layer.id], x.properties));
      // Trace water (`flow` in maps.json, flow.js): while it is on, clicks trace instead of opening popups.
      flow = cfg.flow && window.FlowTool ? window.FlowTool(map, cfg.flow) : null;
      if (views && viewDef().tool === 'flow') { flow?.setActive(true); renderKey(); }
      // Navigation (`route` in maps.json, route.js): while its tab is open, taps set the start and end.
      route = cfg.route && window.RouteTool ? window.RouteTool(map, cfg.route) : null;
      if (route) { // Start (Navigation): close the Map key and show the blue dot; Edit reopens the key
        route.geolocate = geolocate;
        route.onLock = () => show(null);
        route.onUnlock = () => show(document.getElementById('map-key'));
      }
      if (views && viewDef().tool === 'route') { route?.setActive(true); renderKey(); }
      if (views) applyMute();
      if (views && params.get('view')) fitView(false);
      if (cfg.streets && window.StreetsView) { sv = window.StreetsView(map, data, cfg.streets); sv.onLegend = () => renderKey(); }
      map.on('click', (e) => {
        if (flow?.active || route?.active) return;
        if ((view === 'streets' || view === 'traffic') && sv) return sv.click(e, htmlPopup);
        const f = hitAt(e.point);
        if (f) showPopup(layerOf[f.layer.id], f, e.lngLat);
      });
      map.on('mousemove', (e) => {
        if (flow?.active) return;
        map.getCanvas().style.cursor = view === 'traffic' ? 'crosshair' : view === 'streets' ? 'pointer' : hitAt(e.point) ? 'pointer' : '';
        if (view === 'traffic') sv?.hover(e);
      });
      map.getCanvas().addEventListener('mouseleave', () => sv?.hideTip());

      // A shared link to some network components: frame them.
      if (linkComps.length) zoomTo(linkComps.flatMap((k) => comps.get(k).features), false);
      // A shared link to one feature: centre on it and open its popup.
      if (focusId) {
        for (const l of data.layers) {
          const f = l.features.find((x) => x.properties.id === focusId);
          if (!f) continue;
          const at = centerOf(f.geometry);
          map.jumpTo({ center: at, zoom: Math.max(map.getZoom(), 14) });
          showPopup(l, f, at);
          break;
        }
      }
    });

    // ---------- Popups ----------

    // Keep popups clear of the pin (about 34px tall, anchored at its tip).
    const PIN_OFFSET = { top: [0, 0], bottom: [0, -36], left: [16, -18], right: [-16, -18], 'top-left': [0, 0], 'top-right': [0, 0], 'bottom-left': [0, -36], 'bottom-right': [0, -36] };
    let popup;
    // A popup with ready-made HTML (Streets view: a street's numbers, or a note).
    function htmlPopup(at, html) {
      popup?.remove();
      popup = new maplibregl.Popup({ maxWidth: '300px', focusAfterOpen: false }).setLngLat(at).setHTML(html).addTo(map);
    }
    function showPopup(l, f, at) {
      const p = f.properties;
      if (!hasContent(l, p)) return;
      // Status line on done-checkbox maps, e.g. "High priority · Completed". The pieces of one project share
      // its name, on any layer of the map.
      let status = '';
      if (done?.status) {
        const parts = data.layers.flatMap((x) => x.features).filter((x) => x.properties.name === p.name);
        const doneParts = parts.filter((x) => isDone(x.properties)).length;
        const note = isDone(p) ? (doneParts < parts.length ? 'This section is completed' : 'Completed') : doneParts ? 'Part of this project is completed' : '';
        status = `<p class="status"><strong>${esc(done.status.replace('{layer}', l.name))}</strong>${note ? ` · ${note}` : ''}</p>`;
      }
      const rows = extraFields(l, p).map((k) => `<tr><th>${esc(k)}</th><td>${valueHtml(String(p[k]))}</td></tr>`).join('');
      popup?.remove();
      popup = new maplibregl.Popup({ maxWidth: '340px', focusAfterOpen: false, offset: f.geometry.type === 'Point' && l.pins ? PIN_OFFSET : 8 })
        .setLngLat(at)
        .setHTML(`${p.name ? `<h3>${esc(p.name).replace(/\n/g, '<br>')}</h3>` : ''}${status}${rows ? `<table>${rows}</table>` : ''}${p.description ? richText(p.description) : ''}`)
        .addTo(map);
      const box = popup.getElement();
      // A row of extra photos (a paragraph of only images) shows as thumbnails. When there is one, the big photo above it
      // joins the row too, so every photo is a same-size thumbnail (clicking any opens it full screen).
      const photoOnly = (p) => p && p.tagName === 'P' && p.querySelector('img') && p.textContent.trim() === '';
      for (const row of box.querySelectorAll('.maplibregl-popup-content p')) {
        if (row.querySelectorAll('img').length < 2 || !photoOnly(row)) continue;
        row.classList.add('thumbs');
        const prev = row.previousElementSibling;
        if (photoOnly(prev) && prev.querySelectorAll('img').length === 1) { row.prepend(prev.querySelector('img')); prev.remove(); }
        for (const img of row.querySelectorAll('img')) img.src = img.src.replace(/\/(square|medium)\./, '/small.'); // sharp enough at thumbnail size
      }
      // iNaturalist photos sit in a fixed box (4:3 for one photo, square thumbnails), so the popup's size is known before
      // they load and never changes.
      for (const img of box.querySelectorAll('img')) if (img.src.includes('inaturalist-open-data') && !img.closest('.thumbs')) img.classList.add('photo-box');
      if (box.querySelector('.photo-box, .thumbs')) box.classList.add('has-photo-box'); // full width from the start, so its size is final
      // Placement, done once before the popup is seen so it never jumps: above the dot if it fits, else below,
      // leaning left or right near the side edges. If it fits neither way, the map moves first (no animation).
      const shown = popup;
      const place = () => {
        if (popup !== shown || !shown.isOpen()) return;
        const map0 = map.getContainer(), h = box.offsetHeight + 24, w = box.offsetWidth;
        let pt = map.project(at);
        if (h > pt.y && h > map0.clientHeight - pt.y) { map.panBy([0, -Math.min(h - pt.y + 8, map0.clientHeight - pt.y - 40)], { duration: 0 }); pt = map.project(at); }
        const vert = h <= pt.y ? 'bottom' : 'top';
        const horiz = pt.x < w / 2 ? '-left' : pt.x > map0.clientWidth - w / 2 ? '-right' : '';
        shown.options.anchor = vert + horiz;
        shown.setLngLat(at);
        box.style.visibility = '';
      };
      // Other photos (unknown shape) are waited for, up to 0.7 s, with the popup hidden, so it appears once in its final spot.
      const pending = [...box.querySelectorAll('img:not(.photo-box)')].filter((img) => !img.complete);
      if (!pending.length) place();
      else {
        box.style.visibility = 'hidden';
        let left = pending.length;
        const done1 = () => { if (--left === 0) place(); };
        for (const img of pending) { img.loading = 'eager'; img.addEventListener('load', done1, { once: true }); img.addEventListener('error', done1, { once: true }); }
        setTimeout(() => { if (box.style.visibility === 'hidden') place(); }, 700);
      }
      box.addEventListener('click', (e) => {
        if (e.target.matches('.maplibregl-popup-content img')) openViewer(e.target);
      });
    }

    // ---------- Photo viewer ----------
    // Clicking a popup photo shows it full screen (iNaturalist's large size). The scroll wheel zooms toward the
    // pointer, dragging moves a zoomed photo, and a click (not a drag) or Escape closes it.
    let viewer;
    function openViewer(img) {
      if (!viewer) {
        viewer = document.createElement('div');
        viewer.className = 'photo-viewer';
        viewer.innerHTML = '<img alt="">';
        document.body.append(viewer);
        const pic = viewer.firstChild;
        let scale = 1, x = 0, y = 0, drag = null, moved = false;
        const apply = () => {
          const mx = ((scale - 1) * innerWidth) / 2, my = ((scale - 1) * innerHeight) / 2; // never past the photo's edges
          x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y));
          pic.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; viewer.classList.toggle('zoomed', scale > 1); };
        viewer.reset = () => { scale = 1; x = y = 0; apply(); };
        viewer.close = () => { viewer.hidden = true; pic.removeAttribute('src'); };
        viewer.addEventListener('wheel', (e) => {
          e.preventDefault();
          const next = Math.min(8, Math.max(1, scale * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015))));
          // Keep the point under the pointer still while zooming (the photo scales about the screen centre).
          const cx = e.clientX - innerWidth / 2, cy = e.clientY - innerHeight / 2, k = next / scale;
          x = cx - (cx - x) * k; y = cy - (cy - y) * k; scale = next;
          if (scale === 1) x = y = 0;
          apply();
        }, { passive: false });
        viewer.addEventListener('pointerdown', (e) => { drag = { px: e.clientX, py: e.clientY, x, y }; moved = false; viewer.setPointerCapture(e.pointerId); });
        viewer.addEventListener('pointermove', (e) => {
          if (!drag) return;
          const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
          if (Math.abs(dx) + Math.abs(dy) > 5) moved = true;
          if (moved && scale > 1) { x = drag.x + dx; y = drag.y + dy; apply(); }
        });
        viewer.addEventListener('pointerup', () => { if (drag && !moved) viewer.close(); drag = null; });
        viewer.addEventListener('pointercancel', () => { drag = null; });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !viewer.hidden) viewer.close(); });
      }
      const pic = viewer.firstChild;
      pic.src = img.src; // shows at once, then swaps to the sharper size when it arrives
      if (img.src.includes('inaturalist-open-data')) {
        const large = img.src.replace(/\/(square|small|medium)\./, '/large.');
        const pre = new Image();
        pre.onload = () => { if (!viewer.hidden && pic.src === img.src) pic.src = large; };
        pre.src = large;
      }
      pic.alt = img.alt;
      viewer.reset();
      viewer.hidden = false;
    }

    // ---------- Map key and Info panels ----------

    function setLayer(l, on) { l.show = on; refresh(); }
    function setShow(value) { showMode = value; refresh(); }

    // Frame some features, leaving room for the Map key on desktop.
    function zoomTo(features, animate = true) {
      const padding = narrow ? 40 : { top: 60, bottom: 60, left: 360, right: 60 };
      map.fitBounds(boundsOf(features), { padding, maxZoom: 17, animate });
    }
    // `fit` on a view in maps.json (Electoral Boundaries): opening that tab frames its layers (a district or riding bigger than the town).
    function fitView(animate = true) {
      if (!viewDef()?.fit) return;
      zoomTo(data.layers.filter((l) => listed(l)).flatMap((l) => l.features), animate);
    }
    // Back to how the selections first open: default layers, the default Show choice, every component ticked.
    // The map stays where it is.
    function resetView() {
      popup?.remove();
      data.layers.forEach((l, i) => { l.show = defaultShow[i]; });
      showMode = showDefault;
      picked = new Set(comps.keys());
      refresh();
    }

    // The little sample beside each layer name: its emoji, or a patch of its line, area or dot colour.
    const swatch = (l) => {
      const icon = l.pins ? emojiOf(l.iconUrl) : '';
      if (icon) return `<span class="sw sw-icon">${esc(icon)}</span>`;
      const cls = { area: 'sw-area', line: 'sw-line', point: 'sw-dot' }[l.kind];
      return `<span class="sw ${cls}" style="--c:${esc(l.kind === 'area' ? l.fillColor || l.color : l.color)}"></span>`;
    };
    const keyPanel = document.getElementById('key-panel');
    // Checkboxes normally; radio buttons on one-layer maps, so picking a layer switches off the last one.
    const layerInput = cfg.oneLayer ? 'type="radio" name="layer"' : 'type="checkbox"';
    // Listed top layer first, the same order as uMap's layer list (the data runs bottom layer first).
    // Point and area layers with more than one feature show how many are on, in faint grey at the right of the row,
    // counting only what the Show choice lets through; a count already typed into the uMap name is dropped.
    const layerLabel = (l) => l.name.replace(/\s*\(\d[\d,]*\)\s*$/, '');
    const layerCount = (l) => (l.kind === 'line' || l.features.length < 2 ? '' : l.features.filter((f) => showOk(f.properties)).length.toLocaleString('en-CA'));
    // A tick-all box above the list on maps with more than one layer to tick.
    // On those maps the box is the section heading ("LAYERS"); one-layer maps keep a plain heading.
    const layersHead = !cfg.oneLayer && data.layers.length > 1 ? '<label class="all-row key-head"><input type="checkbox" data-layers-all aria-label="Select all layers"><span>Layers</span></label>' : '<legend>Layers</legend>';
    const dateText = () => (datePreset === 'custom' ? (dateFrom ? `${dayLabel(dateFrom)} to ${dayLabel(dateTo)}` : 'Custom range') : datePreset === 'all' ? 'All' : PRESETS.find(([k]) => k === datePreset)[1]);
    const dateMenu = () => `<div class="date-menu">${PRESETS.map(([k, label]) => `<label><input type="radio" name="date-preset" value="${k}"${k === datePreset ? ' checked' : ''}><span>${label}</span></label>`).join('')}${datePreset === 'custom' ? `<div class="date-custom"><label>From <input type="date" data-date-input="from" min="${firstDay()}" max="${lastDay()}" value="${dateFrom || ''}"></label><label>To <input type="date" data-date-input="to" min="${firstDay()}" max="${lastDay()}" value="${dateTo || ''}"></label></div>` : ''}</div>`;
    const dateRow = () => (dates ? `<div class="seg-row"><span>${esc(dates.label || 'Date range')}</span><div class="seg"><button type="button" class="date-btn" data-date-btn aria-expanded="${dateMenuOpen}" aria-pressed="${datePreset !== 'all'}">${esc(dateText())} <span class="caret" aria-hidden="true">▾</span></button></div></div>${dateMenuOpen ? dateMenu() : ''}` : '');
    const layersHtml = () => `${data.layers.some(listed) ? `<fieldset>${layersHead}${data.layers.map((l, i) => !listed(l) ? '' : `${inPick(l) && !inPick(data.layers[i + 1] || {}) ? '<hr class="key-sep">' : ''}<label><input ${inPick(l) ? 'type="radio" name="pick-one"' : layerInput} data-i="${i}"${l.show ? ' checked' : ''}>${swatch(l)}<span>${esc(layerLabel(l))}</span><span class="layer-count" data-count="${i}">${layerCount(l)}</span></label>`).reverse().join('')}</fieldset>` : ''}
${done || dates || cfg.search ? `<fieldset class="filters"><div class="filters-head"><span class="key-head">Filters</span><button type="button" class="reset-btn" data-clear>Reset</button></div>${cfg.search ? `<input type="search" class="search-box" data-search placeholder="Search names, notes, people…" aria-label="Search" value="${esc(searchText)}">` : ''}${done ? `<div class="seg-row"><span>${esc(done.label || done.field)}</span><div class="seg" role="group" aria-label="${esc(done.field)}">${[['all', 'All'], ['completed', 'Yes'], ['planned', 'No']].map(([k, label]) => `<button type="button" data-show="${k}" aria-pressed="${k === showMode}">${label}</button>`).join('')}</div></div>` : ''}${dateRow()}</fieldset>` : ''}`;
    // One row per component: checkbox (show/hide), priority-colour swatch, name (click to zoom), ✓ if done.
    const compRow = (c) => {
      const doneCount = c.features.filter((f) => isDone(f.properties)).length;
      const tick = !doneCount ? '' : `<span class="comp-done${doneCount < c.features.length ? ' part' : ''}" title="${doneCount < c.features.length ? 'Partly completed' : 'Completed'}">✓</span>`;
      const [num, ...rest] = String(c.name).split(':');
      const label = rest.length ? `<b>${esc(num)}</b><span>${esc(rest.join(':').trim())}</span>` : esc(c.name);
      const kind = c.features.every((f) => f.geometry.type === 'Point') ? 'sw-dot' : 'sw-line';
      return `<div class="comp"><input type="checkbox" data-comp="${esc(c.key)}" aria-label="Show ${esc(c.name)}"${picked.has(c.key) ? ' checked' : ''}><span class="sw ${kind}" style="--c:${esc(c.color)}"></span><button type="button" class="comp-name" data-zoom="${esc(c.key)}" title="Zoom to this">${label}</button>${tick}</div>`;
    };
    const compsHtml = () => `<fieldset class="comps"><legend>${esc(cfg.components.label)}</legend><label class="comp-all"><input type="checkbox" data-all><span>Show all</span></label>${compList.map(compRow).join('')}</fieldset>`;
    const syncAll = () => {
      const layersAll = keyPanel.querySelector('[data-layers-all]');
      if (layersAll) {
        const free = data.layers.filter((l) => !inPick(l)); // the select-all box leaves the pick-one layers alone
        const on = free.filter((l) => l.show).length;
        layersAll.checked = on === free.length;
        layersAll.indeterminate = on > 0 && on < free.length;
      }
      const all = keyPanel.querySelector('[data-all]');
      if (!all) return;
      all.checked = picked.size === comps.size;
      all.indeterminate = picked.size > 0 && picked.size < comps.size;
    };
    function renderKey() {
      const toggle = cfg.components ? `<div class="mode-toggle" role="group" aria-label="Map key view">${[['layers', 'Layers'], ['components', cfg.components.label]].map(([k, label]) => `<button type="button" data-mode="${k}" aria-pressed="${mode === k}">${esc(label)}</button>`).join('')}</div>`
        : views ? `<div class="mode-toggle" role="group" aria-label="Map view">${views.map((v) => `<button type="button" data-view="${v.key}" aria-pressed="${view === v.key}">${esc(v.label)}</button>`).join('')}</div>`
        : cfg.heatmap || cfg.streets ? `<div class="mode-toggle" role="group" aria-label="Map view">${[['dots', 'Dots'], ...(cfg.heatmap ? [['heat', 'Heatmap']] : []), ...(cfg.streets ? [['streets', 'Streets'], ['traffic', 'Traffic']] : [])].map(([k, label]) => `<button type="button" data-view="${k}" aria-pressed="${view === k}">${label}</button>`).join('')}</div>` : '';
      // Options for the current view, under the switch.
      // Streets: its own options (with its colour legend at the bottom). Heatmap: a colour legend at the bottom of the card.
      // A tab's `legend` (a layer name) lists that layer's features with their colours, e.g. the three watersheds.
      const legendLayer = views && viewDef().legend && data.layers.find((l) => l.name === viewDef().legend);
      const featureLegend = legendLayer ? `<div class="feature-legend">${legendLayer.features.map((f) => `<div class="feature-legend-row"><span class="swatch-box" style="--c:${esc(f.properties._color || legendLayer.color)}"></span><span>${esc(f.properties.name || '')}</span></div>`).join('')}</div>` : '';
      const viewOptions = (view === 'streets' || view === 'traffic') && sv ? sv.html() : views ? `${featureLegend}${viewDef().tool ? '<div class="view-tool"></div>' : ''}` : '';
      const heatLegend = view === 'heat' ? '<div class="heat-legend"></div><div class="sv-legend-labels"><span>Fewer homes</span><span>More homes</span></div>' : '';
      keyPanel.classList.toggle('map-panel--wide', mode === 'components');
      // The layer list belongs to Dots and Heatmap; Streets and Traffic always count every building.
      keyPanel.innerHTML = `${toggle}${viewOptions}${mode === 'components' ? compsHtml() : !['streets', 'traffic'].includes(view) ? layersHtml() : ''}${heatLegend}`;
      if (views && viewDef().tool === 'flow') flow?.mount(keyPanel.querySelector('.view-tool')); // Trace Water's note sits in the Map key
      if (views && viewDef().tool === 'route') route?.mount(keyPanel.querySelector('.view-tool'));
      syncAll();
    }
    renderKey();
    const updateCounts = () => { for (const el of keyPanel.querySelectorAll('[data-count]')) el.textContent = layerCount(data.layers[+el.dataset.count]); };
    let searchTimer;
    keyPanel.addEventListener('input', (e) => {
      if (e.target.dataset.search === undefined) return;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { searchText = e.target.value; popup?.remove(); refresh(); updateCounts(); }, 150); // short pause after typing
    });
    keyPanel.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.i && inPick(data.layers[+t.dataset.i])) data.layers.forEach((l, i) => { if (inPick(l)) setLayer(l, i === +t.dataset.i); });
      else if (t.dataset.i && cfg.oneLayer) data.layers.forEach((l, i) => setLayer(l, i === +t.dataset.i));
      else if (t.dataset.i) { setLayer(data.layers[+t.dataset.i], t.checked); syncAll(); }
      if (t.name === 'date-preset') {
        datePreset = t.value;
        const today = new Date(), back = (days) => isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
        [dateFrom, dateTo] = { all: [null, null], '12m': [back(365), isoDay(today)], '30d': [back(30), isoDay(today)], '7d': [back(7), isoDay(today)], custom: [dateFrom, dateTo] }[datePreset];
        if (datePreset === 'custom' && !dateFrom) [dateFrom, dateTo] = [firstDay(), lastDay()];
        dateMenuOpen = datePreset === 'custom'; // a preset is one click; custom stays open for the From/To boxes
        refresh(); renderKey();
      }
      if (t.dataset.dateInput && t.value) {
        if (t.dataset.dateInput === 'from') dateFrom = t.value; else dateTo = t.value;
        if (dateFrom > dateTo) [dateFrom, dateTo] = [dateTo, dateFrom];
        refresh(); renderKey();
      }
      if (t.dataset.layersAll !== undefined) {
        for (const l of data.layers) if (!inPick(l)) l.show = t.checked;
        for (const box of keyPanel.querySelectorAll('[data-i]')) if (!inPick(data.layers[+box.dataset.i])) box.checked = t.checked;
        refresh();
      }
      if (t.dataset.comp) { t.checked ? picked.add(t.dataset.comp) : picked.delete(t.dataset.comp); refresh(); syncAll(); }
      if (t.dataset.all !== undefined) {
        picked = new Set(t.checked ? comps.keys() : []);
        for (const box of keyPanel.querySelectorAll('[data-comp]')) box.checked = t.checked;
        refresh();
      }
    });
    keyPanel.addEventListener('click', (e) => {
      if (e.target.closest('[data-date-btn]')) { dateMenuOpen = !dateMenuOpen; renderKey(); }
      const showBtn = e.target.closest('[data-show]');
      if (showBtn) { setShow(showBtn.dataset.show); renderKey(); } // layer counts follow the Yes/No choice
      // Reset (beside the FILTERS heading): every layer on, All, all dates, no search.
      if (e.target.closest('[data-clear]')) { for (const l of data.layers) l.show = true; dateFrom = dateTo = null; datePreset = 'all'; dateMenuOpen = false; searchText = ''; setShow('all'); renderKey(); }
      const svBtn = e.target.closest('[data-sv]');
      if (svBtn && sv) { popup?.remove(); sv.pick(svBtn.dataset.sv, svBtn.dataset.v); return; }
      const viewBtn = e.target.closest('[data-view]');
      if (viewBtn && viewBtn.dataset.view !== view && views) {
        // Watershed-style tabs: the new tab's layers all ticked; Trace Water on only in its tab.
        view = viewBtn.dataset.view;
        enterView();
        flow?.setActive(viewDef().tool === 'flow');
        route?.setActive(viewDef().tool === 'route');
        applyMute();
        popup?.remove(); refresh(); renderKey();
        fitView();
        return;
      }
      if (viewBtn && viewBtn.dataset.view !== view) {
        // Leaving a view puts its settings back to their defaults.
        if (view === 'streets' || view === 'traffic') sv?.reset();
        if (view === 'dots' || view === 'heat') data.layers.forEach((l, i) => { l.show = defaultShow[i]; });
        view = viewBtn.dataset.view;
        if (view === 'traffic' && sv) sv.mode = 'traffic';
        popup?.remove(); refresh(); renderKey();
      }
      const modeBtn = e.target.closest('[data-mode]');
      if (modeBtn && modeBtn.dataset.mode !== mode) { mode = modeBtn.dataset.mode; resetView(); renderKey(); }
      const zoomBtn = e.target.closest('[data-zoom]');
      if (zoomBtn) {
        const key = zoomBtn.dataset.zoom;
        if (!picked.has(key)) { picked.add(key); keyPanel.querySelector(`[data-comp="${key}"]`).checked = true; refresh(); syncAll(); }
        zoomTo(comps.get(key).features);
        if (narrow) show(null); // phones: get the panel out of the way of the map
      }
    });
    const updated = data.updated ? new Date(data.updated).toLocaleDateString('en-CA', { year: 'numeric', month: 'long', timeZone: 'America/Halifax' }) : ''; // month and year only, never the day
    // The map's description from uMap (links allowed), or the card text if uMap has none.
    const links = (cfg.infoLinks || []).map((l) => `<p class="info-link"><a href="${esc(l.href)}">${esc(l.text)}</a></p>`).join(''); // maps.json infoLinks
    document.getElementById('info-panel').innerHTML = `${richText(data.description || cfg.description)}${links}${updated ?`<p class="updated">Updated ${updated}</p>` : ''}`;

    // Leaderboard (`leaderboard` in maps.json, e.g. Wildlife's top contributors): the 10 people with the most features,
    // counted from a hidden field (`_by`), all time and every layer, whatever the filters show.
    const lb = cfg.leaderboard;
    const lbPanel = document.getElementById('leaders-panel');
    if (lb && lbPanel) {
      const tally = new Map();
      for (const l of data.layers) for (const f of l.features) { const who = f.properties[lb.field]; if (who) tally.set(who, (tally.get(who) || 0) + 1); }
      const top = [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
      const most = top.length ? top[0][1] : 1;
      const total = [...tally.values()].reduce((a, b) => a + b, 0);
      lbPanel.innerHTML = `<div class="lb-head"><span class="key-head">${esc(lb.title || 'Leaderboard')}</span><span class="lb-sub">All time</span></div>
<ol class="lb">${top.map(([who, n], i) => `<li class="lb-row${i < 3 ? ` lb-${i + 1}` : ''}"><span class="lb-rank">${i + 1}</span><span class="lb-who">${lb.link ? link(lb.link + encodeURIComponent(who), esc(who)) : esc(who)}<span class="lb-bar" style="--w:${Math.max(4, Math.round((100 * n) / most))}%"></span></span><span class="lb-n">${n.toLocaleString('en-CA')}</span></li>`).join('')}</ol>
<p class="lb-foot">${tally.size.toLocaleString('en-CA')} people have shared ${total.toLocaleString('en-CA')} ${esc(lb.unit || 'items')} on this map. Thank you!</p>`;
    }
    // Each button opens and closes its own panel; opening one closes the other. (Trace Water is a mode, not a panel.)
    const buttons = [...document.querySelectorAll('.map-buttons button[aria-controls]')];
    const show = (btn) => {
      for (const b of buttons) {
        const open = b === btn;
        b.setAttribute('aria-expanded', String(open));
        document.getElementById(b.getAttribute('aria-controls')).hidden = !open;
      }
    };
    for (const b of buttons) b.addEventListener('click', () => show(b.getAttribute('aria-expanded') === 'true' ? null : b));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !route?.active) show(null); }); // in Navigation, Escape clears the trip instead (route.js)
    if (narrow) map.on('click', () => { if (!route?.active) show(null); }); // Navigation keeps its panel open: taps set points
    show(narrow && !(views && params.get('view') && view === params.get('view')) ? null : document.getElementById('map-key')); // desktop opens with the key showing; so does a link to a tab
  });
})();
