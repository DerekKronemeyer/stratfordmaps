// Photo submissions on maps with `"submissions": true` in maps.json (the Christmas Lights map): the "Add a location" panel.
// Someone picks a Stratford address and one photo. The photo is shrunk in the browser (2000 px on its long side, JPEG),
// Turnstile checks for bots, and it goes to /api/submit (src/worker.js). Nothing shows on the map until it's approved in the
// stats app on elsa, which adds it to uMap.
(() => {
  const cfg = window.MAP_CONFIG;
  const panel = document.getElementById('submit-panel');
  if (!cfg.submit || !panel) return;
  // Seasonal maps take photos Dec 1 to 20 only (window.SEASON, from build.mjs); the Worker refuses them otherwise too.
  if (cfg.season && !window.SEASON.submitOpen) {
    const note = window.SEASON.open
      ? 'New locations closed on December 20, so every house gets a few days of votes. Voting is open until December 24!'
      : 'New locations are closed for the season. You can send in photos again from December 1 to December 20.';
    panel.innerHTML = `<div class="lb-head"><span class="key-head">Add a location</span></div><p class="submit-intro">${note}</p>`;
    return;
  }
  // The dev site uses Cloudflare's always-pass test key; the real key only works on stratfordmaps.ca.
  const siteKey = ['127.0.0.1', 'localhost'].includes(location.hostname) ? '1x00000000000000000000AA' : cfg.turnstileKey;
  const MAX_SIDE = 2000;
  // The photo picked is shrunk before sending, so this only stops absurd files. Phone photos are about 2 to 15 MB; even
  // 200-megapixel ones stay under 50.
  const MAX_PICK_MB = 50;
  const ERRORS = {
    'too-big': 'That photo is too large to send. Please try a different one.',
    address: 'That isn’t a Stratford address. Pick one from the list as you type.',
    waiting: 'A few photos of that house are already waiting to be checked. Thanks!',
    closed: 'New locations have closed for this year. You can still vote until December 24!',
    full: 'Lots of photos are waiting to be checked right now. Please try again in a day or two.',
    robot: 'The robot check didn’t go through. Please try again.',
    photo: 'That photo didn’t work. Please try a different one.',
  };

  panel.innerHTML = `<div class="lb-head"><span class="key-head">Add a location</span></div>
<form class="submit-form" novalidate>
  <p class="submit-intro">Know a house that’s lit up for Christmas? Send in a photo and it will go on the map once it has been reviewed and approved.</p>
  <label class="submit-label" for="submit-address">Address</label>
  <div class="submit-address">
    <input id="submit-address" type="text" autocomplete="off" spellcheck="false" placeholder="Start typing, e.g. 25 Earl Drive" aria-autocomplete="list" aria-controls="submit-suggest">
    <ul id="submit-suggest" class="submit-suggest" role="listbox" hidden></ul>
  </div>
  <span class="submit-label">Photo</span>
  <input id="submit-photo" class="submit-file" type="file" accept="image/*">
  <label class="submit-pick" for="submit-photo">${document.querySelector('#map-submit svg')?.outerHTML.replace(/<path class="plus"[^>]*>(<\/path>)?/, '') || ''}<span>Take or choose a photo</span></label>
  <p class="submit-hint">Please take it from the street or sidewalk, not from anyone’s yard.</p>
  <p class="submit-hint">Tip: if your phone’s camera has a Night mode, turn it on and hold still while it takes the picture. The lights will look much better.</p>
  <img class="submit-preview" alt="" hidden>
  <div class="submit-turnstile"></div>
  <button type="submit" class="submit-btn">Send</button>
  <p class="submit-msg" role="status"></p>
</form>`;
  const form = panel.querySelector('form'), input = panel.querySelector('#submit-address'), list = panel.querySelector('.submit-suggest');
  const file = panel.querySelector('#submit-photo'), preview = panel.querySelector('.submit-preview'), btn = panel.querySelector('.submit-btn'), msg = panel.querySelector('.submit-msg');
  const pickText = panel.querySelector('.submit-pick span');
  const say = (text, kind = '') => { msg.textContent = text || ''; msg.className = `submit-msg${kind ? ` ${kind}` : ''}`; };

  // ---------- Address suggestions, from the Address Lookup data (loaded the first time the panel is used) ----------
  let addresses;
  const loadAddresses = () => (addresses ||= fetch('/static/data/addresses.txt').then((r) => r.text())
    .then((t) => t.split('\n').filter(Boolean).map((l) => l.slice(l.indexOf('|') + 1))).catch(() => (addresses = undefined, [])));
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  let matches = [], active = -1;
  const showList = () => {
    list.innerHTML = matches.map((a, i) => `<li role="option" data-i="${i}"${i === active ? ' class="active" aria-selected="true"' : ''}>${a.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join('');
    list.hidden = !matches.length;
  };
  const pick = (a) => { input.value = a; matches = []; showList(); };
  input.addEventListener('focus', loadAddresses);
  input.addEventListener('input', async () => {
    const want = norm(input.value);
    const all = await loadAddresses();
    if (norm(input.value) !== want) return; // typed more while the list loaded
    // Number and street both have to match the start of a word: "25 ea" finds 25 Earl Drive.
    const words = want.split(' ').filter(Boolean);
    matches = words.length ? all.filter((a) => { const w = norm(a).split(' '); return words.every((x) => w.some((y) => y.startsWith(x))); })
      .sort((a, b) => norm(b).startsWith(want) - norm(a).startsWith(want)).slice(0, 6) : []; // whole-start matches first
    if (matches.length === 1 && norm(matches[0]) === want) matches = [];
    active = -1;
    showList();
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length; showList(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(matches[active]); }
    else if (e.key === 'Escape') { e.stopPropagation(); matches = []; showList(); }
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pick(matches[li.dataset.i]); } });
  input.addEventListener('blur', () => { matches = []; showList(); });

  // ---------- Photo: shrunk to MAX_SIDE and turned into a JPEG (browsers apply the phone's rotation when decoding) ----------
  let photo = null;
  const shrink = async (f) => {
    const img = await createImageBitmap(f);
    const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', 0.85));
  };
  file.addEventListener('change', async () => {
    photo = null;
    preview.hidden = true;
    pickText.textContent = 'Take or choose a photo';
    if (!file.files[0]) return;
    if (file.files[0].size > MAX_PICK_MB * 1e6) { file.value = ''; return say(`That file is over ${MAX_PICK_MB} MB, which is more than a phone photo. Please pick a different one.`, 'bad'); }
    try {
      photo = await shrink(file.files[0]);
      if (preview.src) URL.revokeObjectURL(preview.src);
      preview.src = URL.createObjectURL(photo);
      preview.hidden = false;
      pickText.textContent = 'Change photo';
      say('');
    } catch { say('That photo can’t be opened here. Please try a JPEG or PNG.', 'bad'); }
  });

  // ---------- Turnstile (loaded the first time the panel opens) ----------
  let widget = null;
  const loadTurnstile = () => {
    if (widget !== null || window.turnstile) return;
    widget = undefined;
    window.onTurnstileLoad = () => { widget = window.turnstile.render(panel.querySelector('.submit-turnstile'), { sitekey: siteKey, theme: 'dark', size: 'flexible' }); };
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad';
    s.async = true;
    document.head.append(s);
  };
  document.getElementById('map-submit')?.addEventListener('click', loadTurnstile);

  // ---------- Send ----------
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    if (!input.value.trim()) return say('Please enter the address.', 'bad');
    if (!photo) return say('Please add a photo.', 'bad');
    const token = widget != null ? window.turnstile.getResponse(widget) : '';
    if (!token) return say('One moment, the robot check is still running.', 'bad');
    const body = new FormData();
    body.append('map', cfg.submit);
    body.append('address', input.value.trim());
    body.append('photo', photo, 'photo.jpg');
    body.append('cf-turnstile-response', token);
    btn.disabled = true;
    btn.textContent = 'Sending…';
    say('');
    try {
      const res = await fetch('/api/submit', { method: 'POST', body });
      const out = await res.json().catch(() => ({}));
      if (res.ok) {
        form.reset();
        photo = null;
        preview.hidden = true;
        pickText.textContent = 'Take or choose a photo';
        say(`Thanks! Your photo of ${out.address} has been sent. Each photo is reviewed and approved by hand, so it may take a while to show on the map.`, 'good');
      } else say(ERRORS[out.error] || 'That didn’t go through. Please try again.', 'bad');
    } catch { say('That didn’t go through. Please try again.', 'bad'); }
    window.turnstile?.reset(widget); // a token works once
    btn.disabled = false;
    btn.textContent = 'Send';
  });
})();
