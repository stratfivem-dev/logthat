/* logthat Chats: shared by the driver app (index.html) and the counter page (counter.html).
   LTChat.init({ sb, me, el, toast, onUnread(n), onIncoming(msg, chat), isVisible() }) */
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };
  const dayLabel = (t) => {
    const d = new Date(t), now = new Date(), y = new Date(now.getTime() - 864e5);
    if (dayKey(d) === dayKey(now)) return 'Today';
    if (dayKey(d) === dayKey(y)) return 'Yesterday';
    return d.toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short' });
  };
  const when = (t) => { if (!t) return ''; const d = new Date(t); return dayKey(d) === dayKey(new Date()) ? tm(d) : dayLabel(d); };
  const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  const QUICK = ['👍 Got it', 'On my way', 'Can’t right now, will call'];
  const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const isImg = (m) => /^image\//.test(m.file_type || '');
  const URLS = new Map(); // signed links for chat files, so they aren't fetched again

  const S = { o: null, chats: [], people: [], msgs: [], open: null, view: 'list', ready: false, err: null, busy: false, ch: null, act: null, editing: null, file: null };
  const P = (id) => S.people.find((p) => p.user_id === id);
  const nm = (id) => (id === S.o.me ? 'You' : (P(id) || {}).name || 'Someone');
  const multiTeam = () => new Set(S.chats.map((c) => c.team_id)).size > 1;

  function title(c) {
    if (c.kind === 'group') return 'Everyone' + (multiTeam() && c.team_name ? ' · ' + c.team_name : '');
    if (c.kind === 'counter') return c.driver_id === S.o.me ? 'Counter' : nm(c.driver_id);
    const other = (c.members || []).find((u) => u !== S.o.me);
    return nm(other);
  }
  function sub(c) {
    if (c.kind === 'group') return 'Everyone in ' + (c.team_name || 'the branch');
    if (c.kind === 'counter') return c.driver_id === S.o.me ? 'You and everyone on the counter' : 'Driver and counter';
    return '1-on-1';
  }
  const icon = (c) => (c.kind === 'group' ? '👥' : c.kind === 'counter' && c.driver_id === S.o.me ? '🏪' : initials(title(c)));

  async function refresh() {
    const sb = S.o.sb;
    if (!S.ready) { const e = await sb.rpc('ensure_my_chats'); if (e.error) { S.err = e.error.message; render(); return; } }
    const [c, p] = await Promise.all([sb.rpc('my_chats'), S.people.length ? Promise.resolve({ data: S.people }) : sb.rpc('chat_people')]);
    if (c.error) { S.err = c.error.message; render(); return; }
    S.err = null; S.ready = true;
    S.chats = c.data || [];
    const seen = new Set(); S.people = (p.data || []).filter((x) => !seen.has(x.user_id) && seen.add(x.user_id)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    if (S.open) { const o = S.chats.find((x) => x.id === S.open.id); if (o) S.open = o; }
    badge(); render();
    if (S.o.onChange) S.o.onChange();
  }
  function badge() { const n = S.chats.reduce((a, c) => a + (c.id === (S.open && S.open.id) && S.view === 'thread' && vis() ? 0 : Number(c.unread) || 0), 0); if (S.o.onUnread) S.o.onUnread(n); return n; }
  const vis = () => !S.o.isVisible || S.o.isVisible();

  async function openChat(id) {
    if (!S.ready) await refresh();
    const c = S.chats.find((x) => x.id === id); if (!c) return S.o.toast && S.o.toast('That chat isn’t available.');
    S.open = c; S.view = 'thread'; S.msgs = []; S.act = null; S.editing = null; S.file = null; render();
    const r = await S.o.sb.from('chat_messages').select('*').eq('chat_id', id).order('created_at', { ascending: false }).limit(150);
    if (r.error) return S.o.toast && S.o.toast(r.error.message);
    S.msgs = (r.data || []).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0)); render(true); markRead();
  }
  async function markRead() {
    if (!S.open || !vis()) return;
    const c = S.open, now = new Date().toISOString();
    c.unread = 0; badge();
    await S.o.sb.from('chat_reads').upsert({ chat_id: c.id, user_id: S.o.me, last_read_at: now }, { onConflict: 'chat_id,user_id' });
  }
  // Big phone photos are shrunk before sending (max 1600px), everything else goes as it is
  async function shrink(f) {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type) || f.size < 600 * 1024) return f;
    try {
      const bmp = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const b = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.82));
      return b && b.size < f.size ? new File([b], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : f;
    } catch (e) { return f; }
  }
  async function send(text) {
    const body = String(text || '').trim().slice(0, 2000), c = S.open; if (!c || S.busy) return false;
    if (S.editing) return saveEdit(body);
    const f = S.file; if (!body && !f) return false;
    S.busy = true; setBusy(true);
    const row = { chat_id: c.id, from_id: S.o.me, body };
    if (f) {
      if (f.size > 25 * 1048576) { S.busy = false; setBusy(false); if (S.o.toast) S.o.toast('That file is over 25 MB. Send a smaller one.'); return false; }
      const up = await shrink(f), ext = (up.name.match(/\.(\w{1,8})$/) || [, 'bin'])[1].toLowerCase();
      const path = `${c.id}/${S.o.me}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const u = await S.o.sb.storage.from('chat').upload(path, up, { contentType: up.type || 'application/octet-stream' });
      if (u.error) { S.busy = false; setBusy(false); if (S.o.toast) S.o.toast(/bucket|not found/i.test(u.error.message) ? 'Run chat-files.sql in Supabase first.' : 'Couldn’t send the file: ' + u.error.message, 9000); return false; }
      Object.assign(row, { file_path: path, file_name: f.name.slice(0, 120), file_type: up.type || null, file_size: up.size });
    }
    const r = await S.o.sb.from('chat_messages').insert(row).select().single();
    S.busy = false; setBusy(false);
    if (r.error) {
      if (row.file_path) S.o.sb.storage.from('chat').remove([row.file_path]).catch(() => {});
      if (S.o.toast) S.o.toast(/fetch|network|offline/i.test(r.error.message) ? 'No signal. Not sent.' : /file_|body/.test(r.error.message) ? 'Run chat-files.sql in Supabase first.' : r.error.message); return false;
    }
    S.file = null;
    if (!S.msgs.some((m) => m.id === r.data.id)) S.msgs.push(r.data);
    c.last_body = r.data.body || (isImg(r.data) ? '📷 Photo' : '📎 ' + r.data.file_name); c.last_from = S.o.me; c.last_msg_at = r.data.created_at;
    render(true); markRead();
    try { S.o.sb.functions.invoke('push', { body: { action: 'chat', id: r.data.id } }).catch(() => {}); } catch (e) {}
    return true;
  }
  async function saveEdit(body) {
    const m = S.editing; if (!body && !m.file_path) return false;
    const upd = { body, edited_at: new Date().toISOString() };
    const r = await S.o.sb.from('chat_messages').update(upd).eq('id', m.id);
    if (r.error) { if (S.o.toast) S.o.toast(/edited_at|permission/.test(r.error.message) ? 'Run chat-files.sql in Supabase first.' : r.error.message); return false; }
    Object.assign(m, upd); S.editing = null; render(false); return true;
  }
  async function del(m) {
    if (!confirm('Delete this message for everyone?')) return;
    const upd = { body: '', deleted_at: new Date().toISOString(), file_path: null, file_name: null, file_type: null, file_size: null };
    const r = await S.o.sb.from('chat_messages').update(upd).eq('id', m.id);
    if (r.error) return S.o.toast && S.o.toast(/deleted_at|permission/.test(r.error.message) ? 'Run chat-files.sql in Supabase first.' : r.error.message);
    if (m.file_path) S.o.sb.storage.from('chat').remove([m.file_path]).catch(() => {});
    Object.assign(m, upd); S.act = null; render(false);
  }
  function setBusy(on) { const b = S.o.el.querySelector('#ch-send'); if (b) { b.disabled = on; b.textContent = on ? 'Sending…' : S.editing ? 'Save' : 'Send'; } }
  // signed links for photos and files (private bucket), fetched in one go
  async function signFiles() {
    const els = [...S.o.el.querySelectorAll('[data-fpath]')], need = [...new Set(els.map((e) => e.dataset.fpath).filter((p) => !URLS.has(p)))];
    if (need.length) {
      const r = await S.o.sb.storage.from('chat').createSignedUrls(need, 3600);
      ((r && r.data) || []).forEach((x) => { if (x.signedUrl) URLS.set(x.path, x.signedUrl); });
    }
    els.forEach((e) => { const u = URLS.get(e.dataset.fpath); if (!u) return; if (e.tagName === 'IMG') { if (e.src !== u) e.src = u; } else e.href = u; });
  }
  function viewImg(path, name) {
    const u = URLS.get(path); if (!u) return;
    const v = document.createElement('div'); v.className = 'ch-view';
    v.innerHTML = `<img src="${esc(u)}" alt="${esc(name || 'Photo')}"><div class="ch-vbar"><a class="btn g s" href="${esc(u)}" target="_blank" rel="noopener" download="${esc(name || 'photo.jpg')}">Open / save</a><button class="g s" data-x>Close</button></div>`;
    v.onclick = (e) => { if (e.target === v || e.target.closest('[data-x]')) v.remove(); };
    document.body.appendChild(v);
  }
  function receipt() {
    const c = S.open, mine = [...S.msgs].reverse().find((m) => m.from_id === S.o.me && !m.deleted_at); if (!c || !mine) return '';
    const last = S.msgs[S.msgs.length - 1]; if (last.id !== mine.id) return '';
    const readers = Object.entries(c.reads || {}).filter(([u, t]) => u !== S.o.me && t >= mine.created_at).map(([u]) => u);
    if (!readers.length) return 'Sent';
    if (c.kind === 'direct') return 'Seen';
    return 'Seen by ' + (readers.length > 3 ? readers.length + ' people' : readers.map(nm).join(', '));
  }

  /* ---------- drawing ---------- */
  function render(scroll) {
    const el = S.o && S.o.el; if (!el) return;
    if (S.err) { el.innerHTML = `<div class="card"><b>Chats</b><p class="mut" style="margin-top:8px">${/ensure_my_chats|my_chats|chat_/.test(S.err) ? 'Chats aren’t set up yet. Run chat.sql in Supabase, then reopen the app.' : esc(S.err)}</p></div>`; return; }
    if (S.view === 'new') return renderNew();
    if (S.view === 'thread' && S.open) return renderThread(scroll);
    const list = S.chats.filter((c) => c.kind !== 'direct' || c.last_msg_at);
    el.innerHTML = `<div class="card ch-list"><div class="row sp"><b>Chats</b><button class="g s" data-ch-new>＋ New chat</button></div>
      ${!S.ready ? '<p class="mut">Loading…</p>' : list.length ? list.map((c) => `<button class="ch-item" data-ch-open="${c.id}">
        <span class="ch-av ${c.kind}">${esc(icon(c))}</span>
        <span class="ch-mid"><span class="ch-t"><b>${esc(title(c))}</b>${c.kind === 'counter' && c.driver_id !== S.o.me ? '<span class="ch-pill">counter chat</span>' : ''}</span>
          <span class="ch-prev">${c.last_body ? esc((c.last_from === S.o.me ? 'You: ' : c.kind !== 'direct' ? nm(c.last_from) + ': ' : '') + c.last_body) : '<i>No messages yet</i>'}</span></span>
        <span class="ch-end"><small>${esc(when(c.last_msg_at))}</small>${Number(c.unread) ? `<span class="ch-n">${c.unread}</span>` : ''}</span></button>`).join('') : '<p class="mut">No chats yet.</p>'}</div>`;
  }
  function renderThread(scroll) {
    const el = S.o.el, c = S.open, quick = c.kind === 'counter' && c.driver_id === S.o.me && !S.file && !S.editing;
    let last = '', prev = null;
    const body = S.msgs.map((m) => {
      const d = dayKey(m.created_at), mine = m.from_id === S.o.me;
      const head = d !== last ? `<div class="ch-day">${dayLabel(m.created_at)}</div>` : ''; last = d;
      const showName = !mine && c.kind !== 'direct' && (!prev || prev.from_id !== m.from_id || head);
      prev = m;
      const gone = !!m.deleted_at;
      const file = !gone && m.file_path ? (isImg(m) ? `<button class="ch-img" data-ch-img="${esc(m.file_path)}" data-name="${esc(m.file_name || '')}" aria-label="Open photo"><img data-fpath="${esc(m.file_path)}" alt="${esc(m.file_name || 'Photo')}"></button>`
        : `<a class="ch-file" data-fpath="${esc(m.file_path)}" target="_blank" rel="noopener" download="${esc(m.file_name || 'file')}"><span>📄</span><span><b>${esc(m.file_name || 'File')}</b><small>${m.file_size ? kb(m.file_size) : ''}</small></span></a>`) : '';
      const text = gone ? '<div class="ch-b ch-gone">This message was deleted</div>' : m.body ? `<div class="ch-b">${esc(m.body)}</div>` : '';
      const acts = mine && !gone && S.act === m.id ? `<div class="ch-acts">${m.body || !m.file_path ? `<button class="g s" data-ch-edit="${m.id}">✎ Edit</button>` : ''}<button class="g s" data-ch-del="${m.id}">🗑 Delete</button></div>` : '';
      return head + `<div class="ch-msg${mine ? ' me' : ''}${S.editing && S.editing.id === m.id ? ' editing' : ''}" ${mine && !gone ? `data-ch-mine="${m.id}"` : ''}>${showName ? `<small class="ch-who">${esc(nm(m.from_id))}</small>` : ''}${file}${text}${acts}<small class="ch-time">${tm(m.created_at)}${m.edited_at && !gone ? ' · edited' : ''}</small></div>`;
    }).join('');
    const old = el.querySelector('#ch-in'), typed = old ? old.value : '', foc = old && document.activeElement === old;
    const ob = el.querySelector('#ch-body'), keep = ob ? ob.scrollTop : null;
    el.innerHTML = `<div class="card ch-thread">
      <div class="ch-head"><button class="g s" data-ch-back aria-label="Back to chats">←</button><span class="ch-av ${c.kind}">${esc(icon(c))}</span><span class="ch-mid"><b>${esc(title(c))}</b><small class="mut">${esc(sub(c))}</small></span></div>
      <div class="ch-body" id="ch-body">${body || '<p class="mut" style="text-align:center;margin:30px 0">No messages yet. Say hi.</p>'}${S.msgs.length ? `<div class="ch-rcpt">${esc(receipt())}</div>` : ''}</div>
      ${quick ? `<div class="ch-quick">${QUICK.map((q, i) => `<button class="g s" data-ch-q="${i}">${esc(q)}</button>`).join('')}</div>` : ''}
      ${S.editing ? `<div class="ch-bar">✎ Editing your message <button class="g s" data-ch-cancel>Cancel</button></div>` : ''}
      ${S.file ? `<div class="ch-bar">${/^image\//.test(S.file.type) ? '📷' : '📄'} <b>${esc(S.file.name)}</b> <small class="mut">${kb(S.file.size)}</small> <button class="g s" data-ch-unfile aria-label="Remove file">✕</button></div>` : ''}
      <div class="ch-comp">${S.editing ? '' : '<button class="g ch-att" data-ch-att aria-label="Add a photo or file" title="Add a photo or file">📎</button><input type="file" id="ch-file" class="hide">'}<textarea id="ch-in" rows="1" maxlength="2000" placeholder="${S.file ? 'Add a message (optional)' : 'Type a message'}"></textarea><button id="ch-send">${S.editing ? 'Save' : 'Send'}</button></div></div>`;
    const inp = el.querySelector('#ch-in'); inp.value = typed; grow(inp); if (foc) { inp.focus(); inp.setSelectionRange(typed.length, typed.length); }
    const b = el.querySelector('#ch-body'); if (scroll !== false || keep == null) b.scrollTop = b.scrollHeight; else b.scrollTop = keep;
    b.querySelectorAll('img[data-fpath]').forEach((i) => (i.onload = () => { if (scroll !== false) b.scrollTop = b.scrollHeight; }));
    signFiles();
  }
  function renderNew() {
    const el = S.o.el, ppl = S.people.filter((p) => p.user_id !== S.o.me);
    el.innerHTML = `<div class="card ch-list"><div class="ch-head"><button class="g s" data-ch-back aria-label="Back to chats">←</button><b>New chat</b></div>
      <input id="ch-f" placeholder="Search people" style="margin:10px 0">
      <div id="ch-pl">${ppl.map((p) => `<button class="ch-item" data-ch-dm="${p.user_id}"><span class="ch-av direct">${esc(initials(p.name))}</span><span class="ch-mid"><b>${esc(p.name)}</b><span class="ch-prev">${esc(role(p.perms))}</span></span></button>`).join('') || '<p class="mut">No one else in your branch yet.</p>'}</div></div>`;
    el.querySelector('#ch-f').oninput = (e) => { const q = e.target.value.toLowerCase(); el.querySelectorAll('[data-ch-dm]').forEach((b) => b.classList.toggle('hide', !b.textContent.toLowerCase().includes(q))); };
  }
  const role = (p) => (!p ? '' : p.counter && p.deliver ? 'Driver and counter' : p.counter ? 'Counter' : p.deliver ? 'Driver' : p.round ? 'Sales rep' : '');
  const grow = (t) => { t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; };

  function wire(el) {
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-ch-new')) { S.view = 'new'; render(); return; }
      if (b.hasAttribute('data-ch-back')) { S.view = 'list'; S.open = null; render(); refresh(); return; }
      if (b.dataset.chOpen) return openChat(b.dataset.chOpen);
      if (b.dataset.chDm) {
        b.disabled = true; const r = await S.o.sb.rpc('start_direct', { other: b.dataset.chDm }); b.disabled = false;
        if (r.error) return S.o.toast && S.o.toast(r.error.message);
        await refresh(); return openChat(r.data);
      }
      if (b.dataset.chQ) return send(QUICK[b.dataset.chQ]);
      if (b.hasAttribute('data-ch-att')) return el.querySelector('#ch-file').click();
      if (b.hasAttribute('data-ch-unfile')) { S.file = null; render(false); return; }
      if (b.hasAttribute('data-ch-cancel')) { S.editing = null; const t = el.querySelector('#ch-in'); if (t) t.value = ''; render(false); return; }
      if (b.dataset.chImg) return viewImg(b.dataset.chImg, b.dataset.name);
      if (b.dataset.chEdit) { const m = S.msgs.find((x) => x.id === b.dataset.chEdit); if (!m) return; S.editing = m; S.act = null; S.file = null; render(false); const t = el.querySelector('#ch-in'); t.value = m.body; grow(t); t.focus(); return; }
      if (b.dataset.chDel) { const m = S.msgs.find((x) => x.id === b.dataset.chDel); if (m) del(m); return; }
      if (b.id === 'ch-send') { const t = el.querySelector('#ch-in'); const v = t.value; t.value = ''; grow(t); if (!(await send(v))) { const t2 = el.querySelector('#ch-in'); if (t2) t2.value = v; } }
    });
    // tap your own message to edit or delete it
    el.addEventListener('click', (e) => {
      if (e.target.closest('button,a')) return;
      const m = e.target.closest('[data-ch-mine]'); if (!m || S.editing) return;
      S.act = S.act === m.dataset.chMine ? null : m.dataset.chMine; render(false);
    });
    el.addEventListener('change', (e) => {
      if (e.target.id !== 'ch-file' || !e.target.files || !e.target.files[0]) return;
      S.file = e.target.files[0]; render(false); const t = el.querySelector('#ch-in'); if (t) t.focus();
    });
    el.addEventListener('input', (e) => { if (e.target.id === 'ch-in') grow(e.target); });
    el.addEventListener('keydown', (e) => {
      // Enter sends on a computer; on a phone Enter makes a new line and you tap Send
      if (e.target.id === 'ch-in' && e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer:fine)').matches) { e.preventDefault(); el.querySelector('#ch-send').click(); }
    });
  }
  function listen() {
    const sb = S.o.sb;
    S.ch = sb.channel('chats-' + S.o.me)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (p) => {
        const m = p.new; if (!m) return;
        const note = { ...m, body: m.body || (/^image\//.test(m.file_type || '') ? '📷 Photo' : '📎 ' + (m.file_name || 'File')) };
        const c = S.chats.find((x) => x.id === m.chat_id);
        if (S.open && S.open.id === m.chat_id && S.view === 'thread') {
          if (!S.msgs.some((x) => x.id === m.id)) { S.msgs.push(m); render(true); }
          if (m.from_id !== S.o.me && vis()) markRead(); else if (m.from_id !== S.o.me && S.o.onIncoming) S.o.onIncoming(note, c);
        } else if (m.from_id !== S.o.me && S.o.onIncoming) S.o.onIncoming(note, c || { kind: '' });
        clearTimeout(S.t); S.t = setTimeout(refresh, 300);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages' }, (p) => {
        const m = p.new; if (!m) return;
        const x = S.msgs.find((y) => y.id === m.id);
        if (x && S.open && S.open.id === m.chat_id) { Object.assign(x, m); render(false); }
        clearTimeout(S.t); S.t = setTimeout(refresh, 300);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_reads' }, (p) => {
        const r = p.new; if (!r) return;
        const c = S.chats.find((x) => x.id === r.chat_id); if (!c) return;
        c.reads = { ...(c.reads || {}), [r.user_id]: r.last_read_at };
        if (S.open && S.open.id === c.id && S.view === 'thread') { S.open.reads = c.reads; const x = S.o.el.querySelector('.ch-rcpt'); if (x) x.textContent = receipt(); }
        if (S.o.onChange) S.o.onChange();
      })
      .subscribe();
  }

  window.LTChat = {
    init(o) { S.o = o; wire(o.el); refresh().then(() => { if (S.ready) listen(); }); setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60000); },
    refresh,
    open: openChat,
    shown() { if (S.view === 'thread') markRead(); badge(); },
    // counter page: open (and make sure there is) the counter chat for a driver
    async openCounterFor(driverId) {
      await refresh();
      const c = S.chats.find((x) => x.kind === 'counter' && x.driver_id === driverId);
      if (c) return openChat(c.id);
      if (S.o.toast) S.o.toast(S.err ? 'Run chat.sql in Supabase first.' : 'No counter chat for this driver yet.');
    },
    // for the counter boards: the latest message in a driver's counter chat
    counterSummary(driverId) {
      const c = S.chats.find((x) => x.kind === 'counter' && x.driver_id === driverId);
      if (!c || !c.last_body) return null;
      return { body: c.last_body, from: c.last_from, fromName: nm(c.last_from), at: c.last_msg_at, byDriver: c.last_from === driverId, driverRead: !!(c.reads && c.reads[driverId] && c.reads[driverId] >= c.last_msg_at), unread: Number(c.unread) || 0 };
    },
    unread: () => badge(),
    nameOf: (id) => nm(id),
    titleOf: (c) => title(c),
    _state: S,
  };
})();
