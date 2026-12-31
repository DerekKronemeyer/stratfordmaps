// Historical Photos: a compare slider and a timeline of the aerials and two old land maps, and Snapshots (single photos
// pinned on the map, drawn by mapgl.js); the Map key switches between them.
// Compare slider: one background on each side of a bar you drag across the map.
// The main map shows the right side. A second, see-only map on top shows the left side, cut off at the bar, and follows
// the main map's every move.
// Timeline: the main map alone, with a slider and a Play button along the bottom that step through the years.
// mapgl.js calls window.CompareTool(map, cfg.compare, { bases, styleFor, setBase, setNames }).
window.CompareTool = function (map, opt, { bases, styleFor, setBase, setNames }) {
  const box = map.getContainer();
  const canvases = map.getCanvasContainer();
  let split = 0.5;
  let mode = 'slider';
  let right = opt.right;

  // The left map sits just above the main map's picture, so popups, the location dot and the buttons stay on top of both.
  const pane = document.createElement('div');
  pane.className = 'cmp-pane';
  canvases.insertBefore(pane, map.getCanvas().nextSibling);
  const size = () => { pane.style.width = `${box.clientWidth}px`; pane.style.height = `${box.clientHeight}px`; };
  size();
  const view = () => ({ center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() });
  const left = new maplibregl.Map({ container: pane, interactive: false, maxZoom: 20, ...view(), attributionControl: false, style: styleFor(opt.left) });
  left.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
  left.on('load', () => pane.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
  map.on('move', () => { if (mode !== 'slider') return; left.jumpTo(view()); left.redraw(); }); // drawn in the same frame, so the two sides never drift apart
  map.on('resize', () => { size(); left.resize(); left.jumpTo(view()); place(); });

  const bar = document.createElement('div');
  bar.className = 'cmp-bar';
  bar.innerHTML = '<div class="cmp-grip" role="slider" tabindex="0" aria-label="Compare slider" aria-valuemin="0" aria-valuemax="100"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5"/></svg></div>';
  canvases.after(bar);
  const grip = bar.firstChild;
  function place() {
    bar.style.left = `${split * 100}%`;
    pane.style.clipPath = `inset(0 ${(1 - split) * 100}% 0 0)`;
    grip.setAttribute('aria-valuenow', String(Math.round(split * 100)));
  }
  const moveTo = (s) => { split = Math.max(0.03, Math.min(0.97, s)); place(); };
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    grip.focus({ preventScroll: true });
    bar.setPointerCapture(e.pointerId);
    const off = e.clientX - bar.getBoundingClientRect().left - bar.offsetWidth / 2; // no jump when grabbed off centre
    const drag = (ev) => { const r = box.getBoundingClientRect(); moveTo((ev.clientX - off - r.left) / r.width); };
    const stop = () => { bar.removeEventListener('pointermove', drag); bar.removeEventListener('pointerup', stop); bar.removeEventListener('pointercancel', stop); };
    bar.addEventListener('pointermove', drag);
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
  });
  grip.addEventListener('keydown', (e) => {
    const to = { ArrowLeft: split - 0.02, ArrowRight: split + 0.02, Home: 0, End: 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    moveTo(to);
  });
  place();

  // The year on each side: the aerials from the Background menu on the other maps, in the same order (newest first), then the old land maps.
  const keys = Object.keys(bases).filter((k) => bases[k].under === 'aerial');
  const options = (on) => keys.map((k) => `<option value="${k}"${k === on ? ' selected' : ''}>${bases[k].name}</option>`).join('');
  const picks = document.createElement('div');
  picks.className = 'cmp-picks';
  picks.innerHTML = `<select data-side="left" aria-label="Left side">${options(opt.left)}</select><select data-side="right" aria-label="Right side">${options(opt.right)}</select>`;
  picks.addEventListener('change', (e) => {
    if (e.target.dataset.side === 'left') { setBase(left, e.target.value); return; }
    right = e.target.value;
    setBase(map, right);
  });
  box.after(picks);

  // ---------- Timeline ----------

  const years = [...keys].reverse(); // oldest first, left to right
  const last = years.length - 1;
  const HOLD = 1600, FADE = 600; // ms a year stays up while playing, and the fade between two years
  const PLAY = '<path fill="currentColor" d="M7 4.5v15l12.5-7.5z"/>', STOP = '<path fill="currentColor" d="M6 6h12v12H6z"/>';
  const line = document.createElement('div');
  line.className = 'cmp-line';
  line.hidden = true;
  line.innerHTML = `<button type="button" class="cmp-play"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"></svg></button><div class="cmp-track"><input type="range" min="0" max="${last}" step="1" value="0" aria-label="Year"><div class="cmp-years">${years.map((k, i) => `<button type="button" data-at="${i}" tabindex="-1">${bases[k].name.match(/\d{4}/)[0]}</button>`).join('')}</div></div>`;
  box.after(line);
  const range = line.querySelector('input'), playBtn = line.querySelector('.cmp-play');
  let at = 0;          // the year picked
  let shown = null;    // the year on the map (the last one until the picked one's photos have loaded)
  let playing = false, turn = 0, timer = null, fadeTimer = null;

  const layer = (i) => `base-${years[i]}`;
  const opacity = (i, v, ms) => { map.setPaintProperty(layer(i), 'raster-opacity-transition', { duration: ms, delay: 0 }); map.setPaintProperty(layer(i), 'raster-opacity', v); };
  // Only these years' photos load; the rest stay off.
  const keepOn = (list) => years.forEach((_, i) => {
    const on = list.includes(i) ? 'visible' : 'none';
    if (map.getLayoutProperty(layer(i), 'visibility') !== on) { if (on === 'visible') opacity(i, 0, 0); map.setLayoutProperty(layer(i), 'visibility', on); }
  });
  // Run fn once a year's photos for this view are in (or after 6 s, so a slow connection can't stall it).
  const whenLoaded = (i, fn) => {
    const mine = turn, t0 = Date.now();
    const check = () => { if (mine !== turn) return; if (map.isSourceLoaded(layer(i)) || Date.now() - t0 > 6000) fn(); else timer = setTimeout(check, 80); };
    map.once('render', () => { if (mine === turn) timer = setTimeout(check, 30); }); // the photos are asked for on the next draw
    map.triggerRepaint();
  };
  const cancel = () => { turn++; clearTimeout(timer); };
  function drawLine() {
    range.value = String(at);
    range.setAttribute('aria-valuetext', bases[years[at]].name);
    for (const b of line.querySelectorAll('[data-at]')) b.classList.toggle('on', +b.dataset.at === at);
  }
  // Fade to a year. Older photos are drawn above newer ones, so only the upper of the two fades: today's satellite
  // picture underneath never shows through partway.
  function fadeTo(i) {
    clearTimeout(fadeTimer);
    const from = shown;
    shown = i;
    setNames(map, years[i]);
    years.forEach((_, k) => { if (k !== i && k !== from) opacity(k, 0, 0); });
    if (from === null || from === i) { opacity(i, 1, 0); return; }
    opacity(i, 1, i < from ? FADE : 0);
    if (i > from) opacity(from, 0, FADE);
    else fadeTimer = setTimeout(() => opacity(from, 0, 0), FADE + 50);
  }
  function goTo(i) {
    cancel();
    at = i;
    drawLine();
    const next = (i + 1) % years.length;
    keepOn([i, next, ...(shown === null ? [] : [shown])]); // the next year loads ahead
    whenLoaded(i, () => {
      fadeTo(i);
      if (playing) timer = setTimeout(() => goTo(next), HOLD + FADE);
    });
  }
  function setPlaying(on) {
    playing = on;
    playBtn.firstChild.innerHTML = on ? STOP : PLAY;
    playBtn.setAttribute('aria-label', on ? 'Stop' : 'Play');
    playBtn.title = on ? 'Stop' : 'Play';
  }
  setPlaying(false);
  drawLine();
  playBtn.addEventListener('click', () => {
    setPlaying(!playing);
    goTo(playing ? (at + 1) % years.length : at);
  });
  range.addEventListener('input', () => { setPlaying(false); goTo(+range.value); });
  line.addEventListener('click', (e) => { const b = e.target.closest('[data-at]'); if (b) { setPlaying(false); goTo(+b.dataset.at); } });

  function setMode(to) {
    if (to === mode) return;
    // Coming back from Snapshots, the slider and the timeline start over on their defaults.
    if (mode === 'snapshots') {
      const [l, r] = picks.children;
      if (l.value !== opt.left) { l.value = opt.left; setBase(left, opt.left); }
      r.value = right = opt.right;
      setBase(map, right);
      at = 0;
      drawLine();
    }
    mode = to;
    const time = mode === 'timeline', slider = mode === 'slider';
    line.hidden = !time;
    picks.hidden = bar.hidden = !slider;
    pane.style.visibility = slider ? '' : 'hidden';
    if (time) { shown = null; goTo(at); return; }
    setPlaying(false);
    cancel();
    clearTimeout(fadeTimer);
    years.forEach((_, i) => opacity(i, 1, 0));
    setBase(map, slider ? right : opt.right); // Snapshots starts on the newest photos; the Background button (mapgl.js) changes them
    if (slider) left.jumpTo(view());
  }
  return { setMode };
};
