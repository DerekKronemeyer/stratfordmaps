// Address Lookup: type a Stratford address, see what applies to it. Address data comes from
// /static/data/lookup.json (made by fetch-lookup.mjs); people and phone numbers from window.LOOKUP_INFO (src/lookup.json).
(() => {
  const info = window.LOOKUP_INFO;
  const input = document.getElementById('address');
  const list = document.getElementById('address-list');
  const results = document.getElementById('results');
  const status = document.getElementById('lookup-status');

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const link = (src) => `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.label)}</a>`;

  // People write street endings both ways: "Keppoch Rd" should find "Keppoch Road".
  const SHORT = { rd: 'road', ln: 'lane', ct: 'court', crt: 'court', cres: 'crescent', blvd: 'boulevard', hts: 'heights', hwy: 'highway', wy: 'way', ave: 'avenue', av: 'avenue', st: 'street', dr: 'drive', pl: 'place', ter: 'terrace', terr: 'terrace', cl: 'close' };
  const words = (s) => s.toLowerCase().replace(/['’.,]/g, '').split(/[^a-z0-9]+/).filter(Boolean);

  let data, entries = [];
  const label = (a) => `${a.no} ${a.street}`;

  const load = fetch(document.body.dataset.lookup).then((r) => r.json()).then((d) => {
    data = d;
    entries = d.addresses.map((row) => {
      const a = Object.fromEntries(d.fields.map((f, i) => [f, row[i]]));
      a.street = d.streets[a.street];
      a.words = words(a.street);
      return a;
    });
  });

  // Every word typed has to start a word of the street name; a number has to match the start of the house number.
  const search = (q) => {
    const typed = words(q);
    const nums = typed.filter((w) => /^\d+$/.test(w));
    const text = typed.filter((w) => !/^\d+$/.test(w));
    if (!typed.length) return [];
    const hits = entries.filter((a) => nums.every((n) => String(a.no).startsWith(n))
      && text.every((t) => a.words.some((w) => w.startsWith(t) || w === SHORT[t])));
    const exact = (a) => (nums.length && String(a.no) === nums[0] ? 0 : 1);
    return hits.sort((x, y) => exact(x) - exact(y) || x.street.localeCompare(y.street) || x.no - y.no).slice(0, 8);
  };

  // ---------- Suggestions list ----------

  let shown = [], active = -1;
  const closeList = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const showList = () => {
    if (!shown.length) {
      list.innerHTML = input.value.trim() ? '<li class="none" role="option" aria-disabled="true">No Stratford address matches that. Try just the house number and street.</li>' : '';
      list.hidden = !input.value.trim();
    } else {
      list.innerHTML = shown.map((a, i) => `<li id="opt-${i}" role="option" aria-selected="${i === active}">${esc(label(a))}</li>`).join('');
      list.hidden = false;
    }
    input.setAttribute('aria-expanded', String(!list.hidden));
    if (active >= 0) input.setAttribute('aria-activedescendant', `opt-${active}`); else input.removeAttribute('aria-activedescendant');
  };

  input.addEventListener('input', async () => {
    await load;
    shown = search(input.value);
    active = shown.length ? 0 : -1;
    showList();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!shown.length) return;
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      showList();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown[active]) choose(shown[active]);
    } else if (e.key === 'Escape') closeList();
  });
  list.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the box while clicking
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[id]');
    if (li) choose(shown[Number(li.id.slice(4))]);
  });
  input.addEventListener('blur', closeList);

  // ---------- Results ----------

  const lower = (s) => s.replace(/\bof every Month\b/i, 'of every month');
  const card = (title, body, foot = '') => `<section class="result"><h2>${title}</h2>${body}${foot ? `<p class="src">${foot}</p>` : ''}</section>`;
  const row = (k, v) => `<div class="row"><dt>${k}</dt><dd>${v}</dd></div>`;

  const render = (a) => {
    const out = [];

    const c = data.collection[a.collection];
    out.push(card('Garbage and recycling', c
      ? `<dl>${row('Blue bag', `<strong>${esc(lower(c.bluebag))}</strong>`)}${row('Green and black carts', esc(c.cart))}</dl>`
      : '<p>No collection zone found for this address.</p>', `Collection zones from ${link(info.wasteSource)}.`));

    const ward = info.wards[data.wards[a.ward]];
    out.push(card('Town council', ward
      ? `<dl>${row('Ward', `<strong>Ward ${ward.number}, ${esc(ward.name)}</strong>`)}${row('Councillors', ward.councillors.map(esc).join('<br>'))}${row('Mayor', esc(info.mayor))}</dl>`
      : '<p>No ward found for this address.</p>', `Contact details at ${link(info.councilContact)}.`));

    const d = info.districts[data.districts[a.district]];
    out.push(card('Provincial (MLA)', d
      ? `<dl>${row('District', `<strong>${esc(d.name)}</strong>`)}${row('MLA', `${esc(d.mla)}<br><span class="muted">${esc(d.party)}</span>`)}</dl>`
      : '<p>No provincial district found for this address.</p>', link(info.mlaSource)));

    out.push(card('Federal (MP)', `<dl>${row('Riding', `<strong>${esc(info.riding.name)}</strong>`)}${row('MP', `${esc(info.riding.mp)}<br><span class="muted">${esc(info.riding.party)}</span>`)}</dl>`,
      `All of Stratford is in ${esc(info.riding.name)}. ${link(info.mpSource)}`));

    const zones = data.zones[a.zones] || [];
    const base = zones.filter((z) => z !== 'SS'), overlay = zones.includes('SS');
    out.push(card('Zoning', base.length
      ? `<p><strong>${base.map((z) => `${esc(info.zones[z] || z)} (${esc(z)})`).join(', ')}</strong></p>${overlay ? `<p>Also in the ${esc(info.zones.SS)}.</p>` : ''}${base.length > 1 ? '<p class="muted">This address sits on a zone boundary.</p>' : ''}`
      : '<p>No zone found for this address.</p>', `From the Town&rsquo;s May 2023 zoning map. The Town is working on a new zoning bylaw, so check with the Town before you plan anything. ${link(info.zoningSource)}`));

    // The house being in a flood area is the stronger warning; the lot only counts when the house is clear and at least 10% of the lot is in one.
    const flood = data.flood[a.flood];
    const kind = { coastal: 'from the sea in a 1-in-100-year storm by 2100, once sea-level rise is included', inland: 'from heavy rain or streams in a 1-in-100-year storm, in a future climate' };
    const area = (t) => (t === 'coastal' ? 'a coastal' : 'an inland');
    const floodText = !flood ? '<p>Not inside a flood area on the Town&rsquo;s flood map.</p>'
      : flood.types.map((t) => (flood.where === 'house'
        ? `<p><strong class="warn">The house is inside ${area(t)} flood area.</strong> The Town&rsquo;s flood map shows it could flood ${kind[t]}.</p>`
        : `<p><strong class="warn">Part of the property is in ${area(t)} flood area.</strong> The house is outside it, but at least 10% of the lot could flood ${kind[t]}.</p>`)).join('');
    out.push(card('Flood risk', floodText, 'The house is checked at its address point. This is the Town&rsquo;s planning map, not a guarantee either way.'));

    // Nearest bus stop, park and playground: filled in once the walking routes are worked out (nearby() below).
    const walkNote = 'Walking routes from the Walking map&rsquo;s Navigation, which prefers quiet streets, sidewalks and trails.';
    const finding = '<p class="muted">Finding the nearest by walking&hellip;</p>';
    out.push(card('Bus', `<div data-walk="bus">${finding}</div>`, walkNote));
    out.push(card('Parks', `<div data-walk="parks">${finding}</div>`, `${walkNote} <a href="/parks">Parks map</a>`));

    results.innerHTML = `<h2 class="result-title">${esc(label(a))}</h2><div class="results-grid">${out.join('')}</div>`;
    results.hidden = false;
    fillNearby(a);
  };

  // ---------- Nearest by walking (walkcore.js, the same routing as the Walking map's Navigation) ----------
  // Bus stops come from lookup.json, parks and playgrounds from the Parks map. A park is reached at one of its entrances
  // (the Parks map's Park Entrances within 30 m of it), or at its edge when it has none. The nearest, its distance and walking
  // time all come from Navigation with its usual settings, so they match the Walk there link.
  let walk = null;
  const llOf = ([lng, lat]) => ({ lng, lat });
  const walkReady = () => (walk ||= (async () => {
    const core = window.WalkCore(window.WALK_ROUTE); // the Walking map's Navigation settings (maps.json)
    const [, parksMap] = await Promise.all([core.load(), fetch('/static/data/parks.json').then((r) => r.json())]);
    const layer = (n) => parksMap.layers.find((l) => l.name === n)?.features || [];
    const nameOf = (f) => (f.properties.name || '').split('\n')[0].replace(/\s*\+\s*$/, '').trim();
    const place = (name, ll, extra = {}) => { const s = core.snap(ll); return s && s.d <= core.SNAP_MAX ? { name, ll, s, ...extra } : null; };
    const bus = data.busStops.map((b) => place(b.name, { lng: b.lon, lat: b.lat }, { routes: b.routes })).filter(Boolean);
    const playgrounds = layer('Playgrounds').filter(nameOf).map((f) => place(nameOf(f), llOf(f.geometry.coordinates))).filter(Boolean);
    // Park entrances and outlines in local metres, to match entrances to parks.
    const m = (ll) => core.toM([ll.lng, ll.lat]);
    const entrances = layer('Park Entrances').filter((f) => f.geometry.type === 'Point').map((f) => llOf(f.geometry.coordinates));
    const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
    const rings = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []).flatMap((p) => p.map((r) => r.map((c) => core.toM(c))));
    const near = (p, rs) => Math.min(...rs.flatMap((r) => r.slice(1).map((q, i) => segDist(p, r[i], q))));
    const parks = layer('Parks').filter(nameOf).flatMap((f) => {
      const rs = rings(f.geometry);
      let spots = entrances.filter((e) => near(m(e), rs) <= 30);
      if (!spots.length) { // no entrance: its outline, a spot at least every 30 m
        let last = null;
        for (const r of rs) for (const q of r) if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) >= 30) { spots.push(llOf(core.toLL(q))); last = q; }
      }
      return spots.map((ll) => place(nameOf(f), ll)).filter(Boolean);
    });
    return { core, bus, parks, playgrounds };
  })());

  // The nearest of a list (several spots can share a name: a park's entrances), and Navigation's route to it.
  async function nearest(w, s, list) {
    const { core } = w;
    const dist = core.reach(s, core.cost, core.attachCost);
    let best = null, bestCost = Infinity;
    for (const t of list) { const d = dist(t.s); if (d < bestCost) { bestCost = d; best = t; } }
    if (!best) return null;
    const legs = core.route(s, best.s, core.cost, core.attachCost);
    return legs && { ...best, m: core.length(legs), min: core.minutes(legs, await core.hills(core.legCoords(legs))) };
  }
  const walkLink = (a, t) => `/walking?view=navigation&from=${encodeURIComponent(label(a))}&to=${encodeURIComponent(`${t.name}@${t.ll.lat.toFixed(5)},${t.ll.lng.toFixed(5)}`)}`;
  let filling = 0;
  async function fillNearby(a) {
    const id = ++filling;
    const box = (k) => results.querySelector(`[data-walk="${k}"]`);
    let w;
    try { w = await walkReady(); } catch { w = null; }
    if (id !== filling) return;
    const s = w && w.core.snap({ lng: a.lon, lat: a.lat });
    if (!s) { box('bus').innerHTML = box('parks').innerHTML = '<p>Walking routes couldn&rsquo;t be loaded. Try again later.</p>'; return; }
    const canWalk = s.d <= w.core.SNAP_MAX; // Navigation's limit for a start point
    const show = (t) => `<strong>${esc(t.name)}</strong><br><span class="muted">${w.core.fmtLen(t.m)}, about ${w.core.fmtMin(t.min)} on foot</span>${canWalk ? `<br><a class="walk-link" href="${walkLink(a, t)}">Walk there</a>` : ''}`;
    const [stop, park, play] = await Promise.all([w.bus, w.parks, w.playgrounds].map((list) => nearest(w, s, list)));
    if (id !== filling) return;
    box('bus').innerHTML = stop
      ? `<dl>${row('Nearest stop', show(stop))}${stop.routes.length ? row('Routes', stop.routes.map(esc).join('<br>')) : ''}</dl>`
      : '<p>No bus stop found nearby.</p>';
    box('parks').innerHTML = park || play ? `<dl>${park ? row('Nearest park', show(park)) : ''}${play ? row('Nearest playground', show(play)) : ''}</dl>` : '<p>No park found nearby.</p>';
  }

  // Counts each lookup on the live site (see src/worker.js): just the address and whether it came from
  // the search box or a shared link. Picking the same address again in a row isn't counted twice.
  let lastLogged = '';
  const logLookup = (address, how) => {
    if (address === lastLogged || location.hostname !== 'www.stratfordmaps.ca') return;
    lastLogged = address;
    try { navigator.sendBeacon('/api/lookup', JSON.stringify({ address, how })); } catch { /* counting is optional */ }
  };

  const choose = (a, how = 'search') => {
    input.value = label(a);
    closeList();
    render(a);
    logLookup(label(a), how);
    const url = new URL(location.href);
    url.searchParams.set('address', label(a));
    history.replaceState(null, '', url);
  };

  // A shared link (?address=33 Sauls Pride Crescent) opens straight to that address.
  const start = new URLSearchParams(location.search).get('address');
  if (start) load.then(() => {
    const a = entries.find((e) => label(e).toLowerCase() === start.toLowerCase()) || search(start)[0];
    if (a) choose(a, 'link'); else { input.value = start; status.textContent = 'That address was not found.'; }
  });
})();
