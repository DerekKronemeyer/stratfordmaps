// Angled photos of the shore taken from a plane (Watershed map, Coastline tab): a pin where each photo was taken with a
// cone pointing the way it looks, and a tick box for each year (one at a time). Data: data/coast-photos.json. Pointing at or tapping a pin
// draws the ground the photo covers, out to the shore; tapping also opens the photo. mapgl.js calls
// window.CoastTool(map, options) after the map loads, and mounts it in the Map key.
window.CoastTool = function (map, opt) {
  const CONE = '#c8c8c8';
  const years = opt.years;
  // Dots: blue for the oldest year to white for the newest, spaced by the real gap between years (like the Erosion tab's shorelines).
  const OLD = [30, 110, 255], NEW = [255, 255, 255];
  const colorOf = (y) => { const t = years.length > 1 ? (y - years[0]) / (years[years.length - 1] - years[0]) : 1; return `rgb(${OLD.map((c, i) => Math.round(c + (NEW[i] - c) * t)).join(',')})`; };
  let year = years[years.length - 1], picked = null, popup = null;
  const tool = { active: false };
  const LAYERS = ['coast-view', 'coast-view-edge', 'coast-pins'];
  const none = { type: 'FeatureCollection', features: [] };

  // The pin: a dot in the middle of the picture with its cone pointing up, turned to each photo's direction on the map.
  function pinImage(dot) {
    const S = 128, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d'), m = S / 2, half = (20 * Math.PI) / 180;
    g.beginPath(); g.moveTo(m, m); g.arc(m, m, 60, -Math.PI / 2 - half, -Math.PI / 2 + half); g.closePath();
    const fade = g.createRadialGradient(m, m, 8, m, m, 60); fade.addColorStop(0, `${CONE}d9`); fade.addColorStop(1, `${CONE}40`);
    g.fillStyle = fade; g.fill(); g.strokeStyle = CONE; g.lineWidth = 3; g.stroke();
    for (const [r, c] of [[18, '#111'], [15, '#fff'], [12, dot]]) { g.beginPath(); g.arc(m, m, r, 0, 2 * Math.PI); g.fillStyle = c; g.fill(); }
    return g.getImageData(0, 0, S, S);
  }
  // The ground a photo covers: from the plane out to the shore, as wide as the lens saw.
  function viewOf(f) {
    const [lon, lat] = f.geometry.coordinates, { d, w, r } = f.properties, k = 111320;
    const at = (deg) => { const a = (deg * Math.PI) / 180; return [lon + (Math.sin(a) * r) / (k * Math.cos((lat * Math.PI) / 180)), lat + (Math.cos(a) * r) / k]; };
    const arc = Array.from({ length: 9 }, (_, i) => at(d - w / 2 + (w * i) / 8));
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[lon, lat], ...arc, [lon, lat]]] } };
  }
  const showView = (f) => map.getSource('coast-view')?.setData(f ? viewOf(f) : none);
  // The popup sits on the far side of the pin from the cone, so it never covers the ground in the photo.
  const awayFrom = (d) => ['top', 'right', 'bottom', 'left'][Math.round((((d - map.getBearing()) % 360) + 360) / 90) % 4];
  // Move the map just enough to bring the whole popup into view.
  function reveal(box) {
    const b = box.getBoundingClientRect(), c = map.getContainer().getBoundingClientRect(), m = 10;
    const over = (lo, hi, a, z) => (lo < a + m ? lo - a - m : hi > z - m ? Math.min(hi - z + m, lo - a - m) : 0);
    const key = document.querySelector('.map-panel:not([hidden])')?.getBoundingClientRect();
    const left = key && key.right < c.right - 380 && b.top < key.bottom ? key.right : c.left; // beside the Map key on a wide screen
    const dx = over(b.left, b.right, left, c.right), dy = over(b.top, b.bottom, c.top, c.bottom);
    if (dx || dy) map.panBy([dx, dy], { duration: 300 });
  }
  const byYear = () => ['==', ['get', 'y'], year ?? 0];
  // Photo names start with when they were taken, e.g. 20230511123609 = May 11, 2023, 12:36 pm.
  const taken = (f) => { const h = Number(f.slice(8, 10)); return `${new Date(Number(f.slice(0, 4)), Number(f.slice(4, 6)) - 1, Number(f.slice(6, 8))).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' })}, ${h % 12 || 12}:${f.slice(10, 12)} ${h < 12 ? 'am' : 'pm'}`; };

  const ready = fetch(opt.data).then((r) => r.json()).then((data) => {
    for (const c of el.querySelectorAll('[data-coast-count]')) c.textContent = data.features.filter((f) => f.properties.y === Number(c.dataset.coastCount)).length;
    for (const y of years) map.addImage(`coast-pin-${y}`, pinImage(colorOf(y)), { pixelRatio: 2 });
    map.addSource('coast-photos', { type: 'geojson', data });
    map.addSource('coast-view', { type: 'geojson', data: none });
    const visibility = 'none';
    map.addLayer({ id: 'coast-view', type: 'fill', source: 'coast-view', layout: { visibility }, paint: { 'fill-color': CONE, 'fill-opacity': 0.3 } });
    map.addLayer({ id: 'coast-view-edge', type: 'line', source: 'coast-view', layout: { visibility }, paint: { 'line-color': CONE, 'line-width': 2 } });
    map.addLayer({ id: 'coast-pins', type: 'symbol', source: 'coast-photos', filter: byYear(), layout: {
      visibility, 'icon-image': ['concat', 'coast-pin-', ['get', 'y']], 'icon-rotate': ['get', 'd'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.45, 15, 0.9, 17, 1.3],
    } });
    // The nearest pin to the pointer: cones overlap, so the one drawn on top is often not the one meant.
    const nearest = (e) => {
      const far = (f) => { const p = map.project(f.geometry.coordinates); return Math.hypot(p.x - e.point.x, p.y - e.point.y); };
      return [...e.features].sort((a, b) => far(a) - far(b))[0];
    };
    map.on('mousemove', 'coast-pins', (e) => { map.getCanvas().style.cursor = 'pointer'; showView(nearest(e)); });
    map.on('mouseleave', 'coast-pins', () => { map.getCanvas().style.cursor = ''; showView(picked); });
    map.on('click', 'coast-pins', (e) => {
      const f = nearest(e), { f: name, y } = f.properties;
      popup?.remove();
      popup = new maplibregl.Popup({ maxWidth: '340px', focusAfterOpen: false, anchor: awayFrom(f.properties.d), offset: 14 }).setLngLat(f.geometry.coordinates)
        .setHTML(`<h3>${taken(name)}</h3><img src="${opt.photos}${name}.jpg" alt="The shore from the air" style="aspect-ratio:3/2"><p>${opt.credits[y]}</p><p>Photo ${name.slice(4, 14)}-${name.slice(14, 17)}</p>`).addTo(map);
      popup.getElement().querySelector('img').addEventListener('click', (ev) => opt.openViewer(ev.target)); // full screen, like the site's other photos
      popup.on('close', () => { picked = null; showView(null); });
      picked = f; showView(f);
      reveal(popup.getElement());
    });
    apply();
  });

  function apply() { for (const id of LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', tool.active ? 'visible' : 'none'); }

  const el = document.createElement('div');
  el.className = 'coast';
  // The same layer list as the other maps, except that ticking a year unticks the other.
  el.innerHTML = `<fieldset><legend>Layers</legend>${[...years].reverse().map((y) => `<label><input type="checkbox" data-coast-year="${y}"${y === year ? ' checked' : ''}><span class="sw sw-dot" style="--c:${colorOf(y)}"></span><span>${y} photos</span><span class="layer-count" data-coast-count="${y}"></span></label>`).join('')}</fieldset>`;
  el.addEventListener('change', (e) => {
    year = e.target.checked ? Number(e.target.dataset.coastYear) : null;
    for (const box of el.querySelectorAll('[data-coast-year]')) box.checked = Number(box.dataset.coastYear) === year;
    popup?.remove();
    if (map.getLayer('coast-pins')) map.setFilter('coast-pins', byYear());
  });

  tool.setActive = (on) => { tool.active = on; if (!on) popup?.remove(); apply(); };
  tool.mount = (host) => { if (host) host.append(el); };
  tool.ready = ready;
  return tool;
};
