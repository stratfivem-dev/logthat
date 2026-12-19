// logthat counter page: live boards, map, PSI lookup, stats, stock & shops, send deliveries.
const sb = supabase.createClient('https://yznhzcqqtufxkdkxxqmv.supabase.co', 'sb_publishable__PLrzW0x4Gqd8fq1gFwPIw_fgK-CWbY');
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fdate = (t) => new Date(t).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short' });
const dstr = (d) => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const pf = (a, refs, tags) => (a && a.length ? a.map((n) => 'PSI-' + n + (refs && refs[n] ? ' (' + refs[n] + ')' : '') + (tags && tags[n] && tags[n].length ? ' [' + tags[n].join(', ') + ']' : '')).join(', ') : 'No PSI');
const isNet = (e) => !navigator.onLine || /fetch|network|load failed|timeout|offline/i.test(String((e && e.message) || e));
const kmf = (n) => (Math.round(n * 10) / 10).toLocaleString('en-NZ', { maximumFractionDigits: 1 });
const COLORS = ['#3d6ea6', '#c0562b', '#2f8a5a', '#8a4fb3', '#b38a1f', '#1f8a8a', '#b33b6a', '#5a6b7a'];
function toast(t, ms = 4500) { const e = $('toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => (e.style.display = 'none'), ms); }

// Several PSI in one box, same as the driver app: 333211.333212, and .12 borrows the start of the one before
function parsePsi(str) {
  const out = []; let prev = '';
  String(str || '').replace(/psi/gi, ' ').split(/[^0-9]+/).filter(Boolean).forEach((t) => {
    let v = t; if (t.length <= 3 && prev.length > t.length + 1) v = prev.slice(0, prev.length - t.length) + t;
    const n = Number(v); if (!out.includes(n)) out.push(n); if (v.length > 3) prev = v;
  });
  return out;
}
const chipHtml = (v) => parsePsi(v).map((n, k) => `<span class="chip">PSI-${n}<button type="button" data-chipx="${k}" aria-label="Remove PSI-${n}">✕</button></span>`).join('');

// Built-in roles (custom roles come from the roles table)
const BUILTIN = { driver: { deliver: true, stock: true }, rep: { round: true, stock: true }, counter: { counter: true, stock: true }, manager: { deliver: true, counter: true, stock: true, manage_people: true } };
const ROLEP = {};
// a company's own version of a built-in role, a custom role, or the default
const permsOf = (m) => (m.role_id && ROLEP[m.role_id] ? ROLEP[m.role_id] : m.role === 'custom' ? {} : BUILTIN[m.role] || {});
let ME = null, ALLM = [], MYT = [], TEAM = null, members = [], drivers = [], STOPS = [], DAYD = [], DAYP = [], KM = {};
let FOLLOW = { open: [], done: [] };
let shops = [], stock = [], picked = null, G = {}, day = dstr(Date.now()), view = 'live', timer = null, map = null, mk = [], iw = null, selShop = null;
const color = (uid) => (drivers.find((d) => d.user_id === uid) || {}).color || '#888';
const nameOf = (uid) => { const m = members.find((x) => x.user_id === uid); return m ? m.display_name || 'Driver' : 'Driver'; };
const ids = () => drivers.map((d) => d.user_id);
const shopKey = (x) => x.place_id || String(x.shop_name || x.name || '').trim().toLowerCase();

/* ---------- sign in ---------- */
(async () => { const { data } = await sb.auth.getSession(); data.session ? start() : $('login').classList.remove('hide'); })();
$('loginBtn').onclick = async () => {
  const { error } = await sb.auth.signInWithPassword({ email: $('em').value.trim(), password: $('pw').value });
  if (error) toast(error.message); else { $('login').classList.add('hide'); start(); }
};
const signOut = async () => { await sb.auth.signOut(); location.reload(); };
$('out').onclick = signOut; $('out2').onclick = signOut;
$('print').onclick = () => { $('printtitle').textContent = 'Deliveries · ' + ($('teamname').textContent || '') + ' · ' + fdate(day + 'T12:00:00'); window.print(); };

async function start() {
  const { data: u } = await sb.auth.getUser(); ME = u.user;
  const m = await sb.from('members').select('*');
  if (m.error) return toast(m.error.message);
  ALLM = m.data || [];
  // custom roles: what each one can do
  try { const rl = await sb.from('roles').select('id,perms'); if (!rl.error) (rl.data || []).forEach((x) => (ROLEP[x.id] = x.perms || {})); } catch (e) {}
  MYT = ALLM.filter((x) => x.user_id === ME.id && permsOf(x).counter).map((x) => x.team_id);
  if (!MYT.length) { $('noaccess').classList.remove('hide'); return; }
  const t = await sb.from('teams').select('id,name').in('id', MYT);
  const teams = t.data || MYT.map((id) => ({ id, name: 'Branch' }));
  const last = localStorage.getItem('cteam');
  TEAM = teams.some((x) => x.id === last) ? last : teams[0].id;
  $('team').innerHTML = teams.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
  $('team').value = TEAM; $('team').classList.toggle('hide', teams.length < 2);
  $('teamname').textContent = teams.length < 2 ? teams[0].name : '';
  $('team').onchange = () => { TEAM = $('team').value; localStorage.setItem('cteam', TEAM); $('teamname').textContent = ''; loadTeam(); };
  $('app').classList.remove('hide');
  $('day').value = day; $('day').onchange = () => { day = $('day').value || dstr(Date.now()); G.lastToday = dstr(Date.now()); loadBoard(); };
  // Left open overnight? Move to the new day, unless someone is looking at a different date on purpose.
  G.lastToday = dstr(Date.now());
  const rollDay = () => { const t = dstr(Date.now()); if (t === G.lastToday) return; if (day === G.lastToday) { day = t; $('day').value = t; loadBoard(); if (view === 'stats') loadStats(); if (view === 'charts') loadCharts(); } G.lastToday = t; };
  setInterval(rollDay, 60000); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') rollDay(); });
  await loadTeam();
  loadCounterSettings();
  if (window.LTChat) {
    LTChat.init({ sb, me: ME.id, el: $('chatbox'), toast,
      isVisible: () => view === 'chat' && document.visibilityState === 'visible',
      onUnread: (n) => { $('chatn').textContent = n > 99 ? '99+' : n; $('chatn').classList.toggle('hide', !n); },
      onChange: msgLines,
      onIncoming: (m, c) => { const t = '💬 ' + LTChat.nameOf(m.from_id) + (c && c.kind === 'group' ? ' · Everyone' : ''); toast(t + ': ' + String(m.body).slice(0, 90), 7000); if (NOTE.msg) sysNote(t, String(m.body).slice(0, 180), 'chat-' + m.chat_id, '/counter#chat=' + m.chat_id); } });
    const h = location.hash.match(/^#chat=([\w-]+)/); if (h) { history.replaceState(null, '', location.pathname); openChatView(h[1]); }
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { const x = String((e.data && e.data.open) || '').match(/^#chat=([\w-]+)/); if (x) openChatView(x[1]); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && view === 'chat') LTChat.shown(); });
  }
  const again = () => { clearTimeout(timer); timer = setTimeout(() => { loadBoard(); if (view === 'stats') loadStats(); loadFollow(); }, 600); };
  sb.channel('board')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_stops' }, again)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'deliveries' }, (p) => { again(); if (p.eventType === 'INSERT') alertFor('delivery', p.new); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'pickups' }, (p) => { again(); if (p.eventType === 'INSERT') alertFor('return', p.new); })
    .subscribe();
  // separate channel, so the live board keeps working even before run_events exists
  sb.channel('runs').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'run_events' }, (p) => { again(); alertFor('run', p.new); }).subscribe();
  setInterval(loadBoard, 30000);
}
async function loadTeam() {
  members = ALLM.filter((x) => x.team_id === TEAM);
  // Only people with the Driver role are drivers. Counter and manager accounts never show as a driver.
  drivers = members.filter((x) => permsOf(x).deliver).map((x, i) => ({ ...x, color: LTCharts.catColor(i) }));
  $('chdrv').innerHTML = '<option value="">All drivers</option>' + drivers.map((x) => `<option value="${x.user_id}">${esc(x.display_name || 'Driver')}</option>`).join('');
  $('driver').innerHTML = drivers.map((x) => `<option value="${x.user_id}">${esc(nameOf(x.user_id))}</option>`).join('') || '<option value="">No drivers yet</option>';
  const last = localStorage.getItem('cdriver'); if (last && drivers.some((x) => x.user_id === last)) $('driver').value = last;
  await loadKey();
  await Promise.all([loadShops(), loadStock(), loadBoard()]);
  if (!G.started) { G.started = true; setupMaps(); }
  if (view === 'stats') loadStats(); if (view === 'shops') renderShopList(); if (view === 'charts') loadCharts();
  loadFollow();
}
async function loadKey() {
  try {
    const r = await sb.from('team_settings').select('google_key').eq('team_id', TEAM).maybeSingle();
    if (r.data && r.data.google_key) localStorage.setItem('gmkey_team', r.data.google_key); else localStorage.removeItem('gmkey_team');
  } catch (e) {}
}
const gKey = () => localStorage.getItem('gmkey_team') || localStorage.getItem('gmkey');

/* ---------- views ---------- */
document.querySelector('.ctabs').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return; view = b.dataset.v;
  document.querySelectorAll('.ctabs button').forEach((x) => x.classList.toggle('on', x === b));
  ['live', 'stats', 'shops', 'charts', 'follow', 'chat'].forEach((v) => $('v-' + v).classList.toggle('hide', v !== view));
  if (view === 'chat' && window.LTChat) LTChat.shown();
  if (view === 'charts') loadCharts(); if (view === 'follow') loadFollow();
  if (view === 'stats') loadStats(); if (view === 'shops') { loadStock().then(renderShopList); }
  if (view === 'live') renderMap();
};

/* ---------- live boards ---------- */
async function loadBoard() {
  if (!drivers.length) { $('boards').innerHTML = '<div class="card"><p class="mut">No drivers in this branch yet. An admin can add them on the Admin page.</p></div>'; return; }
  const a = new Date(day + 'T00:00:00'), b = new Date(a.getTime() + 864e5);
  const [s, d, p, k, ev] = await Promise.all([
    sb.from('plan_stops').select('*').in('user_id', ids()).eq('done', false).order('sort_order').order('created_at'),
    sb.from('deliveries').select('*').in('user_id', ids()).gte('delivered_at', a.toISOString()).lt('delivered_at', b.toISOString()).order('delivered_at'),
    sb.from('pickups').select('*').in('user_id', ids()).gte('picked_at', a.toISOString()).lt('picked_at', b.toISOString()).order('picked_at'),
    sb.from('run_km').select('user_id,km,est').in('user_id', ids()).eq('day', day),
    sb.from('run_events').select('user_id,created_at,stops').in('user_id', ids()).gte('created_at', a.toISOString()).lt('created_at', b.toISOString()).order('created_at'),
  ]);
  const err = s.error || d.error || p.error; if (err) return toast(isNet(err) ? 'No signal. Showing the last update.' : err.message);
  STOPS = s.data || []; DAYD = d.data || []; DAYP = p.data || [];
  KM = Object.fromEntries((k.data || []).map((x) => [x.user_id, x]));
  const CONF = {}; ((ev && !ev.error && ev.data) || []).forEach((x) => { CONF[x.user_id] = x; }); G.CONF = CONF;
  const isToday = day === dstr(Date.now());
  $('boards').innerHTML = drivers.map((dr) => {
    const id = dr.user_id;
    const ps = isToday ? STOPS.filter((x) => x.user_id === id) : [];
    const ds = DAYD.filter((x) => x.user_id === id), pk = DAYP.filter((x) => x.user_id === id);
    const ok = ds.filter((x) => x.status !== 'failed').length, bad = ds.length - ok;
    const total = ps.length + ds.length, pct = total ? Math.round((ds.length / total) * 100) : 0;
    const lastT = ds.length ? fmt(ds[ds.length - 1].delivered_at) : null;
    const km = KM[id];

    return `<div class="card" style="--dc:${dr.color}"><div class="bhead"><b><span class="dot"></span>${esc(nameOf(id))}</b><span class="mut">${ds.length} of ${total} done</span><button class="g s noprint" data-msg="${id}" title="Chat with ${esc(nameOf(id))}">💬 Message</button></div><div class="bar"><i style="width:${pct}%"></i></div>`
      + `<div class="msgline noprint hide" id="ml-${id}"></div>`
      + `<div class="kv"><span>✓ <b>${ok}</b></span>${bad ? `<span>✗ <b>${bad}</b></span>` : ''}<span>↩ <b>${pk.length}</b></span>${km ? `<span>🚗 <b>${kmf(km.km)}</b> km${km.est ? ' ≈' : ''}</span>` : ''}${lastT ? `<span>Last drop <b>${lastT}</b></span>` : ''}${CONF[id] ? `<span>✅ Run confirmed <b>${fmt(CONF[id].created_at)}</b></span>` : isToday && ps.length ? '<span>Run not confirmed yet</span>' : ''}</div>`
      + (ps.length ? `<div class="sec">Still to deliver · ${ps.length}</div>` + ps.map((x, i) => `<div class="ln"><span>${i + 1}. ${esc(x.shop_name)}<br><span class="mut">${esc(pf(x.psi, x.refs, x.tags))}${x.note ? ' · ' + esc(x.note) : ''}${x.assigned_by ? ' · from counter' : ''}</span></span><span class="row noprint"><button class="g s" data-ed="${x.id}">Edit</button><button class="g s" data-rm="${x.id}">Remove</button></span></div>`).join('') : '')
      + (ds.length ? `<div class="sec">Done</div>` + [...ds].reverse().map((l) => `<div class="ln"><span>${fmt(l.delivered_at)} · ${esc(l.shop_name)}<br>${l.status === 'failed' ? `<span class="bad">Not delivered · ${esc(l.reason || '')}</span>` : `<span class="mut">${esc(pf(l.psi, l.refs, l.tags))}${l.note ? ' · ' + esc(l.note) : ''}</span>`}</span></div>`).join('') : '')
      + (pk.length ? `<div class="sec">Returns</div>` + pk.map((x) => `<div class="ln"><span>↩ ${fmt(x.picked_at)} · ${esc(x.shop_name)}${x.note ? '<br><span class="mut">' + esc(x.note) + '</span>' : ''}</span>${x.photo_path ? `<button class="g s noprint" data-ph="${x.id}">📎 Photo</button>` : ''}</div>`).join('') : '')
      + (!ps.length && !ds.length && !pk.length ? `<p class="mut">${isToday ? 'Nothing yet today.' : 'Nothing on this day.'}</p>` : '') + '</div>';
  }).join('');
  renderMap(); msgLines();
}
// last message in each driver's counter chat, on their board
function msgLines() {
  if (!window.LTChat) return;
  drivers.forEach((d) => {
    const el = $('ml-' + d.user_id); if (!el) return;
    const m = LTChat.counterSummary(d.user_id); el.classList.toggle('hide', !m); if (!m) return;
    el.innerHTML = `💬 <span><b>${esc(m.byDriver ? nameOf(d.user_id) : m.from === ME.id ? 'You' : m.fromName)}:</b> ${esc(m.body)} <span class="mut">${fmt(m.at)}${m.byDriver ? '' : m.driverRead ? ' · seen' : ' · not seen yet'}</span>${m.unread ? ` <span class="fucount">${m.unread}</span>` : ''}</span>`;
  });
}
$('boards').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.msg) { document.querySelector('.ctabs [data-v=chat]').click(); return LTChat.openCounterFor(b.dataset.msg); }
  if (b.dataset.ed) return editStop(b.dataset.ed);
  if (b.dataset.ph) return showPhoto(DAYP.find((x) => x.id === b.dataset.ph));
  if (!b.dataset.rm) return;
  if (!confirm('Remove this delivery from the driver’s list?')) return;
  const r = await sb.from('plan_stops').delete().eq('id', b.dataset.rm);
  if (r.error) toast(r.error.message); else loadBoard();
};
function openChatView(id) { document.querySelector('.ctabs [data-v=chat]').click(); LTChat.open(id); }
async function showPhoto(x) {
  if (!x || !x.photo_path) return;
  const r = await sb.storage.from('invoices').createSignedUrl(x.photo_path, 3600);
  if (!r.data || !r.data.signedUrl) return toast('Couldn’t open that photo. It may have been deleted, or the latest SQL hasn’t been run.', 8000);
  $('dlgbody').innerHTML = `<b>↩ ${esc(x.shop_name)}</b><div class="mut" style="margin:2px 0 10px">${fdate(x.picked_at)} ${fmt(x.picked_at)} · ${esc(nameOf(x.user_id))}${x.note ? ' · ' + esc(x.note) : ''}</div><img src="${r.data.signedUrl}" alt="Return photo" style="max-width:100%;border-radius:10px"><button class="g" id="ph-x" style="width:100%;margin-top:10px">Close</button>`;
  $('dlg').showModal(); $('ph-x').onclick = () => $('dlg').close();
}

/* ---------- map ---------- */
function setupMaps() {
  const key = gKey();
  if (!key) { $('keybox').classList.remove('hide'); $('mapnote').textContent = 'Needs a Google key'; return; }
  window.gm_authFailure = () => toast('Google rejected the key. Check it and the enabled APIs.');
  new Promise((res, rej) => { window.__gm = res; const s = document.createElement('script'); s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) + '&loading=async&region=NZ&language=en-NZ&callback=__gm'; s.onerror = rej; document.head.appendChild(s); })
    .then(async () => {
      G.maps = await google.maps.importLibrary('maps'); G.places = await google.maps.importLibrary('places'); G.marker = await google.maps.importLibrary('marker');
      mountSearch(); $('cmechon').onchange = mountSearch; renderMap();
    })
    .catch(() => toast('Google Maps is unavailable. You can still type a shop name.'));
}
$('keysave').onclick = () => { const k = $('keyin').value.trim(); if (!k) return; localStorage.setItem('gmkey', k); location.reload(); };
function renderMap() {
  $('legend').innerHTML = drivers.map((d) => `<span class="mut" style="--dc:${d.color}"><span class="dot"></span>${esc(nameOf(d.user_id))}</span>`).join('') + (drivers.length ? '<span class="mut">· solid = delivered, pale = still to go</span>' : '');
  if (!G.maps || view !== 'live') return;
  if (!map) map = new G.maps.Map($('cmap'), { center: { lat: -39.0556, lng: 174.0752 }, zoom: 12, mapId: 'DEMO_MAP_ID', streetViewControl: false, mapTypeControl: false });
  mk.forEach((m) => (m.map = null)); mk = []; iw = iw || new google.maps.InfoWindow();
  const bounds = new google.maps.LatLngBounds(); let n = 0;
  const pin = (c, done) => new G.marker.PinElement({ background: done ? c : '#ffffff', borderColor: c, glyphColor: done ? '#ffffff' : c, scale: done ? 1 : 0.85 });
  const add = (x, done, html) => {
    if (x.lat == null || x.lng == null) return;
    const pos = { lat: Number(x.lat), lng: Number(x.lng) };
    const m = new G.marker.AdvancedMarkerElement({ map, position: pos, title: x.shop_name, content: pin(color(x.user_id), done).element });
    m.addListener('click', () => { iw.setContent(`<div class="iw">${html}</div>`); iw.open({ map, anchor: m }); });
    mk.push(m); bounds.extend(pos); n++;
  };
  DAYD.forEach((l) => add(l, true, `<b>${esc(l.shop_name)}</b><br>${esc(nameOf(l.user_id))} · ${fmt(l.delivered_at)}<br>${l.status === 'failed' ? 'Not delivered · ' + esc(l.reason || '') : esc(pf(l.psi, l.refs, l.tags))}`));
  if (day === dstr(Date.now())) STOPS.forEach((x) => add(x, false, `<b>${esc(x.shop_name)}</b><br>${esc(nameOf(x.user_id))} · still to deliver<br>${esc(pf(x.psi, x.refs, x.tags))}`));
  if (n > 1) map.fitBounds(bounds, 50); else if (n) { map.setCenter(bounds.getCenter()); map.setZoom(15); }
  $('mapnote').textContent = n ? n + ' pin' + (n > 1 ? 's' : '') : 'No pins yet';
}

/* ---------- send a delivery ---------- */
async function loadShops() {
  const r = await sb.from('shops').select('*').order('name'); if (r.error) return;
  const seen = new Map(), stk = new Set((r.data || []).filter((x) => x.stocked).map((x) => x.key)); (r.data || []).forEach((x) => { if (!seen.has(x.key)) seen.set(x.key, { ...x, stocked: stk.has(x.key) }); });
  shops = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)); renderChips();
}
function renderChips() {
  const q = ($('cfilter').value || '').trim().toLowerCase();
  const list = shops.filter((s) => !q || s.name.toLowerCase().includes(q));
  $('cchips').innerHTML = list.map((s) => `<button class="g s" data-sh="${s.id}">${esc(s.name)}</button>`).join('') || '<span class="mut">The branch’s saved shops show here.</span>';
  $('csel').innerHTML = picked ? `📍 <b>${esc(picked.name)}</b> <button class="g s" id="cclr">✕</button>` : '';
  if ($('cclr')) $('cclr').onclick = () => { picked = null; renderChips(); };
}
$('cfilter').oninput = renderChips;
$('cchips').onclick = (e) => { const b = e.target.closest('button'); if (!b || !b.dataset.sh) return; const s = shops.find((x) => x.id === b.dataset.sh); if (s) { picked = { name: s.name, address: s.address, lat: s.lat, lng: s.lng, place_id: s.place_id }; renderChips(); } };
$('cpsi').oninput = () => { $('cpsichips').innerHTML = chipHtml($('cpsi').value); };
$('cpsichips').onclick = (e) => { const b = e.target.closest('[data-chipx]'); if (!b) return; const a = parsePsi($('cpsi').value); a.splice(Number(b.dataset.chipx), 1); $('cpsi').value = a.join('.'); $('cpsichips').innerHTML = chipHtml($('cpsi').value); };
async function saveShop(x) {
  const key = x.place_id || String(x.name).trim().toLowerCase();
  if (shops.some((s) => s.key === key)) return;
  const r = await sb.from('shops').upsert({ name: x.name, key, place_id: x.place_id || null, address: x.address || null, lat: x.lat ?? null, lng: x.lng ?? null }, { onConflict: 'user_id,key', ignoreDuplicates: true });
  if (!r.error) loadShops();
}
$('send').onclick = async () => {
  const name = ((picked && picked.name) || (G.ac ? G.ac.value : ($('plain') || {}).value) || '').trim();
  if (!name) return toast('Pick or search for a shop.');
  const driver = $('driver').value; if (!driver) return toast('No driver to send to.'); localStorage.setItem('cdriver', driver);
  const psi = parsePsi($('cpsi').value);
  const dup = await dupCheck(psi); if (dup && !confirm(dup + ' Send it anyway?')) return;
  const mx = await sb.from('plan_stops').select('sort_order').eq('user_id', driver).order('sort_order', { ascending: false }).limit(1);
  const next = mx.data && mx.data[0] ? mx.data[0].sort_order + 1 : 0;
  const row = { user_id: driver, assigned_by: ME.id, shop_name: name, psi, note: $('cnote').value.trim() || null, sort_order: next };
  if (picked) Object.assign(row, { place_id: picked.place_id, address: picked.address, lat: picked.lat, lng: picked.lng });
  $('send').disabled = true;
  const r = await sb.from('plan_stops').insert(row).select('id').single();
  $('send').disabled = false;
  if (r.error) return toast(isNet(r.error) ? 'No signal. Try again.' : r.error.message);
  if (r.data && r.data.id) pushCall({ action: 'stop', id: r.data.id }).catch(() => {}); // pops up on the driver's phone
  saveShop({ name, place_id: row.place_id, address: row.address, lat: row.lat, lng: row.lng });
  toast('Sent to ' + nameOf(driver) + ': ' + name);
  picked = null; $('cnote').value = ''; $('cpsi').value = ''; $('cpsichips').innerHTML = '';
  if (G.ac) G.ac.value = ''; else $('plain').value = '';
  renderChips(); loadBoard();
};
function mountSearch() {
  const o = { includedRegionCodes: ['nz'], locationBias: { center: { lat: -39.35, lng: 174.2 }, radius: 50000 } };
  if ($('cmechon').checked) o.includedPrimaryTypes = ['car_repair', 'car_dealer', 'car_wash', 'gas_station'];
  const el = new G.places.PlaceAutocompleteElement(o);
  const h = async (e) => {
    try {
      const p = e.placePrediction ? e.placePrediction.toPlace() : e.place;
      await p.fetchFields({ fields: ['displayName', 'formattedAddress', 'location', 'id'] });
      const saved = shops.find((s) => s.place_id === p.id);
      picked = { name: saved ? saved.name : p.displayName, address: p.formattedAddress, lat: p.location.lat(), lng: p.location.lng(), place_id: p.id }; renderChips();
    } catch (x) { toast('Couldn’t load that place. Try again.'); }
  };
  el.addEventListener('gmp-select', h); el.addEventListener('gmp-placeselect', h);
  $('csearch').innerHTML = ''; $('csearch').appendChild(el); G.ac = el; picked = null; renderChips(); $('cmech').classList.remove('hide');
}
function editStop(id) {
  const st = STOPS.find((x) => x.id === id); if (!st) return;
  $('dlgbody').innerHTML = `<b style="font-size:18px">Edit delivery</b><div class="mut" style="margin:2px 0 12px">${esc(st.shop_name)} · ${esc(nameOf(st.user_id))}</div><div class="mut">PSI numbers (dots or commas between)</div><input id="ed-psi" value="${esc((st.psi || []).join('.'))}" inputmode="decimal"><div class="mut">Note for the driver</div><input id="ed-note" value="${esc(st.note || '')}"><div class="mut">Driver</div><select id="ed-dr">${drivers.map((d) => `<option value="${d.user_id}" ${d.user_id === st.user_id ? 'selected' : ''}>${esc(nameOf(d.user_id))}</option>`).join('')}</select><div class="row"><button id="ed-ok" style="flex:1">Save</button><button class="g" id="ed-x">Cancel</button></div>`;
  $('dlg').showModal();
  $('ed-x').onclick = () => $('dlg').close();
  $('ed-ok').onclick = async () => {
    const upd = { psi: parsePsi($('ed-psi').value), note: $('ed-note').value.trim() || null };
    if ($('ed-dr').value !== st.user_id) upd.user_id = $('ed-dr').value;
    const r = await sb.from('plan_stops').update(upd).eq('id', id);
    if (r.error) return toast(r.error.message);
    $('dlg').close(); toast(upd.user_id ? 'Moved to ' + nameOf(upd.user_id) + '.' : 'Saved. The driver’s list will update.'); loadBoard();
  };
}
async function dupCheck(psi) {
  if (!psi.length) return null;
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const [d, s] = await Promise.all([
    sb.from('deliveries').select('shop_name,psi,delivered_at,user_id').in('user_id', ids()).gte('delivered_at', a.toISOString()).neq('status', 'failed'),
    sb.from('plan_stops').select('shop_name,psi,user_id').in('user_id', ids()).eq('done', false),
  ]);
  const has = (r) => (r.psi || []).some((n) => psi.includes(Number(n)));
  const pend = (s.data || []).find(has), done = (d.data || []).find(has);
  if (pend) return `PSI-${psi.find((n) => (pend.psi || []).map(Number).includes(n))} is already on ${nameOf(pend.user_id)}’s list for ${pend.shop_name}.`;
  if (done) return `PSI-${psi.find((n) => (done.psi || []).map(Number).includes(n))} was already delivered today to ${done.shop_name}.`;
  return null;
}

/* ---------- follow up: couldn't deliver, and stops left over from earlier days ---------- */
async function loadFollow() {
  if (!drivers.length) return;
  const since = new Date(Date.now() - 14 * 864e5).toISOString(), t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const [f, ok, l] = await Promise.all([
    sb.from('deliveries').select('*').in('user_id', ids()).eq('status', 'failed').gte('delivered_at', since).order('delivered_at', { ascending: false }),
    sb.from('deliveries').select('psi,delivered_at').in('user_id', ids()).neq('status', 'failed').gte('delivered_at', since),
    sb.from('plan_stops').select('*').in('user_id', ids()).eq('done', false).lt('created_at', t0.toISOString()).order('created_at'),
  ]);
  if (f.error || l.error) return;
  const items = [...(f.data || []).map((x) => ({ ...x, kind: 'failed', at: x.delivered_at })), ...(l.data || []).map((x) => ({ ...x, kind: 'left', at: x.created_at }))];
  let fu = { data: [] };
  if (items.length) fu = await sb.from('follow_ups').select('*').in('ref_id', items.map((x) => x.id));
  G.fuErr = fu.error ? fu.error.message : null;
  const dealt = new Map((fu.data || []).map((x) => [x.ref_id, x]));
  // a PSI that failed and was delivered later is sorted already
  const later = (x) => (x.psi || []).length && (ok.data || []).some((d) => d.delivered_at > x.delivered_at && (d.psi || []).some((n) => x.psi.map(Number).includes(Number(n))));
  FOLLOW.open = items.filter((x) => !dealt.has(x.id) && !(x.kind === 'failed' && later(x)));
  FOLLOW.done = items.filter((x) => dealt.has(x.id) || (x.kind === 'failed' && later(x))).map((x) => ({ ...x, fu: dealt.get(x.id) || { action: 'delivered later' } })).slice(0, 15);
  const n = FOLLOW.open.length; $('fucount').textContent = n ? n : ''; $('fucount').classList.toggle('hide', !n);
  if (view === 'follow') renderFollow();
}
const FU_L = { resent: 'Re-sent', moved: 'Moved', removed: 'Removed', closed: 'Done', kept: 'Left on the list', 'delivered later': 'Delivered later' };
function renderFollow() {
  const it = (x) => `<div class="ln fu"><span>${x.kind === 'failed' ? `⚠️ <b>Couldn’t deliver</b> · ${esc(x.shop_name)}<br><span class="mut">${fdate(x.at)} ${fmt(x.at)} · ${esc(nameOf(x.user_id))}${x.reason ? ' · ' + esc(x.reason) : ''} · ${esc(pf(x.psi, x.refs, x.tags))}</span>` : `⏳ <b>Still on ${esc(nameOf(x.user_id))}’s list</b> since ${fdate(x.at)} · ${esc(x.shop_name)}<br><span class="mut">${esc(pf(x.psi, x.refs, x.tags))}${x.note ? ' · ' + esc(x.note) : ''}</span>`}</span>
    <span class="row noprint">${x.kind === 'failed' ? `<button class="g s" data-fu="resend" data-id="${x.id}">Re-send</button><button class="g s" data-fu="close" data-id="${x.id}">Done</button>` : `<button class="g s" data-fu="move" data-id="${x.id}">Move</button><button class="g s" data-fu="keep" data-id="${x.id}">Leave it</button><button class="g s" data-fu="remove" data-id="${x.id}">Remove</button>`}</span></div>`;
  $('fubody').innerHTML = (G.fuErr ? `<p class="bad">${/follow_ups/.test(G.fuErr) ? 'Run counter-tools.sql in Supabase so you can mark these as dealt with.' : esc(G.fuErr)}</p>` : '')
    + (FOLLOW.open.length ? FOLLOW.open.map(it).join('') : '<p class="mut">Nothing to follow up. Couldn’t-deliver stops and stops left over from earlier days show up here.</p>')
    + (FOLLOW.done.length ? '<div class="sec">Dealt with</div>' + FOLLOW.done.map((x) => `<div class="ln"><span class="mut">${esc(x.shop_name)} · ${esc(nameOf(x.user_id))} · ${fdate(x.at)}</span><span class="mut">${esc(FU_L[x.fu.action] || x.fu.action)}${x.fu.note ? ' · ' + esc(x.fu.note) : ''}</span></div>`).join('') : '');
}
async function fuMark(x, action, note) {
  const r = await sb.from('follow_ups').upsert({ ref_id: x.id, driver_id: x.user_id, action, note: note || null, done_by: ME.id }, { onConflict: 'ref_id' });
  if (r.error) { toast(/follow_ups/.test(r.error.message) ? 'Run counter-tools.sql in Supabase first.' : isNet(r.error) ? 'No signal. Try again.' : r.error.message, 9000); return false; }
  return true;
}
function fuDriverDlg(x, title, btn, cb) {
  $('dlgbody').innerHTML = `<b style="font-size:18px">${esc(title)}</b><div class="mut" style="margin:2px 0 12px">${esc(x.shop_name)} · ${esc(pf(x.psi, x.refs, x.tags))}</div>
    <div class="mut">Driver</div><select id="fu-dr">${drivers.map((d) => `<option value="${d.user_id}" ${d.user_id === x.user_id ? 'selected' : ''}>${esc(nameOf(d.user_id))}</option>`).join('')}</select>
    <div class="mut">Note for the driver</div><input id="fu-note" value="${esc(x.note || '')}" placeholder="Optional">
    <div class="row"><button id="fu-ok" style="flex:1">${esc(btn)}</button><button class="g" id="fu-x">Cancel</button></div>`;
  $('dlg').showModal(); $('fu-x').onclick = () => $('dlg').close();
  $('fu-ok').onclick = async () => { $('fu-ok').disabled = true; await cb($('fu-dr').value, $('fu-note').value.trim()); $('fu-ok').disabled = false; };
}
$('fubody').onclick = async (e) => {
  const b = e.target.closest('[data-fu]'); if (!b) return;
  const x = FOLLOW.open.find((y) => y.id === b.dataset.id); if (!x) return;
  const done = (t) => { $('dlg').close(); toast(t); loadFollow(); loadBoard(); };
  if (b.dataset.fu === 'resend') return fuDriverDlg(x, 'Re-send this delivery', 'Send to driver', async (uid, note) => {
    const mx = await sb.from('plan_stops').select('sort_order').eq('user_id', uid).order('sort_order', { ascending: false }).limit(1);
    const row = { user_id: uid, assigned_by: ME.id, shop_name: x.shop_name, psi: x.psi || [], note: note || null, sort_order: mx.data && mx.data[0] ? mx.data[0].sort_order + 1 : 0, place_id: x.place_id || null, address: x.address || null, lat: x.lat ?? null, lng: x.lng ?? null, refs: x.refs || null, tags: x.tags || null };
    let r = await sb.from('plan_stops').insert(row).select('id').single();
    if (r.error && /tags|refs/.test(r.error.message)) { delete row.tags; delete row.refs; r = await sb.from('plan_stops').insert(row).select('id').single(); }
    if (r.error) return toast(isNet(r.error) ? 'No signal. Try again.' : r.error.message);
    if (r.data && r.data.id) pushCall({ action: 'stop', id: r.data.id }).catch(() => {});
    await fuMark(x, 'resent', 'to ' + nameOf(uid)); done('Sent to ' + nameOf(uid) + '.');
  });
  if (b.dataset.fu === 'move') return fuDriverDlg(x, 'Move this stop', 'Move', async (uid, note) => {
    const r = await sb.from('plan_stops').update({ user_id: uid, note: note || null }).eq('id', x.id);
    if (r.error) return toast(isNet(r.error) ? 'No signal. Try again.' : r.error.message);
    await fuMark(x, 'moved', 'to ' + nameOf(uid)); done('Moved to ' + nameOf(uid) + '.');
  });
  if (b.dataset.fu === 'remove') {
    if (!confirm('Remove ' + x.shop_name + ' from ' + nameOf(x.user_id) + '’s list?')) return;
    const r = await sb.from('plan_stops').delete().eq('id', x.id);
    if (r.error) return toast(r.error.message);
    await fuMark(x, 'removed'); return done('Removed.');
  }
  // Done / Leave it: optional note of what happened
  $('dlgbody').innerHTML = `<b style="font-size:18px">${b.dataset.fu === 'keep' ? 'Leave it on the list' : 'Mark as done'}</b><div class="mut" style="margin:2px 0 12px">${esc(x.shop_name)}</div><input id="fu-n" placeholder="What happened? e.g. customer collected (optional)"><div class="row"><button id="fu-ok" style="flex:1">Save</button><button class="g" id="fu-x">Cancel</button></div>`;
  $('dlg').showModal(); $('fu-x').onclick = () => $('dlg').close();
  $('fu-ok').onclick = async () => { if (await fuMark(x, b.dataset.fu === 'keep' ? 'kept' : 'closed', $('fu-n').value.trim())) done('Saved.'); };
};

/* ---------- PSI lookup ---------- */
// How far along a stop is, for "where's my part?" calls
function minsPerStop(uid) {
  const t = dstr(Date.now()), ts = DAYD.filter((x) => x.user_id === uid && dstr(x.delivered_at) === t).map((x) => new Date(x.delivered_at).getTime()).sort((a, b) => a - b);
  const gaps = []; for (let i = 1; i < ts.length; i++) { const g = (ts[i] - ts[i - 1]) / 60000; if (g > 0 && g < 60) gaps.push(g); }
  const avg = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 12;
  return Math.min(30, Math.max(5, Math.round(avg)));
}
function whereIs(x) {
  const list = STOPS.filter((s) => s.user_id === x.user_id), k = list.findIndex((s) => s.id === x.id), who = nameOf(x.user_id);
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const old = x.created_at && new Date(x.created_at) < t0 ? ` · left over from ${fdate(x.created_at)}` : '';
  const conf = G.CONF && G.CONF[x.user_id] && day === dstr(Date.now());
  const pos = `stop ${k + 1} of ${list.length}`;
  if (!conf) return { head: `On ${who}’s list, not left yet`, sub: pos + old };
  const eta = (k + 1) * minsPerStop(x.user_id);
  return { head: `On ${who}’s van · ${k === 0 ? 'next stop' : k + ' stop' + (k > 1 ? 's' : '') + ' before it'}`, sub: `${pos} · about ${eta < 60 ? eta + ' min' : Math.floor(eta / 60) + ' h ' + (eta % 60) + ' min'} (rough guess from today’s pace)${old}` };
}
const pendRow = (x) => { const w = whereIs(x); return `<div class="ln"><span>🚚 <b>${esc(w.head)}</b> · ${esc(x.shop_name)}<br><span class="mut">${esc(w.sub)} · ${esc(pf(x.psi, x.refs, x.tags))}${x.note ? ' · ' + esc(x.note) : ''}</span></span></div>`; };
const doneRow = (x) => `<div class="ln"><span>${x.status === 'failed' ? '⚠️ <b>Couldn’t deliver</b>' : '✓ <b>Delivered</b>'} to ${esc(x.shop_name)}<br><span class="mut">${fdate(x.delivered_at)} ${fmt(x.delivered_at)} · ${esc(nameOf(x.user_id))}${x.status === 'failed' ? ' · ' + esc(x.reason || '') : ''} · ${esc(pf(x.psi, x.refs, x.tags))}${x.note ? ' · ' + esc(x.note) : ''}</span></span></div>`;
async function lookup() {
  const raw = $('psiq').value.trim(); if (!raw) return toast('Type a PSI, order no., rego or shop.');
  const isText = /[a-z]/i.test(raw.replace(/^psi[-\s]*/i, ''));
  const list = isText ? [] : parsePsi(raw); if (!isText && !list.length) return toast('Type a PSI, order no., rego or shop.');
  $('psigo').disabled = true;
  let pend = [], done = [], err = null;
  if (isText) {
    const q = raw.toLowerCase(), like = '%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    const since = new Date(Date.now() - 14 * 864e5).toISOString();
    pend = STOPS.filter((x) => String(x.shop_name || '').toLowerCase().includes(q) || Object.values(x.refs || {}).some((v) => String(v).toLowerCase().includes(q)) || Object.values(x.tags || {}).flat().some((v) => String(v).toLowerCase().includes(q)));
    const [a, b] = await Promise.all([
      sb.from('deliveries').select('*').in('user_id', ids()).ilike('ref_text', like).order('delivered_at', { ascending: false }).limit(20),
      sb.from('deliveries').select('*').in('user_id', ids()).ilike('shop_name', like).gte('delivered_at', since).order('delivered_at', { ascending: false }).limit(20),
    ]);
    err = b.error; const seen = new Set();
    done = [...((a.error ? [] : a.data) || []), ...(b.data || [])].filter((x) => !seen.has(x.id) && seen.add(x.id)).sort((x, y) => (x.delivered_at < y.delivered_at ? 1 : -1)).slice(0, 25);
  } else {
    pend = STOPS.filter((x) => (x.psi || []).map(Number).some((n) => list.includes(n)));
    const rs = await Promise.all(list.slice(0, 10).map((n) => sb.from('deliveries').select('*').in('user_id', ids()).contains('psi', [n]).order('delivered_at', { ascending: false }).limit(10)));
    err = (rs.find((x) => x.error) || {}).error; const seen = new Set();
    done = rs.flatMap((x) => x.data || []).filter((x) => !seen.has(x.id) && seen.add(x.id)).sort((x, y) => (x.delivered_at < y.delivered_at ? 1 : -1));
  }
  $('psigo').disabled = false;
  if (err) return toast(isNet(err) ? 'No signal.' : err.message);
  const body = (pend.length ? '<div class="sec">On the way</div>' + pend.map(pendRow).join('') : '') + (done.length ? '<div class="sec">Delivered or tried</div>' + done.map(doneRow).join('') : '');
  $('dlgbody').innerHTML = `<b style="font-size:18px">Where’s “${esc(raw)}”?</b>${body || '<p class="mut">Not found. No one in this branch has it on a list or logged it.</p>'}<button class="g" id="lk-x" style="width:100%;margin-top:12px">Close</button>`;
  $('dlg').showModal(); $('lk-x').onclick = () => $('dlg').close();
}
$('psigo').onclick = lookup; $('psiq').placeholder = 'Where’s my part?'; $('psiq').onkeydown = (e) => { if (e.key === 'Enter') lookup(); };

/* ---------- stats ---------- */
let STATS = null;
async function loadStats() {
  if (!drivers.length) { $('statstable').innerHTML = '<p class="mut">No drivers yet.</p>'; return; }
  const now = new Date(), t0 = new Date(now); t0.setHours(0, 0, 0, 0);
  const w0 = new Date(t0); w0.setDate(t0.getDate() - ((t0.getDay() + 6) % 7));
  const m0 = new Date(t0); m0.setDate(1);
  const from = w0 < m0 ? w0 : m0;
  $('statsnote').textContent = 'Loading…';
  const [d, p, k] = await Promise.all([
    sb.from('deliveries').select('*').in('user_id', ids()).gte('delivered_at', from.toISOString()).order('delivered_at').limit(10000),
    sb.from('pickups').select('user_id,picked_at').in('user_id', ids()).gte('picked_at', from.toISOString()).limit(10000),
    sb.from('run_km').select('user_id,day,km').in('user_id', ids()).gte('day', dstr(from)),
  ]);
  if (d.error) { $('statsnote').textContent = ''; return toast(isNet(d.error) ? 'No signal.' : d.error.message); }
  STATS = { d: d.data || [], m0 };
  const P = [['Today', t0], ['This week', w0], ['This month', m0]];
  const agg = (uid, since) => {
    const ds = (d.data || []).filter((x) => (!uid || x.user_id === uid) && new Date(x.delivered_at) >= since);
    const ok = ds.filter((x) => x.status !== 'failed').length;
    return { ok, bad: ds.length - ok, ret: (p.data || []).filter((x) => (!uid || x.user_id === uid) && new Date(x.picked_at) >= since).length, km: (k.data || []).filter((x) => (!uid || x.user_id === uid) && x.day >= dstr(since)).reduce((a, x) => a + Number(x.km), 0) };
  };
  const cells = (a) => `<td class="grp">${a.ok}</td><td>${a.bad}</td><td>${a.ret}</td><td>${a.km ? kmf(a.km) : '–'}</td>`;
  $('statstable').innerHTML = `<table class="st"><thead><tr><th></th>${P.map(([l]) => `<th colspan="4" class="grp" style="text-align:center">${l}</th>`).join('')}</tr><tr><th>Driver</th>${P.map(() => '<th class="grp">✓</th><th>✗</th><th>↩</th><th>km</th>').join('')}</tr></thead><tbody>` +
    drivers.map((dr) => `<tr><td><span style="--dc:${dr.color}"><span class="dot"></span></span>${esc(nameOf(dr.user_id))}</td>${P.map(([, s]) => cells(agg(dr.user_id, s))).join('')}</tr>`).join('') +
    `</tbody><tfoot><tr><td>Branch total</td>${P.map(([, s]) => cells(agg(null, s))).join('')}</tr></tfoot></table><p class="mut" style="margin:8px 0 0">✓ delivered · ✗ not delivered · ↩ returns · km from each driver’s home base</p>`;
  const month = (d.data || []).filter((x) => new Date(x.delivered_at) >= m0);
  const by = {}; month.filter((x) => x.status !== 'failed').forEach((x) => { const k2 = x.place_id || x.shop_name.toLowerCase(); (by[k2] = by[k2] || { name: x.shop_name, n: 0 }).n++; });
  const top = Object.values(by).sort((a, b) => b.n - a.n).slice(0, 10);
  $('topshops').innerHTML = top.map((x, i) => `<div class="ln"><span>${i + 1}. ${esc(x.name)}</span><b>${x.n}</b></div>`).join('') || '<p class="mut">No deliveries yet this month.</p>';
  const rs = {}; month.filter((x) => x.status === 'failed').forEach((x) => { const r = (x.reason || 'No reason').trim(); rs[r] = (rs[r] || 0) + 1; });
  $('reasons').innerHTML = Object.entries(rs).sort((a, b) => b[1] - a[1]).map(([r, n]) => `<div class="ln"><span>${esc(r)}</span><b>${n}</b></div>`).join('') || '<p class="mut">None this month.</p>';
  $('statsnote').textContent = 'Updated ' + fmt(new Date());
}
$('csv').onclick = () => {
  if (!STATS) return;
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = STATS.d.filter((x) => new Date(x.delivered_at) >= STATS.m0);
  const csv = '﻿Date,Time,Driver,Shop,Address,Status,PSI,Customer O/N,Tags,Reason,Note\n' + rows.map((l) => { const d = new Date(l.delivered_at); return [dstr(d), d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), nameOf(l.user_id), l.shop_name, l.address, l.status === 'failed' ? 'Not delivered' : 'Delivered', (l.psi || []).map((n) => 'PSI-' + n).join(' '), Object.entries(l.refs || {}).map(([n, v]) => 'PSI-' + n + ': ' + v).join('; '), Object.entries(l.tags || {}).map(([n, v]) => 'PSI-' + n + ': ' + v.join(', ')).join('; '), l.reason, l.note].map(q).join(','); }).join('\n');
  const u = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), a = document.createElement('a');
  a.href = u; a.download = 'branch_deliveries_' + dstr(STATS.m0).slice(0, 7) + '.csv'; a.click(); URL.revokeObjectURL(u);
};

/* ---------- stock & shops ---------- */
const nf = (n) => String(Math.round(Number(n) * 100) / 100);
const lowOf = (key) => stock.filter((i) => i.shop_key === key && Number(i.have) < Number(i.target));
async function loadStock() { const r = await sb.from('stock_items').select('*').order('created_at'); if (!r.error) stock = r.data || []; }
function renderShopList() {
  const m = new Map(); shops.forEach((s) => m.set(s.key, { key: s.key, name: s.name, place_id: s.place_id, stocked: s.stocked }));
  stock.forEach((i) => { if (!m.has(i.shop_key)) m.set(i.shop_key, { key: i.shop_key, name: i.shop_name }); });
  const q = ($('sfilter').value || '').trim().toLowerCase(), sv = $('sview').value;
  const list = [...m.values()].map((s) => ({ ...s, low: lowOf(s.key).length, n: stock.filter((i) => i.shop_key === s.key).length }))
    .filter((s) => (!q || s.name.toLowerCase().includes(q)) && (sv === 'all' || (sv === 'low' ? s.low : s.stocked || s.n))).sort((a, b) => b.low - a.low || a.name.localeCompare(b.name));
  G.slist = new Map(list.map((s) => [s.key, s]));
  $('slist').innerHTML = list.map((s) => `<button class="srow2${selShop && selShop.key === s.key ? ' on' : ''}" data-k="${esc(s.key)}"><span>${esc(s.name)}</span>${s.low ? `<span class="need">${s.low} low</span>` : s.n ? `<span class="mut">${s.n} items</span>` : ''}</button>`).join('') || `<p class="mut">${$('sview').value === 'stock' ? 'No stock shops yet. They’re set up in the app’s Stock tab.' : 'No shops.'}</p>`;
}
$('sfilter').oninput = renderShopList; $('sview').onchange = renderShopList;
$('slist').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; selShop = G.slist.get(b.dataset.k); renderShopList(); openShop(); };
async function openShop() {
  const s = selShop; if (!s) return;
  const when = (i) => (i.created_at ? new Date(i.created_at).getTime() : 9e15);
  // same order the driver/rep set in the app
  const items = stock.filter((i) => i.shop_key === s.key).sort((a, b) => (a.sort_order != null && b.sort_order != null && a.sort_order !== b.sort_order ? a.sort_order - b.sort_order : a.sort_order != null && b.sort_order == null ? -1 : a.sort_order == null && b.sort_order != null ? 1 : when(a) - when(b))), low = lowOf(s.key);
  const pl = s.place_id || (shops.find((x) => x.key === s.key) || {}).place_id;
  $('spanel').innerHTML = `<div class="row sp"><b style="font-size:19px">${esc(s.name)}</b><button class="g s" id="sp-copy" ${low.length ? '' : 'disabled'}>Copy needs</button></div>
    <div class="sec">Stock</div>${items.length ? (low.length ? `<p><b class="need">Needs ${low.length}:</b> ${low.map((i) => esc(nf(i.target - i.have)) + ' × ' + esc(i.item)).join(', ')}</p>` : '<p class="mut">✓ Everything OK.</p>') +
      items.map((i) => `<div class="ln"><span>${esc(i.item)}<br><span class="mut">Should have ${esc(nf(i.target))}${Number(i.have) < Number(i.target) ? ` · <span class="need">needs ${esc(nf(i.target - i.have))}</span>` : ''}</span></span><span class="row"><button class="g s" data-qm="${i.id}">−</button><b style="min-width:28px;text-align:center">${esc(nf(i.have))}</b><button class="g s" data-qp="${i.id}">+</button></span></div>`).join('') : '<p class="mut">No stock list. The driver or rep sets it up in the app.</p>'}
    <div class="sec">Recent deliveries</div><div id="sp-del"><p class="mut">Loading…</p></div>
    <div class="sec">Returns</div><div id="sp-ret"><p class="mut">Loading…</p></div>`;
  $('sp-copy').onclick = async () => { try { await navigator.clipboard.writeText(s.name + ' needs:\n' + low.map((i) => '- ' + nf(i.target - i.have) + ' × ' + i.item).join('\n')); toast('Copied.'); } catch (e) { toast('Couldn’t copy.'); } };
  const by = (q) => (pl ? q.eq('place_id', pl) : q.ilike('shop_name', String(s.name).replace(/[\\%_]/g, (m) => '\\' + m)));
  const [d, p] = await Promise.all([
    by(sb.from('deliveries').select('*').in('user_id', ids())).order('delivered_at', { ascending: false }).limit(15),
    by(sb.from('pickups').select('*').in('user_id', ids())).order('picked_at', { ascending: false }).limit(10),
  ]);
  if (selShop !== s) return;
  G.sret = p.data || [];
  $('sp-del').innerHTML = (d.data || []).map((x) => `<div class="ln"><span>${fdate(x.delivered_at)} ${fmt(x.delivered_at)} · ${esc(nameOf(x.user_id))}<br>${x.status === 'failed' ? `<span class="bad">Not delivered · ${esc(x.reason || '')}</span>` : `<span class="mut">${esc(pf(x.psi, x.refs, x.tags))}${x.note ? ' · ' + esc(x.note) : ''}</span>`}</span></div>`).join('') || '<p class="mut">None yet.</p>';
  $('sp-ret').innerHTML = G.sret.map((x) => `<div class="ln"><span>${fdate(x.picked_at)} · ${esc(nameOf(x.user_id))}${x.note ? '<br><span class="mut">' + esc(x.note) + '</span>' : ''}</span>${x.photo_path ? `<button class="g s" data-ph="${x.id}">📎 Photo</button>` : ''}</div>`).join('') || '<p class="mut">None.</p>';
}
$('spanel').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.ph) return showPhoto((G.sret || []).find((x) => x.id === b.dataset.ph));
  const id = b.dataset.qm || b.dataset.qp; if (!id) return;
  const i = stock.find((x) => x.id === id); if (!i) return;
  i.have = Math.max(0, Number(i.have) + (b.dataset.qp ? 1 : -1));
  openShop(); renderShopList();
  const r = await sb.from('stock_items').update({ have: i.have, updated_at: new Date().toISOString() }).eq('id', id);
  if (r.error) toast(isNet(r.error) ? 'No signal. Not saved.' : r.error.message);
};

/* ---------- charts ---------- */
$('chpick').innerHTML = LTCharts.picker('ch');
['ch-r', 'ch-a', 'ch-b', 'chdrv'].forEach((id) => $(id).addEventListener('change', () => { $('ch-c').classList.toggle('hide', $('ch-r').value !== 'custom'); loadCharts(); }));
async function loadCharts() {
  if (!drivers.length) { $('chbody').innerHTML = '<div class="card"><p class="mut">No drivers in this branch yet.</p></div>'; return; }
  const R = LTCharts.range($('ch-r').value, $('ch-a').value, $('ch-b').value);
  $('ch-l').textContent = LTCharts.label(R);
  const who = $('chdrv').value ? [$('chdrv').value] : ids();
  const a = new Date(R.from + 'T00:00:00').toISOString(), b = new Date(new Date(R.to + 'T00:00:00').getTime() + 864e5).toISOString();
  $('chbody').style.opacity = .5;
  const [d, p, k] = await Promise.all([
    sb.from('deliveries').select('user_id,delivered_at,status,reason,shop_name,place_id,address,psi').in('user_id', who).gte('delivered_at', a).lt('delivered_at', b).order('delivered_at').limit(10000),
    sb.from('pickups').select('user_id,picked_at').in('user_id', who).gte('picked_at', a).lt('picked_at', b).limit(5000),
    sb.from('run_km').select('user_id,day,km').in('user_id', who).gte('day', R.from).lte('day', R.to),
  ]);
  $('chbody').style.opacity = 1;
  if (d.error) { $('chbody').innerHTML = `<p class="mut">${isNet(d.error) ? 'No signal.' : esc(d.error.message)}</p>`; return; }
  const name = (x) => { const s = shops.find((y) => x.place_id && y.place_id === x.place_id); return s ? s.name : x.shop_name; };
  const A = LTCharts.aggregate(d.data || [], p.data || [], k.error ? [] : k.data || [], R.from, R.to, name);
  const byDriver = $('chdrv').value ? [] : drivers.map((dr) => ({ label: dr.display_name || 'Driver', value: (d.data || []).filter((x) => x.user_id === dr.user_id && x.status !== 'failed').length, color: dr.color }));
  LTCharts.render($('chbody'), A, { byDriver });
}

/* ---------- notifications ---------- */
// Real push notifications: they pop up on this computer (or phone) even when the counter page is closed.
// Falls back to pop-ups while the page is open if the browser can't do push.
let NOTE = { on: false, delivery: true, failed: true, ret: true, run: true, msg: true };
try { NOTE = { ...NOTE, ...JSON.parse(localStorage.getItem('cnotify') || '{}') }; } catch (e) {}
const saveNote = () => { try { localStorage.setItem('cnotify', JSON.stringify(NOTE)); } catch (e) {} };
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && window.Notification;
let SWR = null;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(async (r) => { SWR = r; try { G.push = !!(await r.pushManager.getSubscription()); } catch (e) {} bellLabel(); }).catch(() => {});
const prefsOut = () => ({ delivery: NOTE.delivery, failed: NOTE.failed, ret: NOTE.ret, run: NOTE.run, msg: NOTE.msg, chat: NOTE.msg });
const u8 = (s) => { const p = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4); return Uint8Array.from(atob(p), (c) => c.charCodeAt(0)); };
async function pushCall(body) {
  const { data, error } = await sb.functions.invoke('push', { body });
  if (error) { let m = error.message; try { const t = await error.context.json(); m = t.error || m; } catch (x) {} throw new Error(m); }
  if (data && data.error) throw new Error(data.error);
  return data;
}
async function pushOn() {
  if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') throw new Error('Notifications weren’t allowed. Allow them for this site in the browser, then try again.');
  const reg = SWR || (await navigator.serviceWorker.ready);
  const { key } = await pushCall({ action: 'key' });
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) });
  await pushCall({ action: 'subscribe', sub: sub.toJSON(), prefs: prefsOut(), label: (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '' });
  G.push = true;
}
async function pushOff() {
  const reg = SWR || (await navigator.serviceWorker.ready);
  const sub = await reg.pushManager.getSubscription();
  if (sub) { try { await pushCall({ action: 'unsubscribe', endpoint: sub.endpoint }); } catch (e) {} await sub.unsubscribe(); }
  G.push = false;
}
function bellLabel() { const b = $('bell'); if (!b) return; const on = canPush() ? G.push : NOTE.on && window.Notification && Notification.permission === 'granted'; b.textContent = '⚙ Settings' + (on ? ' · 🔔' : ''); b.title = on ? 'Notifications are on' : 'Notifications are off'; }
// Shows a system pop-up (bottom-right on Windows) when the counter page isn't the window you're looking at.
// Uses the same tag as the push message, so you never get two of the same pop-up.
async function sysNote(title, body, tag, url) {
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  if (!NOTE.on || !window.Notification || Notification.permission !== 'granted') return;
  try {
    const reg = SWR || (await navigator.serviceWorker.ready);
    await reg.showNotification(title, { body, icon: 'icon-192.png', badge: 'favicon-32.png', tag, renotify: false, data: { url: url || '/counter' } });
  } catch (e) { try { const n = new Notification(title, { body, icon: 'icon-192.png', tag }); n.onclick = () => { window.focus(); n.close(); }; } catch (x) {} }
}
function alertFor(kind, row) {
  if (!row || !ids().includes(row.user_id)) return;
  const who = nameOf(row.user_id);
  let title, body;
  if (kind === 'delivery') {
    if (row.status === 'failed') { if (!NOTE.failed) return; title = '⚠️ ' + who + ': not delivered'; body = row.shop_name + (row.reason ? ' · ' + row.reason : ''); }
    else { if (!NOTE.delivery) return; title = '✓ ' + who + ' delivered'; body = row.shop_name + ' · ' + pf(row.psi, row.refs, row.tags); }
  } else if (kind === 'return') { if (!NOTE.ret) return; title = '↩ ' + who + ': return picked up'; body = row.shop_name + (row.note ? ' · ' + row.note : ''); }
  else if (kind === 'run') { if (!NOTE.run) return; title = '🚚 ' + who + ' confirmed the run'; body = (row.stops || 0) + ' stop' + (row.stops === 1 ? '' : 's') + ', ' + (row.psis || 0) + ' PSI' + (row.psis === 1 ? '' : 's') + (Array.isArray(row.detail) ? ': ' + row.detail.map((x) => x.shop_name).join(', ') : ''); }
  else return;
  if (document.visibilityState === 'visible') toast(title + ' · ' + body, 7000);
  sysNote(title, body, (kind === 'delivery' ? 'del-' : kind === 'return' ? 'ret-' : 'run-') + (row.id || Date.now()));
}
/* ---------- counter settings ---------- */
let CSET = null, CLEVEL = null;
const ACC = [['blue', 'Blue'], ['teal', 'Teal'], ['green', 'Green'], ['purple', 'Purple'], ['orange', 'Orange'], ['red', 'Red'], ['grey', 'Grey']];
function applyLook(P) {
  P = P || {}; const h = document.documentElement, b = document.body;
  if (P.theme === 'light' || P.theme === 'dark') h.dataset.theme = P.theme; else delete h.dataset.theme;
  h.dataset.accent = P.accent && P.accent !== 'blue' ? P.accent : '';
  b.classList.toggle('ts-l', P.size === 'l'); b.classList.toggle('ts-xl', P.size === 'xl');
}
try { applyLook(JSON.parse(localStorage.getItem('clook') || 'null')); } catch (e) {}
async function loadCounterSettings() {
  try {
    const [r, l] = await Promise.all([sb.from('settings').select('display_name,prefs').eq('user_id', ME.id).maybeSingle(), sb.rpc('my_admin_level')]);
    CSET = r.data || { display_name: '', prefs: {} }; CLEVEL = l && l.data;
    const look = (CSET.prefs || {}).counter || {};
    applyLook(look); try { localStorage.setItem('clook', JSON.stringify(look)); } catch (e) {}
    if (look.view && look.view !== view && !G.viewSet) { G.viewSet = true; const btn = document.querySelector(`.ctabs [data-v="${look.view}"]`); if (btn) btn.click(); }
  } catch (e) {}
}
function openSettings() {
  const perm = window.Notification ? Notification.permission : 'unsupported', push = canPush(), on = push ? !!G.push : NOTE.on;
  const L = ((CSET && CSET.prefs) || {}).counter || {};
  const opt = (v, l, sel) => `<option value="${v}" ${sel ? 'selected' : ''}>${l}</option>`;
  const sw = (k, l, v) => `<label class="ln" style="cursor:pointer"><span>${l}</span><input type="checkbox" data-nk="${k}" ${v ? 'checked' : ''} style="width:20px;height:20px;margin:0"></label>`;
  const me = members.find((x) => x.user_id === ME.id) || {};
  const both = CLEVEL === 'super' || CLEVEL === 'company' || ALLM.some((x) => x.user_id === ME.id && (permsOf(x).deliver || permsOf(x).round));
  $('dlgbody').innerHTML = `<div class="row sp"><b style="font-size:19px">Settings</b><button class="g s" id="cs-x">Close</button></div>
    <div class="sec">Notifications</div>
    <p class="mut" style="margin:0 0 4px;font-size:14px">${push ? 'Pop-ups on this device, even when the counter page is closed. Each computer or phone turns them on for itself.' : 'This browser can only show pop-ups while the counter page is open.'}</p>
    ${perm === 'unsupported' ? '<p class="bad">This browser can’t show notifications.</p>' : perm === 'denied' ? '<p class="bad">Notifications are blocked for this site. Click the 🔒 next to the web address, allow Notifications, then reload.</p>' : ''}
    ${sw('on', '<b>Notifications on</b>', on)}${sw('delivery', '✓ Each delivery', NOTE.delivery)}${sw('failed', '⚠️ Not delivered', NOTE.failed)}${sw('ret', '↩ Returns picked up', NOTE.ret)}${sw('run', '🚚 Run confirmed', NOTE.run)}${sw('msg', '💬 Chat messages', NOTE.msg)}
    <div id="nt-stat" class="ntstat"></div>
    <button id="nt-test" class="g s" style="margin-top:8px">Send a test</button>
    <details class="nthelp"><summary>No pop-up?</summary><ol><li>Windows: <b>Settings → System → Notifications</b>. Turn on <b>Google Chrome</b> (or Edge), and turn off <b>Do not disturb</b>.</li><li>In the browser, click the 🔒 next to logthat.xyz and set <b>Notifications</b> to Allow.</li><li>Turn <b>Notifications on</b> off and on again here, then Send a test.</li></ol></details>
    <div class="sec">You</div>
    <label class="mut">Your name</label><input id="cs-name" value="${esc((CSET && CSET.display_name) || me.display_name || '')}" placeholder="Shown to your team">
    <div class="sec">Look</div>
    <div class="row" style="flex-wrap:wrap;gap:8px">
      <select id="cs-theme" style="width:auto;margin:0">${opt('auto', 'Theme: match computer', !L.theme || L.theme === 'auto')}${opt('light', 'Light', L.theme === 'light')}${opt('dark', 'Dark', L.theme === 'dark')}</select>
      <select id="cs-acc" style="width:auto;margin:0">${ACC.map(([k, l]) => opt(k, 'Colour: ' + l, (L.accent || 'blue') === k)).join('')}</select>
      <select id="cs-size" style="width:auto;margin:0">${opt('n', 'Text: normal', !L.size || L.size === 'n')}${opt('l', 'Large', L.size === 'l')}${opt('xl', 'Extra large', L.size === 'xl')}</select>
      <select id="cs-view" style="width:auto;margin:0">${opt('live', 'Open on: Live', !L.view || L.view === 'live')}${opt('stats', 'Stats', L.view === 'stats')}${opt('shops', 'Stock & shops', L.view === 'shops')}${opt('charts', 'Charts', L.view === 'charts')}${opt('follow', 'Follow up', L.view === 'follow')}${opt('chat', 'Chats', L.view === 'chat')}</select>
    </div>
    <div class="sec">Account</div>
    <div class="row" style="flex-wrap:wrap;gap:8px">
      <button class="g s" id="cs-pw">Change password</button>
      ${both ? '<a class="btn g s" href="/?app=1">Open the driver app</a>' : ''}
      ${CLEVEL ? '<a class="btn g s" href="/?app=1#admin">Admin page</a>' : ''}
      <button class="g s" id="cs-out">Sign out</button>
    </div>
    <button id="cs-save" style="width:100%;margin-top:16px">Save</button>`;
  $('dlg').showModal();
  $('cs-x').onclick = () => $('dlg').close();
  ['cs-theme', 'cs-acc', 'cs-size'].forEach((id) => ($(id).onchange = () => applyLook({ theme: $('cs-theme').value, accent: $('cs-acc').value, size: $('cs-size').value })));
  $('dlgbody').querySelectorAll('[data-nk]').forEach((x) => (x.onchange = async () => {
    const k = x.dataset.nk; x.disabled = true;
    try {
      if (k === 'on') {
        if (push) { x.checked ? await pushOn() : await pushOff(); }
        else if (x.checked && Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') throw new Error('Notifications weren’t allowed.');
        NOTE.on = x.checked;
      } else { NOTE[k] = x.checked; if (push && G.push) await pushOn(); }
    } catch (e) { toast(e.message || 'Couldn’t change notifications.', 9000); if (k === 'on') x.checked = !x.checked; }
    x.disabled = false; saveNote(); bellLabel(); stat();
  }));
  const stat = async () => {
    const el = $('nt-stat'); if (!el) return;
    if (!push) { el.innerHTML = ''; return; }
    if (Notification.permission === 'denied') { el.innerHTML = '<span class="bad">✗ Blocked by the browser. See “No pop-up?” below.</span>'; return; }
    let sub = null; try { const reg = SWR || (await navigator.serviceWorker.ready); sub = await reg.pushManager.getSubscription(); } catch (e) {}
    if (!sub || !G.push) { el.innerHTML = '<span class="mut">Pop-ups are off on this computer.</span>'; return; }
    try { const r = await pushCall({ action: 'status', endpoint: sub.endpoint }); el.innerHTML = r.ok ? '<span class="okk">✓ This computer gets pop-ups, even with the page closed.</span>' : '<span class="bad">This computer isn’t signed up any more. Turn Notifications on off and on again.</span>'; }
    catch (e) { el.innerHTML = '<span class="bad">' + esc(/Unknown action/.test(e.message) ? 'Redeploy the push function in Supabase (the latest push.ts).' : e.message) + '</span>'; }
  };
  stat();
  $('nt-test').onclick = async () => {
    if (push) { if (!G.push) return toast('Turn notifications on first.'); try { const r = await pushCall({ action: 'test' }); toast(r.sent ? 'Test sent. It should pop up in a few seconds.' : 'No device signed up yet. Turn notifications off and on again.'); } catch (e) { toast(e.message, 9000); } return; }
    if (!(NOTE.on && Notification.permission === 'granted')) return toast('Turn notifications on first.');
    new Notification('🚚 Test from logthat', { body: 'Notifications are working on this computer.', icon: 'icon-192.png' });
  };
  $('cs-out').onclick = signOut;
  $('cs-pw').onclick = () => {
    $('dlgbody').innerHTML = `<b style="font-size:18px">Change password</b><p class="mut">At least 8 characters.</p><input id="pw1" type="password" placeholder="New password" autocomplete="new-password"><input id="pw2" type="password" placeholder="Type it again" autocomplete="new-password"><div class="row"><button id="pw-ok" style="flex:1">Save password</button><button class="g" id="pw-x">Cancel</button></div>`;
    $('pw-x').onclick = () => $('dlg').close();
    $('pw-ok').onclick = async () => { const a = $('pw1').value; if (a.length < 8) return toast('Use at least 8 characters.'); if (a !== $('pw2').value) return toast('The two passwords don’t match.'); const { error } = await sb.auth.updateUser({ password: a }); if (error) return toast(error.message, 9000); $('dlg').close(); toast('Password saved.'); };
  };
  $('cs-save').onclick = async () => {
    const look = { theme: $('cs-theme').value, accent: $('cs-acc').value, size: $('cs-size').value, view: $('cs-view').value };
    const prefs = { ...((CSET && CSET.prefs) || {}), counter: look }, name = $('cs-name').value.trim() || null;
    const r = await sb.from('settings').upsert({ user_id: ME.id, display_name: name, prefs }, { onConflict: 'user_id' });
    if (r.error) return toast(isNet(r.error) ? 'No signal. Not saved.' : r.error.message);
    CSET = { ...(CSET || {}), display_name: name, prefs }; applyLook(look); try { localStorage.setItem('clook', JSON.stringify(look)); } catch (e) {}
    $('dlg').close(); toast('Settings saved.');
  };
}
(() => { const b = document.createElement('button'); b.className = 'g s'; b.id = 'bell'; b.onclick = openSettings; const pr = $('print'); pr.parentNode.insertBefore(b, pr); $('out').classList.add('hide'); bellLabel(); })();
