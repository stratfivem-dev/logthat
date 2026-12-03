// logthat charts: shared by the app (Log > Charts) and the counter page (Charts tab).
// Plain HTML/CSS bars, themed by the page's own colour tokens. No libraries.
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dstr = (d) => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const num = (n) => (Math.round(n * 10) / 10).toLocaleString('en-NZ', { maximumFractionDigits: 1 });
  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  // Reference categorical palette (fixed order, never cycled) for drivers. Light / dark steps.
  const CAT_L = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
  const CAT_D = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
  const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches); };
  const catColor = (i) => (i < 8 ? (isDark() ? CAT_D : CAT_L)[i] : (isDark() ? '#9c9c9c' : '#8a8f94'));

  // Suburb or town from a Google address: "22 Leach Street, New Plymouth Central, New Plymouth 4310, New Zealand" -> "New Plymouth Central"
  function area(addr) {
    const p = String(addr || '').split(',').map((x) => x.trim()).filter((x) => x && !/^new zealand$/i.test(x));
    if (!p.length) return 'Unknown';
    const town = p[p.length - 1].replace(/\s*\d{4}$/, '').trim();
    const sub = p.length >= 3 ? p[p.length - 2] : '';
    return sub && !/\d/.test(sub) ? sub : town || 'Unknown';
  }

  // Range presets -> {from, to} as YYYY-MM-DD (inclusive)
  function range(kind, a, b) {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    const d = (x) => dstr(x), add = (x, n) => { const y = new Date(x); y.setDate(y.getDate() + n); return y; };
    const mon = add(t, -((t.getDay() + 6) % 7));
    if (kind === 'week') return { from: d(mon), to: d(add(mon, 6)) };
    if (kind === 'lastweek') return { from: d(add(mon, -7)), to: d(add(mon, -1)) };
    if (kind === '7') return { from: d(add(t, -6)), to: d(t) };
    if (kind === 'month') return { from: d(new Date(t.getFullYear(), t.getMonth(), 1)), to: d(new Date(t.getFullYear(), t.getMonth() + 1, 0)) };
    if (kind === 'lastmonth') return { from: d(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: d(new Date(t.getFullYear(), t.getMonth(), 0)) };
    if (kind === '90') return { from: d(add(t, -89)), to: d(t) };
    if (kind === 'custom' && a && b) return a <= b ? { from: a, to: b } : { from: b, to: a };
    return { from: d(add(t, -29)), to: d(t) };
  }

  // Turn raw rows into everything the charts need.
  // dels: {delivered_at,status,reason,shop_name,place_id,address,psi,user_id}; picks: {picked_at}; km: {day,km,user_id}
  function aggregate(dels, picks, km, from, to, nameFor) {
    const ok = dels.filter((x) => x.status !== 'failed'), bad = dels.filter((x) => x.status === 'failed');
    const days = []; for (let d = new Date(from + 'T00:00:00'); dstr(d) <= to; d.setDate(d.getDate() + 1)) days.push(dstr(d));
    const per = Object.fromEntries(days.map((k) => [k, 0])), kmDay = Object.fromEntries(days.map((k) => [k, 0]));
    ok.forEach((x) => { const k = dstr(x.delivered_at); if (k in per) per[k]++; });
    (km || []).forEach((x) => { if (x.day in kmDay) kmDay[x.day] += Number(x.km) || 0; });
    const worked = days.filter((k) => per[k] > 0);
    const hours = {}; for (let h = 6; h <= 18; h++) hours[h] = 0;
    ok.forEach((x) => { const h = new Date(x.delivered_at).getHours(); hours[Math.min(18, Math.max(6, h))]++; });
    const wd = [0, 0, 0, 0, 0, 0, 0], wdDays = [0, 0, 0, 0, 0, 0, 0];
    ok.forEach((x) => { wd[(new Date(x.delivered_at).getDay() + 6) % 7]++; });
    worked.forEach((k) => { wdDays[(new Date(k + 'T12:00:00').getDay() + 6) % 7]++; });
    const shops = new Map();
    ok.forEach((x) => { const k = x.place_id || String(x.shop_name).toLowerCase(); const s = shops.get(k) || { name: nameFor ? nameFor(x) : x.shop_name, n: 0 }; s.n++; shops.set(k, s); });
    const areas = new Map(); ok.forEach((x) => { const a = area(x.address || x.shop_name); areas.set(a, (areas.get(a) || 0) + 1); });
    const psiN = [0, 0, 0, 0, 0]; ok.forEach((x) => { psiN[Math.min(4, (x.psi || []).length)]++; });
    const reasons = new Map(); bad.forEach((x) => { const r = (x.reason || 'No reason').trim(); reasons.set(r, (reasons.get(r) || 0) + 1); });
    const kmTot = Object.values(kmDay).reduce((a, b) => a + b, 0);
    return {
      days, per, kmDay, kmTot, worked: worked.length, ok: ok.length, bad: bad.length, returns: picks.length,
      psis: ok.reduce((a, x) => a + (x.psi || []).length, 0), shopCount: shops.size,
      hours, wd, wdDays, shops: [...shops.values()].sort((a, b) => b.n - a.n), areas: [...areas.entries()].sort((a, b) => b[1] - a[1]),
      psiN, reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]),
    };
  }

  /* ---------- tooltip ---------- */
  let tip = null;
  function showTip(el, html) {
    if (!tip) { tip = document.createElement('div'); tip.className = 'ctip'; document.body.appendChild(tip); }
    tip.innerHTML = html; tip.style.display = 'block';
    const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
    let x = r.left + r.width / 2 - t.width / 2; x = Math.max(8, Math.min(innerWidth - t.width - 8, x));
    let y = r.top - t.height - 8; if (y < 8) y = r.bottom + 8;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  const hideTip = () => { if (tip) tip.style.display = 'none'; };
  document.addEventListener('pointerover', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el) showTip(el, el.dataset.tip); });
  document.addEventListener('pointerout', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el && !el.contains(e.relatedTarget)) hideTip(); });
  addEventListener('scroll', hideTip, { passive: true });

  /* ---------- marks ---------- */
  const niceMax = (m) => { if (m <= 4) return 4; const p = Math.pow(10, Math.floor(Math.log10(m))), f = m / p; return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s >= f - 1e-9) * p; };
  // Columns (one series). items: [{label, value, tip, sub}]
  function columns(items, o = {}) {
    if (!items.length) return '<p class="mut">No data.</p>';
    const max = niceMax(Math.max(1, ...items.map((i) => i.value))), fmt = o.fmt || num;
    const top = items.reduce((a, b) => (b.value > a.value ? b : a), items[0]);
    const every = Math.max(1, Math.ceil(items.length / (o.maxLabels || 12)));
    return `<div class="cc" role="img" aria-label="${esc(o.aria || '')}"><div class="cc-y"><span>${fmt(max)}</span><span>${fmt(max / 2)}</span><span>0</span></div><div class="cc-plot"><i class="cc-g" style="top:0"></i><i class="cc-g" style="top:calc((100% - 20px) / 2)"></i><i class="cc-g cc-base" style="top:calc(100% - 20px)"></i>` +
      items.map((it, k) => `<div class="cc-col" data-tip="<b>${esc(it.label)}</b><br>${esc(it.tip || fmt(it.value))}"><div class="cc-slot"><div class="cc-bar" style="height:${(it.value / max) * 100}%">${it === top && top.value > 0 ? `<em>${fmt(it.value)}</em>` : ''}</div></div><span class="cc-x">${k % every === 0 ? esc(it.short || it.label) : ''}</span></div>`).join('') + '</div></div>';
  }
  // Horizontal bars with labels + values. items: [{label, value, color, tip}]
  function bars(items, o = {}) {
    if (!items.length) return `<p class="mut">${o.empty || 'No data.'}</p>`;
    const max = Math.max(1, ...items.map((i) => i.value)), fmt = o.fmt || num;
    return '<div class="hb">' + items.map((it) => `<div class="hb-row" data-tip="<b>${esc(it.label)}</b><br>${esc(it.tip || fmt(it.value))}"><span class="hb-l">${it.color ? `<i class="hb-key" style="background:${it.color}"></i>` : ''}${esc(it.label)}</span><span class="hb-t"><span class="hb-b" style="width:${Math.max(2, (it.value / max) * 100)}%;${it.color ? 'background:' + it.color : ''}"></span><span class="hb-v">${fmt(it.value)}</span></span></div>`).join('') + '</div>';
  }
  const tiles = (list) => '<div class="ctiles">' + list.map((t) => `<div class="ctile"><span>${esc(t.label)}</span><b>${esc(t.value)}</b>${t.sub ? `<small>${esc(t.sub)}</small>` : ''}</div>`).join('') + '</div>';
  const table = (head, rows) => `<table class="ctbl"><thead><tr>${head.map((h, i) => `<th${i ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  // A chart card with an optional "Table" toggle
  const card = (title, sub, body, tbl) => `<div class="card ccard"><div class="row sp"><div><b>${esc(title)}</b>${sub ? `<div class="mut" style="font-size:13px">${esc(sub)}</div>` : ''}</div>${tbl ? '<button class="g s" data-ctbl>Table</button>' : ''}</div><div class="cbody">${body}</div>${tbl ? `<div class="ctblwrap hide">${tbl}</div>` : ''}</div>`;
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-ctbl]'); if (!b) return;
    const c = b.closest('.ccard'), t = c.querySelector('.ctblwrap'), on = t.classList.toggle('hide');
    c.querySelector('.cbody').classList.toggle('hide', !on); b.textContent = on ? 'Table' : 'Chart';
  });

  // Build the whole dashboard into an element. A = aggregate(), opts: {byDriver:[{name,value,color}], showKm}
  function render(el, A, opts = {}) {
    const fd = (k) => new Date(k + 'T12:00:00').toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short' });
    const long = A.days.length > 45;
    let dayItems;
    if (long) { // group by week (Monday start)
      const wk = new Map();
      A.days.forEach((k) => { const d = new Date(k + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); const w = dstr(d); wk.set(w, (wk.get(w) || 0) + A.per[k]); });
      dayItems = [...wk.entries()].map(([w, v]) => ({ label: 'Week of ' + fd(w), short: new Date(w + 'T12:00:00').getDate() + '/' + (new Date(w + 'T12:00:00').getMonth() + 1), value: v, tip: v + ' delivered' }));
    } else { const today = dstr(Date.now()); dayItems = A.days.map((k) => { const d = new Date(k + 'T12:00:00'); return { label: fd(k), short: String(d.getDate()), value: A.per[k], tip: k > today ? 'Still to come' : A.per[k] + ' delivered' + (A.kmDay[k] ? ' · ' + num(A.kmDay[k]) + ' km' : '') }; }); }
    const avg = A.worked ? A.ok / A.worked : 0;
    const hourItems = Object.entries(A.hours).map(([h, v]) => ({ label: (h % 12 || 12) + (h < 12 ? 'am' : 'pm') + (h == 6 ? ' or earlier' : h == 18 ? ' or later' : ''), short: String(h % 12 || 12), value: v, tip: v + ' delivered' }));
    const wdItems = WD.map((n, i) => ({ label: n, short: n.slice(0, 2), value: A.wdDays[i] ? A.wd[i] / A.wdDays[i] : 0, tip: (A.wdDays[i] ? num(A.wd[i] / A.wdDays[i]) : 0) + ' a day on average (' + A.wd[i] + ' over ' + A.wdDays[i] + ' ' + n + (A.wdDays[i] === 1 ? '' : 's') + ')' })).filter((x, i) => i < 5 || A.wd[i]);
    const topN = 10, shopItems = A.shops.slice(0, topN).map((s) => ({ label: s.name, value: s.n, tip: s.n + ' delivered' }));
    const rest = A.shops.slice(topN).reduce((a, s) => a + s.n, 0), restNote = rest ? `<p class="mut" style="margin:8px 0 0">Plus ${A.shops.length - topN} other shops: ${rest} delivered</p>` : '';
    const areaItems = A.areas.slice(0, 10).map(([a, n]) => ({ label: a, value: n, tip: n + ' delivered' }));
    const psiItems = ['None', '1', '2', '3', '4+'].map((l, i) => ({ label: l + ' PSI', short: l, value: A.psiN[i], tip: A.psiN[i] + ' drops' }));
    const kmItems = long ? [] : A.days.map((k) => ({ label: fd(k), short: String(new Date(k + 'T12:00:00').getDate()), value: A.kmDay[k], tip: num(A.kmDay[k]) + ' km' }));
    el.innerHTML =
      tiles([
        { label: 'Delivered', value: A.ok.toLocaleString('en-NZ') },
        { label: 'PSIs', value: A.psis.toLocaleString('en-NZ') },
        { label: 'Shops', value: String(A.shopCount) },
        { label: 'Days worked', value: String(A.worked) },
        { label: 'Average a day', value: num(avg) },
        { label: 'Not delivered', value: String(A.bad), sub: A.ok + A.bad ? Math.round((A.bad / (A.ok + A.bad)) * 100) + '%' : '' },
        { label: 'Returns', value: String(A.returns) },
        ...(opts.showKm !== false && A.kmTot ? [{ label: 'Km driven', value: num(A.kmTot) }] : []),
      ]) +
      '<div class="chgrid">' +
      card(long ? 'Deliveries per week' : 'Deliveries per day', 'Delivered (not counting not-delivered)', columns(dayItems, { aria: 'Deliveries per day', maxLabels: long ? 14 : 16 }), table(['Day', 'Delivered'], dayItems.map((i) => [i.label, i.value]))) +
      (opts.byDriver && opts.byDriver.length > 1 ? card('By driver', 'Delivered', bars(opts.byDriver)) : '') +
      card('Busiest shops', 'Delivered, top 10', bars(shopItems, { empty: 'No deliveries in this range.' }) + restNote) +
      card('By time of day', 'When drops happen', columns(hourItems, { aria: 'Deliveries by hour', maxLabels: 13 }), table(['Hour', 'Delivered'], hourItems.map((i) => [i.label, i.value]))) +
      card('By weekday', 'Average delivered on days worked', columns(wdItems, { aria: 'Average deliveries by weekday', fmt: num }), table(['Day', 'Average'], wdItems.map((i) => [i.label, num(i.value)]))) +
      card('By area', 'Suburb or town, from the shop address', bars(areaItems, { empty: 'No addresses.' })) +
      card('PSIs per drop', 'How many invoices each drop had', columns(psiItems, { aria: 'PSIs per drop' }), table(['PSIs', 'Drops'], psiItems.map((i) => [i.label, i.value]))) +
      card('Not delivered', 'Reasons', bars(A.reasons.map(([r, n]) => ({ label: r, value: n })), { empty: 'None in this range.' })) +
      (opts.showKm !== false && A.kmTot && !long ? card('Km per day', 'From home base, through the drops, and back', columns(kmItems, { aria: 'Km per day', fmt: num }), table(['Day', 'Km'], kmItems.map((i) => [i.label, num(i.value)]))) : '') +
      '</div>';
  }

  // Range picker HTML (select + two dates for custom)
  const picker = (id) => {
    let last = 'month'; try { last = localStorage.getItem('crange-' + id) || 'month'; } catch (e) {}
    const o = [['month', 'This month'], ['lastmonth', 'Last month'], ['week', 'This week'], ['lastweek', 'Last week'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['custom', 'Pick dates…']];
    setTimeout(() => { const s = document.getElementById(id + '-r'); if (s) s.addEventListener('change', () => { try { localStorage.setItem('crange-' + id, s.value); } catch (e) {} }); }, 0);
    return `<div class="row cpick" style="flex-wrap:wrap;gap:8px;align-items:center"><select id="${id}-r" style="width:auto;margin:0">${o.map(([v, l]) => `<option value="${v}" ${v === last ? 'selected' : ''}>${l}</option>`).join('')}</select><span id="${id}-c" class="row ${last === 'custom' ? '' : 'hide'}" style="gap:6px"><input type="date" id="${id}-a" style="width:auto;margin:0"><span class="mut">to</span><input type="date" id="${id}-b" style="width:auto;margin:0"></span><span class="mut" id="${id}-l"></span></div>`;
  };
  // "1 – 31 Dec 2026" under the picker so the period is always clear
  const label = (R) => { const f = (k, o) => new Date(k + 'T12:00:00').toLocaleDateString('en-NZ', o); const a = new Date(R.from + 'T12:00:00'), b = new Date(R.to + 'T12:00:00'); return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() ? `${a.getDate()} – ${f(R.to, { day: 'numeric', month: 'short', year: 'numeric' })}` : `${f(R.from, { day: 'numeric', month: 'short' })} – ${f(R.to, { day: 'numeric', month: 'short', year: 'numeric' })}`; };

  window.LTCharts = { aggregate, render, range, picker, label, area, catColor, bars, columns };
})();
