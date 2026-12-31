// Shoreline change (Watershed map, Erosion tab): the shoreline traced in air photos from several years, and a rate at
// every measured spot along the shore. Data: data/erosion.json (jobs/erosion/site.py). The background is left to the
// Background button. mapgl.js calls window.ErosionTool(map, cfg.erosion) after the map loads, and mounts it in the
// Map key.
window.ErosionTool = function (map, opt) {
  // Shorelines: dark blue for the oldest year to light blue for the newest, spaced by the real gap between years.
  const OLD = [13, 45, 120], NEW = [150, 210, 255];
  // Rates: red for losing, grey for no change, green for building out, on a smooth scale capped at ±MAXR m a year.
  const MAXR = 0.4, LOSS = '#d32f2f', NONE = '#9e9e9e', GAIN = '#43a047';
  const ARMOUR = '#ffd600';
  let years = [];
  let showLines = true, showSpots = true, showArmour = false;
  let summary = null;
  const tool = { active: false };
  const vis = (id, on) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
  const mix = (t) => `rgb(${OLD.map((c, i) => Math.round(c + (NEW[i] - c) * t)).join(',')})`;
  const tOf = (y) => (years.length > 1 ? (y - years[0]) / (years[years.length - 1] - years[0]) : 1);

  const ready = fetch(opt.data).then((r) => r.json()).then((d) => {
    summary = d.summary;
    years = [...new Set(d.shorelines.features.map((f) => f.properties.year))].sort((a, b) => a - b);
    map.addSource('erosion-lines', { type: 'geojson', data: d.shorelines });
    map.addSource('erosion-spots', { type: 'geojson', data: d.spots });
    map.addSource('erosion-armour', { type: 'geojson', data: d.armour });
    const width = (a, b) => ['interpolate', ['linear'], ['zoom'], 13, a, 17, b];
    map.addLayer({ id: 'erosion-lines', type: 'line', source: 'erosion-lines', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' }, paint: {
      'line-color': ['interpolate', ['linear'], ['get', 'year'], years[0], mix(0), years[years.length - 1], mix(1)],
      'line-width': width(2.5, 5),
    } });
    for (const [id, color, a, b] of [['erosion-armour-casing', '#111', 6, 13], ['erosion-armour', ARMOUR, 4, 9]]) {
      map.addLayer({ id, type: 'line', source: 'erosion-armour', layout: { 'line-join': 'round', 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': color, 'line-width': width(a, b) } });
    }
    map.addLayer({ id: 'erosion-spots-casing', type: 'line', source: 'erosion-spots', layout: { 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': '#111', 'line-width': width(4, 9) } });
    map.addLayer({ id: 'erosion-spots', type: 'line', source: 'erosion-spots', layout: { 'line-cap': 'round', visibility: 'none' }, paint: {
      'line-color': ['interpolate', ['linear'], ['get', 'rate'], -MAXR, LOSS, 0, NONE, MAXR, GAIN],
      'line-width': width(2.5, 6),
    } });
    map.on('click', 'erosion-spots', (e) => {
      const p = e.features[0].properties;
      new maplibregl.Popup({ maxWidth: '300px', focusAfterOpen: false }).setLngLat(e.lngLat).setHTML(popupHtml(p)).addTo(map);
    });
    map.on('mouseenter', 'erosion-spots', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'erosion-spots', () => { map.getCanvas().style.cursor = ''; });
    apply(); render();
  });

  const m = (v) => `${Math.abs(v).toFixed(2)} m`;
  function popupHtml(p) {
    const sig = p.sig === true || p.sig === 'true';
    const margin = (1.96 * p.se).toFixed(2);
    const head = !sig ? 'No clear change' : p.rate < 0 ? `Losing about ${m(p.rate)} a year` : `Building out about ${m(p.rate)} a year`;
    const moved = p.net < 0 ? `moved ${Math.abs(p.net).toFixed(0)} m inland` : `moved ${Math.abs(p.net).toFixed(0)} m out`;
    return `<h3>${head}</h3>
<p>From ${p.y0} to ${p.y1} the shoreline here ${moved}, measured in ${p.n} sets of air photos. The margin of error on the yearly rate is about ±${margin} m${sig ? '' : ', which is more than the change itself'}.</p>${Number(p.low) ? '<p>One set of photos is less certain here, so this spot counts that year less.</p>' : ''}${Number(p.arm) ? '<p>This spot is on or beside shore the Province mapped as armoured in 2023.</p>' : ''}`;
  }

  function apply() {
    const on = tool.active;
    vis('erosion-lines', on && showLines);
    vis('erosion-spots-casing', on && showSpots); vis('erosion-spots', on && showSpots);
    vis('erosion-armour-casing', on && showArmour); vis('erosion-armour', on && showArmour);
  }

  // Year labels sit at their real place on the scale; a label too close to the one before drops to a second row.
  function ticks() {
    let last = -1, row = 0;
    return years.map((y) => {
      const t = tOf(y);
      row = last >= 0 && t - last < 0.1 ? 1 - row : 0;
      last = t;
      return `<span style="left:${t * 100}%;top:${row * 1.2}em">${y}</span>`;
    }).join('');
  }

  const el = document.createElement('div');
  el.className = 'erosion';
  function render() {
    const s = summary;
    const yearBar = years.length ? `<div class="er-bar" style="background:linear-gradient(to right, ${mix(0)}, ${mix(1)})"></div>
<div class="er-ticks">${ticks()}</div>` : '';
    el.innerHTML = `<label class="er-check"><input type="checkbox" data-er="lines"${showLines ? ' checked' : ''}> Shorelines by year</label>
${yearBar}
<label class="er-check"><input type="checkbox" data-er="spots"${showSpots ? ' checked' : ''}> Rate of change along the shore</label>
<div class="er-bar" style="background:linear-gradient(to right, ${LOSS}, ${NONE}, ${GAIN})"></div>
<div class="er-ends"><span>Losing ${MAXR} m a year or more</span><span>No change</span><span>Building out ${MAXR} m a year or more</span></div>
<label class="er-check"><input type="checkbox" data-er="armour"${showArmour ? ' checked' : ''}><span class="er-swatch" style="background:${ARMOUR}"></span> Armoured shore (Province, 2023)</label>
${s ? `<p class="er-summary">Since ${years[0]}, ${s.erodingNatural}% of the natural shore has clearly moved inland, and ${s.erodingArmoured}% of the armoured shore.</p>` : ''}`;
  }
  el.addEventListener('change', (e) => {
    if (e.target.dataset.er === 'lines') showLines = e.target.checked;
    if (e.target.dataset.er === 'spots') showSpots = e.target.checked;
    if (e.target.dataset.er === 'armour') showArmour = e.target.checked;
    apply();
  });
  render();

  tool.setActive = (on) => { tool.active = on; apply(); };
  tool.mount = (host) => { if (host) host.append(el); };
  tool.ready = ready;
  return tool;
};
