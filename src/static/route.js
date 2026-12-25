// Navigation (Walking and Biking maps): tap a start and an end, get the best route under two preferences and the tick boxes.
// The network (walking routes + both edges of every road, each piece tagged busy / walking route / crossing / service /
// private / low tide) is built by jobs/walking_network/build.py into /static/data/walking-network.json. The routing itself is in walkcore.js.
// Biking (`mode: "bike"` in maps.json) uses jobs/biking_network/build.py's network and its own words (WORDS below).
// mapgl.js calls window.RouteTool(map, cfg.route) after the map loads; it mounts in the Navigation tab of the Map key.
window.RouteTool = function (map, opt) {
  const core = window.WalkCore(opt);
  const { BIKE, toM, toLL, SNAP_MAX, PREFS, TOGGLES, on, pref, level, kinds, broken, cost, plainCost, snap, slice, route, attachCost, hills, legCoords, minutes: walkMinutes, fmtLen, fmtMin } = core;
  let net = null;
  const load = async () => (net = await core.load());
  const EMPTY = { type: 'FeatureCollection', features: [] };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------- Map layers ----------
  const COLORS = { path: '#4fc77a', road: '#f2c94c', busy: '#f2994a', broken: '#eb5757', highway: '#eb5757' };
  function ensureLayers() {
    if (map.getSource('route')) return;
    map.addSource('route', { type: 'geojson', data: EMPTY });
    map.addSource('route-taps', { type: 'geojson', data: EMPTY });
    const W = (a, b) => ['interpolate', ['linear'], ['zoom'], 12, a, 18, b];
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#111', 'line-width': W(6, 14), 'line-opacity': 0.75 } });
    map.addLayer({ id: 'route-broken', type: 'line', source: 'route', filter: ['==', ['get', 'broken'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLORS.broken, 'line-width': W(10, 22), 'line-opacity': 0.55, 'line-blur': 2 } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'kind'], 'highway', COLORS.highway, 'busy', COLORS.busy, 'road', COLORS.road, COLORS.path], 'line-width': W(3.5, 9) } });
    map.addLayer({ id: 'route-taps', type: 'line', source: 'route-taps', paint: { 'line-color': '#fff', 'line-width': 2, 'line-dasharray': [1, 1.5], 'line-opacity': 0.8 } });
  }
  const setData = (id, d) => map.getSource(id)?.setData(d);

  // ---------- Addresses (the Address Lookup's list, loaded on first use) ----------
  const SHORT = { rd: 'road', ln: 'lane', ct: 'court', crt: 'court', cres: 'crescent', blvd: 'boulevard', hts: 'heights', hwy: 'highway', wy: 'way', ave: 'avenue', av: 'avenue', st: 'street', dr: 'drive', pl: 'place', ter: 'terrace', terr: 'terrace', cl: 'close' };
  const words = (t) => t.toLowerCase().replace(/['’.,]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  let addrs = null, addrLoad = null;
  const loadAddrs = () => (addrLoad ||= fetch(opt.addresses).then((r) => r.json()).then((d) => {
    const at = (f) => d.fields.indexOf(f);
    addrs = d.addresses.map((row) => { const street = d.streets[row[at('street')]]; return { label: `${row[at('no')]} ${street}`, no: row[at('no')], words: words(street), lngLat: { lng: row[at('lon')], lat: row[at('lat')] } }; });
    return addrs;
  }));
  // Every word typed has to start a word of the street name; a number has to match the start of the house number.
  function findAddrs(q) {
    const typed = words(q), nums = typed.filter((w) => /^\d+$/.test(w)), text = typed.filter((w) => !/^\d+$/.test(w));
    if (!typed.length || !addrs) return [];
    const hits = addrs.filter((a) => nums.every((n) => String(a.no).startsWith(n)) && text.every((t) => a.words.some((w) => w.startsWith(t) || w === SHORT[t])));
    const exact = (a) => (nums.length && String(a.no) === nums[0] ? 0 : 1);
    return hits.sort((x, y) => exact(x) - exact(y) || x.label.localeCompare(y.label, undefined, { numeric: true })).slice(0, 8);
  }

  function profileSvg(pr) {
    const W = 300, H = 46, xs = pr.map((p) => p[0]), zs = pr.map((p) => p[1]);
    const x1 = Math.max(...xs) || 1, z0 = Math.min(...zs), z1 = Math.max(z0 + 10, Math.max(...zs)); // at least 10 m tall, so gentle routes look gentle
    const pt = ([x, z]) => `${((x / x1) * W).toFixed(1)},${(H - 2 - ((z - z0) / (z1 - z0)) * (H - 6)).toFixed(1)}`;
    const line = pr.map(pt).join(' ');
    return `<svg class="route-profile" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Elevation along the route, ${Math.round(Math.min(...zs))} to ${Math.round(Math.max(...zs))} m">
      <polygon points="0,${H} ${line} ${W},${H}" fill="rgba(108,197,143,.18)"/><polyline points="${line}" fill="none" stroke="#a3a8b0" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>
      <div class="route-profile-labels"><span>${Math.round(Math.min(...zs))} m</span><span>Elevation</span><span>${Math.round(Math.max(...zs))} m</span></div>`;
  }

  // ---------- Panel ----------
  const panel = document.createElement('div');
  panel.className = 'route-panel';
  const pin = (which) => `<span class="route-dot route-dot--${which}">${which.toUpperCase()}</span>`;
  panel.innerHTML = `<div class="route-points">
      <div class="route-field">${pin('a')}<input type="text" data-field="a" role="combobox" aria-autocomplete="list" placeholder="Start: tap the map or type an address" autocomplete="off" spellcheck="false" aria-label="Start address">
        <button type="button" class="route-icon-btn" data-route-locate title="Start from my location" aria-label="Start from my location"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/></svg></button></div>
      <ul class="route-suggest" data-list="a" role="listbox" hidden></ul>
      <div class="route-field">${pin('b')}<input type="text" data-field="b" role="combobox" aria-autocomplete="list" placeholder="End: tap the map or type an address" autocomplete="off" spellcheck="false" aria-label="End address"></div>
      <ul class="route-suggest" data-list="b" role="listbox" hidden></ul>
      <div class="route-actions" hidden><button type="button" class="reset-btn" data-route-swap>Swap</button><button type="button" class="reset-btn" data-route-clear>Clear</button><button type="button" class="reset-btn" data-route-share>Share</button><span class="route-flash" aria-live="polite"></span><button type="button" class="start-btn" data-route-start disabled>Start</button></div>
    </div><div class="filters route-prefs"></div><div class="route-result" aria-live="polite"></div>`;
  const $ = (sel) => panel.querySelector(sel);
  const input = { a: $('[data-field="a"]'), b: $('[data-field="b"]') };
  const lists = { a: $('[data-list="a"]'), b: $('[data-list="b"]') };
  const pts = { a: null, b: null }; // {lngLat, marker, label}
  let result = null, message = '', hill = null, solving = 0, locked = false, routeCoords = [];
  const WORDS = BIKE
    ? { busy: 'on a busy street', infra: 'off the bike routes', path: 'Bike routes', road: 'Quiet streets', onBusy: 'On busy streets', by: 'by bike', share: 'Biking', far: 'street or bike route',
      apart: 'Those two spots aren’t connected by any street or bike route.' }
    : { busy: 'on or beside a busy street', infra: 'with no sidewalk or trail', path: 'Sidewalks and trails', road: 'Quiet streets, no sidewalk', onBusy: 'On or beside busy streets', by: 'on foot', share: 'Walking', far: 'street or trail',
      apart: 'Those two spots aren’t connected by any walking route or road.' };

  function summary(r) {
    const by = { path: 0, road: 0, busy: 0, highway: 0 };
    let total = 0;
    const ks = kinds(r.legs);
    r.legs.forEach((l, i) => { by[ks[i]] += l.len; total += l.len; });
    // Rule-breaking stretches, merged by rule and name ("420 m on Kinlock Road"). Road crossings are counted, not
    // measured: back-to-back crossing pieces are one crossing ("2 crossings of a busy street with no crosswalk").
    const groups = new Map(), crossings = { busy: 0 };
    let run = null;
    for (const l of r.legs) {
      const rules = broken(l.e);
      if (l.e.flags & net.F.cross) { run ||= new Set(); for (const rule of rules) run.add(rule); continue; }
      if (run) { if (run.has('busy')) crossings.busy++; run = null; }
      for (const rule of rules) {
        const key = `${rule}|${l.e.name}`;
        groups.set(key, { rule, name: l.e.name, len: (groups.get(key)?.len || 0) + l.len });
      }
    }
    if (run) { if (run.has('busy')) crossings.busy++; }
    if (!BIKE && level('busy') === 'only') for (const c of [r.legs.from, r.legs.to]) if (c?.across) crossings.busy++; // crossing at the destination
    const list = [...groups.values()].filter((g) => g.len >= 5).sort((a, b) => b.len - a.len)
      .map((g) => g.rule === 'highway' ? `${fmtLen(g.len)} on the ${esc(g.name)}` : `${fmtLen(g.len)} ${WORDS[g.rule]}${g.name ? ` (${esc(g.name)})` : ''}`);
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    if (crossings.busy) list.push(`${plural(crossings.busy, 'crossing', 'crossings')} of a busy street with no crosswalk`);
    return { by, total, fails: list, highway: [...groups.values()].some((g) => g.rule === 'highway' && g.len >= 5) };
  }

  function render() {
    $('.route-prefs').innerHTML = PREFS.map((p) => `<div class="seg-row"><span>${p.label}</span><div class="seg" role="group" aria-label="${p.label}">${p.choices.map(([v, label]) => `<button type="button" data-pref="${p.key}" data-v="${v}" aria-pressed="${pref[p.key] === v}">${label}</button>`).join('')}</div></div>`).join('')
      + `<div class="route-checks">${TOGGLES.map((t) => `<label><input type="checkbox" data-toggle="${t.key}"${on[t.key] ? ' checked' : ''}> ${t.label}</label>`).join('')}</div>`;
    for (const w of ['a', 'b']) if (document.activeElement !== input[w]) input[w].value = pts[w]?.label || '';
    $('.route-actions').hidden = !pts.a && !pts.b;
    // Start locks the trip in; while locked the settings and points can't change, and the button unlocks it (Edit).
    const go = $('[data-route-start]');
    go.disabled = !locked && !(result && !message);
    go.textContent = locked ? 'Edit' : 'Start';
    for (const el of panel.querySelectorAll('[data-pref], [data-toggle], [data-route-swap], [data-route-clear], [data-route-locate], .route-field input')) el.disabled = locked;
    const s = result && summary(result);
    let res = '';
    if (message) res = `<p class="route-msg">${esc(message)}</p>`;
    else if (s) {
      const bar = ['path', 'road', 'busy', 'highway'].filter((k) => s.by[k] >= 5).map((k) => `<span style="flex:${s.by[k]};background:${COLORS[k]}"></span>`).join('');
      const rows = [['path', WORDS.path], ['road', WORDS.road], ['busy', WORDS.onBusy], ['highway', 'On the highway']].filter(([k]) => s.by[k] >= 5) // hide slivers
        .map(([k, label]) => `<div class="route-row"><span class="swatch-line" style="--c:${COLORS[k]}"></span><span>${label}</span><span class="route-num">${fmtLen(s.by[k])}</span></div>`).join('');
      const detour = result.shortest && result.shortest < s.total - 20 ? s.total - result.shortest : 0;
      const tide = result.legs.some((l) => l.e.flags & net.F.lowtide) ? '<p class="route-note">This route uses the low-tide hike along the shore, check the tide before you go.</p>' : '';
      const extra = tide + (detour ? `<p class="route-note">${fmtLen(detour)} longer than the shortest way${s.fails.length || (BIKE && PREFS.every((p) => pref[p.key] === 'any')) ? '' : ', to follow your choices'}.</p>` : '');
      const fail = s.fails.length ? `<div class="route-fail"><p>${s.highway ? '<strong>The only way there uses the highway.</strong> This route, with the problem parts in red, needs:' : '<strong>No route follows all your choices.</strong> The closest one, shown in red, needs:'}</p><ul>${s.fails.map((t) => `<li>${t}</li>`).join('')}</ul></div>` : '';
      const minutes = walkMinutes(result.legs, hill);
      const climb = hill ? `<span class="route-climb" title="Climb and descent along the route">↑ ${hill.up} m ↓ ${hill.down} m</span>` : '';
      res = `${fail}<div class="route-total"><strong>${fmtLen(s.total)}</strong><span>about ${fmtMin(minutes)} ${WORDS.by}</span>${climb}</div><div class="route-bar">${bar}</div>${hill ? profileSvg(hill.profile) : ''}${rows}${extra}`;
    }
    $('.route-result').innerHTML = res;
  }

  function marker(which, lngLat) {
    const el = document.createElement('div');
    el.className = `route-pin route-pin--${which}`;
    el.textContent = which.toUpperCase();
    const m = new maplibregl.Marker({ element: el, draggable: true, anchor: 'center' }).setLngLat(lngLat).addTo(map);
    m.on('dragend', () => { pts[which].lngLat = m.getLngLat(); pts[which].label = 'Point on the map'; pts[which].named = false; solve(); });
    return m;
  }
  // named: a place that isn't an address (the Address Lookup's Walk there: "Bunbury Park@46.2,-63.1"), kept with its spot in links
  function place(which, lngLat, label, named = false) {
    if (pts[which]) { pts[which].marker.setLngLat(lngLat); Object.assign(pts[which], { lngLat, label, named }); }
    else pts[which] = { lngLat, label, named, marker: marker(which, lngLat) };
  }

  async function solve() {
    const id = ++solving;
    await load();
    ensureLayers();
    message = ''; result = null; hill = null;
    setData('route', EMPTY); setData('route-taps', EMPTY);
    syncUrl();
    if (!pts.a || !pts.b) return render();
    const s = snap(pts.a.lngLat), t = snap(pts.b.lngLat);
    if (!s || s.d > SNAP_MAX || !t || t.d > SNAP_MAX) { message = 'That spot is too far from any path or road. Navigation only covers Stratford, so tap closer to a ' + WORDS.far + '.'; return render(); }
    const legs = route(s, t, cost, attachCost);
    if (!legs) { message = WORDS.apart; return render(); }
    const short = route(s, t, plainCost);
    result = { legs, shortest: short ? short.reduce((a, l) => a + l.len, 0) : null };
    const ks = kinds(legs);
    const feats = legs.map((l, i) => ({ type: 'Feature', properties: { kind: ks[i], broken: ks[i] !== 'highway' && broken(l.e).length > 0 }, geometry: { type: 'LineString', coordinates: slice(l.e, l.f0, l.f1).map(toLL) } }));
    setData('route', { type: 'FeatureCollection', features: feats });
    routeCoords = feats.flatMap((f) => f.geometry.coordinates);
    // Dashed lines from each tap to where the route starts/ends, when the tap is off the network
    const taps = [legs.from, legs.to].filter((x) => x && x.d > 3).map((x) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [toLL(x.tap), toLL(x.q)] } }));
    setData('route-taps', { type: 'FeatureCollection', features: taps });
    render();
    const h = await hills(legCoords(legs));
    if (id === solving && h) { hill = h; render(); }
  }

  function clear() {
    for (const w of ['a', 'b']) { pts[w]?.marker.remove(); pts[w] = null; input[w].value = ''; }
    result = null; message = ''; hill = null;
    setData('route', EMPTY); setData('route-taps', EMPTY);
    syncUrl();
    render();
  }

  // ---------- Share links: /walking?view=navigation&from=12+Keppoch+Road&to=46.22140,-63.08900&busy=never ----------
  const asParam = (p) => (p.named ? `${p.label}@${p.lngLat.lat.toFixed(5)},${p.lngLat.lng.toFixed(5)}` : p.label && p.label !== 'Point on the map' && p.label !== 'My location' ? p.label : `${p.lngLat.lat.toFixed(5)},${p.lngLat.lng.toFixed(5)}`);
  function linkUrl() {
    const u = new URL(location.href);
    for (const k of ['view', 'from', 'to', ...PREFS.map((p) => p.key), ...TOGGLES.map((t) => t.key)]) u.searchParams.delete(k);
    if (tool.active) {
      u.searchParams.set('view', opt.viewKey || 'navigation');
      if (pts.a) u.searchParams.set('from', asParam(pts.a));
      if (pts.b) u.searchParams.set('to', asParam(pts.b));
      for (const p of PREFS) if (pref[p.key] !== p.def) u.searchParams.set(p.key, pref[p.key]);
      for (const t of TOGGLES) if (on[t.key] !== !!t.def) u.searchParams.set(t.key, on[t.key] ? '1' : '0');
    }
    return u;
  }
  const syncUrl = () => history.replaceState(history.state, '', linkUrl());
  async function fromParam(v) { // "46.22140,-63.08900", "Bunbury Park@46.22140,-63.08900" or an address
    const m = /^\s*(?:(.*?)\s*@\s*)?(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v || '');
    if (m) return { lngLat: { lat: +m[2], lng: +m[3] }, label: m[1] || 'Point on the map', named: !!m[1] };
    if (!v) return null;
    await loadAddrs();
    const hit = findAddrs(v).find((a) => a.label.toLowerCase() === v.trim().toLowerCase()) || findAddrs(v)[0];
    return hit ? { lngLat: hit.lngLat, label: hit.label } : null;
  }
  async function readLink() {
    const q = new URLSearchParams(location.search);
    for (const p of PREFS) if (p.choices.some(([v]) => v === q.get(p.key))) pref[p.key] = q.get(p.key);
    for (const t of TOGGLES) on[t.key] = q.has(t.key) ? q.get(t.key) === '1' : !!t.def;
    const [a, b] = await Promise.all([fromParam(q.get('from')), fromParam(q.get('to'))]);
    if (a) place('a', a.lngLat, a.label, a.named);
    if (b) place('b', b.lngLat, b.label, b.named);
    if (a && b) map.fitBounds([[Math.min(a.lngLat.lng, b.lngLat.lng), Math.min(a.lngLat.lat, b.lngLat.lat)], [Math.max(a.lngLat.lng, b.lngLat.lng), Math.max(a.lngLat.lat, b.lngLat.lat)]], fitPad());
    solve();
  }
  // Room for the panel when fitting the route: beside it on desktop, above it on phones (bottom sheet).
  const fitPad = () => ({ padding: window.innerWidth < 700 ? { top: 70, bottom: Math.round(window.innerHeight * 0.58), left: 40, right: 60 } : { top: 80, bottom: 60, left: 400, right: 60 }, maxZoom: 16 });
  let flashTimer;
  const flash = (t) => { const el = $('.route-flash'); el.textContent = t; clearTimeout(flashTimer); flashTimer = setTimeout(() => { el.textContent = ''; }, 2500); };
  async function share() {
    const url = linkUrl().toString();
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ title: `${WORDS.share} directions in Stratford`, url }); } catch { /* closed */ } return; }
    try { await navigator.clipboard.writeText(url); flash('Link copied'); } catch { prompt('Copy this link:', url); }
  }

  // ---------- Panel events ----------
  let shown = { a: [], b: [] }, active = { a: -1, b: -1 }; // suggestions, and the one picked with the arrow keys
  function drawList(w) {
    const typed = input[w].value.trim();
    lists[w].innerHTML = shown[w].length ? shown[w].map((a, i) => `<li role="option" id="route-${w}-opt-${i}" data-pick="${i}" aria-selected="${i === active[w]}">${esc(a.label)}</li>`).join('')
      : typed ? '<li class="none">No Stratford address matches that. Try the house number and street.</li>' : '';
    lists[w].hidden = !typed;
    if (active[w] >= 0) { input[w].setAttribute('aria-activedescendant', `route-${w}-opt-${active[w]}`); lists[w].children[active[w]]?.scrollIntoView({ block: 'nearest' }); }
    else input[w].removeAttribute('aria-activedescendant');
  }
  async function suggest(w) {
    await loadAddrs();
    shown[w] = findAddrs(input[w].value);
    active[w] = -1;
    drawList(w);
  }
  function pick(w, a) {
    lists[w].hidden = true;
    place(w, a.lngLat, a.label);
    input[w].value = a.label;
    input[w].blur();
    if (!pts.a || !pts.b) map.easeTo({ center: a.lngLat, zoom: Math.max(map.getZoom(), 15) });
    else map.fitBounds([[Math.min(pts.a.lngLat.lng, pts.b.lngLat.lng), Math.min(pts.a.lngLat.lat, pts.b.lngLat.lat)], [Math.max(pts.a.lngLat.lng, pts.b.lngLat.lng), Math.max(pts.a.lngLat.lat, pts.b.lngLat.lat)]], fitPad());
    solve();
  }
  for (const w of ['a', 'b']) {
    input[w].addEventListener('input', () => suggest(w));
    input[w].addEventListener('focus', () => { loadAddrs(); if (input[w].value && pts[w] && input[w].value === pts[w].label && !/^\d/.test(pts[w].label)) input[w].select(); });
    input[w].addEventListener('keydown', (e) => {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown[w].length && !lists[w].hidden) { // move through the list, wrapping at the ends
        e.preventDefault();
        const n = shown[w].length;
        active[w] = e.key === 'ArrowDown' ? (active[w] + 1) % n : (active[w] <= 0 ? n - 1 : active[w] - 1);
        drawList(w);
      }
      if (e.key === 'Enter' && shown[w].length) { e.preventDefault(); pick(w, shown[w][Math.max(0, active[w])]); } // Enter takes the highlighted one, else the first
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!lists[w].hidden && shown[w].length) { lists[w].hidden = true; input[w].value = pts[w]?.label || ''; return; } // first Escape closes the suggestions
        input[w].blur(); if (locked) lock(false); clear(); // otherwise it clears the trip, like Clear
      }
    });
    input[w].addEventListener('blur', () => setTimeout(() => { lists[w].hidden = true; if (!input[w].value.trim() && pts[w]) input[w].value = pts[w].label; }, 150));
    lists[w].addEventListener('mousedown', (e) => { const li = e.target.closest('[data-pick]'); if (li) { e.preventDefault(); pick(w, shown[w][+li.dataset.pick]); } });
  }
  panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pref]');
    if (b) { pref[b.dataset.pref] = b.dataset.v; return solve(); }
    const tg = e.target.closest('[data-toggle]');
    if (tg) { on[tg.dataset.toggle] = tg.checked; return solve(); }
    if (e.target.closest('[data-route-clear]')) return clear();
    if (e.target.closest('[data-route-share]')) return share();
    if (e.target.closest('[data-route-start]')) return lock(!locked);
    if (e.target.closest('[data-route-swap]')) {
      const a = pts.a, bb = pts.b;
      for (const w of ['a', 'b']) pts[w]?.marker.remove();
      pts.a = pts.b = null;
      if (bb) place('a', bb.lngLat, bb.label, bb.named);
      if (a) place('b', a.lngLat, a.label, a.named);
      return solve();
    }
    if (e.target.closest('[data-route-locate]')) {
      if (!navigator.geolocation) { message = 'Your browser can’t share its location.'; return render(); }
      flash('Finding you…');
      navigator.geolocation.getCurrentPosition(
        (p) => { flash(''); const ll = { lng: p.coords.longitude, lat: p.coords.latitude }; place('a', ll, 'My location'); map.easeTo({ center: ll, zoom: Math.max(map.getZoom(), 15) }); solve(); },
        () => { flash(''); message = 'Your location isn’t available. Check that location is allowed for this site, or tap the map instead.'; render(); },
        { enableHighAccuracy: true, timeout: 15000 });
    }
  });
  // ---------- Start: lock the trip in for walking it ----------
  const strip = document.createElement('div');
  strip.className = 'route-strip';
  strip.hidden = true;
  map.getContainer().append(strip);
  function routeBounds() {
    const cs = [...routeCoords];
    for (const w of ['a', 'b']) if (pts[w]) cs.push([pts[w].lngLat.lng, pts[w].lngLat.lat]);
    return cs.reduce(([[w, s2], [e, n]], [x, y]) => [[Math.min(w, x), Math.min(s2, y)], [Math.max(e, x), Math.max(n, y)]], [[180, 90], [-180, -90]]);
  }
  function lock(on) {
    locked = on;
    for (const w of ['a', 'b']) pts[w]?.marker.setDraggable(!on);
    map.getCanvas().style.cursor = on ? '' : 'crosshair';
    if (on) {
      const s0 = summary(result);
      const minutes = walkMinutes(result.legs, hill);
      strip.innerHTML = `<span><strong>${fmtLen(s0.total)}</strong> about ${fmtMin(minutes)} ${WORDS.by}</span><button type="button" data-route-edit>Edit</button>`;
      tool.onLock?.(); // closes the Map key
      map.fitBounds(routeBounds(), { padding: { top: 70, bottom: 110, left: 40, right: 70 }, maxZoom: 17 }); // bottom: room for the summary strip
      tool.geolocate?.trigger(); // the blue dot, so the trip can be walked with the map
    } else tool.onUnlock?.(); // reopens the Map key
    strip.hidden = !on;
    render();
  }
  strip.addEventListener('click', (e) => { if (e.target.closest('[data-route-edit]')) lock(false); });
  // Escape clears the trip, like the Clear button (Derek 2026-11-25). The address boxes handle their own Escape (above).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !tool.active || e.target.closest?.('.route-field input')) return;
    if (locked) lock(false);
    clear();
  });
  map.on('click', (e) => {
    if (!tool.active || locked) return; // a locked trip ignores taps
    place(pts.a ? 'b' : 'a', e.lngLat, 'Point on the map'); // with both set, a tap moves the end
    solve();
  });
  map.on('mousemove', () => { if (tool.active && !locked) map.getCanvas().style.cursor = 'crosshair'; });

  let first = true;
  function setActive(on) {
    tool.active = on;
    map.getCanvas().style.cursor = on ? 'crosshair' : '';
    if (on) {
      load();
      render();
      if (first && new URLSearchParams(location.search).get('view') === (opt.viewKey || 'navigation')) readLink();
      else syncUrl();
    } else { if (locked) { locked = false; strip.hidden = true; } clear(); } // leaving the tab clears the route (and its part of the address)
    first = false;
  }
  const tool = { active: false, setActive, pref, mount: (el) => { if (el) { render(); el.append(panel); } } };
  render();
  return tool;
};
