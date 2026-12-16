// Water height (Watershed map, Flooding tab): a slider shades the land in Stratford at or below the chosen height above
// sea level. Ground heights come from data/water_level.png (jobs/water_level/build.py): a ~2 m grid inside the Town
// boundary, red channel = height in tenths of a metre, 255 = higher ground, water or outside the Town.
// mapgl.js calls window.WaterLevelTool(map, cfg.waterLevel) after the map loads, and mounts it in the Map key.
window.WaterLevelTool = function (map, opt) {
  const MAX = 5;
  const COLOR = [126, 87, 194]; // #7E57C2
  const marks = opt.marks || [];
  let level = opt.start || 0;
  let z = null; // heights, one byte per pixel
  let cellM2 = 4;
  let acres = 0;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let out = null;
  let px = null; // out's pixels as 32-bit words

  const ready = Promise.all([fetch('/static/data/water_level.json').then((r) => r.json()), new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = fail;
    img.src = '/static/data/water_level.png';
  })]).then(([meta, img]) => {
    const [w, h] = meta.size;
    canvas.width = w; canvas.height = h;
    ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    z = new Uint8Array(w * h);
    for (let i = 0; i < z.length; i++) z[i] = rgba[i * 4];
    cellM2 = meta.cellM * meta.cellM;
    out = ctx.createImageData(w, h);
    px = new Uint32Array(out.data.buffer);
    draw();
    map.addSource('water-level', { type: 'canvas', canvas, coordinates: meta.coordinates, animate: false });
    map.addLayer({ id: 'water-level', type: 'raster', source: 'water-level', layout: { visibility: tool.active ? 'visible' : 'none' }, paint: { 'raster-opacity': 0.55, 'raster-fade-duration': 0 } });
  });

  // Little-endian RGBA as one word.
  const fill = (255 << 24) | (COLOR[2] << 16) | (COLOR[1] << 8) | COLOR[0];
  function draw() {
    if (!z) return;
    const t = Math.round(level * 10);
    let n = 0;
    for (let i = 0; i < z.length; i++) {
      if (level > 0 && z[i] <= t) { px[i] = fill; n++; } else px[i] = 0;
    }
    acres = Math.round((n * cellM2) / 4046.86);
    ctx.putImageData(out, 0, 0);
    const src = map.getSource('water-level');
    if (src) { src.play(); map.once('render', () => src.pause()); } // upload the new picture once
  }

  const fmt = (m) => `${m.toFixed(1)} m`;
  const pct = (m) => `${(m / MAX) * 100}%`;
  const el = document.createElement('div');
  el.className = 'water-level';
  function render() {
    el.innerHTML = `<p class="wl-lead">Drag to raise the water and see which land in Stratford sits at or below that height.</p>
<div class="wl-row"><span>Water height</span><strong>${level > 0 ? `${fmt(level)} above sea level` : 'Sea level'}</strong></div>
<input type="range" min="0" max="${MAX}" step="0.1" value="${level}" aria-label="Water height above sea level, in metres">
<div class="wl-ticks">${marks.map((k) => `<span style="left:${pct(k.m)}"></span>`).join('')}</div>
<div class="wl-marks">${marks.map((k) => `<button type="button" data-wl="${k.m}" aria-pressed="${Math.abs(level - k.m) < 0.05}">${k.label} <span>${fmt(k.m)}</span></button>`).join('')}</div>
<p class="wl-acres"${level > 0 && z ? '' : ' style="visibility:hidden"'}>About ${acres.toLocaleString()} acres of Stratford</p>
<p class="wl-caveat">This shades all land at or below the height, including low spots behind roads that the sea may not reach. It isn't a forecast for any year. Heights are metres above mean sea level (CGVD2013), from Natural Resources Canada's 2020 ground elevation model.</p>${[].concat(opt.note || []).map((t) => `<p class="wl-caveat">${t}</p>`).join('')}`;
  }
  function set(m) {
    level = Math.max(0, Math.min(MAX, m));
    draw();
    el.querySelector('.wl-row strong').textContent = level > 0 ? `${fmt(level)} above sea level` : 'Sea level';
    el.querySelector('.wl-acres').textContent = `About ${acres.toLocaleString()} acres of Stratford`;
    el.querySelector('.wl-acres').style.visibility = level > 0 && z ? '' : 'hidden';
    el.querySelectorAll('[data-wl]').forEach((b) => b.setAttribute('aria-pressed', String(Math.abs(level - Number(b.dataset.wl)) < 0.05)));
  }
  el.addEventListener('input', (e) => { if (e.target.type === 'range') set(Number(e.target.value)); });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wl]');
    if (!b) return;
    set(Number(b.dataset.wl));
    el.querySelector('input[type=range]').value = level;
  });
  ready.then(() => set(level));
  render();

  const tool = { active: false };
  tool.setActive = (on) => {
    tool.active = on;
    if (map.getLayer('water-level')) map.setLayoutProperty('water-level', 'visibility', on ? 'visible' : 'none');
  };
  tool.mount = (host) => { if (host) host.append(el); };
  return tool;
};
