// The site is static files (dist/, served by Cloudflare). This Worker adds three things, stored in the D1 database bound as DB:
// - POST /api/lookup records which address someone looked up on the Address Lookup page.
// - Votes on maps with `"votes": true` in maps.json: POST /api/vote adds one, GET /api/votes?map=<slug> gives the counts.
// - Photo submissions on maps with `"submissions": true`: POST /api/submit puts the photo in R2 (bound as SUBMISSIONS) and a
//   pending row in D1. The stats app on elsa lists, fetches and approves or rejects them through /api/submissions*, which need
//   the SUBMISSIONS_KEY secret. Turnstile (TURNSTILE_SECRET) keeps bots out.
// None of it stores anything about the person (no IP, no browser details). Everything else goes straight to the static files.

const LOOKUPS = `CREATE TABLE IF NOT EXISTS lookups (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  address TEXT NOT NULL,
  how TEXT NOT NULL
)`;
const VOTES = `CREATE TABLE IF NOT EXISTS votes (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  map TEXT NOT NULL,
  feature TEXT NOT NULL
)`;
const SUBMISSIONS = `CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  map TEXT NOT NULL,
  address TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
)`;
const SHARES = `CREATE TABLE IF NOT EXISTS shares (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  map TEXT NOT NULL,
  feature TEXT NOT NULL
)`;
// Maps that take votes (keep in step with `"votes": true` in maps.json).
const VOTE_MAPS = ['christmas-lights'];
// A vote takes this long to go through. Repeat voting is allowed (refresh the page), this just slows it down.
const VOTE_WAIT_MS = 1000;

// Maps that take photo submissions (keep in step with `"submissions": true` in maps.json), and the limits on what waits in R2.
const SUBMIT_MAPS = ['christmas-lights'];
// The form shrinks every photo to 2000 px before sending (usually 0.3 to 1.5 MB), so 5 MB is room to spare; anything bigger
// didn't come from the form and is refused before it's read.
const MAX_PENDING = 100, MAX_PENDING_BYTES = 1e9, MAX_UPLOAD_BYTES = 5e6, MAX_PENDING_PER_ADDRESS = 3;

let ready; // the tables are created once per Worker instance, the first time they're needed
const tables = (env) => (ready ||= env.DB.batch([env.DB.prepare(LOOKUPS), env.DB.prepare(VOTES), env.DB.prepare(SUBMISSIONS), env.DB.prepare(SHARES)]));

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const bad = () => new Response('Bad request', { status: 400 });

const logLookup = async (request, env) => {
  let body;
  try { body = JSON.parse(await request.text()); } catch { return bad(); }
  const address = String(body.address || '').trim();
  const how = body.how === 'link' ? 'link' : 'search';
  // Only things shaped like a Stratford civic address ("12 Keppoch Road"), so the table can't fill with junk.
  if (address.length > 80 || !/^\d{1,5} [A-Za-z][A-Za-z .'-]*$/.test(address)) return bad();
  await tables(env);
  await env.DB.prepare('INSERT INTO lookups (address, how) VALUES (?, ?)').bind(address, how).run();
  return new Response(null, { status: 204 });
};

// ---------- Seasons ----------
// Seasonal maps (keep in step with `season` in maps.json): votes are open Dec 1 to Dec 24, Atlantic time (winners announced
// Christmas Day); new locations Dec 1 to Dec 20, so every house gets a few days of votes.
// A season is named for the year it starts in (Dec 2026 = 2026, until Dec 1, 2027) and has its own uMap layer ({year} filled in).
// Votes count for one season only; off-season the counts are the last season's final results. build.mjs has the same rule.
const SEASONS = { 'christmas-lights': { layer: 'Christmas {year} Locations' } };
// env.FAKE_NOW (dev site only, in .dev.vars) pretends it's that moment, to try out the off-season.
const season = (env) => {
  const now = env.FAKE_NOW ? Date.parse(env.FAKE_NOW) : Date.now();
  const atl = new Date(now - 4 * 3600e3); // Atlantic Standard Time, which is what applies on Dec 1 and Dec 25
  const y = atl.getUTCFullYear(), m = atl.getUTCMonth();
  const year = m === 11 ? y : y - 1;
  const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`; // the same text form as the votes table's `at`
  return { year, open: m === 11 && atl.getUTCDate() <= 24, submitOpen: m === 11 && atl.getUTCDate() <= 20, from: iso(Date.UTC(year, 11, 1, 4)), to: iso(Date.UTC(year, 11, 25, 4)) };
};

// The place ids votes can go to, read from the map's own data file so votes only go to places that are on the map.
// On a seasonal map, only the places on that season's layer, unless `anySeason` (a past season's place can still be shared).
const placeIds = async (request, env, map, anySeason = false) => {
  const res = await env.ASSETS.fetch(new Request(new URL(`/static/data/${map}.json`, request.url)));
  if (!res.ok) return new Set();
  const data = await res.json();
  const layer = !anySeason && SEASONS[map]?.layer.replace('{year}', season(env).year);
  return new Set(data.layers.filter((l) => !layer || l.name === layer).flatMap((l) => l.features).map((f) => f.properties?.id).filter(Boolean));
};

// Votes counted for a map: this season's on a seasonal map (as SQL + its bind values), all of them otherwise.
const voteWindow = (env, map) => {
  if (!SEASONS[map]) return ['', []];
  const s = season(env);
  return [' AND at >= ? AND at < ?', [s.from, s.to]];
};

const vote = async (request, env) => {
  let body;
  try { body = JSON.parse(await request.text()); } catch { return bad(); }
  const map = String(body.map || ''), feature = String(body.feature || '');
  if (!VOTE_MAPS.includes(map)) return bad();
  if (SEASONS[map] && !season(env).open) return refuse('closed', 403);
  if (!(await placeIds(request, env, map)).has(feature)) return bad();
  await Promise.all([tables(env), new Promise((r) => setTimeout(r, VOTE_WAIT_MS))]);
  await env.DB.prepare('INSERT INTO votes (map, feature) VALUES (?, ?)').bind(map, feature).run();
  const [when, args] = voteWindow(env, map);
  const { count } = await env.DB.prepare(`SELECT COUNT(*) AS count FROM votes WHERE map = ? AND feature = ?${when}`).bind(map, feature, ...args).first();
  return json({ count });
};

// GET /api/votes?map=<slug>: { counts: { id: n }, season: 2026, open: true } (season and open only on seasonal maps).
const voteCounts = async (url, env) => {
  const map = url.searchParams.get('map') || '';
  if (!VOTE_MAPS.includes(map)) return bad();
  await tables(env);
  const [when, args] = voteWindow(env, map);
  const { results } = await env.DB.prepare(`SELECT feature, COUNT(*) AS count FROM votes WHERE map = ?${when} GROUP BY feature`).bind(map, ...args).all();
  const counts = Object.fromEntries(results.map((r) => [r.feature, r.count]));
  if (!SEASONS[map]) return json({ counts });
  const { year, open } = season(env);
  return json({ counts, season: year, open });
};

// "12 Keppoch Road" -> "12-keppoch-road", the id a place gets on the map.
const slugOf = (address) => address.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// The Stratford civic address matching what was typed (case and spacing ignored), or null. addresses.txt (made by build.mjs)
// has one "slug|Address" per line, so this is one text search, not a parse of the whole Address Lookup data.
const civicAddress = async (request, env, typed) => {
  const want = slugOf(typed);
  if (!want) return null;
  const res = await env.ASSETS.fetch(new Request(new URL('/static/data/addresses.txt', request.url)));
  if (!res.ok) return null;
  const text = await res.text();
  const at = text.indexOf(`\n${want}|`);
  return at < 0 ? null : text.slice(at + want.length + 2, text.indexOf('\n', at + 1));
};

const turnstileOk = async (request, env, token) => {
  if (!token) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  return res.ok && (await res.json()).success === true;
};

// Answers the form shows: `error` is a short code mapgl.js turns into words.
const refuse = (error, status = 400) => json({ error }, status);

const submit = async (request, env) => {
  const size = Number(request.headers.get('content-length'));
  if (!size || size > MAX_UPLOAD_BYTES) return refuse('too-big', 413);
  let form;
  try { form = await request.formData(); } catch { return bad(); }
  const map = String(form.get('map') || ''), photo = form.get('photo');
  if (!SUBMIT_MAPS.includes(map) || !(photo instanceof File)) return bad();
  if (SEASONS[map] && !season(env).submitOpen) return refuse('closed', 403);
  if (!(await turnstileOk(request, env, String(form.get('cf-turnstile-response') || '')))) return refuse('robot', 403);
  const address = await civicAddress(request, env, String(form.get('address') || '').slice(0, 80));
  if (!address) return refuse('address');
  // A house that's already on the map is fine: the photo is reviewed as a possible extra (or better) photo of it.
  const bytes = new Uint8Array(await photo.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return refuse('photo');
  await tables(env);
  const waiting = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS total, SUM(address = ?) AS same FROM submissions WHERE map = ? AND status = 'pending'").bind(address, map).first();
  if (waiting.same >= MAX_PENDING_PER_ADDRESS) return refuse('waiting', 409);
  if (waiting.n >= MAX_PENDING || waiting.total + bytes.length > MAX_PENDING_BYTES) return refuse('full', 503);
  const id = crypto.randomUUID();
  await env.SUBMISSIONS.put(`${map}/${id}.jpg`, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  await env.DB.prepare('INSERT INTO submissions (id, map, address, bytes) VALUES (?, ?, ?, ?)').bind(id, map, address, bytes.length).run();
  return json({ ok: true, address });
};

// ---------- For the stats app only (Authorization: Bearer <SUBMISSIONS_KEY>) ----------
const digest = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const isAdmin = async (request, env) => {
  if (!env.SUBMISSIONS_KEY) return false;
  const [a, b] = await Promise.all([digest(request.headers.get('authorization') || ''), digest(`Bearer ${env.SUBMISSIONS_KEY}`)]);
  return a.every((x, i) => x === b[i]); // compares hashes, so the time taken says nothing about the key
};
const admin = (handler) => async (request, env, url) => ((await isAdmin(request, env)) ? handler(request, env, url) : new Response('Forbidden', { status: 403 }));

// GET /api/submissions?status=pending (the default), approved or rejected: newest first.
const listSubmissions = async (request, env, url) => {
  await tables(env);
  const status = url.searchParams.get('status') || 'pending';
  const { results } = await env.DB.prepare('SELECT id, at, map, address, bytes, status FROM submissions WHERE status = ? ORDER BY at DESC').bind(status).all();
  return json(results);
};

// GET /api/submissions/photo?id=<id>: the photo of a pending submission.
const submissionPhoto = async (request, env, url) => {
  const row = await env.DB.prepare('SELECT map, id FROM submissions WHERE id = ?').bind(url.searchParams.get('id') || '').first();
  const obj = row && (await env.SUBMISSIONS.get(`${row.map}/${row.id}.jpg`));
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
};

// POST /api/submissions/status {id, status: "approved" | "rejected"}: either way the photo leaves R2 (an approved one has
// been copied to elsa first), so R2 only ever holds what is waiting.
const setStatus = async (request, env) => {
  let body;
  try { body = JSON.parse(await request.text()); } catch { return bad(); }
  if (!['approved', 'rejected'].includes(body.status)) return bad();
  const row = await env.DB.prepare("SELECT map, id FROM submissions WHERE id = ? AND status = 'pending'").bind(String(body.id || '')).first();
  if (!row) return new Response('Not found', { status: 404 });
  await env.SUBMISSIONS.delete(`${row.map}/${row.id}.jpg`);
  await env.DB.prepare('UPDATE submissions SET status = ? WHERE id = ?').bind(body.status, row.id).run();
  return new Response(null, { status: 204 });
};

// ---------- Sharing one place ----------
// POST /api/share {map, feature}: counts a Share button press (for the stats page). Nothing about the person is kept.
const logShare = async (request, env) => {
  let body;
  try { body = JSON.parse(await request.text()); } catch { return bad(); }
  const map = String(body.map || ''), feature = String(body.feature || '');
  if (!VOTE_MAPS.includes(map) || !feature || feature.length > 80) return bad();
  const all = await placeIds(request, env, map, true);
  if (!all.has(feature)) return bad();
  await tables(env);
  await env.DB.prepare('INSERT INTO shares (map, feature) VALUES (?, ?)').bind(map, feature).run();
  return new Response(null, { status: 204 });
};

// GET /<map>?feature=<id> on maps with places to share (`run_worker_first` in wrangler.jsonc): the page's link preview
// (Facebook, Messenger, texts) shows that place's name and photo instead of the map's card picture.
const SHARE_PAGES = { '/christmas-lights': 'christmas-lights' };
const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const sharePage = async (request, env, url) => {
  const page = await env.ASSETS.fetch(request);
  const id = url.searchParams.get('feature');
  if (!id || !page.ok || !(page.headers.get('content-type') || '').includes('text/html')) return page;
  const res = await env.ASSETS.fetch(new Request(new URL(`/static/data/${SHARE_PAGES[url.pathname]}.json`, request.url)));
  if (!res.ok) return page;
  const f = (await res.json()).layers.flatMap((l) => l.features).find((x) => x.properties.id === id);
  if (!f) return page;
  const photo = (String(f.properties.description || '').match(/\{\{\s*(\/[^}\s|]+\.(?:jpe?g|png|webp))/i) || [])[1];
  const here = `${url.origin}${url.pathname}?feature=${encodeURIComponent(id)}`;
  let html = await page.text();
  html = html.replace(/(<meta property="og:title" content=")([^"]*)/, (_, a, t) => a + attr(`${f.properties.name} | ${t}`))
    .replace(/(<meta property="og:url" content=")[^"]*/, (_, a) => a + attr(here));
  if (photo) html = html.replace(/(<meta property="og:image" content=")[^"]*/, (_, a) => a + attr(url.origin + photo))
    .replace(/<meta property="og:image:(?:width|height)"[^>]*>\n?/g, '');
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  return new Response(html, { status: page.status, headers });
};

const routes = {
  '/api/lookup': { POST: (request, env) => logLookup(request, env) },
  '/api/vote': { POST: (request, env) => vote(request, env) },
  '/api/share': { POST: (request, env) => logShare(request, env) },
  '/api/votes': { GET: (request, env, url) => voteCounts(url, env) },
  '/api/submit': { POST: (request, env) => submit(request, env) },
  '/api/submissions': { GET: admin(listSubmissions) },
  '/api/submissions/photo': { GET: admin(submissionPhoto) },
  '/api/submissions/status': { POST: admin(setStatus) },
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = routes[url.pathname];
    if (route) {
      if (!route[request.method]) return new Response('Method not allowed', { status: 405 });
      try { return await route[request.method](request, env, url); } catch { ready = undefined; return new Response('Error', { status: 500 }); }
    }
    if (SHARE_PAGES[url.pathname] && request.method === 'GET') {
      try { return await sharePage(request, env, url); } catch { return env.ASSETS.fetch(request); }
    }
    return env.ASSETS.fetch(request);
  },
};
