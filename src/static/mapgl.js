// Draws a map page with MapLibre from window.MAP_CONFIG.data (made by fetch-umap.mjs).
// Shareable links: ?layers=best,winter shows only those layers; &feature=<id> opens that feature.
// Heatmap colours, low to high (0 is clear): Housing Density's heatmap and the Walking map's Heatmap tab (walkheat.js).
window.HEAT_RAMP = [[0.1, 'rgba(43,131,186,0.55)'], [0.3, '#abdda4'], [0.5, '#ffffbf'], [0.7, '#fdae61'], [1, '#d7191c']];
(function () {
  const cfg = window.MAP_CONFIG;
  const HEAT_RAMP = window.HEAT_RAMP;
  // The vote counts this tab got back from its own votes in the last minute. GET /api/votes can be up to 15 s old
  // (Cloudflare's cache), so a refresh right after voting would otherwise show a lower count than the one just seen.
  const seenKey = (map) => `vote-counts:${map}`;
  const readSeen = (map) => { try { return JSON.parse(sessionStorage.getItem(seenKey(map))) || {}; } catch { return {}; } };
  const keepSeen = (map, id, n) => { try { sessionStorage.setItem(seenKey(map), JSON.stringify({ ...readSeen(map), [id]: [n, Date.now()] })); } catch {} };
  const withSeen = (map, counts) => {
    const out = { ...counts };
    for (const [id, [n, t]] of Object.entries(readSeen(map))) if (Date.now() - t < 60e3 && n > (out[id] || 0)) out[id] = n;
    return out;
  };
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
  const UPEI_FULL = [2020, 2000, 1968];   // made from UPEI's finished pictures; the others are stitched here at zoom 17
  const oldPhotos = (y) => ({
    name: `Aerial ${y}`, tiles: [`https://tiles.stratfordmaps.ca/aerial-${y === 1974 ? '1974b' : y}/{z}/{x}/{y}.webp`], minzoom: 12, maxzoom: UPEI_FULL.includes(y) ? 18 : 17,
    bounds: [2010, ...UPEI_FULL].includes(y) ? [-63.1357, 46.1836, -63.0231, 46.2501] : [-63.135, 46.185, -63.025, 46.25], under: 'aerial',
    attribution: [1974, 1990, 2010].includes(y) ? `Imagery &copy; Government of Prince Edward Island (${y})` : `Imagery (${y}) GeoPEI, The GeoREACH Lab, UPEI; photos courtesy Natural Resources Canada / Government of Prince Edward Island`,
  });
  // The Town's old land maps, cut into tiles by jobs/erosion/backgrounds.py. Only on the map with the Compare slider.
  // They have their own names written on them, so today's street names and civic numbers stay off (`ownNames`).
  const landMap = (y) => ({
    name: `Map ${y}`, tiles: [`https://tiles.stratfordmaps.ca/map-${y}/{z}/{x}/{y}.webp`], minzoom: 12, maxzoom: 17,
    bounds: [-63.127, 46.1907, -63.0307, 46.245], under: 'aerial', ownNames: true, attribution: `${y} map: Town of Stratford`,
  });
  const bases = {
    // Esri's aerial is not offered in the menu: it only fills in around the Town's photos (`under`).
    aerial: { name: 'Aerial', tiles: [ESRI.url], maxzoom: 18, attribution: ESRI.attribution, hidden: true },
    // The Town's photos only cover Stratford, so Esri's aerial shows underneath (`under`).
    // The old photos were lined up with the 2025 ones by jobs/erosion and cut into tiles by jobs/erosion/backgrounds.py.
    // Listed newest first: the menu follows this order.
    town2025: { name: 'Aerial 2025', tiles: ['https://tiles.stratfordmaps.ca/aerial-2025b/{z}/{x}/{y}.webp'], minzoom: 12, maxzoom: 18, bounds: [-63.1336, 46.1837, -63.0181, 46.2502], attribution: 'Imagery &copy; Town of Stratford, from the Province of PEI (2025)', under: 'aerial' },
    aerial2020: oldPhotos(2020),
    town2018: { name: 'Aerial 2018 (detailed)', tiles: ['https://tiles.stratfordmaps.ca/aerial-2018/{z}/{x}/{y}.webp'], minzoom: 12, maxzoom: 20, bounds: [-63.1335, 46.186, -63.0265, 46.2505], attribution: 'Imagery &copy; Town of Stratford (2018)', under: 'aerial' },
    ...Object.fromEntries([2010, 2000, 1990, 1974, 1968, 1958, 1935].map((y) => [`aerial${y}`, oldPhotos(y)])),
    ...(cfg.compare ? { map1915: landMap(1915), map1880: landMap(1880) } : {}),
    streets: { name: 'OSM Light', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], maxzoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
    // OpenStreetMap's own tiles, colours flipped and muted so bright layers stand out. No key, same source as Streets.
    dark: { name: 'OSM Dark', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], maxzoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', paint: { 'raster-brightness-min': 1, 'raster-brightness-max': 0, 'raster-hue-rotate': 180, 'raster-saturation': -0.85, 'raster-contrast': 0.1 } },
    // OSM Clean: OpenStreetMap as vector tiles from OpenFreeMap (free, no key), drawn with only land, water and
    // streets in soft light greys, so the map's own layers carry all the colour. No names in the tiles; the site's
    // own street names go on top (in dark grey here, see NAME_PAINT).
    clean: { name: 'OSM Clean', vector: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', layers: (() => {
      const W = (pairs) => ['interpolate', ['exponential', 1.6], ['zoom'], ...pairs.flat()];
      const road = (classes) => ['all', ['==', ['geometry-type'], 'LineString'], ['match', ['get', 'class'], classes, true, false]];
      const MAJOR = ['motorway', 'trunk', 'primary'], MID = ['secondary', 'tertiary'], MINOR = ['minor', 'residential', 'unclassified'];
      const widths = [[MAJOR, [[8, 0.8], [12, 2.5], [15, 7], [18, 22]], 8], [MID, [[10, 0.6], [12, 1.8], [15, 5.5], [18, 18]], 10], [MINOR, [[12, 0.5], [14, 1.6], [16, 4], [18, 12]], 12], [['service'], [[14, 0.5], [16, 1.6], [18, 6]], 14]];
      return [
        { id: 'land', type: 'background', paint: { 'background-color': '#d8d8d5' } },
        { id: 'water', type: 'fill', 'source-layer': 'water', paint: { 'fill-color': '#c2c9cf' } },
        { id: 'waterway', type: 'line', 'source-layer': 'waterway', minzoom: 12, paint: { 'line-color': '#c2c9cf', 'line-width': W([[12, 0.6], [16, 2], [18, 4]]) } },
        ...widths.map(([c, w, z]) => ({ id: `casing-${c[0]}`, type: 'line', 'source-layer': 'transportation', minzoom: z, filter: road(c), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#c6c6c2', 'line-width': W(w.map(([zz, v]) => [zz, v + (zz >= 14 ? 1.5 : 0.6)])) } })),
        ...widths.map(([c, w, z]) => ({ id: `road-${c[0]}`, type: 'line', 'source-layer': 'transportation', minzoom: z, filter: road(c), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fbfbfa', 'line-width': W(w) } })),
      ];
    })() },
  };
  // Each background's map layer ids (OSM Clean is several).
  const baseLayerIds = (k) => (bases[k].vector ? bases[k].layers.map((l) => `base-${k}-${l.id}`) : [`base-${k}`]);
  const baseShown = (k, picked) => k === picked || bases[picked]?.under === k;
  // Our own street names (Streets map's Roads, built into street-labels.json) go over the aerials only:
  // the OpenStreetMap backgrounds already have names in their tiles.
  const namesShown = (picked) => !bases[picked].ownNames && !/tile\.openstreetmap\.org/.test(bases[picked].tiles?.[0] || '');
  // White names with a dark edge over the aerials; dark grey with a white edge on OSM Clean's light greys.
  const NAME_PAINT = (picked) => (bases[picked].vector ? { 'text-color': '#5f6266', 'text-halo-color': 'rgba(255, 255, 255, 0.9)' } : { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0, 0, 0, 0.8)' });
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
    paint: { 'text-opacity': 0.75, ...NAME_PAINT(picked), 'text-halo-width': 1.4, 'text-halo-blur': 0.4 },
  });
  // Civic numbers (civic-labels.json, on the buildings), zoomed in, over the aerials only like the street names. Every number
  // shows: one missing would be confusing.
  const civicNumbers = (picked) => ({
    id: 'civic-numbers', type: 'symbol', source: 'civic-numbers', minzoom: 16.5,
    layout: { visibility: namesShown(picked) ? 'visible' : 'none', 'text-field': ['get', 't'], 'text-font': ['label'], 'text-size': ['interpolate', ['linear'], ['zoom'], 16.5, 10.5, 19, 14], 'text-allow-overlap': true, 'text-ignore-placement': true },
    paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0, 0, 0, 0.8)', 'text-halo-width': 1.3, 'text-opacity': 0.9 },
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
  // Votes (`votes` in maps.json): a vote button in each place's popup. Each place can get one vote per page load (a new
  // load can vote again; the gallery works the same), and each vote takes a second to go through, shown as the button filling up.
  // Seasonal maps (`season` in maps.json): votes go only to places on the season's layer, and only Dec 1 to Dec 24
  // (window.SEASON, set in every page's head by build.mjs). Off-season the counts are the last season's final results.
  const season = cfg.season ? { ...window.SEASON, layer: cfg.season.layer.replace('{year}', window.SEASON.year) } : null;
  const votes = cfg.votes ? { counts: {}, voted: new Set(), sending: false, open: !season || season.open, state: 'loading' } : null; // state: loading, ready, or down (the counts didn't load)
  const votable = (l, p) => votes && p.id && (!season || l.name === season.layer);
  if (votes) fetch(`/api/votes?map=${encodeURIComponent(cfg.votes)}`).then((r) => { if (!r.ok) throw new Error('counts'); return r.json(); }).then((c) => { votes.counts = withSeen(cfg.votes, c.counts || {}); votes.state = 'ready'; }).catch(() => { votes.state = 'down'; }).then(() => votes.onChange?.());
  const voteWords = (n) => `${n.toLocaleString('en-CA')} ${n === 1 ? 'vote' : 'votes'}`;
  const voteBox = (id) => {
    const el = document.createElement('div');
    el.className = 'vote';
    if (!votes.open) {
      const n = votes.counts[id] || 0;
      el.innerHTML = `<div class="vote-row"><span class="vote-closed">Voting is closed</span>${n ? `<span class="vote-count">${voteWords(n)}</span>` : ''}</div>`;
      return el;
    }
    const mine = votes.voted.has(id);
    el.innerHTML = `<div class="vote-row"><button type="button" class="vote-btn${mine ? ' done' : ''}"${mine ? ' disabled' : ''}><span class="vote-fill"></span><span class="vote-text">${mine ? '♥ Voted' : '♡ Vote for this one'}</span></button><span class="vote-count">${voteWords(votes.counts[id] || 0)}</span></div><p class="vote-note"${mine ? '' : ' hidden'}>Thanks for voting!</p>`;
    const btn = el.querySelector('.vote-btn'), text = el.querySelector('.vote-text'), count = el.querySelector('.vote-count'), note = el.querySelector('.vote-note');
    btn.addEventListener('click', async () => {
      if (votes.voted.has(id) || votes.sending) return;
      votes.sending = true;
      btn.classList.add('sending');
      text.textContent = 'Sending your vote…';
      try {
        const [res] = await Promise.all([
          fetch('/api/vote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ map: cfg.votes, feature: id }) }),
          new Promise((r) => setTimeout(r, 1000)),
        ]);
        if (!res.ok) throw Object.assign(new Error('vote'), { status: res.status });
        votes.counts[id] = (await res.json()).count;
        keepSeen(cfg.votes, id, votes.counts[id]);
        votes.voted.add(id);
        btn.classList.replace('sending', 'done');
        btn.disabled = true;
        text.textContent = '♥ Voted';
        count.textContent = voteWords(votes.counts[id]);
        note.hidden = false;
        votes.onChange?.();
      } catch (err) {
        btn.classList.remove('sending');
        // 403: voting closed while the page was open (the Worker decides); 429: Cloudflare's limit on rapid-fire votes.
        if (err.status === 403) { btn.disabled = true; text.textContent = 'Voting has closed'; }
        else text.textContent = err.status === 429 ? 'Too many votes at once. Wait a moment' : 'That didn’t go through. Try again';
      }
      votes.sending = false;
    });
    return el;
  };
  // Share (maps with votes): a link that opens the map on this place. Phones get their own share menu, computers copy the
  // link. The page's link preview shows the place's photo (sharePage in src/worker.js). Each share is counted for the stats page.
  const SHARE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 15V3m0 0L7.5 7.5M12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let sharing = false; // a phone share menu that hasn't finished yet
  const shareBtn = (id, name) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'share-btn';
    btn.innerHTML = `${SHARE_ICON}<span>Share</span>`;
    const label = btn.querySelector('span');
    btn.addEventListener('click', async () => {
      const url = `${location.origin}${location.pathname}?feature=${encodeURIComponent(id)}`;
      let shared = false, copy = !(navigator.share && window.matchMedia('(pointer: coarse)').matches);
      // Some phone browsers never finish a share after an app was picked from the menu, and then refuse every later
      // share until the page reloads ("an earlier share has not yet completed"). Then the link is copied instead.
      if (!copy && sharing) copy = true;
      if (!copy) {
        sharing = true;
        try { await navigator.share({ title: `${name} | ${cfg.title}`, url }); shared = true; }
        catch (err) { if (err.name !== 'AbortError') copy = true; } // AbortError: the menu was closed
        finally { sharing = false; }
      }
      if (copy) {
        try { await navigator.clipboard.writeText(url); shared = true; label.textContent = 'Link copied'; } catch { label.textContent = 'Couldn’t copy'; }
        setTimeout(() => { label.textContent = 'Share'; }, 2500);
      }
      if (shared) fetch('/api/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ map: cfg.votes, feature: id }) }).catch(() => {});
    });
    return btn;
  };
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
    // Best Walks (`bestWalks` in maps.json, the Walking map): a Best Walks pin's walk is the route segments whose hidden
    // _best_walks field names that pin ("; " between walks). Clicking the pin lights up only that walk; its length, time
    // and elevation come worked out from build.mjs (walks.mjs).
    const bestWalks = new Map(); // pin name -> { features, stats }
    if (cfg.bestWalks?.stats) {
      const segs = data.layers.filter((l) => l.name === cfg.bestWalks.routes).flatMap((l) => l.features);
      for (const [name, stats] of Object.entries(cfg.bestWalks.stats)) bestWalks.set(name, { stats, features: segs.filter((f) => String(f.properties._best_walks || '').split('; ').includes(name)) });
    }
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
    // `exclusive` in maps.json (Electoral Boundaries: Mayor | Council): groups of layer names that switch each other off.
    // Only the first group with a layer on stays on when the map or a tab opens.
    const exGroups = (cfg.exclusive || []).map((g) => new Set(g));
    const exOf = (l) => exGroups.findIndex((g) => g.has(l.name));
    const exActive = () => { const on = data.layers.filter((l) => l.show && exOf(l) >= 0).map(exOf); return on.length ? Math.min(...on) : 0; };
    const settleExclusive = () => { const g = exActive(); for (const l of data.layers) if (exOf(l) >= 0 && exOf(l) !== g) l.show = false; };
    // One-layer maps (oneLayer in maps.json) show a single layer at a time: the first one switched on.
    if (cfg.oneLayer) {
      const first = data.layers.find((l) => l.show) || data.layers[0];
      for (const l of data.layers) l.show = l === first;
    }
    // Phones are too narrow for the desktop view, so they start framed on what's switched on instead.
    const shownPts = data.layers.filter((l) => l.show).flatMap((l) => l.features.flatMap((f) => allCoords(f.geometry.coordinates)));
    const fit = narrow && !focusId && !cfg.compare && shownPts.length > 1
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
    // optional `tool` (flow = Trace Water, route = Navigation, water = the Flooding tab's water height slider, erosion = the Erosion tab, coast = the Coastline tab, walkheat = the Walking map's Heatmap).
    const views = cfg.views || null;
    if (views) view = (views.find((v) => v.key === params.get('view')) || views[0]).key; // ?view=navigation opens that tab
    const viewDef = () => views?.find((v) => v.key === view);
    const listed = (l) => !views || viewDef().layers === 'all' || viewDef().layers.includes(l.name);
    // `compare` in maps.json (Historical Photos, compare.js): the Map key switches between a slider, a timeline and
    // Snapshots, single photos pinned on the map (the map's own layers, hidden on the other two). ?view=timeline or ?view=snapshots opens that one.
    const COMPARE_MODES = [['slider', 'Slider'], ['timeline', 'Timeline'], ['snapshots', 'Snapshots']];
    let compare = null, compareMode = COMPARE_MODES.some(([k]) => k === params.get('view')) ? params.get('view') : 'slider';
    const inView = (l) => (cfg.compare ? compareMode === 'snapshots' : !views || listed(l) || (viewDef().locked || []).includes(l.name));
    const enterView = () => { if (views) data.layers.forEach((l, i) => { l.show = viewDef().layers === 'all' ? defaultShow[i] : inView(l); }); settleExclusive(); };
    enterView();
    let flow = null; // Trace Water (flow.js), set once the map loads
    let route = null; // Navigation (route.js), set once the map loads
    let water = null; // Water height slider (waterlevel.js), set once the map loads
    let erosion = null; // Shoreline change (erosion.js), set once the map loads
    let coast = null; // Angled shore photos (coast.js), set once the map loads
    let walkHeat = null; // Walking map Heatmap tab (walkheat.js), set once the map loads
    const HOUSING_VIEWS = ['parcels', 'heat', 'streets', 'traffic']; // Housing Density views that hide the layers
    let sv = null; // Streets view (`streets` in maps.json, streets.js)
    let pv = null; // Lots view (`parcels` in maps.json, parcels.js)
    let pm = null; // Parcels map tabs (`parcelMap` in maps.json, parcelmap.js), set once the map loads
    let cv = null; // Pools and Solar's Show switch with a Lots tab (`combo` in maps.json, combo.js), set once the map exists
    let picked = new Set(linkComps.length ? linkComps : comps.keys()); // components ticked in that list
    const boundsOf = (features) => features.flatMap((f) => allCoords(f.geometry.coordinates))
      .reduce(([[w, s], [e, n]], [x, y]) => [[Math.min(w, x), Math.min(s, y)], [Math.max(e, x), Math.max(n, y)]], [[180, 90], [-180, -90]]);
    // Show: all, planned (not done) or completed features. ?show=completed in a link picks one.
    // `done.default` sets the starting choice (e.g. Wildlife starts on Yes: confirmed only).
    const showDefault = done?.default || 'all';
    let showMode = done && ['all', 'planned', 'completed'].includes(params.get('show')) ? params.get('show') : showDefault;
    // Date range (`dates` in maps.json, e.g. Wildlife): a preset (all time, last 12 months, last 30 days, last 7 days),
    // years (click a year for that year, then a second year for the range between them), or exact From/To dates.
    // `dates.yearsOnly` (Historical Photos) leaves just the years. dateFrom null = all dates. Features with no date are hidden while a range is set.
    const dates = cfg.dates;
    const allDates = dates ? data.layers.flatMap((l) => l.features.map((f) => String(f.properties[dates.field] || '').slice(0, 10))).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
    // datePreset: a PRESETS key, 'years' or 'exact'. yearAnchor: the year just clicked, waiting for a second click.
    let dateFrom = null, dateTo = null, datePreset = 'all', dateMenuOpen = false, yearAnchor = null, exactOpen = false;
    const PRESETS = [['all', 'All time'], ['12m', 'Last 12 months'], ['30d', 'Last 30 days'], ['7d', 'Last 7 days']];
    const dataYears = [...new Set(allDates.map((d) => +d.slice(0, 4)))].sort((a, b) => b - a); // newest first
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
    const showOk = (p) => (showMode === 'all' || (showMode === 'completed') === isDone(p)) && dateOk(p) && searchOk(p) && (!cv || cv.ok(p));
    const showFilter = () => ['all', showMode === 'all' ? true : showMode === 'completed' ? doneExpr : ['!', doneExpr], dateExpr(), searchExpr(), cv ? cv.expr() : true];
    // Maps with an aerial background in uMap open on the Town's 2025 photos (one consistent look across Stratford).
    // A map can pick its own starting background in maps.json ("background": "dark").
    const startBase = bases[cfg.background] ? cfg.background : /World_Imagery|aerial|satellite/i.test(`${data.basemap?.url} ${data.basemap?.name}`) || !data.basemap ? 'town2025' : 'streets';

    // The map's style with one background showing, and a switch to another (`m` is the main map, or the Compare slider's left one).
    const styleFor = (picked) => ({
      version: 8,
      // Fonts for the street names: Noto Sans Bold, Latin letters only (/static/fonts/label/0-255.pbf).
      glyphs: `${location.origin}/static/fonts/{fontstack}/{range}.pbf`,
      sources: {
        ...Object.fromEntries(Object.entries(bases).map(([k, b]) => [`base-${k}`, b.vector ? { type: 'vector', url: b.vector, attribution: b.attribution } : { type: 'raster', tiles: b.tiles, tileSize: 256, minzoom: b.minzoom || 0, maxzoom: b.maxzoom, ...(b.bounds ? { bounds: b.bounds } : {}), attribution: b.attribution }])),
        ...(cfg.streetLabels ? { 'street-names': { type: 'geojson', data: new URL(cfg.streetLabels, location.href).href } } : {}),
        ...(cfg.civicLabels ? { 'civic-numbers': { type: 'geojson', data: new URL(cfg.civicLabels, location.href).href } } : {}),
      },
      // Map layers are added on top later, so the names sit over the photos and under the map's own lines and pins.
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#2a2d32' } },
        ...Object.keys(bases).flatMap((k) => (bases[k].vector
          ? bases[k].layers.map((l) => ({ ...l, id: `base-${k}-${l.id}`, ...(l.type === 'background' ? {} : { source: `base-${k}` }), layout: { ...(l.layout || {}), visibility: baseShown(k, picked) ? 'visible' : 'none' } }))
          : [{ id: `base-${k}`, type: 'raster', source: `base-${k}`, layout: { visibility: baseShown(k, picked) ? 'visible' : 'none' }, ...(bases[k].paint ? { paint: bases[k].paint } : {}) }])),
        ...(cfg.streetLabels ? [streetNames(picked)] : []),
        ...(cfg.civicLabels ? [civicNumbers(picked)] : []),
      ],
    });
    const setBase = (m, picked) => {
      for (const k of Object.keys(bases)) for (const id of baseLayerIds(k)) m.setLayoutProperty(id, 'visibility', baseShown(k, picked) ? 'visible' : 'none');
      setNames(m, picked);
    };
    const setNames = (m, picked) => {
      if (m.getLayer('street-names')) {
        m.setLayoutProperty('street-names', 'visibility', namesShown(picked) ? 'visible' : 'none');
        for (const [prop, v] of Object.entries(NAME_PAINT(picked))) m.setPaintProperty('street-names', prop, v);
      }
      if (m.getLayer('civic-numbers')) m.setLayoutProperty('civic-numbers', 'visibility', namesShown(picked) ? 'visible' : 'none');
    };

    const map = new maplibregl.Map({
      container: 'map',
      // uMap (Leaflet) counts zoom in 256px tiles, MapLibre in 512px, so MapLibre's zoom is one lower for the same view.
      center: data.center, zoom: data.zoom - 1, maxZoom: 20,
      ...(fit ? { bounds: fit, fitBoundsOptions: { padding: 24, maxZoom: 15 } } : {}),
      attributionControl: { compact: true },
      style: styleFor(startBase),
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    if (cfg.combo && window.ComboView) { cv = window.ComboView(map, data, cfg.combo, fillPoints); cv.applyShow(); cv.onLegend = () => renderKey(); }
    const geolocate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true });
    map.addControl(geolocate, 'top-right');
    if (document.fullscreenEnabled) map.addControl(new maplibregl.FullscreenControl(), 'top-right');
    // Background switcher: its own button under the map controls, opening a small menu beside it.
    class BackgroundControl {
      onAdd() {
        this.el = document.createElement('div');
        this.el.className = 'maplibregl-ctrl bg-ctrl';
        this.el.innerHTML = `<div class="maplibregl-ctrl-group"><button type="button" class="bg-btn" aria-label="Background" title="Background" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 3 2 8l10 5 10-5-10-5zM2 13l10 5 10-5M2 18l10 5 10-5" transform="translate(0 -1.5) scale(1 .92)"/></svg></button></div>
<div class="bg-menu" role="menu" hidden>${Object.entries(bases).filter(([, b]) => !b.hidden).map(([k, b]) => `${k === 'streets' ? '<hr>' : ''}<button type="button" role="menuitemradio" data-base="${k}" aria-checked="${k === startBase}">${esc(b.name)}</button>`).join('')}</div>`;
        const btn = this.el.querySelector('.bg-btn');
        const menu = this.el.querySelector('.bg-menu');
        // The menu opens level with its button. Where that would run off the bottom of the map it moves up, and on a
        // screen too short for the whole list it scrolls.
        const fit = () => {
          if (menu.hidden) return;
          const GAP = 10, room = map.getContainer().clientHeight - 2 * GAP;
          menu.style.maxHeight = `${room}px`;
          const top = this.el.getBoundingClientRect().top - map.getContainer().getBoundingClientRect().top;
          menu.style.top = `${Math.min(0, GAP + room - menu.offsetHeight - top)}px`;
        };
        const mark = (k) => { for (const b of menu.querySelectorAll('[data-base]')) b.setAttribute('aria-checked', String(b.dataset.base === k)); };
        const open = (on) => { menu.hidden = !on; btn.setAttribute('aria-expanded', String(on)); fit(); if (on) menu.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' }); };
        map.on('resize', fit);
        btn.addEventListener('click', () => open(menu.hidden));
        menu.addEventListener('click', (e) => {
          const pick = e.target.closest('[data-base]');
          if (!pick) return;
          setBase(map, pick.dataset.base);
          mark(pick.dataset.base);
          open(false);
        });
        // Compare maps: the button only shows on Snapshots, and starts on the default each time.
        this.reset = (on) => { this.el.hidden = !on; mark(startBase); open(false); };
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
        map.on('click', () => open(false));
        return this.el;
      }
      onRemove() { this.el.remove(); }
    }
    // `compare` in maps.json (Historical Photos): a slider with a background picker for each side (compare.js); this button is for Snapshots only.
    const background = new BackgroundControl();
    if (cfg.compare) map.once('load', () => { compare = window.CompareTool(map, cfg.compare, { bases, styleFor, setBase, setNames }); compare.setMode(compareMode); });
    else map.addControl(background, 'top-right');
    // Reset view: a compass under the Background button. Its needle turns with the map; a click puts north up and looks straight down.
    class ResetViewControl {
      onAdd() {
        this.el = document.createElement('div');
        this.el.className = 'maplibregl-ctrl maplibregl-ctrl-group reset-ctrl';
        this.el.innerHTML = `<button type="button" class="reset-btn" aria-label="Reset view (north up, looking straight down)" title="Reset view"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 2.5 16 12h-8z" fill="#ff5a4e"/><path d="M12 21.5 8 12h8z" fill="currentColor"/></svg></button>`;
        const svg = this.el.querySelector('svg');
        const turn = () => { svg.style.transform = `rotateX(${map.getPitch()}deg) rotate(${-map.getBearing()}deg)`; };
        map.on('rotate', turn); map.on('pitch', turn); turn();
        this.el.querySelector('button').addEventListener('click', () => map.easeTo({ bearing: 0, pitch: 0 }));
        return this.el;
      }
      onRemove() { this.el.remove(); }
    }
    map.addControl(new ResetViewControl(), 'top-right');
    if (cfg.compare) { map.addControl(background, 'top-right'); background.reset(compareMode === 'snapshots'); } // last, so no other button moves when it hides
    // Once the map's layers are drawn, lift the street names above its lines and areas (the Streets map's own lines
    // run right along them) but keep them under its dots, like Google.
    map.once('idle', () => {
      const names = ['street-names', 'civic-numbers'].filter((id) => map.getLayer(id));
      const dots = map.getStyle().layers.find((l) => (l.type === 'circle' || l.type === 'symbol') && !names.includes(l.id));
      for (const id of names) map.moveLayer(id, dots?.id);
    });

    // ---------- Drawing the layers ----------

    const markers = {}; // layer key -> [{ f, mk }] HTML pin markers
    // Voting maps: the leaderboard's top 10 (votes.rank, id -> 1..10) get a green ring and their rank on their pins. Runs when
    // the counts change and when the pins are made, whichever comes last.
    const RANK_RING = '#43c463';
    const rankPins = () => {
      if (!votes?.rank) return;
      for (const list of Object.values(markers)) for (const { f, mk } of list) {
        const el = mk.getElement(), r = votes.rank.get(f.properties.id);
        if (r) el.style.setProperty('--pin-ring', RANK_RING); else el.style.removeProperty('--pin-ring');
        el.classList.toggle('pin--ranked', !!r);
        el.querySelector('.pin-head b').textContent = r || '';
        el.setAttribute('aria-label', r ? `${f.properties.name}, number ${r}` : f.properties.name || '');
      }
    };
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
    // Point shapes other than dots, as outlines around (0, 0) for a dot of radius SHAPE_R, sized to look about as big as that dot.
    const SHAPE_R = 10;
    const SHAPES = {
      square: [[-8.9, -8.9], [8.9, -8.9], [8.9, 8.9], [-8.9, 8.9]],
      triangle: [[0, -12.5], [11.5, 7.5], [-11.5, 7.5]],
      diamond: [[0, -12], [12, 0], [0, 12], [-12, 0]],
      star: [[0, -12.5], [3.5, -3.9], [12.8, -3.2], [5.7, 2.9], [7.9, 11.9], [0, 7], [-7.9, 11.9], [-5.7, 2.9], [-12.8, -3.2], [-3.5, -3.9]],
    };
    // The shape filled with the layer colour and edged in white like the dots, drawn at twice the size for sharp screens.
    function shapeImage(shape, color) {
      const s = 2, half = 16, c = document.createElement('canvas');
      c.width = c.height = half * 2 * s;
      const g = c.getContext('2d');
      g.scale(s, s);
      g.translate(half, half);
      g.beginPath();
      if (shape === 'ring') { // hollow, like a `done.hollow` dot: a coloured ring, no fill
        g.arc(0, 0, 12.2, 0, 2 * Math.PI);
        g.lineWidth = 4.4;
        g.strokeStyle = color;
        g.stroke();
        return g.getImageData(0, 0, c.width, c.height);
      }
      if (shape === 'circle') g.arc(0, 0, 11.5, 0, 2 * Math.PI); // same size as a dot of radius SHAPE_R with its white edge
      else SHAPES[shape].forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.lineJoin = 'round';
      g.lineWidth = 3;
      g.strokeStyle = '#fff';
      g.fillStyle = color;
      g.fill();
      g.stroke();
      return g.getImageData(0, 0, c.width, c.height);
    }
    // `spread` in maps.json (Building Permits): marks at the same spot (a house with its deck and shed permits) sit on top
    // of each other zoomed out, then slide apart into a small circle from street level (SPREAD_ZOOMS[0]) until fully apart
    // at house level (SPREAD_ZOOMS[1]), so each can be clicked. Each mark's full offset in icon pixels goes in its layer's `spreads`
    // (MapLibre multiplies icon-offset by icon-size, so dividing by the layer's radius keeps the circle the same on screen).
    const SPREAD_ZOOMS = [16, 18];
    // Spots with STACK_BADGE or more marks showing are one round badge with the count instead; clicking it lists them.
    const STACK_BADGE = 5;
    const BADGE_R = 7.5; // the badge's radius at house level, in dot-radius units (its 15px / the marks' ~2x zoom scale)
    const badgeStacks = []; // {id, at, marks: [[layer, feature]]}
    let badged = []; // ids of the stacks drawn as a badge right now (enough of their marks pass the filters)
    function spreadStacks() {
      const stacks = new Map();
      for (const l of data.layers) {
        if (!l.shape) continue;
        for (const f of l.features) {
          if (f.geometry.type !== 'Point') continue;
          const k = f.geometry.coordinates.map((v) => v.toFixed(5)).join(',');
          if (!stacks.has(k)) stacks.set(k, []);
          stacks.get(k).push([l, f]);
        }
      }
      for (const [k, marks] of stacks) {
        if (marks.length < 2) continue;
        if (marks.length >= STACK_BADGE) { // a plaza's years of fit-ups and signs: one badge with the count (see updateBadges)
          const id = badgeStacks.length;
          badgeStacks.push({ id, at: k.split(',').map(Number), marks });
          for (const [, f] of marks) f.properties._stack = id;
        }
        // Spots (in dot-radius units, so on screen they grow with the marks): a small ring for 2 to 4 marks, oldest at
        // the top; around a badge, a spiral that starts just outside it, newest nearest.
        const n = marks.length, big = Math.max(...marks.map(([l]) => l.radius || 5));
        let spots;
        if (n < STACK_BADGE) {
          const ring = (big * 1.25) / Math.sin(Math.PI / n); // neighbours a mark-width and a bit apart
          marks.sort(([, a], [, b]) => String(a.properties._date || '').localeCompare(String(b.properties._date || '')));
          spots = marks.map((_, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [Math.cos(a) * ring, Math.sin(a) * ring]; });
        } else {
          const gap = big * 2.5, pitch = big * 2.4; // along the spiral, and between its turns
          let r = BADGE_R + big + 2, a = -Math.PI / 2;
          marks.sort(([, x], [, y]) => String(y.properties._date || '').localeCompare(String(x.properties._date || '')));
          spots = marks.map(() => { const at = [Math.cos(a) * r, Math.sin(a) * r]; const da = gap / r; a += da; r += (pitch * da) / (2 * Math.PI); return at; });
        }
        marks.forEach(([l, f], i) => {
          const k = SHAPE_R / (l.radius || 5);
          const o = [+(spots[i][0] * k).toFixed(2), +(spots[i][1] * k).toFixed(2)], key = o.join(',');
          l.spreadIndex ??= new Map();
          l.spreads ??= [];
          if (!l.spreadIndex.has(key)) { l.spreadIndex.set(key, l.spreads.length); l.spreads.push(o); }
          f.properties._spread = l.spreadIndex.get(key);
        });
      }
    }
    if (cfg.spread) spreadStacks();
    const baseFilter = {}; // MapLibre layer id -> its geometry filter (the show or component filter is added on top)
    // What is visible: in Layers mode the layer checkboxes and Show choice; in components mode the ticked components.
    const extraFilter = () => (mode === 'components' ? ['in', ['get', '_comp'], ['literal', [...picked]]]
      : showFilter());
    // On `spread` maps: approximate spots (`_faded`) see-through; a badge's marks hidden under it until street level, then
    // fading in as they spiral out (SPREAD_ZOOMS).
    const inBadge = () => ['in', ['coalesce', ['get', '_stack'], -1], ['literal', badged]];
    const iconOpacity = () => {
      const faded = ['case', ['to-boolean', ['get', '_faded']], 0.45, 1];
      return cfg.spread ? ['interpolate', ['linear'], ['zoom'], SPREAD_ZOOMS[0], ['case', inBadge(), 0, faded], SPREAD_ZOOMS[0] + 1, faded] : faded;
    };
    // Badge spots: count the marks the layer ticks and filters let through; 5 or more = a badge in the colour most of them share.
    function updateBadges() {
      if (!cfg.spread) return;
      const feats = [];
      badged = [];
      for (const st of badgeStacks) {
        const on = st.marks.filter(([l, f]) => featureShown(l, f.properties));
        if (on.length < STACK_BADGE) continue;
        badged.push(st.id);
        const colors = {};
        for (const [l] of on) colors[l.color] = (colors[l.color] || 0) + 1;
        const color = Object.entries(colors).sort((a, b) => b[1] - a[1])[0][0];
        feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: st.at }, properties: { stack: st.id, n: String(on.length), color } });
      }
      map.getSource('stack-badges')?.setData({ type: 'FeatureCollection', features: feats });
    }
    const layerVisible = (l) => mode === 'components' || (l.show && inView(l));
    const featureShown = (l, p) => (mode === 'components' ? picked.has(p._comp) : l.show && inView(l) && showOk(p));
    // A tab's `muted` layers (Navigation: Walking Routes) are drawn faintly so the tab's own lines stand out.
    const mutedOrig = new Map();
    function applyMute() {
      const muted = new Set((views && viewDef().muted) || []);
      for (const l of data.layers) for (const ly of map.getStyle().layers.filter((x) => x.id.startsWith(`${l.key}-`))) {
        const props = ly.type === 'line' ? ['line-opacity'] : ly.type === 'circle' ? ['circle-opacity', 'circle-stroke-opacity'] : ly.type === 'symbol' ? ['icon-opacity'] : [];
        for (const pr of props) {
          const k = `${ly.id}|${pr}`;
          if (!mutedOrig.has(k)) mutedOrig.set(k, map.getPaintProperty(ly.id, pr) ?? 1);
          map.setPaintProperty(ly.id, pr, muted.has(l.name) ? (ly.id.endsWith('-casing') ? 0.15 : 0.4) : mutedOrig.get(k));
        }
      }
    }
    function refresh() {
      updateBadges();
      if (cfg.spread) for (const l of data.layers) if (map.getLayer(`${l.key}-point`)?.type === 'symbol') map.setPaintProperty(`${l.key}-point`, 'icon-opacity', iconOpacity());
      for (const [id, filter] of Object.entries(baseFilter)) {
        map.setFilter(id, ['all', filter, extraFilter()]);
        map.setLayoutProperty(id, 'visibility', layerVisible(layerOf[id]) && !HOUSING_VIEWS.includes(view) ? 'visible' : 'none');
      }
      if (map.getLayer('heat')) {
        map.setFilter('heat', ['in', ['get', '_lk'], ['literal', data.layers.filter((l) => l.show).map((l) => l.key)]]);
        map.setLayoutProperty('heat', 'visibility', view === 'heat' ? 'visible' : 'none');
      }
      if (sv) { sv.active = view === 'streets' || view === 'traffic'; sv.refresh(); }
      if (pv) { pv.active = view === 'parcels'; pv.refresh(); }
      if (cv) { cv.view = view; cv.refresh(); }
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
        if (!l.pins && (SHAPES[l.shape] || (cfg.spread && l.shape))) {
          // A layer `shape` (square, triangle, diamond, star; Building Permits) is drawn as an icon, `radius` sizing it like a dot.
          // On `spread` maps dots and rings are icons too, so stacked marks can slide apart (see spreadStacks).
          const img = `shape-${l.shape}-${l.color}`;
          if (!map.hasImage(img)) map.addImage(img, shapeImage(l.shape, l.color), { pixelRatio: 2 });
          // Map tiles turn array properties into strings, so each mark carries a number (`_spread`) looked up in its layer's offsets.
          const offset = l.spreads?.length ? ['match', ['coalesce', ['get', '_spread'], -1], ...l.spreads.flatMap((o, i) => [i, ['literal', o]]), ['literal', [0, 0]]] : ['literal', [0, 0]];
          add(l, { id: `${l.key}-point`, type: 'symbol', filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': img, 'icon-size': widthAt((l.radius || 5) / SHAPE_R), 'icon-allow-overlap': true, 'icon-ignore-placement': true,
            ...(cfg.spread ? { 'icon-offset': ['interpolate', ['linear'], ['zoom'], SPREAD_ZOOMS[0], ['literal', [0, 0]], SPREAD_ZOOMS[1], offset] } : {}) },
            paint: { 'icon-opacity': iconOpacity() } }, true);
          continue;
        }
        if (!l.pins) {
          // `done.hollow` (Wildlife): features not ticked (e.g. unconfirmed) are rings in the layer colour, ticked ones solid dots.
          // A layer `radius` (Building Permits: bigger dot = bigger building) sets the dot size; `shape: "ring"` draws every dot hollow.
          const r = l.radius || 5;
          const paint = l.shape === 'ring'
            ? { 'circle-color': 'rgba(0,0,0,0)', 'circle-radius': widthAt(r), 'circle-stroke-color': l.color, 'circle-stroke-width': widthAt(2.2) }
            : r !== 5 ? { 'circle-color': style('color', l.color), 'circle-radius': widthAt(r), 'circle-stroke-color': '#fff', 'circle-stroke-width': widthAt(1.5) }
            : done?.hollow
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
        rankPins();
      }

      if (cfg.spread) {
        map.addSource('stack-badges', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({ id: 'stack-badge', type: 'circle', source: 'stack-badges', paint: {
          'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 9, 16, 13, 19, 16] } });
        map.addLayer({ id: 'stack-count', type: 'symbol', source: 'stack-badges', layout: {
          'text-field': ['get', 'n'], 'text-font': ['label'], 'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 16, 13, 19, 15],
          'text-allow-overlap': true, 'text-ignore-placement': true },
          paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(0, 0, 0, 0.45)', 'text-halo-width': 1 } });
        updateBadges();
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
          'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(0,0,0,0)', ...HEAT_RAMP.flat()],
          'heatmap-opacity': 0.85,
        } });
        refresh();
      }
      const badgeAt = (pt) => (map.getLayer('stack-badge') ? map.queryRenderedFeatures(pt, { layers: ['stack-badge'] })[0] : null);
      const hidden = (p) => map.getZoom() < SPREAD_ZOOMS[0] + 0.5 && badged.includes(p._stack); // still under its badge
      const hitAt = (pt) => map.queryRenderedFeatures(pt, { layers: clickable }).find((x) => hasContent(layerOf[x.layer.id], x.properties) && !hidden(x.properties));
      // Trace water (`flow` in maps.json, flow.js): while it is on, clicks trace instead of opening popups.
      flow = cfg.flow && window.FlowTool ? window.FlowTool(map, cfg.flow) : null;
      if (views && viewDef().tool === 'flow') { flow?.setActive(true); renderKey(); }
      // Water height (`waterLevel` in maps.json, waterlevel.js): shading drawn over the map's own layers.
      water = cfg.waterLevel && window.WaterLevelTool ? window.WaterLevelTool(map, cfg.waterLevel) : null;
      if (views && viewDef().tool === 'water') { water?.setActive(true); renderKey(); }
      // Shoreline change (`erosion` in maps.json, erosion.js): old air photos, traced shorelines and rates.
      erosion = cfg.erosion && window.ErosionTool ? window.ErosionTool(map, cfg.erosion) : null;
      if (views && viewDef().tool === 'erosion') { erosion?.setActive(true); renderKey(); }
      // Angled shore photos (`coast` in maps.json, coast.js): where each was taken and which way it looks.
      coast = cfg.coast && window.CoastTool ? window.CoastTool(map, { ...cfg.coast, openViewer, reveal }) : null;
      if (views && viewDef().tool === 'coast') { coast?.setActive(true); renderKey(); }
      // Walking Heatmap (`walkHeatmap` in maps.json, walkheat.js): scores worked out at build time, drawn over the map.
      walkHeat = cfg.walkHeatmap && window.WalkHeatTool ? window.WalkHeatTool(map, cfg.walkHeatmap) : null;
      if (views && viewDef().tool === 'walkheat') { walkHeat?.setActive(true); renderKey(); }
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
      if (cfg.parcels && window.ParcelsView) { pv = window.ParcelsView(map, data, cfg.parcels, cfg.heatmap?.weights || {}, fillPoints); refresh(); }
      if (cv) { cv.mount(); refresh(); }
      if (cfg.parcelMap && window.ParcelMap) {
        pm = window.ParcelMap(map, data, cfg.parcelMap);
        pm.show = (at, html, anchor) => { htmlPopup(at, html, anchor); popup.on('close', () => pm.select(null)); };
        pm.onPick = () => { if (narrow) show(null); }; // phones: close the Map key to see the lot
        pm.setTab(view); renderKey();
        map.on('contextmenu', (e) => pm.remove(e));
      }
      map.on('click', (e) => {
        if (flow?.active || route?.active) return;
        if (pm) return pm.click(e);
        if ((view === 'streets' || view === 'traffic') && sv) return sv.click(e, htmlPopup);
        if (view === 'parcels' && pv) return pv.click(e, htmlPopup);
        if (view === 'parcels' && cv) return cv.click(e, htmlPopup);
        const badge = badgeAt(e.point);
        if (badge) return showStack(badge.properties.stack);
        const f = hitAt(e.point);
        if (f) showPopup(layerOf[f.layer.id], f, e.lngLat);
      });
      map.on('mousemove', (e) => {
        if (flow?.active) return;
        if (pm) { map.getCanvas().style.cursor = map.queryRenderedFeatures(e.point, { layers: pm.layers() }).length ? 'pointer' : ''; return; }
        if (cv && view === 'parcels') { map.getCanvas().style.cursor = map.queryRenderedFeatures([[e.point.x - 3, e.point.y - 3], [e.point.x + 3, e.point.y + 3]], { layers: cv.layers() }).length ? 'pointer' : ''; return; }
        map.getCanvas().style.cursor = view === 'traffic' ? 'crosshair' : view === 'streets' ? 'pointer' : view === 'parcels' ? (map.queryRenderedFeatures(e.point, { layers: ['pv-fill'] }).length ? 'pointer' : '') : badgeAt(e.point) || hitAt(e.point) ? 'pointer' : '';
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
    function htmlPopup(at, html, anchor) { // anchor: pin the popup to one side (the Parcels map sets it to keep the lot clear)
      popup?.remove();
      popup = new maplibregl.Popup({ maxWidth: '300px', focusAfterOpen: false, ...(anchor ? { anchor } : {}) }).setLngLat(at).setHTML(html).addTo(map);
    }
    // A badge's list: every mark at the spot that the ticks and filters let through, newest first. Each row opens that
    // mark's own popup, which gets a link back to the list.
    function showStack(id) {
      const st = badgeStacks[id];
      const on = st.marks.filter(([l, f]) => featureShown(l, f.properties))
        .sort(([, a], [, b]) => String(b.properties._date || '').localeCompare(String(a.properties._date || '')));
      const names = {};
      for (const [, f] of on) names[f.properties.name] = (names[f.properties.name] || 0) + 1;
      const title = Object.entries(names).sort((a, b) => b[1] - a[1])[0][0];
      const rows = on.map(([l, f], i) => `<button type="button" class="stack-row" data-stack-row="${i}">${swatch(l)}<span>${esc(f.properties['Permit for'] || l.name)}</span><span class="stack-date">${esc((f.properties.Issued || '').replace(/^(\w+) \d+, /, '$1 '))}</span></button>`).join('');
      htmlPopup(st.at, `<h3>${esc(title)}</h3><p>${on.length} permits here</p><div class="stack-list">${rows}</div>`);
      popup.getElement().addEventListener('click', (e) => {
        const row = e.target.closest('[data-stack-row]');
        if (!row) return;
        const [l, f] = on[+row.dataset.stackRow];
        showPopup(l, f, st.at);
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'stack-back';
        back.textContent = `‹ All ${on.length} permits here`;
        back.addEventListener('click', () => showStack(id));
        popup.getElement().querySelector('.maplibregl-popup-content').prepend(back);
      });
    }
    // A Best Walk's segments, drawn on top in its pin's colour while its popup is open.
    function showWalk(walk, color, owner) {
      if (!map.getSource('best-walk')) {
        map.addSource('best-walk', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({ id: 'best-walk-casing', type: 'line', source: 'best-walk', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': widthAt(7) } });
        map.addLayer({ id: 'best-walk', type: 'line', source: 'best-walk', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': widthAt(4) } });
      }
      map.setPaintProperty('best-walk', 'line-color', color);
      map.getSource('best-walk').setData({ type: 'FeatureCollection', features: walk.features });
      owner.on('close', () => { if (popup === owner || !popup?.isOpen()) map.getSource('best-walk').setData({ type: 'FeatureCollection', features: [] }); });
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
      const walk = cfg.bestWalks && l.name === cfg.bestWalks.pins ? bestWalks.get(p.name) : null;
      let rows = extraFields(l, p).filter((k) => !(walk && ['Difficulty', 'Highlights'].includes(k))).map((k) => `<tr><th>${esc(k)}</th><td>${valueHtml(String(p[k]))}</td></tr>`).join('');
      let highlights = '';
      if (walk) { // Best Walk pins: the walk's facts in a fixed order, then its Highlights (one per line in uMap) as a list
        const s = walk.stats, row = (k, v) => (v ? `<tr><th>${k}</th><td>${esc(v)}</td></tr>` : '');
        rows = row('Length', `${s.km} km${s.roundTrip ? ' round trip' : ' of trails'}`) + row('Time', `About ${s.minutes} minutes`)
          + row('Elevation change', s.climb == null ? '' : `${s.climb} m`)
          + row('Difficulty', p.Difficulty) + rows;
        const items = String(p.Highlights || '').split('\n').map((x) => x.trim()).filter(Boolean);
        if (items.length) highlights = `<p class="walk-head">Highlights</p><ul class="walk-highlights">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
      }
      popup?.remove();
      popup = new maplibregl.Popup({ maxWidth: '340px', focusAfterOpen: false, offset: f.geometry.type === 'Point' && l.pins ? PIN_OFFSET : 8 })
        .setLngLat(at)
        .setHTML(`${p.name ? `<h3>${esc(p.name).replace(/\n/g, '<br>')}</h3>` : ''}${status}${rows ? `<table>${rows}</table>` : ''}${highlights}${p.description ? richText(p.description) : ''}${cfg.layerNotes?.[l.name] ? `<p class="popup-note">${esc(cfg.layerNotes[l.name])}</p>` : ''}`) // maps.json layerNotes: fixed note under every popup of a layer
        .addTo(map);
      if (walk) showWalk(walk, l.color, popup);
      // A pin's name label hides while its own popup is open (the popup has the name).
      const pinEl = (markers[l.key] || []).find((m) => m.f === f)?.mk.getElement();
      if (pinEl) { pinEl.classList.add('popup-open'); popup.on('close', () => pinEl.classList.remove('popup-open')); }
      const box = popup.getElement();
      if (votable(l, p)) box.querySelector('.maplibregl-popup-content').append(voteBox(p.id));
      if (votes && p.id) { // Share to the right of the vote button (on its own for a past season's place)
        let voteRow = box.querySelector('.vote-row');
        if (!voteRow) box.querySelector('.maplibregl-popup-content').append(voteRow = Object.assign(document.createElement('div'), { className: 'vote vote-row' }));
        voteRow.append(shareBtn(p.id, p.name));
        // The vote total sits beside the name at the top.
        const count = box.querySelector('.vote-count'), title = box.querySelector('.maplibregl-popup-content h3');
        if (count && title) { title.classList.add('has-count'); title.append(count); }
      }
      // A row of extra photos (a paragraph of only images) shows as thumbnails. When there is one, the big photo above it
      // joins the row too, so every photo is a same-size thumbnail (clicking any opens it full screen).
      const photoOnly = (p) => p && p.tagName === 'P' && p.querySelector('img') && p.textContent.trim() === '';
      for (const row of box.querySelectorAll('.maplibregl-popup-content p')) {
        if (row.querySelectorAll('img').length < 2 || !photoOnly(row)) continue;
        row.classList.add('thumbs');
        for (const br of row.querySelectorAll('br')) br.remove(); // photos on separate lines: a <br> would take a grid column
        const prev = row.previousElementSibling;
        if (photoOnly(prev) && prev.querySelectorAll('img').length === 1) { row.prepend(prev.querySelector('img')); prev.remove(); }
        for (const img of row.querySelectorAll('img')) img.src = img.src.replace(/\/(square|medium)\./, '/small.'); // sharp enough at thumbnail size
      }
      // iNaturalist photos sit in a fixed box (4:3 for one photo, square thumbnails), so the popup's size is known before
      // they load and never changes.
      for (const img of box.querySelectorAll('img')) if (img.src.includes('inaturalist-open-data') && !img.closest('.thumbs')) img.classList.add('photo-box');
      if (box.querySelector('.photo-box, .thumbs')) box.classList.add('has-photo-box'); // full width from the start, so its size is final
      if (box.querySelector('.thumbs') && !box.querySelector('.photo-box')) box.classList.add('has-thumbs'); // a row of thumbnails needs less room
      // Placement, done once before the popup is seen so it never jumps: above the dot if it fits, else below,
      // leaning left or right near the side edges. If it fits neither way, the map moves first (no animation).
      const shown = popup;
      const place = () => {
        if (popup !== shown || !shown.isOpen()) return;
        const map0 = map.getContainer(), h = box.offsetHeight + 24, w = box.offsetWidth;
        // Best Walk pins: the map fits the whole walk with the popup beside it. Each place the popup could open (below,
        // above, either side, leaning left or right) is tried: the walk is fitted into the room the popup leaves, and the
        // one that covers none of the walk, stays on screen and shows the walk biggest wins. Phones try above and below only.
        // If none of them clears the walk, or the sheet below shows the walk bigger (a pin inside a loop, a phone's popup
        // nearly as wide as the screen), the popup becomes a sheet along the bottom of the map and the walk is fitted beside it.
        if (walk) {
          // Points every ~10 m along the walk, so a long straight side counts as under the popup too, not just its corners.
          const along = (line) => line.flatMap((c, i) => {
            if (!i) return [c];
            const [a, b] = [line[i - 1], c], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.0001);
            return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n]);
          });
          const walkPts = walk.features.flatMap((x) => (x.geometry.type === 'LineString' ? [x.geometry.coordinates] : x.geometry.coordinates).flatMap(along));
          const pts = [at, ...walkPts];
          const xs = pts.map((c) => c[0]), ys = pts.map((c) => c[1]);
          const bounds = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
          const W = map0.clientWidth, H = map0.clientHeight, room = (n, of) => Math.max(40, Math.min(n, of - 120)); // the walk gets 120 px or more
          // The tries move the map instantly (nothing is drawn until the next frame); it goes back and then glides to the winner.
          const start = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
          // Clear of the map's edges: the zoom and layer buttons down the right side, and the pin's own height at the top.
          const edge = { top: 60, bottom: 40, left: 40, right: 76 };
          const tries = [['top', ''], ['top', '-left'], ['top', '-right'], ['bottom', ''], ['bottom', '-left'], ['bottom', '-right'], ...(narrow ? [] : [['left', ''], ['right', '']])];
          const test = ([side, hz]) => {
            const pad = { ...edge };
            if (side === 'top') pad.bottom = room(h + 16, H); else if (side === 'bottom') pad.top = room(h + 52, H); // + the pin's height
            else if (side === 'right') pad.left = room(w + 30, W); else pad.right = room(w + 30, W);
            if (hz === '-left') pad.right = room(w, W); else if (hz === '-right') pad.left = room(w, W); // the popup hangs off that side
            const cam = map.cameraForBounds(bounds, { padding: pad, maxZoom: 17 });
            if (!cam) return null;
            map.jumpTo(cam);
            const pt = map.project(at);
            const x0 = hz === '-left' || side === 'left' ? pt.x : hz === '-right' || side === 'right' ? pt.x - w : pt.x - w / 2;
            const y0 = side === 'top' ? pt.y : side === 'bottom' ? pt.y - h - 36 : pt.y - h / 2;
            // The trail right at the pin (15 px) doesn't count: the popup's tip touches the pin anyway, and most pins sit on the trail.
            const under = pts.slice(1).map((c) => map.project(c)).filter((q) => Math.hypot(q.x - pt.x, q.y - pt.y) > 15 && q.x > x0 - 6 && q.x < x0 + w + 6 && q.y > y0 - 6 && q.y < y0 + h + 6).length;
            const off = Math.max(0, -x0) + Math.max(0, x0 + w - W) + Math.max(0, -y0) + Math.max(0, y0 + h - H);
            return { side, hz, cam, clear: !under && off < 1, score: under * 1000 + off * 10 - cam.zoom };
          };
          const best = tries.map(test).filter(Boolean).filter((t) => t.clear).sort((a, b) => a.score - b.score)[0];
          // The sheet: the walk above it, or (wide screens) beside it, whichever shows the walk bigger.
          const sheet = shown.getElement();
          sheet.classList.add('walk-sheet');
          const sh = sheet.offsetHeight + 48, sw = sheet.offsetWidth + 24; // it sits bottom left, above the map credits button
          const sheetCam = [{ ...edge, bottom: room(sh, H) }, ...(narrow ? [] : [{ ...edge, left: room(sw, W) }])]
            .map((padding) => map.cameraForBounds(bounds, { padding, maxZoom: 17 })).filter(Boolean).sort((a, b) => b.zoom - a.zoom)[0];
          let goal = sheetCam || null;
          // A popup beside the pin wins unless the sheet shows the walk clearly bigger (more than half a zoom level).
          if (best && (!sheetCam || best.cam.zoom >= sheetCam.zoom - 0.5)) { sheet.classList.remove('walk-sheet'); goal = best.cam; shown.options.anchor = best.side + best.hz; }
          map.jumpTo(start);
          if (goal) map.easeTo(goal); // the same eased zoom as zooming to a feature elsewhere (e.g. Electoral Boundaries)
          shown.setLngLat(at);
          box.style.visibility = '';
          return;
        }
        let pt = map.project(at);
        if (h > pt.y && h > map0.clientHeight - pt.y) { map.panBy([0, -Math.min(h - pt.y + 8, map0.clientHeight - pt.y - 40)], { duration: 0 }); pt = map.project(at); }
        const vert = h <= pt.y ? 'bottom' : 'top';
        const horiz = pt.x < w / 2 ? '-left' : pt.x > map0.clientWidth - w / 2 ? '-right' : '';
        shown.options.anchor = vert + horiz;
        shown.setLngLat(at);
        box.style.visibility = '';
        if (cfg.compare) reveal(box); // Snapshots: the whole photo in view, clear of the Map key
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

    // Move the map just enough to bring the whole popup into view.
    function reveal(box) {
      const b = box.getBoundingClientRect(), c = map.getContainer().getBoundingClientRect(), m = 10;
      const over = (lo, hi, a, z) => (lo < a + m ? lo - a - m : hi > z - m ? Math.min(hi - z + m, lo - a - m) : 0);
      const key = document.querySelector('.map-panel:not([hidden])')?.getBoundingClientRect();
      const left = key && key.right < c.right - 380 && b.top < key.bottom ? key.right : c.left; // beside the Map key on a wide screen
      const dx = over(b.left, b.right, left, c.right);
      const btns = document.querySelector('#map-info')?.getBoundingClientRect();
      const top = btns && b.left - dx < btns.right ? btns.bottom : c.top; // below the Map key and Info buttons
      const dy = over(b.top, b.bottom, top, c.bottom);
      if (dx || dy) map.panBy([dx, dy], { duration: 300 });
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
      // Dot layers with a `shape` or `radius` show that shape at that size, so the Map key matches the map.
      if (!l.pins && l.kind === 'point' && (l.shape || l.radius)) {
        const k = ((l.radius || 5) * 1.15) / SHAPE_R, c = esc(l.color);
        const mark = SHAPES[l.shape] ? `<polygon points="${SHAPES[l.shape].map(([x, y]) => `${(x * k).toFixed(2)},${(y * k).toFixed(2)}`).join(' ')}" fill="${c}" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>`
          : l.shape === 'ring' ? `<circle r="${(SHAPE_R * k - 1).toFixed(2)}" fill="none" stroke="${c}" stroke-width="2"/>`
          : `<circle r="${(SHAPE_R * k).toFixed(2)}" fill="${c}" stroke="#fff" stroke-width="1.5"/>`;
        return `<svg class="sw sw-shape" viewBox="-11 -11 22 22" aria-hidden="true">${mark}</svg>`;
      }
      const icon = l.pins ? emojiOf(l.iconUrl) : '';
      if (icon) return `<span class="sw sw-icon">${esc(icon)}</span>`;
      const cls = { area: 'sw-area', line: 'sw-line', point: 'sw-dot' }[l.kind];
      // Area layers whose features carry their own colours (Electoral Boundaries' Council: one per ward) show them as stripes.
      const own = l.kind === 'area' ? [...new Set(l.features.map((f) => f.properties._fillColor || f.properties._color).filter(Boolean))] : [];
      if (own.length > 1) return `<span class="sw ${cls} sw-multi" style="--stripes:linear-gradient(90deg, ${own.map((c, i) => `${esc(c)} ${(i * 100 / own.length).toFixed(1)}% ${((i + 1) * 100 / own.length).toFixed(1)}%`).join(', ')})"></span>`;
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
    // On those maps the box is the section heading ("LAYERS"); one-layer maps and `exclusive` maps keep a plain heading.
    // A tab that lists just one layer (Watershed: Flooding) shows it without the Layers heading.
    const layersHead = () => (views && data.layers.filter(listed).length === 1 ? '' : !cfg.oneLayer && !exGroups.length && data.layers.length > 1 ? '<label class="all-row key-head"><input type="checkbox" data-layers-all aria-label="Select all layers"><span>Layers</span></label>' : '<legend>Layers</legend>');
    const yearOf = (iso) => +iso.slice(0, 4);
    const dateText = () => (datePreset === 'years' ? (yearOf(dateFrom) === yearOf(dateTo) ? `${yearOf(dateFrom)}` : `${yearOf(dateFrom)} to ${yearOf(dateTo)}`)
      : datePreset === 'exact' ? (dateFrom === dateTo ? dayLabel(dateFrom) : `${dayLabel(dateFrom)} to ${dayLabel(dateTo)}`)
      : datePreset === 'all' ? 'All' : PRESETS.find(([k]) => k === datePreset)[1]);
    const yearOn = (y) => datePreset === 'years' && y >= yearOf(dateFrom) && y <= yearOf(dateTo);
    // The hint line always takes its space (visibility, not hidden), so the Exact dates button below it never moves.
    const dateMenu = () => `<div class="date-menu">${PRESETS.slice(0, dates.yearsOnly ? 1 : undefined).map(([k, label]) => `<label><input type="radio" name="date-preset" value="${k}"${k === datePreset ? ' checked' : ''}><span>${label}</span></label>`).join('')}
<div class="date-years" role="group" aria-label="Years">${dataYears.map((y) => `<button type="button" data-year="${y}" aria-pressed="${yearOn(y)}"${y === yearAnchor ? ' class="anchor"' : ''}>${y}</button>`).join('')}</div>
<p class="date-hint"${yearAnchor === null ? ' style="visibility:hidden"' : ''}>Click another year for a range</p>
${dates.yearsOnly ? '' : `<button type="button" class="date-exact-btn" data-date-exact aria-expanded="${exactOpen}">Exact dates <span class="caret" aria-hidden="true">▾</span></button>`}
${exactOpen ? `<div class="date-custom"><label>From <input type="date" data-date-input="from" min="${firstDay()}" max="${lastDay()}" value="${dateFrom || ''}"></label><label>To <input type="date" data-date-input="to" min="${firstDay()}" max="${lastDay()}" value="${dateTo || ''}"></label></div>` : ''}</div>`;
    const dateRow = () => (dates ? `<div class="seg-row"><span>${esc(dates.label || 'Date range')}</span><div class="seg"><button type="button" class="date-btn" data-date-btn aria-expanded="${dateMenuOpen}" aria-pressed="${datePreset !== 'all'}">${esc(dateText())} <span class="caret" aria-hidden="true">▾</span></button></div></div>${dateMenuOpen ? dateMenu() : ''}` : '');
    const openGroups = new Set(); // groups opened with ▾ (closed when the map loads)
    const layerRow = (l, i) => `${inPick(l) && !inPick(data.layers[i + 1] || {}) ? '<hr class="key-sep">' : ''}<label><input ${inPick(l) ? 'type="radio" name="pick-one"' : layerInput} data-i="${i}"${l.show ? ' checked' : ''}>${swatch(l)}<span>${esc(layerLabel(l))}</span><span class="layer-count" data-count="${i}">${layerCount(l)}</span></label>`;
    // Layers sharing a `group` (Building Permits: New homes) sit under one row that ticks them all, with ▾ to open the list.
    const groupCount = (g) => data.layers.filter((l) => l.group === g).reduce((n, l) => n + (Number(layerCount(l).replace(/\D/g, '')) || 0), 0).toLocaleString('en-CA');
    const groupRow = (g, rows) => {
      const open = openGroups.has(g), first = data.layers.find((l) => l.group === g);
      return `<div class="key-group${open ? ' open' : ''}"><div class="group-row"><label><input type="checkbox" data-group="${esc(g)}"><span class="sw sw-dot" style="--c:${esc(first.color)}"></span><span>${esc(g)}</span><span class="layer-count" data-gcount="${esc(g)}">${groupCount(g)}</span></label><button type="button" class="group-toggle" data-group-toggle="${esc(g)}" aria-expanded="${open}" aria-label="${open ? 'Hide' : 'Show'} the ${esc(g)} list"><span class="caret" aria-hidden="true">▾</span></button></div><div class="group-list"${open ? '' : ' hidden'}>${rows.join('')}</div></div>`;
    };
    const layerRows = () => {
      const out = [];
      let group = null, rows = [];
      const flush = () => { if (group) out.push(groupRow(group, rows)); group = null; rows = []; };
      data.layers.map((l, i) => [l, i]).reverse().forEach(([l, i]) => {
        if (!listed(l)) return;
        if (l.group !== group) flush();
        if (l.group) { group = l.group; rows.push(layerRow(l, i)); } else out.push(layerRow(l, i));
      });
      flush();
      return out.join('');
    };
    // Historical Photos (`compare`) has one layer, always on: Snapshots shows only the filters.
    const layersHtml = () => `${!cfg.compare && data.layers.some(listed) ? `<fieldset${data.layers.some((l) => l.group) ? ' class="has-groups"' : ''}>${layersHead()}${layerRows()}</fieldset>` : ''}
${done || dates || cfg.search ? `<fieldset class="filters"><div class="filters-head"><span class="key-head">Filters</span><button type="button" class="reset-btn" data-clear>Reset</button></div>${cfg.search ? `<input type="search" class="search-box" data-search placeholder="${esc(cfg.searchPlaceholder || 'Search names, notes, people…')}" aria-label="Search" value="${esc(searchText)}">` : ''}${done ? `<div class="seg-row"><span>${esc(done.label || done.field)}</span><div class="seg" role="group" aria-label="${esc(done.field)}">${[['all', 'All'], ['completed', 'Yes'], ['planned', 'No']].map(([k, label]) => `<button type="button" data-show="${k}" aria-pressed="${k === showMode}">${label}</button>`).join('')}</div></div>` : ''}${dateRow()}</fieldset>` : ''}`;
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
      for (const box of keyPanel.querySelectorAll('[data-group]')) {
        const ls = data.layers.filter((l) => l.group === box.dataset.group), on = ls.filter((l) => l.show).length;
        box.checked = on === ls.length;
        box.indeterminate = on > 0 && on < ls.length;
      }
      const all = keyPanel.querySelector('[data-all]');
      if (!all) return;
      all.checked = picked.size === comps.size;
      all.indeterminate = picked.size > 0 && picked.size < comps.size;
    };
    function renderKey() {
      if (cfg.compare) { keyPanel.innerHTML = `<div class="mode-toggle${compareMode === 'snapshots' ? '' : ' mode-toggle--only'}" role="group" aria-label="Map view">${COMPARE_MODES.map(([k, label]) => `<button type="button" data-compare="${k}" aria-pressed="${compareMode === k}">${label}</button>`).join('')}</div>${compareMode === 'snapshots' ? layersHtml() : ''}`; return; }
      const toggle = cfg.components ? `<div class="mode-toggle" role="group" aria-label="Map key view">${[['layers', 'Layers'], ['components', cfg.components.label]].map(([k, label]) => `<button type="button" data-mode="${k}" aria-pressed="${mode === k}">${esc(label)}</button>`).join('')}</div>`
        : views ? `<div class="mode-toggle" role="group" aria-label="Map view">${views.map((v) => `<button type="button" data-view="${v.key}" aria-pressed="${view === v.key}">${esc(v.label)}</button>`).join('')}</div>`
        : cfg.combo ? `<div class="mode-toggle" role="group" aria-label="Map view">${[['dots', 'Dots'], ['parcels', 'Lots']].map(([k, label]) => `<button type="button" data-view="${k}" aria-pressed="${view === k}">${label}</button>`).join('')}</div>`
        : cfg.heatmap || cfg.streets ? `<div class="mode-toggle" role="group" aria-label="Map view">${[['dots', 'Dots'], ...(cfg.parcels ? [['parcels', 'Lots']] : []), ...(cfg.heatmap ? [['heat', 'Heatmap']] : []), ...(cfg.streets ? [['streets', 'Streets'], ['traffic', 'Traffic']] : [])].map(([k, label]) => `<button type="button" data-view="${k}" aria-pressed="${view === k}">${label}</button>`).join('')}</div>` : '';
      // Options for the current view, under the switch.
      // Streets: its own options (with its colour legend at the bottom). Heatmap: a colour legend at the bottom of the card.
      // A tab's `legend` (a layer name) lists that layer's features with their colours, e.g. the three watersheds.
      const legendLayer = views && viewDef().legend && data.layers.find((l) => l.name === viewDef().legend);
      const featureLegend = legendLayer ? `<div class="feature-legend">${legendLayer.features.map((f) => `<div class="feature-legend-row"><span class="swatch-box" style="--c:${esc(f.properties._color || legendLayer.color)}"></span><span>${esc(f.properties.name || '')}</span></div>`).join('')}</div>` : '';
      const viewOptions = (view === 'streets' || view === 'traffic') && sv ? sv.html() : view === 'parcels' && pv ? pv.html() : views ? `${featureLegend}${viewDef().tool ? '<div class="view-tool"></div>' : ''}` : '';
      const heatLegend = view === 'heat' ? '<div class="heat-legend"></div><div class="sv-legend-labels"><span>Fewer homes</span><span>More homes</span></div>' : '';
      keyPanel.classList.toggle('map-panel--wide', mode === 'components');
      // The layer list belongs to Dots, Parcels and Heatmap; Streets and Traffic always count every building.
      if (cv) { keyPanel.classList.add('map-panel--wide', 'map-panel--combo'); keyPanel.innerHTML = `${toggle}${cv.html(layerCount)}`; return; } // Pools and Solar: its Show switch stands in for the layer list
      const layersPart = mode === 'components' ? compsHtml() : !['streets', 'traffic'].includes(view) ? layersHtml() : '';
      // A tab's `layersFirst` (Watershed: Flooding) puts its layers above its tool.
      keyPanel.innerHTML = `${toggle}${views && viewDef().layersFirst ? `${layersPart}${viewOptions}` : `${viewOptions}${layersPart}`}${heatLegend}${view === 'parcels' && pv ? pv.legendHtml() : ''}`;
      if (views && viewDef().tool === 'flow') flow?.mount(keyPanel.querySelector('.view-tool')); // Trace Water's note sits in the Map key
      if (views && viewDef().tool === 'route') route?.mount(keyPanel.querySelector('.view-tool'));
      if (views && viewDef().tool === 'water') water?.mount(keyPanel.querySelector('.view-tool'));
      if (views && viewDef().tool === 'erosion') erosion?.mount(keyPanel.querySelector('.view-tool'));
      if (views && viewDef().tool === 'coast') coast?.mount(keyPanel.querySelector('.view-tool'));
      if (views && viewDef().tool === 'walkheat') walkHeat?.mount(keyPanel.querySelector('.view-tool'));
      if (views && viewDef().tool === 'parcels') pm?.mount(keyPanel.querySelector('.view-tool'));
      syncAll();
    }
    renderKey();
    const updateCounts = () => {
      for (const el of keyPanel.querySelectorAll('[data-count]')) el.textContent = layerCount(data.layers[+el.dataset.count]);
      for (const el of keyPanel.querySelectorAll('[data-gcount]')) el.textContent = groupCount(el.dataset.gcount);
    };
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
      else if (t.dataset.i) {
        const l = data.layers[+t.dataset.i];
        if (t.checked && exOf(l) >= 0) data.layers.forEach((o, i) => { if (exOf(o) >= 0 && exOf(o) !== exOf(l)) { o.show = false; const box = keyPanel.querySelector(`[data-i="${i}"]`); if (box) box.checked = false; } });
        setLayer(l, t.checked); syncAll();
      }
      if (t.name === 'date-preset') {
        datePreset = t.value;
        const today = new Date(), back = (days) => isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
        [dateFrom, dateTo] = { all: [null, null], '12m': [back(365), isoDay(today)], '30d': [back(30), isoDay(today)], '7d': [back(7), isoDay(today)] }[datePreset];
        dateMenuOpen = false; yearAnchor = null; exactOpen = false; // a preset is one click
        refresh(); renderKey();
      }
      if (t.dataset.dateInput && t.value) {
        if (t.dataset.dateInput === 'from') dateFrom = t.value; else dateTo = t.value;
        dateFrom ||= firstDay(); dateTo ||= lastDay(); // one box filled in: the other end is the first or last record
        datePreset = 'exact'; yearAnchor = null;
        if (dateFrom > dateTo) [dateFrom, dateTo] = [dateTo, dateFrom];
        refresh(); renderKey();
      }
      if (t.dataset.layersAll !== undefined) {
        for (const l of data.layers) if (!inPick(l)) l.show = t.checked;
        for (const box of keyPanel.querySelectorAll('[data-i]')) if (!inPick(data.layers[+box.dataset.i])) box.checked = t.checked;
        refresh(); syncAll();
      }
      if (t.dataset.group !== undefined) {
        for (const l of data.layers) if (l.group === t.dataset.group) l.show = t.checked;
        for (const box of keyPanel.querySelectorAll('[data-i]')) if (data.layers[+box.dataset.i].group === t.dataset.group) box.checked = t.checked;
        refresh(); syncAll();
      }
      if (t.dataset.comp) { t.checked ? picked.add(t.dataset.comp) : picked.delete(t.dataset.comp); refresh(); syncAll(); }
      if (t.dataset.all !== undefined) {
        picked = new Set(t.checked ? comps.keys() : []);
        for (const box of keyPanel.querySelectorAll('[data-comp]')) box.checked = t.checked;
        refresh();
      }
    });
    keyPanel.addEventListener('click', (e) => {
      const cmpBtn = e.target.closest('[data-compare]');
      if (cmpBtn) { compareMode = cmpBtn.dataset.compare; compare?.setMode(compareMode); background.reset(compareMode === 'snapshots'); popup?.remove(); refresh(); renderKey(); if (narrow && compareMode !== 'snapshots') show(null); return; } // phones: the panel covers the timeline
      if (e.target.closest('[data-date-btn]')) { dateMenuOpen = !dateMenuOpen; yearAnchor = null; renderKey(); }
      // Years: the first click shows that year; a second click on another year shows the range between them.
      const yearBtn = e.target.closest('[data-year]');
      if (yearBtn) {
        const y = +yearBtn.dataset.year, [a, b] = yearAnchor !== null && yearAnchor !== y ? [Math.min(y, yearAnchor), Math.max(y, yearAnchor)] : [y, y];
        yearAnchor = a === b && yearAnchor !== y ? y : null;
        [dateFrom, dateTo, datePreset] = [`${a}-01-01`, `${b}-12-31`, 'years'];
        refresh(); renderKey();
      }
      if (e.target.closest('[data-date-exact]')) { exactOpen = !exactOpen; renderKey(); }
      const groupBtn = e.target.closest('[data-group-toggle]');
      if (groupBtn) {
        const g = groupBtn.dataset.groupToggle, open = !openGroups.has(g);
        open ? openGroups.add(g) : openGroups.delete(g);
        groupBtn.closest('.key-group').classList.toggle('open', open);
        groupBtn.closest('.key-group').querySelector('.group-list').hidden = !open;
        groupBtn.setAttribute('aria-expanded', open);
        groupBtn.setAttribute('aria-label', `${open ? 'Hide' : 'Show'} the ${g} list`);
      }
      const showBtn = e.target.closest('[data-show]');
      if (showBtn) { setShow(showBtn.dataset.show); renderKey(); } // layer counts follow the Yes/No choice
      // Reset (beside the FILTERS heading): every layer on, All, all dates, no search.
      if (e.target.closest('[data-clear]')) { for (const l of data.layers) l.show = true; dateFrom = dateTo = null; datePreset = 'all'; dateMenuOpen = false; yearAnchor = null; exactOpen = false; searchText = ''; setShow('all'); renderKey(); }
      const svBtn = e.target.closest('[data-sv]');
      if (svBtn && sv) { popup?.remove(); sv.pick(svBtn.dataset.sv, svBtn.dataset.v); return; }
      const cvBtn = e.target.closest('[data-cv]');
      if (cvBtn && cv) { popup?.remove(); cv.pick(cvBtn.dataset.cv, cvBtn.dataset.v).then(() => { refresh(); renderKey(); }); renderKey(); return; }
      const pvBtn = e.target.closest('[data-pv]');
      if (pvBtn && pv) { popup?.remove(); pv.pick(pvBtn.dataset.pv); renderKey(); return; }
      const viewBtn = e.target.closest('[data-view]');
      if (viewBtn && viewBtn.dataset.view !== view && views) {
        // Watershed-style tabs: the new tab's layers all ticked; Trace Water on only in its tab.
        view = viewBtn.dataset.view;
        enterView();
        flow?.setActive(viewDef().tool === 'flow');
        route?.setActive(viewDef().tool === 'route');
        water?.setActive(viewDef().tool === 'water');
        erosion?.setActive(viewDef().tool === 'erosion');
        coast?.setActive(viewDef().tool === 'coast');
        walkHeat?.setActive(viewDef().tool === 'walkheat');
        pm?.setTab(view);
        applyMute();
        popup?.remove(); refresh(); renderKey();
        fitView();
        return;
      }
      if (viewBtn && viewBtn.dataset.view !== view) {
        // Leaving a view puts its settings back to their defaults.
        if (view === 'streets' || view === 'traffic') sv?.reset();
        if (view === 'parcels') pv?.reset();
        if (view === 'dots' || view === 'parcels' || view === 'heat') data.layers.forEach((l, i) => { l.show = defaultShow[i]; });
        cv?.applyShow(); // Pools and Solar keeps its Show choice from tab to tab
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
    const links = (cfg.infoLinks || []).map((l) => `<p class="info-link"><a href="${esc(l.href)}">${esc(l.text)}</a></p>`).join('') // maps.json infoLinks
      + `<p class="info-link">Spotted something that looks off on this map? <a href="${esc(cfg.facebookUrl)}">Message me on Facebook</a>.</p>`; // on every map (build.mjs has the same line)
    document.getElementById('info-panel').innerHTML = `${richText(data.description || cfg.description)}${links}${updated ?`<p class="updated">Updated ${updated}</p>` : ''}`;

    // Leaderboard (`leaderboard` in maps.json, e.g. Wildlife's top contributors): the 10 people with the most features,
    // counted from a hidden field (`_by`), all time and every layer, whatever the filters show.
    const lb = cfg.leaderboard;
    const lbPanel = document.getElementById('leaders-panel');
    if (lb?.votes && votes && lbPanel) {
      // Votes mode (`"leaderboard": { "votes": true }`): the 10 places with the most votes, live from the vote counts.
      // Clicking a row opens that place's popup.
      const places = new Map();
      for (const l of data.layers) for (const f of l.features) if (votable(l, f.properties)) places.set(f.properties.id, [l, f]); // this season's places only
      const render = () => {
        // Ties share a rank (40, 40, 31 votes rank 1, 1, 3), and everyone ranked 10 or better is shown, so a tie at 10th can make 11 rows.
        const sorted = Object.entries(votes.counts).filter(([id, n]) => places.has(id) && n > 0)
          .sort((a, b) => b[1] - a[1] || places.get(a[0])[1].properties.name.localeCompare(places.get(b[0])[1].properties.name));
        const top = sorted.map(([id, n]) => [id, n, 1 + sorted.filter(([, m]) => m > n).length]).filter(([, , r]) => r <= 10);
        const most = top.length ? top[0][1] : 1;
        const total = Object.entries(votes.counts).filter(([id]) => places.has(id)).reduce((s, [, n]) => s + n, 0);
        lbPanel.innerHTML = `<div class="lb-head"><span class="key-head">${esc(lb.title || 'Leaderboard')}</span><span class="lb-sub">${season ? `${season.year} season${votes.open || votes.state !== 'ready' ? '' : ', final results'}` : 'This season'}</span></div>
${top.length ? `<ol class="lb">${top.map(([id, n, r]) => `<li class="lb-row${r <= 3 ? ` lb-${r}` : ''}"><span class="lb-rank">${r}</span><span class="lb-who"><button type="button" class="lb-place" data-id="${esc(id)}">${esc(places.get(id)[1].properties.name)}</button><span class="lb-bar" style="--w:${Math.max(4, Math.round((100 * n) / most))}%"></span></span><span class="lb-n">${n.toLocaleString('en-CA')}</span></li>`).join('')}</ol>` : ''}
<p class="lb-foot">${votes.state === 'loading' ? 'Loading the votes…' : votes.state === 'down' ? `${votes.open ? '' : 'Voting is closed. '}${window.countsDown(votes.open ? 'They' : 'The final results')}` : votes.open ? (total ? `${total.toLocaleString('en-CA')} ${total === 1 ? 'vote' : 'votes'} so far. Click a house on the map to vote for your favourite.` : 'No votes yet. Click a house on the map to vote for your favourite.') : `${total ? `${total.toLocaleString('en-CA')} ${total === 1 ? 'vote' : 'votes'} in ${season.year}. Thanks to everyone who voted! ` : ''}Voting opens again December 1.`}</p>`;
        votes.rank = new Map(top.map(([id, , r]) => [id, r])); // the same ranks on the map's pins
        rankPins();
      };
      lbPanel.addEventListener('click', (e) => {
        const btn = e.target.closest('.lb-place');
        if (!btn) return;
        const [l, f] = places.get(btn.dataset.id);
        const at = centerOf(f.geometry);
        if (narrow) show(null);
        map.jumpTo({ center: at, zoom: Math.max(map.getZoom(), 15) });
        showPopup(l, f, at);
      });
      votes.onChange = render;
      render();
    } else if (lb && lbPanel) {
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
    if (narrow) map.on('click', () => { if (!route?.active && !pm?.adding) show(null); }); // Add up keeps the key open for its totals // Navigation keeps its panel open: taps set points
    show(narrow && !(views && params.get('view') && view === params.get('view')) ? null : document.getElementById('map-key')); // desktop opens with the key showing; so does a link to a tab
  });
})();
