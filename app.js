'use strict';
// Kasse „Zum Kipfenberger“: alles lokal im Gerät (IndexedDB), keine Server.
// Beträge immer in Cent. Buchungen werden nie gelöscht, nur storniert (Ausnahme: leere offene Deckel).

const CATS = [
  { id: 'bier', icon: 'beer', name: 'Bier', color: '#d9a63a' },
  { id: 'wein', icon: 'glass-full', name: 'Wein & Spritz', color: '#b03a3a' },
  { id: 'spir', icon: 'bottle', name: 'Spirituosen', color: '#8a5a2b' },
  { id: 'gespr', icon: 'glass', name: 'Gespritzt', color: '#c0783a' },
  { id: 'afrei', icon: 'droplet', name: 'Alkoholfrei', color: '#3d73b0' },
  { id: 'heiss', icon: 'coffee', name: 'Heißgetränke', color: '#8a7663' },
];

const SEED = [
  ['bier', 'Augustiner Helles', '0,5 l', 410], ['bier', 'Hofmühl Helles', '0,5 l', 410],
  ['bier', 'Altbairisch Helles', '0,5 l', 410], ['bier', 'Chiemseer Helles', '0,5 l', 410],
  ['bier', 'Gutmann Weißbier', '0,5 l', 410], ['bier', 'Herrnbräu Weißbier', '0,5 l', 410],
  ['bier', 'Weißbier leicht', '0,5 l', 410], ['bier', 'Weißbier dunkel', '0,5 l', 410],
  ['bier', 'Radler', '0,5 l', 410], ['bier', 'Pils', '0,33 l', 380], ['bier', 'Desperados', '0,33 l', 460],
  ['bier', 'Goaß Maß', '1 l', 1300],
  ['wein', 'Rotwein', '0,2 l', 590], ['wein', 'Weißwein', '0,2 l', 590], ['wein', 'Weinschorle', '0,2 l', 550],
  ['wein', 'Aperol Spritz', '0,25 l', 620], ['wein', 'Weißwein Flasche', '', 2300],
  ['spir', 'Absolut Wodka', '2 cl', 290], ['spir', "Jack Daniel's", '2 cl', 290], ['spir', 'Raki', '2 cl', 290],
  ['spir', 'Jägermeister', '2 cl', 290], ['spir', 'Martini', '2 cl', 290], ['spir', 'Tequila weiß', '2 cl', 290],
  ['spir', 'Tequila braun', '2 cl', 290],
  ['gespr', 'Jack Cola', '', 500], ['gespr', 'Wodka gespritzt', 'Energy / Orange', 500],
  ['gespr', 'Bacardi Cola', '', 500], ['gespr', 'Asbach Cola', '', 500],
  ['afrei', 'Cola', '0,33 l', 280], ['afrei', 'Cola', '0,5 l', 380], ['afrei', 'Cola Mix', '0,33 l', 250],
  ['afrei', 'Cola Mix', '0,5 l', 350], ['afrei', 'Limo weiß', '0,33 l', 280], ['afrei', 'Limo weiß', '0,5 l', 350],
  ['afrei', 'Limo gelb', '0,33 l', 280], ['afrei', 'Limo gelb', '0,5 l', 350], ['afrei', 'Apfelschorle', '0,33 l', 280],
  ['afrei', 'Apfelschorle', '0,5 l', 350], ['afrei', 'Wasser still', '0,33 l', 260], ['afrei', 'Wasser still', '0,5 l', 330],
  ['afrei', 'Wasser spritzig', '0,33 l', 260], ['afrei', 'Wasser spritzig', '0,5 l', 330], ['afrei', 'Red Bull', '0,25 l', 350],
  ['heiss', 'Espresso', '', 220], ['heiss', 'Cafe Crema', '', 250], ['heiss', 'Cappuccino', '', 280],
  ['heiss', 'Latte Macchiato', '', 300], ['heiss', 'Tee', '', 250],
];

const DENOMS = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1];
const STORNO_FREE_MS = 10 * 60 * 1000;

// ---------- Speicher ----------
const STORES = ['kv', 'articles', 'staff', 'days', 'orders', 'stock'];
let db;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('kipfenberger-kasse', 2);
    r.onupgradeneeded = () => STORES.forEach(s => { if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); });
    r.onsuccess = () => res(db = r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
  });
}
const getAll = s => tx(s, 'readonly', st => st.getAll());
function save(store, obj) {
  tx(store, 'readwrite', st => st.put(obj)).catch(e => alert('Speichern fehlgeschlagen: ' + e));
}
function remove(store, id) { tx(store, 'readwrite', st => st.delete(id)); }

// ---------- Zustand ----------
const S = {
  settings: null, shift: null, articles: [], staff: [], days: [], orders: [], stock: [],
  draft: { items: [], deckelId: null }, cat: 'bier', view: 'pos', chefTab: 'abschluss', range: null,
};
let M = {}; // Kontext des offenen Fensters

async function load() {
  await openDB();
  const [kv, arts, staff, days, orders, stock] = await Promise.all(STORES.map(getAll));
  S.settings = kv.find(x => x.id === 'settings') || null;
  S.shift = kv.find(x => x.id === 'shift') || { id: 'shift', staffIds: [], active: null };
  S.articles = arts.sort((a, b) => a.sort - b.sort);
  S.staff = staff; S.days = days; S.orders = orders; S.stock = stock.sort((a, b) => (a.sort || 0) - (b.sort || 0));
  if (!S.articles.length) {
    SEED.forEach(([cat, name, size, price], i) => {
      const a = { id: uid(), cat, name, size, price, sort: i, active: true };
      S.articles.push(a); save('articles', a);
    });
  }
  // Lager einmalig vorbelegen: Bier und Alkoholfrei (ohne Cola), je Getränk ein Lagerartikel in Stück
  if (!kv.find(x => x.id === 'stockSeeded')) {
    S.articles.filter(a => (a.cat === 'bier' || a.cat === 'afrei') && a.name !== 'Cola').forEach(a => {
      const st = { id: uid(), name: a.size ? `${a.name} ${a.size}` : a.name, unit: 'Stück', qty: 0, min: 0, log: [], sort: a.sort };
      S.stock.push(st); save('stock', st);
      a.stockId = st.id; a.stockQty = 1; save('articles', a);
    });
    save('kv', { id: 'stockSeeded', at: Date.now() });
  }
}

// ---------- Helfer ----------
const $ = s => document.querySelector(s);
// Icon aus dem eingebauten Tabler-Sprite (index.html), immer neben Text oder mit aria-label
const ic = n => `<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = c => (c / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const num = c => (c / 100).toFixed(2).replace('.', ',');
const total = items => items.reduce((s, i) => s + i.price * i.qty, 0);
const qtyOf = items => items.reduce((s, i) => s + i.qty, 0);
const today = () => S.days.find(d => !d.closedAt);
const staffName = id => id === 'chef' ? 'Chef' : (S.staff.find(s => s.id === id) || {}).name || '?';
const catColor = id => (CATS.find(c => c.id === id) || {}).color || '#888';
const time = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const date = t => new Date(t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit' });
const dayKey = t => { const x = new Date(t); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const parseEuro = s => { const v = parseFloat(String(s).trim().replace(/\./g, '').replace(',', '.')); return isNaN(v) ? NaN : Math.round(v * 100); };
const openDeckel = () => S.orders.filter(o => o.status === 'open' && !o.storno);
const debts = () => S.orders.filter(o => o.status === 'debt' && !o.storno);
const orderTime = o => o.paidAt || o.debtAt || o.createdAt;

function toast(msg) {
  const t = $('#toast'); t.hidden = true; t.innerHTML = ic('check') + esc(msg); void t.offsetWidth; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2500);
}
// Fenster: Auftritt nur beim Öffnen; Neuzeichnen (PIN-Tasten, Bargeld) bleibt ruhig
function modal(html, cls = '') {
  const m = $('#modal'), fresh = m.hidden;
  m.innerHTML = `<div class="sheet ${cls} ${fresh ? 'enter' : ''}">${html}</div>`;
  m.classList.toggle('enter', fresh); m.hidden = false;
}
function closeModal() { $('#modal').hidden = true; $('#modal').classList.remove('enter'); $('#modal').innerHTML = ''; M = {}; }
function saveShift() { save('kv', S.shift); }
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- Aktionen (data-a="name") ----------
const A = {};
document.addEventListener('click', e => {
  if (e.target.id === 'modal') return closeModal();
  const el = e.target.closest('[data-a]');
  if (el && A[el.dataset.a]) A[el.dataset.a](el.dataset.v, el);
});
A.closeModal = closeModal;

// PIN-Eingabe: onOk(pin) gibt false zurück, wenn die PIN falsch ist
function pinPad(title, onOk) { M = { pin: '', pinTitle: title, pinOk: onOk }; drawPin(); }
function drawPin(err = '') {
  modal(`<h2>${esc(M.pinTitle)}</h2>
    <div class="pindots">${'●'.repeat(M.pin.length) || '&nbsp;'}</div><div class="err">${err}</div>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 'C', 0, 'OK'].map(k => `<button data-a="pinKey" data-v="${k}" ${k === 'OK' ? 'class="pay"' : ''}>${k}</button>`).join('')}</div>
    <button class="ghost" style="width:100%" data-a="closeModal">Abbrechen</button>`, 'small');
}
A.pinKey = k => {
  if (k === 'C') M.pin = '';
  else if (k === 'OK') { if (M.pinOk(M.pin) === false) { M.pin = ''; drawPin('Falsche PIN'); } return; }
  else if (M.pin.length < 8) M.pin += k;
  drawPin();
};
function requireChef(cb) {
  pinPad('Chef-PIN', p => { if (p !== S.settings.chefPin) return false; closeModal(); cb(); });
}

// ---------- Ansichten ----------
function render() {
  if (!S.settings) return renderSetup();
  if (S.view === 'chef') return renderChef();
  if (S.view === 'close' && today()) return renderBlindClose();
  if (!today()) return renderOpenDay();
  renderPos();
}

function renderSetup() {
  $('#app').innerHTML = `<div class="center"><img src="logo.png" alt=""><h1>Kasse einrichten</h1>
    <label>Name des Chefs<input id="su-name" value="Chef"></label>
    <label>Chef-PIN (4 bis 8 Ziffern)<input id="su-pin" type="password" inputmode="numeric"></label>
    <label>PIN wiederholen<input id="su-pin2" type="password" inputmode="numeric"></label>
    <button class="pay big" data-a="setup">Einrichten</button><p class="err" id="su-err"></p></div>`;
}
A.setup = () => {
  const name = $('#su-name').value.trim() || 'Chef', pin = $('#su-pin').value, pin2 = $('#su-pin2').value;
  if (!/^\d{4,8}$/.test(pin)) return $('#su-err').textContent = 'Die PIN muss aus 4 bis 8 Ziffern bestehen.';
  if (pin !== pin2) return $('#su-err').textContent = 'Die beiden PINs stimmen nicht überein.';
  S.settings = { id: 'settings', chefPin: pin, startCash: 50000, deviceId: uid(), lastBackup: null };
  const chef = { id: uid(), name, pin, active: true, chef: true };
  S.staff.push(chef); save('staff', chef); save('kv', S.settings);
  render();
};

function renderOpenDay() {
  $('#app').innerHTML = `<header class="top"><img class="logo" src="logo.png" alt=""><div class="chips"></div>
    <div class="tools"><button data-a="debtList">${ic('notebook')}Schulden <b>${new Set(debts().map(o => o.name)).size || ''}</b></button><button data-a="chef">${ic('shield-lock')}Chef</button></div></header>
    <div class="center"><img src="logo.png" alt=""><h1>Kasse öffnen</h1>
    <label>Wechselgeld in der Kasse (€)<input id="od-cash" inputmode="decimal" value="${num(S.settings.startCash)}"></label>
    <button class="pay big" data-a="openDay">${ic('cash')}Kasse öffnen</button><p class="err" id="od-err"></p></div>`;
}
A.openDay = () => {
  const cash = parseEuro($('#od-cash').value);
  if (isNaN(cash) || cash < 0) return $('#od-err').textContent = 'Bitte einen gültigen Betrag eingeben.';
  const d = { id: uid(), openedAt: Date.now(), startCash: cash, deviceId: S.settings.deviceId };
  S.days.push(d); save('days', d);
  S.shift = { id: 'shift', staffIds: [], active: null }; saveShift();
  render(); A.login();
};

function renderPos() {
  const nDebt = new Set(debts().map(o => o.name)).size;
  const chips = S.shift.staffIds.map(id => `<button class="chip ${S.shift.active === id ? 'on' : ''}" data-a="switchStaff" data-v="${id}">${ic('user')}${esc(staffName(id))}</button>`).join('');
  const tiles = S.articles.filter(a => a.active && a.cat === S.cat).map(a =>
    `<button class="tile" style="--c:${catColor(a.cat)}" data-a="add" data-v="${a.id}"><span class="n">${esc(a.name)}</span><span class="s">${esc(a.size)}</span><span class="p">${eur(a.price)}</span></button>`).join('');
  $('#app').innerHTML = `<header class="top"><img class="logo" src="logo.png" alt="">
    <div class="chips">${chips}<button class="chip add" data-a="login">${ic('user-plus')}Anmelden</button></div>
    <div class="tools"><button data-a="debtList">${ic('notebook')}Schulden <b>${nDebt || ''}</b></button><button data-a="history">${ic('history')}Verlauf</button>
    <button data-a="myShift">${ic('clock')}Schicht</button><button data-a="blindClose">${ic('lock')}Abschluss</button><button data-a="chef">${ic('shield-lock')}Chef</button></div></header>
    <main class="pos"><section class="left">
      <div class="deckels ${openDeckel().length ? '' : 'none'}">${deckelStrip()}</div>
      <nav class="cats">${CATS.map(c => `<button class="cat ${S.cat === c.id ? 'on' : ''}" style="--c:${c.color}" data-a="cat" data-v="${c.id}">${ic(c.icon)}${c.name}</button>`).join('')}</nav>
      <div class="tiles">${tiles}</div></section>
    <aside class="order">${renderOrder()}</aside></main>`;
}
function renderOrder() {
  const D = S.draft, dk = D.deckelId && S.orders.find(o => o.id === D.deckelId);
  const dis = D.items.length ? '' : 'disabled';
  const lines = D.items.map((it, i) => `<div class="line"><button class="q" data-a="dec" data-v="${i}" aria-label="Eins weniger">${ic('minus')}</button>
    <span class="qty">${it.qty}×</span><span class="ln">${esc(it.name)}</span><span>${eur(it.price * it.qty)}</span>
    <button class="q" data-a="inc" data-v="${i}" aria-label="Eins mehr">${ic('plus')}</button></div>`).join('') || '<p class="empty">Getränke antippen</p>';
  const head = dk
    ? `<div class="ohead deckel"><span>Deckel <b>${esc(deckelLabel(dk))}</b></span>
       <span><button class="ghost" data-a="deckelName">${ic('pencil')}Name</button>
       <button class="ghost" data-a="park">${ic('arrow-left')}Zurücklegen</button></span></div>`
    : `<div class="ohead"><span>Neue Bestellung</span>${D.items.length ? `<button class="ghost" data-a="clearDraft" aria-label="Bestellung leeren">${ic('trash')}</button>` : ''}</div>`;
  const btns = dk
    ? `<button class="pay big" data-a="payBar" ${dis}>${ic('cash')}Bar bezahlen</button>
       <div class="row"><button data-a="split" ${dis}>${ic('receipt')}Teilen</button><button data-a="toDebt" ${dis}>${ic('notebook')}Anschreiben</button></div>`
    : `<div class="row"><button class="pay big stack" data-a="deckelNew" ${dis}>${ic('file-plus')}Neuer Deckel</button><button class="pay big stack" data-a="payBar" ${dis}>${ic('cash')}Bar bezahlen</button></div>
       <div class="row"><button data-a="toStaff" ${dis}>${ic('user')}Personal</button><button data-a="toHouse" ${dis}>${ic('gift')}Aufs Haus</button></div>`;
  return `${head}<div class="lines">${lines}</div><div class="sum"><span>Summe</span><b>${eur(total(D.items))}</b></div>${btns}`;
}
const redrawOrder = () => { const o = $('.order'); if (o) o.innerHTML = renderOrder(); };

A.cat = id => { S.cat = id; renderPos(); };
A.add = id => {
  if (!S.shift.active) return A.login();
  const a = S.articles.find(x => x.id === id);
  const name = a.size ? `${a.name} ${a.size}` : a.name;
  addItems(S.draft.items, [{ aid: a.id, name, price: a.price, qty: 1, staffId: S.shift.active }]);
  redrawOrder();
};
function addItems(target, items) {
  for (const it of items) {
    const same = target.find(x => x.aid === it.aid && x.staffId === it.staffId && x.price === it.price);
    if (same) same.qty += it.qty; else target.push({ ...it });
  }
}
A.inc = i => { S.draft.items[i].qty++; redrawOrder(); };
A.dec = i => { const it = S.draft.items[i]; if (--it.qty <= 0) S.draft.items.splice(i, 1); redrawOrder(); };
A.clearDraft = () => { resetDraft(); redrawOrder(); };
function resetDraft() { S.draft = { items: [], deckelId: null }; }

function newOrder(status, items, extra = {}) {
  const o = { id: uid(), dayId: today().id, deviceId: S.settings.deviceId, createdAt: Date.now(),
    staffId: S.shift.active, items: items.map(i => ({ ...i })), status, ...extra };
  S.orders.push(o); stockDelta([], o.items);
  return o;
}
// Lager: jede Änderung an Buchungen bucht nur die Differenz ab (oder zurück)
const roundQ = n => Math.round(n * 1000) / 1000;
const fmtQ = n => roundQ(n).toLocaleString('de-DE');
const parseQ = s => parseFloat(String(s).trim().replace(',', '.'));
function stockDelta(oldItems, newItems) {
  const q = {};
  oldItems.forEach(i => q[i.aid] = (q[i.aid] || 0) - i.qty);
  newItems.forEach(i => q[i.aid] = (q[i.aid] || 0) + i.qty);
  for (const [aid, n] of Object.entries(q)) {
    const a = S.articles.find(x => x.id === aid), st = a && a.stockId && S.stock.find(x => x.id === a.stockId);
    if (!n || !st) continue;
    st.qty = roundQ(st.qty - n * (a.stockQty || 1)); save('stock', st);
  }
}
function markPaid(o) { o.status = 'paid'; o.paidAt = Date.now(); o.paidDayId = today().id; o.paidBy = S.shift.active; }
const currentDeckel = () => S.draft.deckelId && S.orders.find(o => o.id === S.draft.deckelId);
function dropDeckel(dk) { S.orders = S.orders.filter(o => o !== dk); remove('orders', dk.id); }

// Bar bezahlen mit Rückgeld
function cashDialog(amount, onPaid) { M = { amount, given: '', onPaid }; drawCash(); }
function drawCash() {
  const g = M.given === '' ? M.amount : parseEuro(M.given);
  const ch = isNaN(g) ? -M.amount : g - M.amount;
  const quick = [5, 10, 20, 50, 100].filter(v => v * 100 >= M.amount);
  modal(`<h2>Bar bezahlen</h2><div class="bigsum">${eur(M.amount)}</div>
    <div class="given">Gegeben: <b>${M.given ? esc(M.given) + ' €' : 'passend'}</b></div>
    <div class="change ${ch < 0 ? 'neg' : ''}">${ch < 0 ? 'Es fehlen' : 'Rückgeld'}: <b>${eur(Math.abs(ch))}</b></div>
    <div class="quick">${quick.map(v => `<button data-a="cashQuick" data-v="${v}">${v} €</button>`).join('')}</div>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, ',', 0, '⌫'].map(k => `<button data-a="cashKey" data-v="${k}" ${k === '⌫' ? 'aria-label="Löschen"' : ''}>${k === '⌫' ? ic('backspace') : k}</button>`).join('')}</div>
    <div class="row"><button class="ghost" data-a="closeModal">Abbrechen</button><button class="pay big" data-a="cashDone" ${ch < 0 ? 'disabled' : ''}>Fertig</button></div>`);
}
A.cashQuick = v => { M.given = String(v); drawCash(); };
A.cashKey = k => {
  if (k === '⌫') M.given = M.given.slice(0, -1);
  else if (k === ',' && M.given.includes(',')) return;
  else if (M.given.length < 8) M.given += k;
  drawCash();
};
A.cashDone = () => {
  const g = M.given === '' ? M.amount : parseEuro(M.given), ch = g - M.amount, f = M.onPaid;
  closeModal(); f();
  toast(ch > 0 ? `Rückgeld ${eur(ch)}` : 'Bezahlt');
};

A.payBar = () => {
  const items = S.draft.items, amount = total(items);
  cashDialog(amount, () => {
    const dk = currentDeckel();
    const o = dk || newOrder('paid', items);
    if (dk) { stockDelta(dk.items, items); dk.items = items; }
    markPaid(o); save('orders', o);
    resetDraft(); render();
  });
};

// Deckel: Nummer pro Geschäftstag, Name freiwillig
const deckelLabel = o => o.no ? (o.name ? `${o.no} · ${o.name}` : `${o.no}`) : o.name;
function deckelStrip() {
  const cur = S.draft.deckelId;
  const os = openDeckel().sort((a, b) => a.no - b.no);
  if (!os.length) return '<span class="muted">Keine offenen Deckel</span>';
  return os.map(o => `<button class="dk ${o.id === cur ? 'on' : ''}" data-a="deckelPick" data-v="${o.id}">
    <span class="no">${o.no || ''}</span><span class="nm">${esc(o.name || '')}</span><span class="am">${eur(total(o.items))}</span></button>`).join('');
}
A.deckelPick = id => {
  const dk = S.orders.find(o => o.id === id), D = S.draft;
  if (D.deckelId === id) return A.park();
  if (!D.deckelId && D.items.length) { // aktuelle Bestellung auf diesen Deckel buchen
    stockDelta([], D.items); addItems(dk.items, D.items); save('orders', dk); resetDraft();
    toast(`Auf Deckel ${deckelLabel(dk)}`); return render();
  }
  if (D.deckelId) A.park(true);
  S.draft = { items: dk.items.map(i => ({ ...i })), deckelId: dk.id };
  render();
};
A.deckelNew = () => {
  const d = today();
  const no = Math.max(0, ...S.orders.filter(o => o.dayId === d.id && o.no).map(o => o.no)) + 1;
  save('orders', newOrder('open', S.draft.items, { no, name: '' }));
  resetDraft(); toast(`Deckel ${no}`); render();
};
A.deckelName = () => {
  const dk = currentDeckel();
  modal(`<h2>Name für Deckel ${dk.no}</h2><input id="dk-name" value="${esc(dk.name)}" placeholder="z. B. Sepp" autocomplete="off">
    <div class="row" style="margin-top:12px"><button class="ghost" data-a="closeModal">Abbrechen</button><button class="pay" data-a="deckelNameOk">Speichern</button></div>`, 'small');
  setTimeout(() => $('#dk-name') && $('#dk-name').focus(), 50);
};
A.deckelNameOk = () => {
  const dk = currentDeckel(); dk.name = $('#dk-name').value.trim();
  stockDelta(dk.items, S.draft.items); dk.items = S.draft.items; save('orders', dk); closeModal(); render();
};
A.park = silent => {
  const dk = currentDeckel();
  if (dk) { stockDelta(dk.items, S.draft.items); dk.items = S.draft.items; if (dk.items.length) save('orders', dk); else dropDeckel(dk); }
  resetDraft();
  if (silent !== true) render();
};

// Deckel teilweise bezahlen
A.split = () => { M = { sel: S.draft.items.map(() => 0) }; drawSplit(); };
function drawSplit() {
  const items = S.draft.items, selItems = items.map((it, i) => ({ ...it, qty: M.sel[i] })).filter(i => i.qty);
  modal(`<h2>Teilen: was wird jetzt bezahlt?</h2><div class="lines">${items.map((it, i) =>
    `<div class="line"><button class="q" data-a="splitDec" data-v="${i}">−</button><span><b>${M.sel[i]}</b> / ${it.qty}</span>
    <span class="ln">${esc(it.name)}</span><span>${eur(it.price * M.sel[i])}</span><button class="q" data-a="splitInc" data-v="${i}">+</button></div>`).join('')}</div>
    <div class="row" style="margin-top:12px"><button class="ghost" data-a="closeModal">Abbrechen</button>
    <button class="pay big" data-a="splitPay" ${selItems.length ? '' : 'disabled'}>Auswahl bezahlen ${eur(total(selItems))}</button></div>`);
}
A.splitInc = i => { if (M.sel[i] < S.draft.items[i].qty) M.sel[i]++; drawSplit(); };
A.splitDec = i => { if (M.sel[i] > 0) M.sel[i]--; drawSplit(); };
A.splitPay = () => {
  const sel = M.sel, items = S.draft.items;
  const paidItems = items.map((it, i) => ({ ...it, qty: sel[i] })).filter(i => i.qty);
  const rest = items.map((it, i) => ({ ...it, qty: it.qty - sel[i] })).filter(i => i.qty);
  cashDialog(total(paidItems), () => {
    const dk = currentDeckel();
    const o = newOrder('paid', paidItems, { no: dk.no, name: dk.name, splitFrom: dk.id }); markPaid(o); save('orders', o);
    stockDelta(dk.items, rest); dk.items = rest;
    if (rest.length) { save('orders', dk); S.draft.items = rest.map(i => ({ ...i })); }
    else { dropDeckel(dk); resetDraft(); }
    render();
  });
};

A.toDebt = () => {
  const dk = currentDeckel();
  const known = [...new Set(debts().map(o => o.name))].sort();
  modal(`<h2>Deckel ${dk.no} anschreiben</h2><p>Betrag: <b>${eur(total(S.draft.items))}</b>. Er bleibt offen, bis er bezahlt wird,
    auch über den Tagesabschluss hinaus. Dafür braucht es einen Namen.</p>
    <input id="debt-name" value="${esc(dk.name)}" placeholder="Name (Pflicht)" autocomplete="off">
    ${known.length ? `<p class="muted">Hat schon Schulden:</p><div class="quick">${known.map(n => `<button data-a="debtNamePick" data-v="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}
    <p class="err" id="debt-err"></p>
    <div class="row"><button class="ghost" data-a="closeModal">Abbrechen</button><button class="pay" data-a="toDebtOk">Anschreiben</button></div>`);
};
A.debtNamePick = n => { $('#debt-name').value = n; };
A.toDebtOk = () => {
  const dk = currentDeckel(), name = $('#debt-name').value.trim();
  if (!name) return $('#debt-err').textContent = 'Bitte einen Namen eingeben.';
  dk.name = name;
  stockDelta(dk.items, S.draft.items); dk.items = S.draft.items; dk.status = 'debt'; dk.debtAt = Date.now(); dk.debtDayId = today().id; dk.debtBy = S.shift.active;
  save('orders', dk); resetDraft(); closeModal(); toast(`${dk.name} angeschrieben`); render();
};

A.toStaff = () => {
  modal(`<h2>Personalgetränk: wer trinkt?</h2><div class="list">${S.staff.filter(s => s.active).map(s =>
    `<button data-a="toStaffOk" data-v="${s.id}"><b>${esc(s.name)}</b><span>${eur(0)}</span></button>`).join('')}</div>
    <button class="ghost" style="width:100%" data-a="closeModal">Abbrechen</button>`, 'small');
};
A.toStaffOk = id => {
  save('orders', newOrder('staff', S.draft.items, { consumerId: id }));
  resetDraft(); closeModal(); toast(`Personal: ${staffName(id)}`); render();
};
A.toHouse = () => {
  modal(`<h2>Aufs Haus</h2><p class="muted">Wert: ${eur(total(S.draft.items))}. Grund (freiwillig):</p>
    <input id="house-reason" placeholder="z. B. Stammtisch, Band" autocomplete="off">
    <div class="quick" style="margin:12px 0">${['Stammtisch', 'Band', 'Runde vom Chef', 'Geburtstag'].map(r => `<button data-a="toHouseOk" data-v="${r}">${r}</button>`).join('')}</div>
    <div class="row"><button class="ghost" data-a="closeModal">Abbrechen</button><button class="pay" data-a="toHouseOk">Buchen</button></div>`);
};
A.toHouseOk = r => {
  const reason = r || $('#house-reason').value.trim();
  save('orders', newOrder('house', S.draft.items, { reason }));
  resetDraft(); closeModal(); toast('Aufs Haus gebucht'); render();
};

// Schulden
A.debtList = () => {
  const by = {};
  debts().forEach(o => (by[o.name] = by[o.name] || []).push(o));
  const list = Object.keys(by).sort().map(n => {
    const os = by[n], sum = os.reduce((s, o) => s + total(o.items), 0), since = Math.min(...os.map(o => o.debtAt));
    return `<button data-a="debtPay" data-v="${esc(n)}"><span><b>${esc(n)}</b> <span class="muted">${os.length}× seit ${date(since)}</span></span><span>${eur(sum)}</span></button>`;
  }).join('');
  modal(`<h2>Angeschrieben</h2><p class="muted">Antippen, um die Schulden bar zu kassieren.</p>
    <div class="list">${list || '<p class="muted">Niemand hat Schulden.</p>'}</div>
    <button class="ghost" style="width:100%" data-a="closeModal">Schließen</button>`);
};
A.debtPay = name => {
  if (!today()) return toast('Erst die Kasse öffnen');
  if (!S.shift.active) { closeModal(); return A.login(); }
  const os = debts().filter(o => o.name === name);
  cashDialog(os.reduce((s, o) => s + total(o.items), 0), () => {
    os.forEach(o => { markPaid(o); save('orders', o); });
    render();
  });
};

// Verlauf und Storno
A.history = () => {
  const d = today();
  const os = S.orders.filter(o => o.status !== 'open' && (o.dayId === d.id || o.paidDayId === d.id))
    .sort((a, b) => orderTime(b) - orderTime(a));
  const label = { paid: 'Bar', debt: 'Angeschrieben', staff: 'Personal', house: 'Aufs Haus' };
  modal(`<h2>Verlauf heute</h2><table>${os.map(o => `<tr>
    <td>${time(orderTime(o))}</td><td>${esc(o.items.map(i => i.qty + '× ' + i.name).join(', '))}
    ${o.no || o.name ? `<br><span class="muted">Deckel ${esc(deckelLabel(o))}</span>` : ''}</td>
    <td><span class="tag">${label[o.status]}</span></td><td class="r">${eur(total(o.items))}</td>
    <td class="r">${o.storno ? '<span class="tag storno">storniert</span>' : `<button data-a="storno" data-v="${o.id}">Storno</button>`}</td></tr>`).join('')
    || '<tr><td class="muted">Noch nichts gebucht.</td></tr>'}</table>
    <button class="ghost" style="width:100%;margin-top:12px" data-a="closeModal">Schließen</button>`);
};
A.storno = id => {
  const o = S.orders.find(x => x.id === id), free = Date.now() - orderTime(o) < STORNO_FREE_MS;
  M = { stornoId: id, free };
  modal(`<h2>Stornieren</h2><p>${esc(o.items.map(i => i.qty + '× ' + i.name).join(', '))}: <b>${eur(total(o.items))}</b></p>
    ${free ? '' : '<p class="err">Älter als 10 Minuten: nur mit Chef-PIN.</p>'}
    <input id="st-reason" placeholder="Grund (Pflicht)" autocomplete="off">
    <div class="quick" style="margin:12px 0">${['Vertippt', 'Falsches Getränk', 'Gast hat abbestellt'].map(r => `<button data-a="stornoReason" data-v="${r}">${r}</button>`).join('')}</div>
    <p class="err" id="st-err"></p>
    <div class="row"><button class="ghost" data-a="closeModal">Abbrechen</button><button class="danger" data-a="stornoOk">Stornieren</button></div>`);
};
A.stornoReason = r => { $('#st-reason').value = r; };
A.stornoOk = () => {
  const reason = $('#st-reason').value.trim();
  if (!reason) return $('#st-err').textContent = 'Bitte einen Grund angeben.';
  const o = S.orders.find(x => x.id === M.stornoId), free = M.free;
  const doIt = by => { o.storno = { at: Date.now(), by, reason, chef: !free }; save('orders', o); stockDelta(o.items, []); toast('Storniert'); render(); A.history(); };
  if (free) { closeModal(); doIt(S.shift.active); } else requireChef(() => doIt('chef'));
};

// Personal an- und abmelden
A.login = () => {
  const list = S.staff.filter(s => s.active && !S.shift.staffIds.includes(s.id));
  modal(`<h2>Wer fängt an?</h2><div class="list">${list.map(s => `<button data-a="loginPick" data-v="${s.id}"><b>${esc(s.name)}</b></button>`).join('')
    || '<p class="muted">Alle sind angemeldet. Neue Barkeeper legt der Chef unter „Chef → Personal“ an.</p>'}</div>
    <button class="ghost" style="width:100%" data-a="closeModal">Abbrechen</button>`, 'small');
};
A.loginPick = id => {
  const s = S.staff.find(x => x.id === id);
  pinPad(`PIN für ${s.name}`, p => {
    if (p !== s.pin) return false;
    closeModal(); S.shift.staffIds.push(id); S.shift.active = id; saveShift();
    const d = today(); (d.shifts = d.shifts || []).push({ staffId: id, in: Date.now(), out: null }); save('days', d);
    render();
  });
};
A.switchStaff = id => { S.shift.active = id; saveShift(); renderPos(); };
A.myShift = () => {
  const me = S.shift.active;
  if (!me) return A.login();
  const d = today();
  let sum = 0, n = 0;
  S.orders.filter(o => o.dayId === d.id && !o.storno && ['paid', 'debt', 'open'].includes(o.status))
    .forEach(o => o.items.filter(i => i.staffId === me).forEach(i => { sum += i.price * i.qty; n += i.qty; }));
  const sh = openShift(d, me);
  modal(`<h2>Schicht von ${esc(staffName(me))}</h2>
    <p>Angemeldet seit <b>${sh ? time(sh.in) : 'unbekannt'}</b>${sh ? ` <span class="muted">(${dauer(Date.now() - sh.in)})</span>` : ''}.</p>
    <p>Heute gebucht: <b>${getraenke(n)}</b>, <b>${eur(sum)}</b>
    <span class="muted">(Kasse geöffnet um ${time(d.openedAt)}, einschließlich offener Deckel)</span>.</p>
    <div class="row"><button class="ghost" data-a="closeModal">Schließen</button><button class="danger" data-a="logout">${ic('logout')}Abmelden</button></div>`, 'small');
};
const openShift = (d, id) => (d.shifts || []).filter(x => x.staffId === id && !x.out).pop();
const dauer = ms => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)} Std. ${m % 60} Min.`; };
const getraenke = n => `${n} ${n === 1 ? 'Getränk' : 'Getränke'}`;
function endShifts(d, id, at) { (d.shifts || []).forEach(x => { if (!x.out && (!id || x.staffId === id)) x.out = at; }); save('days', d); }
function shiftTable(days) {
  const rows = days.flatMap(d => (d.shifts || []).map(x => ({ d, ...x }))).sort((a, b) => a.in - b.in);
  return `<table><tr><th>Tag</th><th>Name</th><th>An</th><th>Ab</th><th class="r">Dauer</th></tr>${rows.map(x => `<tr>
    <td>${date(x.d.openedAt)}</td><td>${esc(staffName(x.staffId))}</td><td>${time(x.in)}</td>
    <td>${x.out ? time(x.out) : '<span class="muted">angemeldet</span>'}</td>
    <td class="r">${dauer((x.out || Date.now()) - x.in)}</td></tr>`).join('') || '<tr><td class="muted">Keine Anmeldungen.</td></tr>'}</table>
    <p class="muted">Wer bis zum Tagesabschluss angemeldet bleibt, wird mit dem Abschluss abgemeldet.</p>`;
}
A.logout = () => {
  endShifts(today(), S.shift.active, Date.now());
  S.shift.staffIds = S.shift.staffIds.filter(x => x !== S.shift.active);
  S.shift.active = S.shift.staffIds[0] || null; saveShift(); closeModal(); render();
};

// ---------- Auswertung ----------
function report(dayIds) {
  const r = { umsatz: 0, bar: 0, altBezahlt: 0, neuSchulden: 0, personal: 0, personalN: 0, haus: 0, hausN: 0,
    storno: [], stornoSum: 0, art: {}, staff: {} };
  for (const o of S.orders) {
    const t = total(o.items);
    if (!o.storno && o.status === 'paid' && dayIds.has(o.paidDayId)) { r.bar += t; if (!dayIds.has(o.dayId)) r.altBezahlt += t; }
    if (!o.storno && o.debtDayId && dayIds.has(o.debtDayId)) r.neuSchulden += t;
    if (!dayIds.has(o.dayId) || o.status === 'open') continue;
    if (o.storno) { r.storno.push(o); r.stornoSum += t; continue; }
    const sold = o.status === 'paid' || o.status === 'debt';
    if (sold) r.umsatz += t;
    if (o.status === 'staff') { r.personal += t; r.personalN += qtyOf(o.items); }
    if (o.status === 'house') { r.haus += t; r.hausN += qtyOf(o.items); }
    for (const it of o.items) {
      const a = r.art[it.name] || (r.art[it.name] = { name: it.name, qty: 0, sum: 0 });
      a.qty += it.qty;
      if (sold) { a.sum += it.price * it.qty; r.staff[it.staffId] = (r.staff[it.staffId] || 0) + it.price * it.qty; }
    }
  }
  r.offeneSchulden = debts().reduce((s, o) => s + total(o.items), 0);
  return r;
}
const rowsHtml = rows => rows.map(([l, v, cls]) => `<tr class="${cls || ''}"><td>${l}</td><td class="r">${v}</td></tr>`).join('');
function artTable(r) {
  const arts = Object.values(r.art).sort((a, b) => b.qty - a.qty);
  return `<table><tr><th>Getränk</th><th class="r">Menge</th><th class="r">Umsatz</th></tr>${arts.map(a =>
    `<tr><td>${esc(a.name)}</td><td class="r">${a.qty}</td><td class="r">${eur(a.sum)}</td></tr>`).join('') || '<tr><td class="muted">Noch nichts verkauft.</td></tr>'}</table>
    <p class="muted">Menge einschließlich Personal und Aufs Haus (fürs Nachbestellen).</p>`;
}
function staffTable(r) {
  return `<table>${Object.entries(r.staff).sort((a, b) => b[1] - a[1]).map(([id, v]) =>
    `<tr><td>${esc(staffName(id))}</td><td class="r">${eur(v)}</td></tr>`).join('') || '<tr><td class="muted">Noch kein Umsatz.</td></tr>'}</table>`;
}
function stornoTable(r) {
  return `<table>${r.storno.map(o => `<tr><td>${time(o.storno.at)}</td><td>${esc(staffName(o.storno.by))}${o.storno.chef ? ' (Chef-PIN)' : ''}</td>
    <td>${esc(o.items.map(i => i.qty + '× ' + i.name).join(', '))}<br><span class="muted">${esc(o.storno.reason)}</span></td>
    <td class="r">${eur(total(o.items))}</td></tr>`).join('') || '<tr><td class="muted">Keine Stornos.</td></tr>'}</table>`;
}

// ---------- Chef-Bereich ----------
A.chef = () => requireChef(() => { S.view = 'chef'; render(); });
A.chefTab = t => { S.chefTab = t; renderChef(); };
A.leaveChef = () => { S.view = 'pos'; render(); };

function renderChef() {
  const tabs = [['abschluss', 'Tagesabschluss', 'calculator'], ['auswertung', 'Auswertung', 'chart-bar'], ['artikel', 'Getränke', 'beer'],
    ['lager', 'Lager', 'package'], ['personal', 'Personal', 'users'], ['einstellungen', 'Sicherung', 'database']];
  const body = { abschluss: chefAbschluss, auswertung: chefAuswertung, artikel: chefArtikel, lager: chefLager, personal: chefPersonal, einstellungen: chefEinstellungen }[S.chefTab]();
  $('#app').innerHTML = `<header class="top"><img class="logo" src="logo.png" alt="">
    <nav class="tabs">${tabs.map(([id, n, i]) => `<button class="${S.chefTab === id ? 'on' : ''}" data-a="chefTab" data-v="${id}">${ic(i)}${n}</button>`).join('')}</nav>
    <button class="pay" data-a="leaveChef">${ic('arrow-left')}Zurück zur Kasse</button></header><div class="chef">${body}</div>`;
  if (S.chefTab === 'abschluss') recount();
}

function chefAbschluss() {
  const d = today();
  if (!d) {
    const last = S.days.filter(x => x.closedAt).sort((a, b) => b.closedAt - a.closedAt)[0];
    return `<div class="card"><h2>Keine Kasse geöffnet</h2>${last ? `<p>Letzter Abschluss: ${date(last.closedAt)} ${time(last.closedAt)}
      durch <b>${esc(staffName(last.closedBy))}</b>: Soll ${eur(last.soll)}, gezählt ${eur(last.counted)},
      Differenz <b class="${last.diff < 0 ? 'err' : ''}">${eur(last.diff)}</b>.</p>` : ''}</div>
      ${last ? `<div class="card"><h3>Arbeitszeiten letzter Abend</h3>${shiftTable([last])}</div>` : ''}`;
  }
  const r = report(new Set([d.id])), soll = d.startCash + r.bar, nOpen = openDeckel().length;
  return `${openDeckelWarn()}
    <div class="grid2"><div class="card"><h2>Geschäftstag seit ${date(d.openedAt)} ${time(d.openedAt)}</h2><table>${rowsHtml([
      ['Umsatz (ausgeschenkt)', eur(r.umsatz)],
      ['Bar eingenommen', eur(r.bar)],
      ['&nbsp;&nbsp;davon alte Schulden bezahlt', eur(r.altBezahlt)],
      ['Neu angeschrieben', eur(r.neuSchulden)],
      ['Offene Schulden gesamt', eur(r.offeneSchulden)],
      [`Personal (${getraenke(r.personalN)})`, eur(r.personal)],
      [`Aufs Haus (${getraenke(r.hausN)})`, eur(r.haus)],
      [`Stornos (${r.storno.length})`, eur(r.stornoSum)],
      ['Wechselgeld beim Öffnen', eur(d.startCash)],
      ['Soll in der Kasse', eur(soll), 'total']])}</table></div>
    <div class="card count"><h2>Kassensturz</h2>${countTable()}
      <p>Differenz: <span class="diff" id="cnt-diff"></span></p>
      <button class="pay big" style="width:100%" data-a="closeDay" data-v="chef" ${nOpen ? 'disabled' : ''}>${ic('lock')}Tag abschließen</button></div></div>
    <div class="grid2"><div class="card"><h3>Umsatz pro Barkeeper</h3>${staffTable(r)}</div><div class="card"><h3>Stornos</h3>${stornoTable(r)}</div></div>
    <div class="card"><h3>Arbeitszeiten</h3>${shiftTable([d])}</div>
    <div class="card"><h3>Verkauft</h3>${artTable(r)}</div>`;
}
function openDeckelWarn() {
  const os = openDeckel();
  return os.length ? `<div class="warn">${ic('alert-triangle')}<span style="flex:1">Noch <b>${os.length} offene Deckel</b> (${os.map(o => esc(deckelLabel(o))).join(', ')}).
    Vor dem Abschluss bezahlen oder anschreiben.</span><button data-a="debtAllOpen">Alle anschreiben</button></div>` : '';
}
function countTable() {
  return `<table>${DENOMS.map(v => `<tr><td>${eur(v)}</td>
    <td class="r">× <input class="den" data-v="${v}" inputmode="numeric" placeholder="0"></td></tr>`).join('')}</table>
    <p>Gezählt: <b id="cnt-sum">0,00 €</b></p>`;
}

// Blinder Kassensturz durch den Barkeeper: kein Soll, keine Differenz sichtbar
A.blindClose = () => {
  if (!S.shift.active) return A.login();
  S.view = 'close'; render();
};
function renderBlindClose() {
  const nOpen = openDeckel().length;
  $('#app').innerHTML = `<header class="top"><img class="logo" src="logo.png" alt=""><div class="chips"><h2 style="margin:0">Tagesabschluss</h2></div>
    <button class="pay" data-a="leaveChef">${ic('arrow-left')}Zurück zur Kasse</button></header>
    <div class="chef"><div style="max-width:560px;margin:0 auto">${openDeckelWarn()}
    <div class="card count"><h2>Kasse zählen</h2>
    <p class="muted">Gezählt wird von <b>${esc(staffName(S.shift.active))}</b>. Bitte das ganze Bargeld in der Kasse zählen,
    einschließlich Wechselgeld, und die Anzahl pro Schein und Münze eintragen.</p>${countTable()}
    <button class="pay big" style="width:100%" data-a="closeDay" ${nOpen ? 'disabled' : ''}>${ic('lock')}Tag abschließen</button></div></div></div>`;
}

function counted() {
  const detail = {}; let sum = 0;
  document.querySelectorAll('.den').forEach(i => { const n = parseInt(i.value, 10) || 0; if (n) { detail[i.dataset.v] = n; sum += n * +i.dataset.v; } });
  return { sum, detail };
}
function recount() {
  const d = today(); if (!d || !$('#cnt-sum')) return;
  const { sum } = counted();
  $('#cnt-sum').textContent = eur(sum);
  const el = $('#cnt-diff');
  if (!el) return; // blind: keine Differenz anzeigen
  const diff = sum - (d.startCash + report(new Set([d.id])).bar);
  el.textContent = diff === 0 ? 'stimmt genau' : (diff > 0 ? '+' : '') + eur(diff) + (diff < 0 ? ' zu wenig' : ' zu viel');
  el.className = 'diff ' + (diff < 0 ? 'neg' : 'pos');
}
document.addEventListener('input', e => { if (e.target.classList.contains('den')) recount(); });

A.debtAllOpen = () => {
  const d = today();
  const by = S.view === 'chef' ? 'chef' : S.shift.active;
  openDeckel().forEach(o => { o.name = o.name || `Deckel ${o.no} vom ${date(o.createdAt)}`; o.status = 'debt'; o.debtAt = Date.now(); o.debtDayId = d.id; o.debtBy = by; save('orders', o); });
  if (S.draft.deckelId) resetDraft();
  render();
};
A.closeDay = who => {
  const d = today(), r = report(new Set([d.id])), soll = d.startCash + r.bar, c = counted(), chef = who === 'chef';
  endShifts(d, null, Date.now());
  Object.assign(d, { closedAt: Date.now(), closedBy: chef ? 'chef' : S.shift.active, blind: !chef,
    soll, counted: c.sum, countDetail: c.detail, diff: c.sum - soll, umsatz: r.umsatz, bar: r.bar });
  save('days', d);
  S.shift = { id: 'shift', staffIds: [], active: null }; saveShift(); resetDraft();
  S.view = 'pos'; render();
  modal(`<h2>Tag abgeschlossen</h2><p>${chef ? `Umsatz <b>${eur(r.umsatz)}</b>, Differenz <b>${eur(d.diff)}</b>.`
    : `Gezählt: <b>${eur(c.sum)}</b>. Danke.`}</p>
    ${chef ? `<p>Die Sicherungsdatei wird jetzt gespeichert. Bitte an einen sicheren Ort kopieren (z. B. Google Drive oder USB).</p>` : ''}
    ${chef && canShare() ? `<button style="width:100%;margin-bottom:8px" data-a="shareBackup">${ic('share')}Sicherung teilen</button>` : ''}
    <button class="pay" style="width:100%" data-a="closeModal">OK</button>`, 'small');
  backup();
};

function chefAuswertung() {
  if (!S.range) { const to = new Date(), from = new Date(); from.setDate(from.getDate() - 30); S.range = { from: dayKey(from), to: dayKey(to) }; }
  const days = S.days.filter(d => { const k = dayKey(d.openedAt); return k >= S.range.from && k <= S.range.to; }).sort((a, b) => a.openedAt - b.openedAt);
  const ids = new Set(days.map(d => d.id)), r = report(ids);
  const per = days.map(d => ({ d, r: report(new Set([d.id])) })), max = Math.max(1, ...per.map(p => p.r.umsatz));
  const diffSum = days.reduce((s, d) => s + (d.diff || 0), 0);
  return `<div class="card row" style="align-items:end"><label>Von<input type="date" id="rg-from" value="${S.range.from}"></label>
    <label>Bis<input type="date" id="rg-to" value="${S.range.to}"></label>
    <button data-a="csvDays">CSV Tage</button><button data-a="csvArts">CSV Getränke</button></div>
    <div class="grid2"><div class="card"><h3>Summen (${days.length} Tage)</h3><table>${rowsHtml([
      ['Umsatz', eur(r.umsatz)], ['Bar eingenommen', eur(r.bar)], [`Personal (${r.personalN})`, eur(r.personal)],
      [`Aufs Haus (${r.hausN})`, eur(r.haus)], [`Stornos (${r.storno.length})`, eur(r.stornoSum)],
      ['Kassendifferenzen gesamt', eur(diffSum)], ['Offene Schulden heute', eur(r.offeneSchulden)]])}</table></div>
    <div class="card"><h3>Umsatz pro Barkeeper</h3>${staffTable(r)}</div></div>
    <div class="card"><h3>Arbeitszeiten</h3>${shiftTable(days)}</div>
    <div class="card"><h3>Umsatz pro Tag</h3><table>${per.map(({ d, r: x }) => `<tr><td style="width:120px">${date(d.openedAt)}</td>
      <td><div class="bar" style="width:${(x.umsatz / max * 100).toFixed(1)}%"></div></td><td class="r">${eur(x.umsatz)}</td>
      <td class="r ${d.diff < 0 ? 'err' : 'muted'}">${d.closedAt ? 'Diff. ' + eur(d.diff) : 'offen'}</td>
      <td class="muted">${d.closedAt ? 'gezählt: ' + esc(staffName(d.closedBy)) : ''}</td></tr>`).join('') || '<tr><td class="muted">Keine Tage im Zeitraum.</td></tr>'}</table></div>
    <div class="grid2"><div class="card"><h3>Verkauft</h3>${artTable(r)}</div><div class="card"><h3>Stornos</h3>${stornoTable(r)}</div></div>`;
}
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'rg-from' || t.id === 'rg-to') { S.range = { from: $('#rg-from').value, to: $('#rg-to').value }; return renderChef(); }
  if (t.dataset.art) return editArticle(t);
  if (t.dataset.staff) return editStaff(t);
  if (t.dataset.stock) return editStock(t);
  if (t.id === 'set-cash') { const v = parseEuro(t.value); if (!isNaN(v)) { S.settings.startCash = v; save('kv', S.settings); toast('Gespeichert'); } }
  if (t.id === 'imp-file') return importFile(t.files[0]);
});
const csvRow = cols => cols.map(c => /[;"\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c).join(';');
function rangeDays() { return S.days.filter(d => { const k = dayKey(d.openedAt); return k >= S.range.from && k <= S.range.to; }).sort((a, b) => a.openedAt - b.openedAt); }
A.csvDays = () => {
  const lines = [csvRow(['Datum', 'Umsatz', 'Bar eingenommen', 'Wechselgeld', 'Soll', 'Gezählt', 'Differenz', 'Personal', 'Aufs Haus', 'Stornos'])];
  rangeDays().forEach(d => { const r = report(new Set([d.id]));
    lines.push(csvRow([dayKey(d.openedAt), num(r.umsatz), num(r.bar), num(d.startCash), d.closedAt ? num(d.soll) : '', d.closedAt ? num(d.counted) : '',
      d.closedAt ? num(d.diff) : '', num(r.personal), num(r.haus), num(r.stornoSum)])); });
  download(`kasse-tage-${S.range.from}-bis-${S.range.to}.csv`, '﻿' + lines.join('\n'), 'text/csv');
};
A.csvArts = () => {
  const r = report(new Set(rangeDays().map(d => d.id)));
  const lines = [csvRow(['Getränk', 'Menge', 'Umsatz'])].concat(Object.values(r.art).sort((a, b) => b.qty - a.qty).map(a => csvRow([a.name, a.qty, num(a.sum)])));
  download(`kasse-getraenke-${S.range.from}-bis-${S.range.to}.csv`, '﻿' + lines.join('\n'), 'text/csv');
};

function chefArtikel() {
  return CATS.map(c => `<div class="card"><h3 style="color:${c.color}">${c.name}</h3><table class="edit">
    <tr><th>Name</th><th>Größe</th><th class="r">Preis €</th><th>Aktiv</th><th>Lager</th><th class="r">Verbrauch</th></tr>
    ${S.articles.filter(a => a.cat === c.id).map(a => `<tr>
      <td><input data-art="${a.id}" data-f="name" value="${esc(a.name)}"></td>
      <td><input data-art="${a.id}" data-f="size" value="${esc(a.size)}"></td>
      <td class="r"><input class="price" data-art="${a.id}" data-f="price" inputmode="decimal" value="${num(a.price)}"></td>
      <td><input type="checkbox" style="width:28px;height:28px" data-art="${a.id}" data-f="active" ${a.active ? 'checked' : ''}></td>
      <td><select data-art="${a.id}" data-f="stockId"><option value="">Kein Lager</option>${S.stock.map(s =>
        `<option value="${s.id}" ${a.stockId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></td>
      <td class="r">${a.stockId ? `<input class="price" data-art="${a.id}" data-f="stockQty" inputmode="decimal" value="${fmtQ(a.stockQty || 1)}">
        <span class="muted">${esc((S.stock.find(s => s.id === a.stockId) || {}).unit || '')}</span>` : ''}</td></tr>`).join('')}
    </table><button style="margin-top:8px" data-a="addArticle" data-v="${c.id}">+ Getränk</button></div>`).join('')
    + '<p class="muted">Änderungen werden sofort gespeichert. Nicht mehr verkaufte Getränke einfach auf „nicht aktiv“ setzen.</p>';
}
function editArticle(t) {
  const a = S.articles.find(x => x.id === t.dataset.art), f = t.dataset.f;
  if (f === 'active') a.active = t.checked;
  else if (f === 'stockId') { a.stockId = t.value || null; a.stockQty = a.stockQty || 1; save('articles', a); return renderChef(); }
  else if (f === 'stockQty') { const v = parseQ(t.value); if (isNaN(v) || v <= 0) { t.value = fmtQ(a.stockQty || 1); return toast('Ungültige Menge'); } a.stockQty = v; }
  else if (f === 'price') { const v = parseEuro(t.value); if (isNaN(v) || v < 0) { t.value = num(a.price); return toast('Ungültiger Preis'); } a.price = v; t.value = num(v); }
  else a[f] = t.value.trim();
  save('articles', a); toast('Gespeichert');
}
A.addArticle = cat => {
  const a = { id: uid(), cat, name: 'Neues Getränk', size: '', price: 0, sort: Math.max(0, ...S.articles.map(x => x.sort)) + 1, active: true };
  S.articles.push(a); save('articles', a); renderChef();
};

function chefLager() {
  const low = S.stock.filter(s => s.min > 0 && s.qty < s.min); // nur mit eingetragener Mindestmenge
  const used = id => S.articles.filter(a => a.stockId === id).map(a => a.size ? `${a.name} ${a.size}` : a.name);
  const log = S.stock.flatMap(s => (s.log || []).map(l => ({ ...l, s }))).sort((a, b) => b.at - a.at).slice(0, 30);
  return `${low.length ? `<div class="card"><h3>Nachbestellen</h3><table>${low.map(s => `<tr><td>${esc(s.name)}</td>
      <td class="r err">${fmtQ(s.qty)} ${esc(s.unit)}</td><td class="r muted">mindestens ${fmtQ(s.min)}, fehlen ${fmtQ(s.min - s.qty)}</td></tr>`).join('')}</table></div>` : ''}
    <div class="card"><h3>Lagerbestand</h3><table class="edit"><tr><th>Lagerartikel</th><th>Einheit</th><th class="r">Bestand</th><th class="r">Mindestens</th><th>Lieferung</th><th>Inventur</th></tr>
    ${S.stock.map(s => `<tr><td><input data-stock="${s.id}" data-f="name" value="${esc(s.name)}">
        <div class="muted" style="font-size:13px">${esc(used(s.id).join(', ') || 'kein Getränk zugeordnet')}</div></td>
      <td><input style="width:90px" data-stock="${s.id}" data-f="unit" value="${esc(s.unit)}"></td>
      <td class="r ${s.qty < s.min ? 'err' : ''}"><b style="font-size:20px">${fmtQ(s.qty)}</b></td>
      <td class="r"><input class="price" data-stock="${s.id}" data-f="min" inputmode="decimal" value="${fmtQ(s.min)}"></td>
      <td><div class="row"><input class="price" id="in-${s.id}" inputmode="decimal" placeholder="+ Menge"><button data-a="stockIn" data-v="${s.id}">${ic('plus')}Einbuchen</button></div></td>
      <td><div class="row"><input class="price" id="inv-${s.id}" inputmode="decimal" placeholder="Gezählt"><button data-a="stockInv" data-v="${s.id}">${ic('check')}Übernehmen</button></div></td></tr>`).join('')}</table>
    <div class="row" style="margin-top:12px"><input id="ns-stock" placeholder="Neuer Lagerartikel, z. B. Augustiner Fass">
      <input id="ns-unit" placeholder="Einheit, z. B. Liter"><button data-a="addStock">Hinzufügen</button></div>
    <p class="muted">Verkäufe, Personalgetränke und „Aufs Haus“ werden automatisch abgebucht, Stornos zurückgebucht.
      Welches Getränk wie viel verbraucht, stellst du unter „Getränke“ ein. Den Anfangsbestand trägst du einmal per Inventur ein.</p></div>
    <div class="card"><h3>Letzte Lieferungen und Inventuren</h3><table>${log.map(l => `<tr><td>${date(l.at)} ${time(l.at)}</td><td>${esc(l.s.name)}</td>
      <td>${l.type === 'in' ? `Lieferung +${fmtQ(l.qty)} ${esc(l.s.unit)}` : `Inventur: erwartet ${fmtQ(l.soll)}, gezählt ${fmtQ(l.qty)}`}</td>
      <td class="r ${l.type === 'inv' && l.qty < l.soll ? 'err' : 'muted'}">${l.type === 'inv' ? (l.qty < l.soll ? `${fmtQ(l.soll - l.qty)} ${esc(l.s.unit)} Schwund` : l.qty > l.soll ? `${fmtQ(l.qty - l.soll)} mehr` : 'stimmt') : ''}</td></tr>`).join('')
      || '<tr><td class="muted">Noch nichts gebucht.</td></tr>'}</table></div>`;
}
function editStock(t) {
  const s = S.stock.find(x => x.id === t.dataset.stock), f = t.dataset.f;
  if (f === 'min') { const v = parseQ(t.value); if (isNaN(v) || v < 0) { t.value = fmtQ(s.min); return toast('Ungültige Menge'); } s.min = v; save('stock', s); return renderChef(); }
  s[f] = t.value.trim() || s[f]; save('stock', s); toast('Gespeichert');
}
A.stockIn = id => {
  const s = S.stock.find(x => x.id === id), v = parseQ($('#in-' + id).value);
  if (isNaN(v) || v <= 0) return toast('Bitte eine Menge eingeben');
  s.qty = roundQ(s.qty + v); (s.log = s.log || []).push({ at: Date.now(), type: 'in', qty: v }); save('stock', s);
  toast(`${s.name}: +${fmtQ(v)} ${s.unit}`); renderChef();
};
A.stockInv = id => {
  const s = S.stock.find(x => x.id === id), v = parseQ($('#inv-' + id).value);
  if (isNaN(v) || v < 0) return toast('Bitte den gezählten Bestand eingeben');
  (s.log = s.log || []).push({ at: Date.now(), type: 'inv', qty: v, soll: s.qty }); s.qty = roundQ(v); save('stock', s);
  toast(`${s.name}: Bestand ${fmtQ(v)} ${s.unit}`); renderChef();
};
A.addStock = () => {
  const name = $('#ns-stock').value.trim(), unit = $('#ns-unit').value.trim() || 'Stück';
  if (!name) return toast('Bitte einen Namen eingeben');
  const s = { id: uid(), name, unit, qty: 0, min: 0, log: [], sort: Math.max(0, ...S.stock.map(x => x.sort || 0)) + 1 }; S.stock.push(s); save('stock', s); renderChef();
};

function chefPersonal() {
  return `<div class="card"><h3>Personal</h3><table class="edit"><tr><th>Name</th><th>PIN</th><th>Aktiv</th><th></th></tr>
    ${S.staff.map(s => `<tr><td><input data-staff="${s.id}" data-f="name" value="${esc(s.name)}"></td>
      <td><input data-staff="${s.id}" data-f="pin" inputmode="numeric" value="${esc(s.pin)}"></td>
      <td>${s.chef ? '' : `<input type="checkbox" style="width:28px;height:28px" data-staff="${s.id}" data-f="active" ${s.active ? 'checked' : ''}>`}</td>
      <td class="muted">${s.chef ? 'Chef: diese PIN ist auch die Chef-PIN' : ''}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:12px"><input id="ns-name" placeholder="Name"><input id="ns-pin" placeholder="PIN (4 bis 8 Ziffern)" inputmode="numeric">
    <button class="pay" data-a="addStaff">Hinzufügen</button></div><p class="err" id="ns-err"></p></div>`;
}
function editStaff(t) {
  const s = S.staff.find(x => x.id === t.dataset.staff), f = t.dataset.f;
  if (f === 'active') s.active = t.checked;
  else if (f === 'pin') {
    if (!/^\d{4,8}$/.test(t.value)) { t.value = s.pin; return toast('PIN: 4 bis 8 Ziffern'); }
    s.pin = t.value; if (s.chef) { S.settings.chefPin = s.pin; save('kv', S.settings); }
  } else s.name = t.value.trim() || s.name;
  save('staff', s); toast('Gespeichert');
}
A.addStaff = () => {
  const name = $('#ns-name').value.trim(), pin = $('#ns-pin').value.trim();
  if (!name) return $('#ns-err').textContent = 'Bitte einen Namen eingeben.';
  if (!/^\d{4,8}$/.test(pin)) return $('#ns-err').textContent = 'Die PIN muss aus 4 bis 8 Ziffern bestehen.';
  const s = { id: uid(), name, pin, active: true };
  S.staff.push(s); save('staff', s); renderChef();
};

function chefEinstellungen() {
  const lb = S.settings.lastBackup;
  return `<div class="grid2"><div class="card"><h3>Sicherung</h3>
    <p>Letzte Sicherung: <b>${lb ? date(lb) + ' ' + time(lb) : 'noch nie'}</b></p>
    <p class="muted">Alle Daten liegen nur auf diesem Gerät. Die Sicherungsdatei regelmäßig an einen sicheren Ort kopieren.</p>
    <div class="row"><button class="pay" data-a="backup">${ic('download')}Sicherung herunterladen</button>${shareBtn()}</div>
    <h3 style="margin-top:24px">Sicherung einspielen</h3><p class="muted">Ersetzt alle Daten auf diesem Gerät.</p>
    <input type="file" id="imp-file" accept=".json,application/json"></div>
    <div class="card"><h3>Einstellungen</h3><label>Wechselgeld-Vorschlag beim Öffnen (€)
    <input id="set-cash" inputmode="decimal" value="${num(S.settings.startCash)}"></label>
    <p class="muted">Gerät: ${esc(S.settings.deviceId)}</p></div></div>`;
}
function backupData() {
  S.settings.lastBackup = Date.now(); save('kv', S.settings);
  const data = { app: 'kipfenberger-kasse', version: 1, exportedAt: Date.now(), settings: S.settings, shift: S.shift,
    articles: S.articles, staff: S.staff, days: S.days, orders: S.orders, stock: S.stock };
  return [`kipfenberger-sicherung-${dayKey(Date.now())}.json`, JSON.stringify(data)];
}
function backup() { const [name, text] = backupData(); download(name, text, 'application/json'); }
A.backup = () => { backup(); renderChef(); };
// Teilen (WhatsApp, Mail, Drive ...): Knopf nur, wenn das Gerät Dateien teilen kann
const canShare = () => { try { return !!navigator.canShare?.({ files: [new File(['{}'], 'x.json', { type: 'application/json' })] }); } catch { return false; } };
const shareBtn = () => canShare() ? `<button data-a="shareBackup">${ic('share')}Sicherung teilen</button>` : '';
A.shareBackup = async () => {
  const [name, text] = backupData();
  try { await navigator.share({ files: [new File([text], name, { type: 'application/json' })], title: 'Kassen-Sicherung' }); }
  catch (e) { if (e.name !== 'AbortError') toast('Teilen hat nicht geklappt'); }
  if (S.view === 'chef') renderChef();
};
async function importFile(file) {
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast('Datei ist keine gültige Sicherung'); }
  if (data.app !== 'kipfenberger-kasse') return toast('Datei ist keine Kipfenberger-Sicherung');
  M = { importData: data };
  modal(`<h2>Sicherung einspielen?</h2><p>Stand ${date(data.exportedAt)} ${time(data.exportedAt)} mit ${data.orders.length} Buchungen.
    <b>Alle Daten auf diesem Gerät werden ersetzt.</b></p>
    <div class="row"><button class="ghost" data-a="closeModal">Abbrechen</button><button class="danger" data-a="importOk">Ersetzen</button></div>`, 'small');
}
A.importOk = async () => {
  const d = M.importData; closeModal();
  for (const s of STORES) await tx(s, 'readwrite', st => st.clear());
  const kv = [d.settings, d.shift || { id: 'shift', staffIds: [], active: null }];
  if (d.stock) kv.push({ id: 'stockSeeded', at: Date.now() });
  const map = { kv, articles: d.articles, staff: d.staff, days: d.days, orders: d.orders, stock: d.stock || [] };
  for (const s of STORES) await tx(s, 'readwrite', st => { map[s].forEach(o => st.put(o)); });
  await load(); resetDraft(); S.view = 'pos'; render(); toast('Sicherung eingespielt');
};

// ---------- Start ----------
(async () => {
  try { await load(); } catch (e) { document.body.textContent = 'Speicher nicht verfügbar: ' + e; return; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
  // Bildschirm an der Bar nicht ausgehen lassen
  const wake = () => navigator.wakeLock && navigator.wakeLock.request('screen').catch(() => {});
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wake());
  document.addEventListener('click', wake, { once: true });
  render();
})();
