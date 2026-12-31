// Builds the static site into dist/ from the files in src/. No dependencies: `node build.mjs`.
// To add a map, add it to src/maps.json, pull its data with `node fetch-umap.mjs <slug>`, then rebuild.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { bestWalkStats } from './walks.mjs';
import { walkHeatmap } from './heatmap.mjs';
import { streetsTraffic } from './traffic.mjs';

const OUT = 'dist';
const read = (file) => JSON.parse(readFileSync(join('src', file), 'utf8'));
const site = read('site.json');
const { categories, maps } = read('maps.json');
const resources = read('resources.json');
const reports = read('reports.json');
const lookup = read('lookup.json');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mapHref = (m) => (m.source === 'external' ? m.url : `/${m.slug}`);

// ---------- Icons ----------

const icons = {
  facebook: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z"/></svg>',
  legend: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="3" y="4.5" width="4" height="4" rx="1" fill="currentColor"/><rect x="3" y="10" width="4" height="4" rx="1" fill="currentColor"/><rect x="3" y="15.5" width="4" height="4" rx="1" fill="currentColor"/><path d="M10 6.5h11M10 12h11M10 17.5h11" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 4M17 6h2.5a2.5 2.5 0 0 1-2.6 4M12 14v4M8 20.5h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  // camera with a plus at the top right (submit.js removes the .plus path to reuse it as a plain camera)
  camera: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 10h2.5l1.3-2.2h6.4l1.3 2.2H17a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="10" cy="14.6" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path class="plus" d="M20 1.5v7M16.5 5h7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  gallery: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="13" y="3" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="3" y="13" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="13" y="13" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  drop: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3c3.5 4.4 6 7.9 6 11a6 6 0 0 1-12 0c0-3.1 2.5-6.6 6-11z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  info: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 10.5v6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="7.3" r="1.4" fill="currentColor"/></svg>',
  externalArrow: '<span aria-hidden="true">&#8599;</span>',
};

// ---------- Shared page parts ----------

// `path` (like "/walking") sets the page's address for link previews; `image` is the preview picture.
// Map pages use their card photo (640x360); other pages fall back to the logo.
// Seasonal maps (`season` in maps.json, e.g. Christmas Lights) take votes Dec 1 to Dec 24 and new locations Dec 1 to Dec 20, Atlantic time (winners announced Christmas Day). A season is named for
// its December (Dec 2026 = 2026, still 2026 until Dec 1, 2027); off-season it's the last one that ran. Sets window.SEASON = { year, open, submitOpen, top }
// on every page. src/worker.js has the same rule (keep them in step). On the dev site `?today=2027-03-01` pretends it's that day.
const seasonScript = `window.SEASON = (() => {
  const q = ['127.0.0.1', 'localhost'].includes(location.hostname) && new URLSearchParams(location.search).get('today');
  const atl = new Date((q ? Date.parse(q + 'T12:00:00Z') : Date.now()) - 4 * 3600e3);
  const y = atl.getUTCFullYear(), m = atl.getUTCMonth();
  return { year: m === 11 ? y : y - 1, open: m === 11 && atl.getUTCDate() <= 24, submitOpen: m === 11 && atl.getUTCDate() <= 20, top: m === 11 };
})();
// What voting maps say when the vote counts don't load. The usual cause is D1's daily limit, which resets at 8 pm Atlantic (midnight UTC).
window.countsDown = (what) => (new Date(Date.now() - 4 * 3600e3).getUTCHours() < 20
  ? 'The vote counts can’t be shown right now. ' + what + ' will be up after 8:00 pm tonight.'
  : 'The vote counts didn’t load. Refresh the page in a few minutes to try again.');`;
const head = ({ title, description, path, image, extraHead = '' }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="darkreader-lock">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(site.name)}">
${path ? `<meta property="og:url" content="${site.url}${path}">\n<link rel="canonical" href="${site.url}${path}">\n` : ''}<meta property="og:image" content="${site.url}${image || '/static/logo.png'}">
${image ? `<meta property="og:image:width" content="640">
<meta property="og:image:height" content="360">
<meta name="twitter:card" content="summary_large_image">
` : ''}<meta name="theme-color" content="#1f2125">
<link rel="icon" href="/static/favicon.png">
<script>if (['127.0.0.1', 'localhost'].includes(location.hostname)) document.querySelector('link[rel=icon]').href = '/static/favicon-dev.png'; // grey tab icon on the dev site</script>
<script>${seasonScript}</script>
<link rel="apple-touch-icon" href="/static/apple-touch-icon.png">
${extraHead}<link rel="stylesheet" href="/static/style.css">
<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "dcb4e8cff9d44692b51cd52b5c36fafe"}'></script>
<script defer src="https://stats.kronemeyer.ca/script.js" data-website-id="7e03296d-3fb1-406a-ba65-80cdfdebfbcf" data-domains="www.stratfordmaps.ca,stratfordmaps.ca"></script>
</head>`;

const facebookLink = `<a class="social" href="${esc(site.facebookUrl)}" target="_blank" rel="noopener" aria-label="Stratford Maps on Facebook" title="Facebook">${icons.facebook}</a>`;
const logo = '<img src="/static/logo-96.png" alt="" width="36" height="36">';

const navLinks = [['/lookup', '<span class="nav-long">Address </span>Lookup'], ['/reports', 'Reports'], ['/resources', 'Resources'], ['/about', 'About']];
const navHtml = (path) => `<nav>${navLinks.map(([href, label]) => `<a href="${href}"${path === href || path?.startsWith(`${href}/`) ? ' aria-current="page"' : ''}>${label}</a>`).join('')}${facebookLink}</nav>`;
const siteHeader = (path) => `<header class="site-header">
  <a class="brand" href="/">${logo}<span>${esc(site.name)}</span></a>
  ${navHtml(path)}
</header>`;

const footer = `<footer class="site-footer">
  <p>An independent project, <strong>not affiliated with the Town of Stratford</strong>.</p>
</footer>`;

// A normal page: header, content, footer.
const page = ({ title, description, path, body, bodyAttrs = '', scripts = '' }) => `${head({ title, description, path })}
<body class="site"${bodyAttrs}>
${siteHeader(path)}
<main class="page">
${body}
</main>
${footer}
${scripts}</body>
</html>
`;

// ---------- Home ----------

// `"festive": true` in maps.json: the title's letters alternate green and red (screen readers get the plain title).
const titleHtml = (m) => {
  if (!m.festive) return esc(m.title);
  let n = 0;
  const letters = [...m.title].map((c) => (c === ' ' ? ' ' : `<span class="festive-${n++ % 2 ? 'red' : 'green'}">${esc(c)}</span>`)).join('');
  return `<span class="sr-only">${esc(m.title)}</span><span aria-hidden="true">${letters}</span>`;
};
const card = (m) => {
  const external = m.source === 'external';
  return `<a class="card" href="${esc(mapHref(m))}"${external ? ' target="_blank" rel="noopener"' : ''}>
  <div class="thumb thumb--${esc(m.category)}">${m.thumb ? `<img src="${esc(m.thumb)}" alt="" loading="lazy">` : ''}</div>
  <div class="card-body"><h3>${titleHtml(m)}${external ? ` ${icons.externalArrow}` : ''}</h3><p>${esc(m.description)}</p>${external ? '<span class="badge">External</span>' : ''}</div>
</a>`;
};

const homeBody = `<section class="intro">
  <h1 class="sr-only">${esc(site.name)}</h1>
  <p>${esc(site.tagline)}</p>
</section>
${categories.map((c) => `<section class="category"${c.seasonal ? ' data-seasonal' : ''}>
  <h2>${esc(c.title)}</h2>
  <div class="grid">
${maps.filter((m) => m.category === c.id).map(card).join('\n')}
  </div>
</section>`).join('\n')}
<script>// Seasonal sections (\`"seasonal": true\` categories) are at the top all December; from January 1 they move below all the others. Runs before the page shows.
if (!SEASON.top) { const all = document.querySelectorAll('section.category'); for (const s of document.querySelectorAll('section[data-seasonal]')) all[all.length - 1].after(s); }</script>`;

// ---------- About and Resources ----------

const messageMe = `<a href="${esc(site.facebookUrl)}">Message me on Facebook</a>`;

const aboutBody = `<article class="prose">
<h1>About</h1>
<p>Hi, I&rsquo;m <a href="https://kronemeyer.ca">Derek Kronemeyer</a>, and I live here in Stratford. I started this site because I love maps, and I found the ones that already existed were often hard to use, out of date, or hard to find. So I started building my own, pulling together information from many different sources and laying it out so it&rsquo;s easier to follow.</p>
<p>I&rsquo;ve done my best to make these maps accurate and useful, but they aren&rsquo;t official documents. They&rsquo;re meant for general reference, not as official records.</p>
<h2 id="services">Maps for your community</h2>
<p>I also build maps like these for other municipalities and organizations. If your community has information that would be easier to understand on a map, such as trails, parks, wards or local services, I&rsquo;d be happy to talk about what that could look like. Email <a href="mailto:${esc(site.contactEmail)}">${esc(site.contactEmail)}</a>.</p>
<h2>Independence</h2>
<p>Stratford Maps is an independent project. It is <strong>not affiliated with, or endorsed by, the Town of Stratford</strong> or any government agency. The maps come from public sources and my own work, and they may not reflect the most recent changes, so please check official sources before relying on anything important.</p>
<h2 id="privacy">Privacy</h2>
<p>I count visits with Cloudflare Web Analytics, which doesn&rsquo;t use cookies. The Address Lookup also records which addresses are looked up and when, so I can see how it&rsquo;s being used. It doesn&rsquo;t record anything about who did the search, like your IP address, and I never share it.</p>
<h2 id="feedback">Feedback</h2>
<p>Have a question, spotted something that looks off, or know of something I should add? I&rsquo;d like to hear from you. These maps are always a work in progress, and corrections and ideas help make them better for everyone. ${messageMe}.</p>
<h2>Credits</h2>
<p>The maps are made with <a href="https://umap-project.org/">uMap</a>, an open source map editor I run myself, and drawn on this site with <a href="https://maplibre.org/">MapLibre</a>. Aerial imagery is from Esri and from the Town of Stratford&rsquo;s 2018 and 2025 aerial photos. The 1935, 1958, 1968, 2000 and 2020 photos are from GeoPEI: PEI Historical Maps, Geospatial Research in Atlantic Canadian History, The GeoREACH Lab, UPEI, courtesy of Natural Resources Canada and the Government of Prince Edward Island. The 1974, 1990 and 2010 photos are from the Government of Prince Edward Island. The 1880 and 1915 maps are from the Town of Stratford. The street map is from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>.</p>
</article>`;

const resourceGroups = [...new Set(resources.map((r) => r.group))];
const resourceLink = (r) => `  <li><a class="resource" href="${esc(r.url)}" target="_blank" rel="noopener"><strong>${esc(r.title)} ${icons.externalArrow}</strong><span>${esc(r.description)}</span></a></li>`;

const resourcesBody = `<article class="prose">
<h1>Resources</h1>
<p>Other useful maps and tools for Stratford and PEI.</p>
${resourceGroups.map((group) => `<h2>${esc(group)}</h2>
<ul class="resources">
${resources.filter((r) => r.group === group).map(resourceLink).join('\n')}
</ul>`).join('\n')}
<p>Know of a resource I should add? ${messageMe}.</p>
</article>`;

// ---------- Reports ----------

// Reports are snapshots, not kept up to date, so each shows its publish month (month + year only).
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const published = (r) => { const [y, m] = r.published.split('-').map(Number); return `Published ${MONTHS[m - 1]} ${y}`; };

const reportLink = (r) => `  <li><a class="resource" href="/reports/${esc(r.slug)}"><strong>${esc(r.title)}${r.status ? ` <span>(${esc(r.status)})</span>` : ''}</strong><span>${esc(r.description)}</span><span>${published(r)}</span></a></li>`;

const reportsBody = `<article class="prose">
<h1>Reports</h1>
<p>A closer look at information from the Town, laid out so it&rsquo;s easier to follow. These reports are my own work. <strong>The Town of Stratford has not reviewed or endorsed them.</strong></p>
<ul class="resources">
${reports.map(reportLink).join('\n')}
</ul>
</article>`;

// A report's page is src/reports/<slug>.html (with {{title}}, {{published}}, {{facebook}}) plus /static/reports/<slug>.js if present; otherwise a stub.
// The Town asked (Dec 2026) that every report say it has not reviewed or endorsed it, so the date line always carries that note.
const publishedLine = (r) => `<p class="muted small">${published(r)}<br>The Town of Stratford has not reviewed or endorsed this report.</p>`;
const reportBody = (r) => {
  const file = join('src', 'reports', `${r.slug}.html`);
  if (existsSync(file)) return readFileSync(file, 'utf8').replaceAll('<p class="muted small">{{published}}</p>', publishedLine(r)).replaceAll('{{title}}', esc(r.title)).replaceAll('{{published}}', published(r)).replaceAll('{{facebook}}', esc(site.facebookUrl));
  return `<article class="prose">
<p class="muted small"><a href="/reports">Reports</a></p>
<h1>${esc(r.title)}</h1>
${publishedLine(r)}
<p>${esc(r.description)} It isn&rsquo;t ready yet.</p>
</article>`;
};
// `scripts` in reports.json: shared files in src/static/reports/ that load before the report's own script (e.g. figures two reports use).
const reportScripts = (r) => [...(r.scripts || []), r.slug].filter((n) => existsSync(join('src', 'static', 'reports', `${n}.js`))).map((n) => `<script src="/static/reports/${n}.js"></script>
`).join('');

// ---------- Address Lookup ----------

// The address data loads from /static/data/lookup.json (fetch-lookup.mjs); people and phone numbers come from src/lookup.json.
const checked = new Date(`${lookup.checked}T12:00:00`).toLocaleDateString('en-CA', { year: 'numeric', month: 'long' }); // month and year only, never the day
const phoneLink = (n) => `<a href="tel:${n.replace(/\D/g, '')}">${esc(n)}</a>`;
const lookupBody = `<article class="lookup">
<h1>Address Lookup</h1>
<p class="lede">Type your Stratford address to see your blue bag day, who represents you, your zoning and more.</p>
<div class="search">
  <label for="address" class="sr-only">Your address</label>
  <input id="address" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="address-list" autocomplete="off" spellcheck="false" placeholder="Start typing, like 234 Shakespeare">
  <ul id="address-list" role="listbox" aria-label="Matching addresses" hidden></ul>
</div>
<p id="lookup-status" class="muted" role="status"></p>
<div id="results" aria-live="polite" hidden></div>
<section class="everyone">
  <h2>For all of Stratford</h2>
  <dl class="phones">
${lookup.emergency.map((e) => `    <div class="row"><dt>${esc(e.label)}${e.note ? `<br><span class="muted">${esc(e.note)}</span>` : ''}</dt><dd>${phoneLink(e.phone)}</dd></div>`).join('\n')}
  </dl>
  <p>${lookup.services.map((s) => `${esc(s.label)}: ${esc(s.value)}`).join(' &middot; ')}</p>
  <p class="muted">Phone numbers and names were last checked in ${checked}. If something looks wrong, please <a href="${esc(site.facebookUrl)}">let me know on Facebook</a>.</p>
</section>
<section class="everyone">
  <h2>What the lookup shows</h2>
  <p>For any address in Stratford, PEI, the lookup shows your blue bag day and green and black cart days, your ward, mayor and councillors, your MLA and provincial district, and your MP and federal riding. It also shows the property&rsquo;s zoning, whether it&rsquo;s in a flood area on the Town&rsquo;s flood map, the nearest T3 Transit bus stop and its routes, and the nearest park and playground by walking distance, each with a link to walking directions.</p>
</section>
<p class="muted small">This page is for general reference, not an official record. Addresses, wards, districts and collection zones are from the Province of PEI, zoning and flood areas from the Town of Stratford, bus stops from T3 Transit, and parks and playgrounds from my <a href="/parks">Parks map</a>. Addresses looked up here are counted, see <a href="/about#privacy">Privacy</a>.</p>
</article>`;

// ---------- Not found ----------

// A dashed route that wanders, loops back on itself and ends at a pin in the middle of nowhere.
const notFoundBody = `<article class="lost">
<svg viewBox="0 0 320 160" width="320" height="160" aria-hidden="true">
  <path d="M14 140 C 60 150, 70 96, 110 104 S 150 150, 182 118 S 150 52, 196 46 S 260 96, 228 112 S 196 70, 252 60" fill="none" stroke="var(--muted)" stroke-width="3" stroke-dasharray="7 7" stroke-linecap="round"/>
  <circle cx="14" cy="140" r="5" fill="var(--muted)"/>
  <path d="M276 66 c-12-16-18-24-18-33 a18 18 0 0 1 36 0 c0 9-6 17-18 33z" fill="var(--pin)"/>
  <circle cx="276" cy="33" r="6.5" fill="var(--bg)"/>
</svg>
<h1>Lost? Even with all these maps?</h1>
<p>This page doesn&rsquo;t exist, or it&rsquo;s moved somewhere else. Let&rsquo;s get you back on track.</p>
<a class="button" href="/">Back to the maps</a>
</article>`;

// ---------- Map pages ----------

// A full-screen map drawn by /static/mapgl.js from /static/data/<slug>.json (made by fetch-umap.mjs).
// The uMap Info text as plain paragraphs, so search engines read it without running the map script (mapgl.js swaps in the rich version).
const infoText = (m) => {
  const d = JSON.parse(readFileSync(join('src', 'static', 'data', `${m.slug}.json`), 'utf8'));
  return String(d.description || m.description || '').replace(/\{\{[^}]*\}\}/g, ' ').replace(/\[\[[^|\]]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[[^\]]*\]\]/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\*/g, '')
    .split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('') + infoLinks(m);
};
// Street names drawn over the aerial backgrounds (mapgl.js), from the Roads layer of the Streets map.
// Suffixes are shortened like Google's (Millennium Dr); `r` ranks the street so main roads are named first, zoomed further out.
const SHORT = { Drive: 'Dr', Road: 'Rd', Lane: 'Ln', Crescent: 'Cres', Avenue: 'Ave', Court: 'Ct', Heights: 'Hts', Terrace: 'Terr', Street: 'St', Boulevard: 'Blvd', Place: 'Pl', Highway: 'Hwy' };
const RANK = { Highway: 0, Arterial: 0, Commercial: 1, Residential: 1, Private: 2 };
const streetsData = JSON.parse(readFileSync(join('src', 'static', 'data', 'streets.json'), 'utf8'));
const roads = [...streetsData.layers, ...(streetsData.dataOnly || [])].find((l) => l.name === 'Roads');
const streetLabels = JSON.stringify({ type: 'FeatureCollection', features: roads.features.filter((f) => f.properties.name && f.properties.name !== 'Roundabout').map((f) => {
  const { name, Suffix, Type } = f.properties;
  return { type: 'Feature', properties: { n: SHORT[Suffix] && name.endsWith(` ${Suffix}`) ? `${name.slice(0, -Suffix.length)}${SHORT[Suffix]}` : name, r: RANK[Type] ?? 1 }, geometry: f.geometry };
}) });
const streetLabelsUrl = `/static/data/street-labels.json?v=${createHash('md5').update(streetLabels).digest('hex').slice(0, 8)}`;
// Civic numbers for every map over the aerials, zoomed in, already placed on each building (civic-numbers.json, jobs/parcels/build.py).
const civicLabels = JSON.stringify({ type: 'FeatureCollection', features: JSON.parse(readFileSync(join('src', 'static', 'data', 'civic-numbers.json'), 'utf8')).map(([t, x, y]) => ({ type: 'Feature', properties: { t }, geometry: { type: 'Point', coordinates: [x, y] } })) });
const civicLabelsUrl = `/static/data/civic-labels.json?v=${createHash('md5').update(civicLabels).digest('hex').slice(0, 8)}`;

// `infoLinks` in maps.json: site links under a map's Info text, e.g. the walking network page (mapgl.js adds them too),
// then the same "report a correction" line on every map.
const correctionLine = `<p class="info-link">Spotted something that looks off on this map? <a href="${esc(site.facebookUrl)}">Message me on Facebook</a>.</p>`;
const infoLinks = (m) => (m.infoLinks || []).map((l) => `<p class="info-link"><a href="${esc(l.href)}">${esc(l.text)}</a></p>`).join('') + correctionLine;
// Walking map Heatmap tab (`walkHeatmap` in maps.json): the scores, worked out here with Navigation's routing (heatmap.mjs).
const heat = {};
for (const m of maps.filter((x) => x.walkHeatmap)) {
  const h = await walkHeatmap({ route: m.route, skipResources: m.walkHeatmap.skipResources || [] }, '.');
  const url = `/static/data/walk-heatmap-${m.slug}.bin?v=${createHash('md5').update(h.bin).digest('hex').slice(0, 8)}`;
  heat[m.slug] = { ...h, cfg: { ...m.walkHeatmap, ...h.meta, url } };
}

const mapPage = (m) => `${head({
  title: `${m.title} | ${site.name}`,
  description: m.description,
  path: `/${m.slug}`,
  image: m.thumb,
  extraHead: '<link rel="stylesheet" href="/static/vendor/maplibre-gl/maplibre-gl.css">\n',
})}
<body class="map-page">
<header class="map-bar">
  <a class="brand" href="/" title="All maps">${logo}<span class="brand-name">${esc(site.name)}</span></a>
  <span class="sep" aria-hidden="true">/</span>
  <h1>${titleHtml(m)}</h1>
  ${navHtml()}
</header>
<div class="map-wrap">
  <div id="map" role="region" aria-label="${esc(m.title)} map"></div>
  <div class="map-buttons">
    <button type="button" id="map-key" aria-label="Map key" title="Map key" aria-controls="key-panel" aria-expanded="false">${icons.legend}<span>Map key</span></button>
    <button type="button" id="map-info" aria-label="Info" title="Info" aria-controls="info-panel" aria-expanded="false">${icons.info}<span>Info</span></button>
    ${m.leaderboard ? `<button type="button" id="map-leaders" aria-label="Leaderboard" title="Leaderboard" aria-controls="leaders-panel" aria-expanded="false">${icons.trophy}<span>Leaderboard</span></button>` : ''}
    ${m.submissions ? `<button type="button" id="map-submit" aria-label="Add a location" title="Add a location" aria-controls="submit-panel" aria-expanded="false">${icons.camera}<span>Add a location</span></button>` : ''}
    ${m.gallery ? `<a href="/${esc(m.slug)}/gallery" aria-label="Gallery" title="Gallery">${icons.gallery}<span>Gallery</span></a>` : ''}
    ${m.flow && !(m.views || []).some((v) => v.tool === 'flow') ? `<button type="button" id="map-flow" aria-label="Trace Water" title="Trace Water" aria-pressed="false">${icons.drop}<span>Trace Water</span></button>` : ''}
  </div>
  <div id="key-panel" class="map-panel" hidden></div>
  <div id="info-panel" class="map-panel map-panel--info" hidden>${infoText(m)}</div>
  ${m.leaderboard ? '<div id="leaders-panel" class="map-panel map-panel--leaders" hidden></div>' : ''}
  ${m.submissions ? '<div id="submit-panel" class="map-panel map-panel--submit" hidden></div>' : ''}
</div>
<script>window.MAP_CONFIG = ${JSON.stringify({ title: m.title, description: m.description, data: `/static/data/${m.slug}.json`, oneLayer: !!m.oneLayer, background: m.background || null, dates: m.dates || null, search: !!m.search, searchPlaceholder: m.searchPlaceholder || null, leaderboard: m.leaderboard || null, done: m.done || null, components: m.components || null, flow: m.flow || null, waterLevel: m.waterLevel || null, erosion: m.erosion || null, coast: m.coast || null, compare: m.compare || null, walkHeatmap: heat[m.slug]?.cfg || null, route: m.route || null, bestWalks: m.bestWalks ? { ...m.bestWalks, stats: bestWalkStats(JSON.parse(readFileSync(join('src', 'static', 'data', `${m.slug}.json`), 'utf8')), m.bestWalks, join('src', 'static', 'flow', '2m')) } : null, heatmap: m.heatmap || null, areaDots: !!m.areaDots, streets: m.streets || null, parcels: m.parcels || null, parcelMap: m.parcelMap || null, combo: m.combo || null, views: m.views || null, insetOutlines: m.insetOutlines || null, infoLinks: m.infoLinks || null, facebookUrl: site.facebookUrl, pickOne: m.pickOne || null, exclusive: m.exclusive || null, layerNotes: m.layerNotes || null, spread: !!m.spread, votes: m.votes ? m.slug : null, submit: m.submissions ? m.slug : null, season: m.season || null, turnstileKey: m.submissions ? site.turnstileSiteKey : null, streetLabels: streetLabelsUrl, civicLabels: civicLabelsUrl })};</script>
<script src="/static/vendor/maplibre-gl/maplibre-gl.js"></script>
${m.flow ? '<script src="/static/flow.js"></script>\n' : ''}${m.route ? '<script src="/static/walkcore.js"></script>\n<script src="/static/route.js"></script>\n' : ''}${m.waterLevel ? '<script src="/static/waterlevel.js"></script>\n' : ''}${m.erosion ? '<script src="/static/erosion.js"></script>\n' : ''}${m.coast ? '<script src="/static/coast.js"></script>\n' : ''}${m.compare ? '<script src="/static/compare.js"></script>\n' : ''}${m.walkHeatmap ? '<script src="/static/walkheat.js"></script>\n' : ''}${m.streets ? '<script src="/static/trafficcore.js"></script>\n<script src="/static/streets.js"></script>\n' : ''}${m.parcels ? '<script src="/static/parcels.js"></script>\n' : ''}${m.combo ? '<script src="/static/combo.js"></script>\n' : ''}${m.parcelMap ? '<script src="/static/parcelmap.js"></script>\n' : ''}<script src="/static/mapgl.js"></script>${m.submissions ? '\n<script src="/static/submit.js"></script>' : ''}
</body>
</html>
`;

// The walking network page: what Navigation finds routes on (drawn by /static/network.js), linked from the Walking Info.
const networkPage = () => `${head({
  title: `Walking network | ${site.name}`,
  description: 'The walking network behind Navigation on the Walking map: walking routes, sidewalks and the edges of every street.',
  path: '/walking/network',
  extraHead: '<link rel="stylesheet" href="/static/vendor/maplibre-gl/maplibre-gl.css">\n',
})}
<body class="map-page">
<header class="map-bar">
  <a class="brand" href="/" title="All maps">${logo}<span class="brand-name">${esc(site.name)}</span></a>
  <span class="sep" aria-hidden="true">/</span>
  <h1><a href="/walking">Walking</a> / Network</h1>
  ${navHtml()}
</header>
<div class="map-wrap">
  <div id="map" role="region" aria-label="Walking network map"></div>
  <div class="map-panel net-panel" id="net-key">
    <p>This is what Navigation finds routes on: the walking routes from the Walking map, plus both edges of every street, since that's where people walk when there's no sidewalk. Low-tide routes and private roads are only used when you tick them.</p>
    <p><a href="/walking?view=navigation">Back to Navigation</a></p>
  </div>
</div>
<script src="/static/vendor/maplibre-gl/maplibre-gl.js"></script>
<script src="/static/network.js"></script>
</body>
</html>
`;

// `"gallery": true` in maps.json (maps with votes, e.g. Christmas Lights): /<slug>/gallery, every place's photo in a grid
// to sort and vote on (drawn by /static/gallery.js from the map's data file).
// The photo files that have a small copy in photos/<map>/thumbs/ (copied by fetch-umap.mjs): the grid uses those.
const thumbsOf = (m) => { const dir = join('src', 'static', 'data', 'photos', m.slug, 'thumbs'); return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.jpg')) : []; };
const galleryPage = (m) => `${head({
  title: `${m.title} Gallery | ${site.name}`,
  description: `Every photo on the ${m.title} map in one place. Sort by street, newest, nearest or most votes.`,
  path: `/${m.slug}/gallery`,
  image: m.thumb,
})}
<body class="gallery-page">
<header class="map-bar">
  <a class="brand" href="/" title="All maps">${logo}<span class="brand-name">${esc(site.name)}</span></a>
  <span class="sep" aria-hidden="true">/</span>
  <h1><a href="/${esc(m.slug)}" class="gallery-back">${titleHtml(m)}</a> / Gallery</h1>
  ${navHtml()}
</header>
<main class="gallery">
  <div class="gallery-bar">
    <div class="gallery-sort" id="gallery-sort" role="group" aria-label="Sort by">
      <button type="button" data-sort="street" aria-pressed="false">Street</button><button type="button" data-sort="newest" aria-pressed="true">Newest</button><button type="button" data-sort="nearest" aria-pressed="false">Nearest</button><button type="button" data-sort="votes" aria-pressed="false">Most votes</button>
    </div>
    <span id="gallery-count" class="muted"></span>
    <button type="button" id="gallery-slideshow" class="gallery-slideshow" disabled><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>Play Slideshow</button>
    <a class="gallery-map" href="/${esc(m.slug)}">Back to the map</a>
  </div>
  <p id="gallery-status" class="gallery-status" role="status"></p>
  <div id="gallery-grid" class="gallery-grid" aria-busy="true"></div>
</main>
<div id="gallery-viewer" class="gallery-viewer" role="dialog" aria-modal="true" aria-label="Photo" hidden>
  <div class="gv-caption"></div>
  <div class="gv-stage"><img class="gv-pic on" alt=""><img class="gv-pic" alt=""></div>
  <div class="gv-controls"><button type="button" class="gv-btn gv-play" aria-pressed="false" aria-label="Play slideshow" title="Play slideshow"><svg class="i-play" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg><svg class="i-stop" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/></svg></button></div>
  <button type="button" class="gv-btn gv-full" aria-label="Full screen" title="Full screen" hidden><svg class="i-expand" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><svg class="i-shrink" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
  <button type="button" class="gv-btn gv-close" aria-label="Close" title="Close"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button>
  <button type="button" class="gv-btn gv-prev" aria-label="Previous photo" title="Previous"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
  <button type="button" class="gv-btn gv-next" aria-label="Next photo" title="Next"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
</div>
<script>window.GALLERY_CONFIG = ${JSON.stringify({ map: m.slug, data: `/static/data/${m.slug}.json`, mapUrl: `/${m.slug}`, season: m.season || null, thumbs: thumbsOf(m) })};</script>
<script src="/static/gallery.js"></script>
</body>
</html>
`;

// Old Google Sites addresses send visitors to the new page.
const redirect = (to) => `<!doctype html><meta charset="utf-8"><title>Redirecting</title><meta http-equiv="refresh" content="0; url=${to}"><link rel="canonical" href="${to}"><a href="${to}">Continue</a>\n`;

// ---------- Build ----------

// Cache busting: "/static/x.png" becomes "/static/x.png?v=<content hash>", so browsers fetch changed files.
const bust = (html) => html.replace(/"\/static\/([\w./-]+)"/g, (whole, file) => {
  if (!statSync(join('src', 'static', file), { throwIfNoEntry: false })?.isFile()) return whole; // folders (e.g. elevation tiles) stay as they are
  const hash = createHash('md5').update(readFileSync(join('src', 'static', file))).digest('hex').slice(0, 8);
  return `"/static/${file}?v=${hash}"`;
});
const writePage = (path, html) => {
  mkdirSync(join(OUT, path), { recursive: true });
  writeFileSync(join(OUT, path, 'index.html'), bust(html));
};

rmSync(OUT, { recursive: true, force: true });
cpSync(join('src', 'static'), join(OUT, 'static'), { recursive: true });
writeFileSync(join(OUT, 'static', 'data', 'street-labels.json'), streetLabels);
writeFileSync(join(OUT, 'static', 'data', 'civic-labels.json'), civicLabels);
for (const [slug, h] of Object.entries(heat)) writeFileSync(join(OUT, 'static', 'data', `walk-heatmap-${slug}.bin`), h.bin);
// Streets map Traffic layer (`streetsTraffic` in maps.json): worked out here (traffic.mjs) and added to the map's data
// just below the layer named in `below` in the Map key (the data lists the bottom layer first).
for (const m of maps.filter((x) => x.streetsTraffic)) {
  const file = join('src', 'static', 'data', `${m.slug}.json`), d = JSON.parse(readFileSync(file, 'utf8'));
  const { layer } = streetsTraffic(m.streetsTraffic, d, '.');
  d.layers.splice(Math.max(0, d.layers.findIndex((l) => l.name === m.streetsTraffic.below)), 0, layer);
  writeFileSync(join(OUT, 'static', 'data', `${m.slug}.json`), JSON.stringify(d));
}
// Each address's spot is its number on the building (civic-numbers.json), not the Province's address point, which often sits
// out by the road: the Address Lookup and Navigation start there (Derek 2026-12-16). Two numbers with one address (one on
// each piece of a lot): the one nearest the address point. No number (29 addresses): the address point stays.
{
  const data = JSON.parse(readFileSync(join('src', 'static', 'data', 'lookup.json'), 'utf8'));
  const spots = new Map();
  for (const [t, x, y, street] of JSON.parse(readFileSync(join('src', 'static', 'data', 'civic-numbers.json'), 'utf8'))) {
    const key = `${t} ${street}`;
    spots.set(key, [...(spots.get(key) || []), [x, y]]);
  }
  const [iNo, iSt, iLon, iLat] = ['no', 'street', 'lon', 'lat'].map((f) => data.fields.indexOf(f));
  for (const r of data.addresses) {
    const near = spots.get(`${r[iNo]} ${data.streets[r[iSt]]}`);
    if (near) [r[iLon], r[iLat]] = near.reduce((b, p) => (Math.hypot(p[0] - r[iLon], p[1] - r[iLat]) < Math.hypot(b[0] - r[iLon], b[1] - r[iLat]) ? p : b));
  }
  writeFileSync(join(OUT, 'static', 'data', 'lookup.json'), JSON.stringify(data));
}
// Every Stratford civic address, one "slug|12 Keppoch Road" per line, from the Address Lookup data. The photo submissions
// form suggests from it and the Worker checks against it (a text search, so it stays well inside the Worker's CPU limit).
{
  const { streets, addresses } = JSON.parse(readFileSync(join('src', 'static', 'data', 'lookup.json'), 'utf8'));
  const lines = addresses.map(([no, street]) => `${no} ${streets[street]}`).map((a) => `${a.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}|${a}`);
  writeFileSync(join(OUT, 'static', 'data', 'addresses.txt'), `\n${lines.join('\n')}\n`);
}

writePage('', page({ title: `${site.name} | maps of Stratford, PEI`, description: site.tagline, path: '/', body: homeBody }));
writePage('about', page({ title: `About | ${site.name}`, description: 'About Stratford Maps, an independent mapping project.', path: '/about', body: aboutBody }));
writePage('lookup', page({ title: `Address Lookup | ${site.name}`, description: 'Look up your Stratford address: blue bag day, councillors, MLA, MP, zoning, flood risk and more.', path: '/lookup', body: lookupBody,
  bodyAttrs: ' data-lookup="/static/data/lookup.json"', scripts: `<script>window.LOOKUP_INFO = ${JSON.stringify(lookup)}; window.WALK_ROUTE = ${JSON.stringify(maps.find((m) => m.slug === 'walking').route)};</script>
<script src="/static/walkcore.js"></script>
<script src="/static/lookup.js"></script>
` }));
writePage('reports', page({ title: `Reports | ${site.name}`, description: 'A closer look at information from the Town of Stratford.', path: '/reports', body: reportsBody }));
for (const r of reports) writePage(`reports/${r.slug}`, page({ title: `${r.title} | ${site.name}`, description: r.description, path: `/reports/${r.slug}`, body: reportBody(r), scripts: reportScripts(r) }));
writePage('resources', page({ title: `Resources | ${site.name}`, description: 'Other useful maps and tools for Stratford and PEI.', path: '/resources', body: resourcesBody }));
writeFileSync(join(OUT, '404.html'), bust(page({ title: `Page not found | ${site.name}`, description: 'Page not found.', body: notFoundBody })));
writePage('home', redirect('/'));
writePage('feedback', redirect('/about#feedback'));
writePage('wards', redirect('/electoral-boundaries')); // renamed 2026-11-28 (was Municipal Wards)
writePage('house-stats', redirect('/pools-and-solar')); // became Pools and Solar 2026-12 ($1M sales, Blurred and Waterfront dropped)
writePage('postal-services', redirect('/')); // dropped 2026-12-05 (map kept in uMap, postal-services_15)

const mapsWithPages = maps.filter((m) => m.source === 'umap' || m.source === 'hub'); // hub: data file written by a job (Building Permits draft)
writePage('walking/network', networkPage());
for (const m of mapsWithPages) {
  if (!existsSync(join('src', 'static', 'data', `${m.slug}.json`))) throw new Error(`No data for ${m.slug}: run \`node fetch-umap.mjs ${m.slug}\` first.`);
  writePage(m.slug, mapPage(m));
  if (m.gallery) writePage(`${m.slug}/gallery`, galleryPage(m));
}

// Search engines: list every real page (not redirects or the 404) and point crawlers at the list.
const sitemapPaths = ['/', '/about', '/lookup', '/reports', ...reports.map((r) => `/reports/${r.slug}`), '/resources', ...mapsWithPages.flatMap((m) => (m.gallery ? [`/${m.slug}`, `/${m.slug}/gallery`] : [`/${m.slug}`]))];
writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapPaths.map((p) => `<url><loc>${site.url}${p}</loc></url>`).join('\n')}
</urlset>
`);
writeFileSync(join(OUT, 'robots.txt'), `User-agent: *
Allow: /

Sitemap: ${site.url}/sitemap.xml
`);
console.log(`Built ${mapsWithPages.length} map pages into ${OUT}/`);
