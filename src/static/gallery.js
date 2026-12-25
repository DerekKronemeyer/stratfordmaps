// Gallery page for maps with `"gallery": true` in maps.json (e.g. /christmas-lights/gallery): every place's photo in a grid,
// sortable by street, newest, nearest or most votes, with a vote button on each. Clicking a photo opens it full screen;
// the arrows (or arrow keys, or a swipe) step through every photo in the current order.
// Votes work like the map's popups (same /api/vote, a second per vote): each place can get one vote per page load,
// so you can vote for several favourites. Seasonal maps show only this season's layer (last season's off-season).
(() => {
  const cfg = window.GALLERY_CONFIG;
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
  const grid = document.getElementById('gallery-grid'), status = document.getElementById('gallery-status'), seg = document.getElementById('gallery-sort');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const season = cfg.season ? { ...window.SEASON, layer: cfg.season.layer.replace('{year}', window.SEASON.year) } : null;
  const open = !season || season.open;
  const counts = {}, voted = new Set(), sending = new Set();
  let note = ''; // the line above the grid when there's nothing else to say there: voting closed, or the counts didn't load
  let places = [], sort = 'newest', here = null, rank = new Map();

  // "7 Jane Crescent" -> street "Jane Crescent", number 7 (a letter like 12A sorts after 12).
  const parts = (name) => { const m = /^(\d+)\s*([A-Za-z]?)\s+(.+)$/.exec(name) || []; return { street: m[3] || name, no: Number(m[1]) || 0, letter: m[2] || '' }; };
  const photosOf = (p) => [...String(p.description || '').matchAll(/\{\{\s*(\/[^}\s|]+\.(?:jpe?g|png|webp))/gi)].map((m) => m[1]);
  const metres = (a, b) => { // straight-line distance between two [lng, lat]
    const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371e3 * Math.asin(Math.sqrt(h));
  };
  const away = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m away` : `${(m / 1000).toFixed(1)} km away`);
  // The grid's small copy of a photo (photos/<map>/thumbs/<file>), when the build found one; else the photo itself.
  const thumbs = new Set(cfg.thumbs || []);
  const thumbOf = (src) => { const file = src.slice(src.lastIndexOf('/') + 1); return thumbs.has(file) ? `${src.slice(0, src.lastIndexOf('/'))}/thumbs/${file}` : src; };
  const voteWords = (n) => `${n.toLocaleString('en-CA')} ${n === 1 ? 'vote' : 'votes'}`;

  const SORTS = {
    street: (a, b) => a.street.localeCompare(b.street) || a.no - b.no || a.letter.localeCompare(b.letter),
    newest: (a, b) => b.added - a.added, // the map's layer lists places in the order they were added
    nearest: (a, b) => metres(here, a.at) - metres(here, b.at),
    votes: (a, b) => (counts[b.id] || 0) - (counts[a.id] || 0) || SORTS.street(a, b),
  };
  const sorted = () => [...places].sort(SORTS[sort]);

  // The same ranks as the map's leaderboard and pins: ties share a rank, top 10 only.
  const ranks = () => {
    const n = places.map((p) => counts[p.id] || 0).filter(Boolean);
    rank = new Map(places.filter((p) => counts[p.id]).map((p) => [p.id, 1 + n.filter((m) => m > counts[p.id]).length]).filter(([, r]) => r <= 10));
  };

  // ---------- Votes ----------
  const voteRow = (id) => {
    if (!open) {
      const n = counts[id] || 0;
      return n ? `<div class="vote-row"><span class="vote-closed">${voteWords(n)}</span></div>` : ''; // the line above the grid says voting is closed
    }
    const mine = voted.has(id), busy = sending.has(id);
    return `<div class="vote-row"><button type="button" class="vote-btn${mine ? ' done' : ''}${busy ? ' sending' : ''}" data-vote="${esc(id)}"${mine ? ' disabled' : ''}><span class="vote-fill"></span><span class="vote-text">${mine ? '♥ Voted' : busy ? 'Sending…' : '♡ Vote'}</span></button><span class="vote-count">${voteWords(counts[id] || 0)}</span></div>`;
  };
  // Redraws a place's vote row wherever it shows (its card and the full-screen view).
  const updateVotes = (id) => { for (const el of document.querySelectorAll(`[data-votes="${CSS.escape(id)}"]`)) el.innerHTML = voteRow(id); };
  const sendVote = async (btn) => {
    const id = btn.dataset.vote;
    if (voted.has(id) || sending.has(id)) return;
    sending.add(id);
    for (const b of document.querySelectorAll(`[data-vote="${CSS.escape(id)}"]`)) { b.classList.add('sending'); b.querySelector('.vote-text').textContent = 'Sending…'; } // the fill runs over the second
    let error = null;
    try {
      const [res] = await Promise.all([
        fetch('/api/vote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ map: cfg.map, feature: id }) }),
        new Promise((r) => setTimeout(r, 1000)),
      ]);
      if (!res.ok) throw Object.assign(new Error('vote'), { status: res.status });
      counts[id] = (await res.json()).count;
      keepSeen(cfg.map, id, counts[id]);
      voted.add(id);
      ranks();
    } catch (err) { error = err; }
    sending.delete(id);
    updateVotes(id);
    for (const card of grid.querySelectorAll('[data-rank-for]')) { const r = rank.get(card.dataset.rankFor); card.textContent = r ? `#${r}` : ''; card.hidden = !r; }
    if (error) {
      // 403: voting closed while the page was open (the Worker decides); 429: Cloudflare's limit on rapid-fire votes.
      for (const b of document.querySelectorAll(`[data-vote="${CSS.escape(id)}"]`)) {
        b.querySelector('.vote-text').textContent = error.status === 403 ? 'Voting has closed' : error.status === 429 ? 'Wait a moment' : 'Try again';
        if (error.status === 403) b.disabled = true;
      }
    }
  };
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-vote]'); if (b && !b.disabled) sendVote(b); });

  // ---------- Grid ----------
  const render = () => {
    const list = sorted();
    grid.innerHTML = list.map((p) => {
      const r = rank.get(p.id);
      return `<article class="gal-card">
  <button type="button" class="gal-photo" data-open="${esc(p.id)}" aria-label="Open the photo of ${esc(p.name)}">${p.photos.length ? `<img src="${esc(thumbOf(p.photos[0]))}" alt="" loading="lazy" decoding="async">` : '<span class="gal-none">No photo yet</span>'}${p.photos.length > 1 ? `<span class="gal-more">${p.photos.length} photos</span>` : ''}<span class="gal-rank" data-rank-for="${esc(p.id)}"${r ? '' : ' hidden'}>${r ? `#${r}` : ''}</span></button>
  <div class="gal-body">
    <h2><a href="${esc(cfg.mapUrl)}?feature=${encodeURIComponent(p.id)}" title="Show on the map">${esc(p.name)}</a></h2>
${here && sort === 'nearest' ? `    <p class="gal-away">${away(metres(here, p.at))}</p>
` : ''}    <div class="vote" data-votes="${esc(p.id)}">${voteRow(p.id)}</div>
  </div>
</article>`;
    }).join('');
    grid.setAttribute('aria-busy', 'false');
  };
  const setSort = (next) => {
    sort = next;
    for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.sort === sort));
    const q = new URLSearchParams(location.search);
    if (sort === 'newest' || sort === 'nearest') q.delete('sort'); else q.set('sort', sort); // nearest asks for your location, so a link never opens on it
    history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}`);
    render();
  };
  // Nearest asks the browser for your location (only when picked); the list stays as it is until it arrives.
  const near = seg.querySelector('[data-sort="nearest"]');
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sort]');
    if (!b || b.dataset.sort === sort) return;
    if (b.dataset.sort !== 'nearest') { status.textContent = note; return setSort(b.dataset.sort); }
    if (here) return setSort('nearest');
    if (!navigator.geolocation) { status.textContent = 'Your browser can’t share your location.'; return; }
    status.textContent = 'Finding where you are…';
    near.disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => { here = [pos.coords.longitude, pos.coords.latitude]; status.textContent = note; near.disabled = false; setSort('nearest'); },
      () => { status.textContent = 'Couldn’t get your location. Check that this site is allowed to see it.'; near.disabled = false; },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 },
    );
  });

  // ---------- Full-screen view ----------
  // Two stacked photos cross-fade: the next one loads into the hidden one, then they swap. Play steps on every 5 seconds,
  // looping, and an arrow press restarts the 5 seconds.
  const viewer = document.getElementById('gallery-viewer');
  const pics = [...viewer.querySelectorAll('.gv-pic')], caption = viewer.querySelector('.gv-caption'), play = viewer.querySelector('.gv-play');
  const SLIDE_MS = 5000;
  let shots = [], at = 0, lastFocus = null, playing = false, timer = null, token = 0;
  const schedule = () => { clearTimeout(timer); if (playing && !viewer.hidden) timer = setTimeout(() => step(1), SLIDE_MS); };
  const setPlaying = (on) => {
    playing = on;
    play.setAttribute('aria-pressed', String(on));
    play.setAttribute('aria-label', on ? 'Stop slideshow' : 'Play slideshow');
    play.title = play.getAttribute('aria-label');
    schedule();
  };
  const show = async (fade = true) => {
    const mine = ++token, { p, src, i } = shots[at];
    const front = pics.find((x) => x.classList.contains('on')), back = pics.find((x) => x !== front);
    back.src = src;
    back.alt = `Christmas lights at ${p.name}`;
    try { await back.decode(); } catch { /* shows whatever arrived */ }
    if (mine !== token) return; // a later step has taken over
    viewer.classList.toggle('gv-instant', !fade);
    back.classList.add('on');
    front?.classList.remove('on'); // none when the view has just opened
    caption.innerHTML = `<div class="gv-name"><a href="${esc(cfg.mapUrl)}?feature=${encodeURIComponent(p.id)}">${esc(p.name)}</a>${p.photos.length > 1 ? ` <span>photo ${i + 1} of ${p.photos.length}</span>` : ''}</div><div class="vote" data-votes="${esc(p.id)}">${voteRow(p.id)}</div>`;
    if (shots.length > 1) new Image().src = shots[(at + 1) % shots.length].src; // the next photo loads now so stepping on is quick
    schedule();
  };
  const step = (d) => { if (!shots.length) return; at = (at + d + shots.length) % shots.length; show(); };
  const openViewer = (id) => { // no id: the first photo in the current order
    shots = sorted().flatMap((p) => p.photos.map((src, i) => ({ p, src, i })));
    at = id == null ? (shots.length ? 0 : -1) : shots.findIndex((s) => s.p.id === id);
    if (at < 0) return;
    lastFocus = document.activeElement;
    for (const x of pics) { x.classList.remove('on'); x.removeAttribute('src'); }
    caption.innerHTML = '';
    viewer.hidden = false;
    document.body.classList.add('gv-open');
    viewer.querySelector('.gv-close').focus();
    show(false);
  };
  // Full screen (top left): hides the browser's own bars too. Not offered where the browser can't do it (iPhones).
  const full = viewer.querySelector('.gv-full');
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  full.hidden = !(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  full.addEventListener('click', () => {
    if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (viewer.requestFullscreen || viewer.webkitRequestFullscreen).call(viewer);
  });
  // In full screen the photo fills the screen; the buttons and name float over it and fade out after the mouse has
  // been still for a couple of seconds (any move, tap or key brings them back). The vote button is left out there.
  const IDLE_MS = 2500;
  let idleTimer = null;
  const wake = () => {
    viewer.classList.remove('gv-idle');
    clearTimeout(idleTimer);
    if (viewer.classList.contains('gv-fs')) idleTimer = setTimeout(() => viewer.classList.add('gv-idle'), IDLE_MS);
  };
  for (const type of ['pointermove', 'pointerdown', 'keydown']) viewer.addEventListener(type, wake);
  const fsChanged = () => {
    const on = !!fsElement();
    viewer.classList.toggle('gv-fs', on);
    wake();
    full.setAttribute('aria-pressed', String(on));
    full.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    full.title = full.getAttribute('aria-label');
  };
  document.addEventListener('fullscreenchange', fsChanged);
  document.addEventListener('webkitfullscreenchange', fsChanged);
  const closeViewer = () => {
    if (fsElement()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    token++;
    setPlaying(false);
    viewer.hidden = true;
    for (const x of pics) x.removeAttribute('src');
    document.body.classList.remove('gv-open');
    lastFocus?.focus();
  };
  grid.addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) openViewer(b.dataset.open); });
  viewer.querySelector('.gv-close').addEventListener('click', closeViewer);
  viewer.querySelector('.gv-prev').addEventListener('click', () => step(-1));
  viewer.querySelector('.gv-next').addEventListener('click', () => step(1));
  play.addEventListener('click', () => setPlaying(!playing));
  // Play Slideshow (top of the page): opens the first photo in the current order, full screen where the browser can, and plays.
  const slideshow = document.getElementById('gallery-slideshow');
  slideshow.addEventListener('click', () => {
    openViewer();
    if (viewer.hidden) return;
    if (!full.hidden && !fsElement()) (viewer.requestFullscreen || viewer.webkitRequestFullscreen).call(viewer); // must run inside the click
    setPlaying(true);
  });
  // A click on the photo or the dark area closes; in full screen it only brings the buttons back.
  viewer.addEventListener('click', (e) => { if ((e.target === viewer || e.target.closest('.gv-stage')) && !viewer.classList.contains('gv-fs')) closeViewer(); });
  document.addEventListener('keydown', (e) => {
    if (viewer.hidden) return;
    if (e.key === 'Escape') closeViewer();
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); setPlaying(!playing); } // on a button, Space presses it
  });
  let touch = null; // swipe left or right to step
  viewer.addEventListener('touchstart', (e) => { touch = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
  viewer.addEventListener('touchend', (e) => {
    if (!touch) return;
    const dx = e.changedTouches[0].clientX - touch[0], dy = e.changedTouches[0].clientY - touch[1];
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    touch = null;
  });

  // ---------- Load ----------
  const q = new URLSearchParams(location.search).get('sort');
  if (SORTS[q] && q !== 'nearest') sort = q;
  for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.sort === sort));
  Promise.all([
    fetch(cfg.data).then((r) => r.json()),
    fetch(`/api/votes?map=${encodeURIComponent(cfg.map)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]).then(([data, v]) => {
    Object.assign(counts, withSeen(cfg.map, v?.counts || {}));
    note = `${open ? '' : `Voting for ${season.year} is closed. `}${!v ? window.countsDown(open ? 'They' : 'The final results') : open ? '' : 'These are the final results.'}`;
    status.textContent = note;
    if (!v) { // nothing to sort by
      seg.querySelector('[data-sort="votes"]').disabled = true;
      if (sort === 'votes') { sort = 'newest'; for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.sort === sort)); }
    }
    let added = 0;
    places = data.layers.filter((l) => !season || l.name === season.layer).flatMap((l) => l.features)
      .filter((f) => f.properties.id && f.geometry?.type === 'Point')
      .map((f) => ({ id: f.properties.id, name: f.properties.name || '', at: f.geometry.coordinates, photos: photosOf(f.properties), added: added++, ...parts(f.properties.name || '') }));
    ranks();
    document.getElementById('gallery-count').textContent = `${places.length} ${places.length === 1 ? 'location' : 'locations'}${season ? ` in ${season.year}` : ''}`;
    if (!places.length) { grid.innerHTML = '<p class="muted">No locations yet.</p>'; return; }
    slideshow.disabled = !places.some((p) => p.photos.length);
    render();
  }).catch(() => { grid.innerHTML = '<p class="muted">The gallery didn’t load. Try again in a moment.</p>'; });
})();
