// Heatmap tab of the Walking map: how much is within a 15 minute walk of each spot in town, by layer (parks, bus routes...).
// The scores are worked out at build time with Navigation's routing (heatmap.mjs): one byte per cell per layer, 0 = none
// within the walk (or too far from a path or road), 255 = as much as the busiest 5% of town. Ticked layers are averaged
// and coloured with the site's heatmap colours (window.HEAT_RAMP, mapgl.js).
// mapgl.js calls window.WalkHeatTool(map, cfg.walkHeatmap) after the map loads, and mounts it in the Map key.
window.WalkHeatTool = function (map, opt) {
  const LABELS = { parks: 'Parks', playgrounds: 'Playgrounds', bus: 'Bus routes', resources: 'Community resources', trails: 'Trails' };
  const picked = new Set(opt.layers);
  const [w, h] = opt.size, n = w * h;
  let scores = null;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const out = ctx.createImageData(w, h), px = new Uint32Array(out.data.buffer);

  // 256 colours along the ramp; 0 stays clear.
  const ramp = window.HEAT_RAMP, lut = new Uint32Array(256);
  const rgba = (c) => { const d = document.createElement('canvas').getContext('2d'); d.fillStyle = c; d.fillRect(0, 0, 1, 1); return d.getImageData(0, 0, 1, 1).data; };
  const stops = ramp.map(([at, c]) => [at, rgba(c)]);
  for (let v = 1; v < 256; v++) {
    const t = ramp[0][0] + (v / 255) * (1 - ramp[0][0]); // any score at all shows, from the first colour up
    let i = 1;
    while (i < stops.length - 1 && stops[i][0] < t) i++;
    const [a0, c0] = stops[i - 1], [a1, c1] = stops[i], f = Math.max(0, Math.min(1, (t - a0) / (a1 - a0)));
    const ch = (k) => Math.round(c0[k] + f * (c1[k] - c0[k]));
    lut[v] = (255 << 24) | (ch(2) << 16) | (ch(1) << 8) | ch(0);
  }

  const ready = fetch(opt.url).then((r) => new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).then((b) => {
    scores = new Uint8Array(b);
    draw();
    map.addSource('walk-heat', { type: 'canvas', canvas, coordinates: opt.coordinates, animate: false });
    map.addLayer({ id: 'walk-heat', type: 'raster', source: 'walk-heat', layout: { visibility: tool.active ? 'visible' : 'none' }, paint: { 'raster-opacity': 0.85, 'raster-fade-duration': 0 } });
  });

  // Softened like Housing Density's heatmap (Derek 2026-12-16): the scores are blurred over the shaded cells only (a
  // gap doesn't pull its neighbours' scores down), and the edges fade out over about BLUR cells, so neighbouring lots
  // blend but a colour still means the same score everywhere.
  const BLUR = 2;
  const sum = new Float32Array(n), cover = new Float32Array(n), tmp = new Float32Array(n);
  function box(a) { // two passes of a (2 BLUR + 1) box blur across, then down: close to a Gaussian
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { let t = 0; for (let d = -BLUR; d <= BLUR; d++) { const x = c + d; if (x >= 0 && x < w) t += a[r * w + x]; } tmp[r * w + c] = t / (2 * BLUR + 1); }
      for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { let t = 0; for (let d = -BLUR; d <= BLUR; d++) { const y = r + d; if (y >= 0 && y < h) t += tmp[y * w + c]; } a[r * w + c] = t / (2 * BLUR + 1); }
    }
  }
  function draw() {
    if (!scores) return;
    const on = opt.layers.map((k, i) => (picked.has(k) ? i * n : -1)).filter((o) => o >= 0);
    for (let i = 0; i < n; i++) {
      let t = 0, shaded = false;
      for (const o of on) { t += scores[o + i]; if (scores[o + i]) shaded = true; }
      sum[i] = shaded ? t / on.length : 0; cover[i] = shaded ? 1 : 0;
    }
    box(sum); box(cover);
    for (let i = 0; i < n; i++) {
      if (cover[i] < 0.05) { px[i] = 0; continue; }
      const v = lut[Math.max(1, Math.min(255, Math.round(sum[i] / cover[i])))], a = Math.round(255 * Math.min(1, cover[i] * 1.6));
      px[i] = ((a << 24) | (v & 0xffffff)) >>> 0;
    }
    ctx.putImageData(out, 0, 0);
    const src = map.getSource('walk-heat');
    if (src) { src.play(); map.once('render', () => src.pause()); } // upload the new picture once
  }

  const el = document.createElement('div');
  el.className = 'walk-heat';
  const bar = `linear-gradient(to right, ${ramp.map(([at, c]) => `${c} ${((at - ramp[0][0]) / (1 - ramp[0][0])) * 100}%`).join(', ')})`;
  el.innerHTML = `<p class="wl-lead">${opt.lead}</p>
<fieldset><label class="all-row key-head"><input type="checkbox" data-heat-all aria-label="Select all layers"><span>Layers</span></label>${opt.layers.map((k) => `<label><input type="checkbox" data-heat="${k}"${picked.has(k) ? ' checked' : ''}><span>${LABELS[k] || k}</span></label>`).join('')}</fieldset>
<div class="wh-scale" style="background:${bar}"></div><div class="wh-ends"><span>Less</span><span>More within a 15 minute walk</span></div>
${[].concat(opt.notes || []).map((t) => `<p class="wl-caveat">${t}</p>`).join('')}`;
  // The Layers box ticks or clears them all, like the Map key's (mapgl.js); part ticked shows a dash.
  const syncAll = () => {
    const all = el.querySelector('[data-heat-all]');
    all.checked = picked.size === opt.layers.length;
    all.indeterminate = picked.size > 0 && picked.size < opt.layers.length;
  };
  el.addEventListener('change', (e) => {
    if (e.target.dataset?.heatAll !== undefined) {
      for (const k of opt.layers) if (e.target.checked) picked.add(k); else picked.delete(k);
      el.querySelectorAll('[data-heat]').forEach((b) => { b.checked = e.target.checked; });
    } else if (e.target.dataset?.heat) {
      if (e.target.checked) picked.add(e.target.dataset.heat); else picked.delete(e.target.dataset.heat);
    } else return;
    syncAll();
    draw();
  });
  syncAll();

  const tool = { active: false };
  tool.setActive = (on) => {
    tool.active = on;
    if (map.getLayer('walk-heat')) map.setLayoutProperty('walk-heat', 'visibility', on ? 'visible' : 'none');
  };
  tool.mount = (host) => { if (host) host.append(el); };
  ready.catch(() => { el.querySelector('.wl-lead').textContent = 'The heatmap couldn’t be loaded. Try again later.'; });
  return tool;
};
